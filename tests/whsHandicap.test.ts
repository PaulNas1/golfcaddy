import test from "node:test";
import assert from "node:assert/strict";
import {
  WHS_RECORD_SIZE,
  applyWhsCaps,
  calculateWhsAdjustedGross,
  calculateWhsDifferential,
  calculateWhsHandicap,
  getExceptionalScoreReduction,
  getWhsHandicapTransition,
  getWhsSkipReason,
  resolveWhsSeed,
} from "../lib/handicapEngine.ts";
import type { WhsRoundInput } from "../lib/handicapEngine.ts";
import { calculatePlayingHandicap } from "../lib/scoring.ts";

function card(
  roundId: string,
  date: string,
  overrides: Partial<WhsRoundInput> = {}
): WhsRoundInput {
  return {
    roundId,
    date: new Date(date),
    stableford: 36,
    par: 72,
    handicapAtTime: 20,
    slopeRating: 113,
    courseRating: 72,
    ...overrides,
  };
}

/** n weekly cards starting the week after `start`. */
function weekly(n: number, start: string, overrides: Partial<WhsRoundInput> = {}) {
  const first = new Date(start).getTime();
  return Array.from({ length: n }, (_, i) =>
    card(`r${i + 1}`, new Date(first + (i + 1) * 7 * 86400000).toISOString(), overrides)
  );
}

const seed = (handicap: number, date = "2026-01-01") => ({ handicap, date: new Date(date) });

test("adjusted gross = par + playing handicap + 36 − Stableford points", () => {
  assert.equal(calculateWhsAdjustedGross({ par: 72, handicapAtTime: 20, stableford: 36 }), 92);
  assert.equal(calculateWhsAdjustedGross({ par: 70, handicapAtTime: 15, stableford: 40 }), 81);
});

test("differential = 113 ÷ slope × (adjusted gross − course rating), to one decimal", () => {
  // 113/130 × (92 − 72) = 17.38 → 17.4
  assert.equal(calculateWhsDifferential({ adjustedGross: 92, slopeRating: 130, courseRating: 72 }), 17.4);
  assert.equal(calculateWhsDifferential({ adjustedGross: 81, slopeRating: 113, courseRating: 68 }), 13);
});

test("rounds missing slope, rating, par, playing handicap or points are skipped with a reason", () => {
  assert.equal(getWhsSkipReason(card("a", "2026-02-01")), null);
  assert.equal(getWhsSkipReason(card("a", "2026-02-01", { slopeRating: null })), "Missing slope rating");
  assert.equal(
    getWhsSkipReason(card("a", "2026-02-01", { slopeRating: null, courseRating: undefined })),
    "Missing slope rating, course rating"
  );
  assert.equal(
    getWhsSkipReason(card("a", "2026-02-01", { handicapAtTime: null })),
    "Missing playing handicap (handicapAtTime)"
  );
  assert.equal(getWhsSkipReason(card("a", "2026-02-01", { stableford: 0 })), "No Stableford points on the card");

  const result = calculateWhsHandicap({
    seed: seed(20),
    rounds: [card("ok", "2026-02-01"), card("bad", "2026-03-01", { courseRating: null })],
  });
  assert.deepEqual(result.scored.map((r) => r.roundId), ["ok"]);
  assert.deepEqual(result.skipped, [
    { roundId: "bad", date: new Date("2026-03-01"), label: undefined, reason: "Missing course rating" },
  ]);
  // A skipped round does not push out a placeholder.
  assert.equal(result.placeholdersRemaining, WHS_RECORD_SIZE - 1);
});

test("the record starts as 20 placeholders at the admin handicap; each round replaces the oldest", () => {
  // Differential 17.4 against a 20.0 seed: best 8 = 17.4 + 7 × 20 → 19.675 → 19.7
  const one = calculateWhsHandicap({
    seed: seed(20),
    rounds: [card("r1", "2026-02-01", { slopeRating: 130 })],
  });
  assert.equal(one.handicap, 19.7);
  assert.equal(one.placeholdersRemaining, 19);
  assert.equal(one.scored[0].placeholdersInBest, 7);

  // Playing exactly to a 20 handicap on a neutral course (differential 20) never moves it.
  const steady = calculateWhsHandicap({ seed: seed(20), rounds: weekly(25, "2026-01-01") });
  assert.equal(steady.handicap, 20);
  assert.equal(steady.placeholdersRemaining, 0);
  assert.equal(steady.scored.at(-1)?.bestRoundIds.length, 8);
});

test("rounds dated before the seed are skipped (already reflected in the admin handicap)", () => {
  const result = calculateWhsHandicap({
    seed: seed(20, "2026-09-02"),
    rounds: [card("r8", "2026-08-30"), card("r9", "2026-09-20")],
  });
  assert.deepEqual(result.scored.map((r) => r.roundId), ["r9"]);
  assert.equal(result.skipped[0].roundId, "r8");
  assert.match(result.skipped[0].reason, /before the starting handicap/);
});

test("rolls across seasons: 2025 and 2026 rounds share one record", () => {
  const rounds = [
    ...weekly(5, "2025-10-01").map((r) => ({ ...r, roundId: `2025-${r.roundId}` })),
    ...weekly(5, "2026-02-01").map((r) => ({ ...r, roundId: `2026-${r.roundId}` })),
  ];
  const result = calculateWhsHandicap({ seed: seed(20, "2025-09-01"), rounds });
  assert.equal(result.scored.length, 10);
  assert.equal(result.placeholdersRemaining, 10);
});

test("exceptional score: 7.0–9.9 better → −1 on every differential, 10+ → −2", () => {
  assert.equal(getExceptionalScoreReduction(20, 13.1), 0);
  assert.equal(getExceptionalScoreReduction(20, 13), 1);
  assert.equal(getExceptionalScoreReduction(20, 10.1), 1);
  assert.equal(getExceptionalScoreReduction(20, 10), 2);

  // Course rating 71.5, slope 113, playing handicap 20: differential = 56.5 − points.
  const base = { courseRating: 71.5 };
  // 44 points → 12.5 (7.5 better): record = 19 × 19 + 11.5 → best 8 = 144.5/8 → 18.1
  const minusOne = calculateWhsHandicap({
    seed: seed(20),
    rounds: [card("hot", "2026-02-01", { ...base, stableford: 44 })],
  });
  assert.equal(minusOne.scored[0].differential, 12.5);
  assert.equal(minusOne.scored[0].exceptionalReduction, 1);
  assert.equal(minusOne.handicap, 18.1);

  // 47 points → 9.5 (10.5 better): record = 19 × 18 + 7.5 → 133.5/8 → 16.7
  const minusTwo = calculateWhsHandicap({
    seed: seed(20),
    rounds: [card("blazing", "2026-02-01", { ...base, stableford: 47 })],
  });
  assert.equal(minusTwo.scored[0].exceptionalReduction, 2);
  assert.equal(minusTwo.handicap, 16.7);
});

test("soft cap and hard cap against the 12-month low", () => {
  // Golf Australia's worked example: calculation 17.2, 12-month low 11.2 → 15.7
  assert.deepEqual(applyWhsCaps(17.2, 11.2), { handicap: 15.7, cap: "soft" });
  assert.deepEqual(applyWhsCaps(14.2, 11.2), { handicap: 14.2, cap: "none" });
  assert.deepEqual(applyWhsCaps(25, 11.2), { handicap: 16.2, cap: "hard" });

  // Seed 10, every card a differential of 40 (6 points off a 10 handicap, par 72 = CR 72).
  const bad = weekly(20, "2026-01-01", { handicapAtTime: 10, stableford: 6 });
  const result = calculateWhsHandicap({ seed: seed(10), rounds: bad });
  // Rounds 1–12: the best 8 are still all placeholders at 10.
  assert.equal(result.scored[11].handicapAfter, 10);
  // Round 13: 7 × 10 + 40 = 13.75 → 13.8, a 3.8 rise → soft cap 13 + 0.4 = 13.4
  assert.equal(result.scored[12].rawHandicap, 13.8);
  assert.equal(result.scored[12].cap, "soft");
  assert.equal(result.scored[12].handicapAfter, 13.4);
  // Round 20: raw 40 → never more than 5 above the low of 10.
  assert.equal(result.scored[19].cap, "hard");
  assert.equal(result.handicap, 15);
});

test("seed: earliest admin-entered handicap counting every round, unless a probation allocation", () => {
  const admin = (newHandicap: number, createdAt: string) => ({
    source: "manual_admin",
    roundId: null,
    previousHandicap: 0,
    newHandicap,
    changeType: "manual_override",
    createdAt: new Date(createdAt),
  });
  // Later overrides are ignored and the date is the epoch, so no round is skipped.
  const adminSeed = resolveWhsSeed({
    history: [admin(16.3, "2026-09-02"), admin(18.1, "2026-05-25")],
    fallbackHandicap: 0,
  });
  assert.deepEqual(adminSeed, { handicap: 18.1, date: new Date(0), source: "admin" });
  const replay = calculateWhsHandicap({
    seed: adminSeed,
    rounds: [card("r1", "2026-01-17"), card("r9", "2026-09-20")],
  });
  assert.equal(replay.scored.length, 2);
  assert.equal(replay.skipped.length, 0);

  const probation = {
    source: "published_round",
    roundId: "r6",
    previousHandicap: 0,
    newHandicap: 27.4,
    changeType: "initial_allocation",
    roundDate: new Date("2026-06-28"),
    createdAt: new Date("2026-06-30"),
  };
  assert.equal(
    resolveWhsSeed({ history: [admin(30, "2026-05-01"), probation], fallbackHandicap: 0 }).source,
    "probation"
  );

  const fallback = resolveWhsSeed({ history: [], fallbackHandicap: 22.5 });
  assert.equal(fallback.handicap, 22.5);
  assert.equal(fallback.source, "fallback");
  assert.equal(fallback.date.getTime(), 0);
});

test("transition reason explains a used round and a skipped round", () => {
  const calculation = calculateWhsHandicap({
    seed: seed(20),
    rounds: [card("r1", "2026-02-01", { slopeRating: 130 }), card("r2", "2026-03-01", { slopeRating: null })],
  });
  const used = getWhsHandicapTransition({
    calculation: calculateWhsHandicap({ seed: seed(20), rounds: [card("r1", "2026-02-01", { slopeRating: 130 })] }),
    roundId: "r1",
    officialHandicapAssignedAt: null,
  });
  assert.equal(used.nextHandicap, 19.7);
  assert.equal(used.changeType, "movement");
  assert.equal(used.calculationWindow, 20);
  assert.deepEqual(used.calculationRoundIds, ["r1"]);
  assert.match(used.reason, /differential 17\.4/);

  const skipped = getWhsHandicapTransition({ calculation, roundId: "r2", officialHandicapAssignedAt: null });
  assert.equal(skipped.nextHandicap, 19.7);
  assert.match(skipped.reason, /round not used \(Missing slope rating\)/);
});

test("GA-style mode uses the same daily-handicap formula as slope-adjusted", () => {
  for (const gender of ["male", "female", null] as const) {
    const args = { handicap: 18.4, slopeRating: 130, courseRating: 73, coursePar: 72, gender };
    assert.equal(
      calculatePlayingHandicap({ ...args, mode: "ga_whs" }),
      calculatePlayingHandicap({ ...args, mode: "slope_adjusted" })
    );
  }
  // ((18.4 × 130/113) + 1) × 0.93 × 1.0483 = 21.6 → 22 for a woman
  assert.equal(
    calculatePlayingHandicap({ handicap: 18.4, mode: "ga_whs", slopeRating: 130, courseRating: 73, coursePar: 72, gender: "female" }),
    22
  );
});
