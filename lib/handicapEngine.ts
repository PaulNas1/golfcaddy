export const DEFAULT_HANDICAP_WINDOW = 6;
export const DEFAULT_HANDICAP_BEST_X = 6;
/** Stroke cards a probationary player plays before his handicap is set. */
export const DEFAULT_CARDS_TO_ESTABLISH_HANDICAP = 4;

/**
 * Slope-adjusted score for one stroke card (WHS "differential"):
 *   (gross − course rating) × 113 ÷ slope
 * Takes course difficulty OUT, so cards from easy and hard courses compare
 * fairly. The daily handicap adds difficulty back in each round.
 * Falls back to par / slope 113 when the tee has no rating data.
 */
export function calculateScoreDifferential({
  gross,
  courseRating,
  slopeRating,
  coursePar,
}: {
  gross: number | null | undefined;
  courseRating?: number | null;
  slopeRating?: number | null;
  coursePar?: number | null;
}): number | null {
  if (typeof gross !== "number" || !(gross > 0)) return null;
  const rating =
    typeof courseRating === "number" && courseRating > 0
      ? courseRating
      : typeof coursePar === "number" && coursePar > 0
        ? coursePar
        : null;
  if (rating == null) return null;
  const slope = typeof slopeRating === "number" && slopeRating > 0 ? slopeRating : 113;
  return Number((((gross - rating) * 113) / slope).toFixed(1));
}

// ── Official handicap movement ──────────────────────────────────────────────
//
// A Stableford score of 36 means "played exactly to handicap" — it is the
// target, not a handicap value. An *official* handicap must therefore move
// incrementally from its current value based on how far a player's recent
// average sits from 36, never be replaced by the raw average outright.
// (Provisional/initial-allocation handicaps are the one case where setting
// the value straight from the average is correct — there is no existing
// official number yet to adjust from.)
//
// These constants mirror common social-golf handicapping: cuts (playing
// better than your handicap) move faster and further than rises (playing
// worse), and both are capped per publish so no single round — or one bad
// stretch of qualifying rounds — can swing a handicap wildly.
const AVERAGE_STABLEFORD_TARGET = 36;
const HANDICAP_CUT_FACTOR = 0.2; // per point the average sits above 36
const HANDICAP_RISE_FACTOR = 0.2; // per point the average sits below 36
const MAX_HANDICAP_CUT_PER_PUBLISH = 3; // largest single-publish reduction
const MAX_HANDICAP_RISE_PER_PUBLISH = 1; // largest single-publish increase

function applyOfficialHandicapMovement(
  currentHandicap: number,
  averageStableford: number
): number {
  const deviation = AVERAGE_STABLEFORD_TARGET - averageStableford;
  const rawMovement =
    deviation < 0 ? deviation * HANDICAP_CUT_FACTOR : deviation * HANDICAP_RISE_FACTOR;
  const clampedMovement =
    rawMovement < 0
      ? Math.max(rawMovement, -MAX_HANDICAP_CUT_PER_PUBLISH)
      : Math.min(rawMovement, MAX_HANDICAP_RISE_PER_PUBLISH);

  return Math.max(0, Number((currentHandicap + clampedMovement).toFixed(1)));
}

export type HandicapStatus = "official" | "provisional";

export type HandicapRound = {
  roundId: string;
  date: Date;
  stableford: number;
  /** Slope-adjusted score of the stroke card (probation cards). */
  differential?: number | null;
  /**
   * false for rounds played on probation — their Stableford was scored off
   * no handicap, so they must never feed the official best-X-of-Y.
   */
  countsForHandicap?: boolean;
};

export type HandicapTransition = {
  nextHandicap: number;
  handicapStatus: HandicapStatus;
  officialHandicapAssignedAt: Date | null;
  reason: string;
  changeType: "movement" | "initial_allocation" | "provisional_update";
  qualifyingRoundCount: number;
  calculationRoundIds: string[];
  calculationWindow: number;
  usedAllAvailableRounds: boolean;
};

export function getRecentStablefordAverage(
  roundResults: HandicapRound[],
  window = DEFAULT_HANDICAP_WINDOW,
  bestX = DEFAULT_HANDICAP_BEST_X
) {
  const recent = getRecentStablefordRounds(roundResults, window);
  if (recent.length === 0) return null;
  const used = getBestRounds(recent, bestX);
  const total = used.reduce((sum, roundResult) => sum + roundResult.stableford, 0);
  return Number((total / used.length).toFixed(1));
}

export function calculateNextHandicap(
  currentHandicap: number,
  roundResults: HandicapRound[],
  window = DEFAULT_HANDICAP_WINDOW,
  bestX = DEFAULT_HANDICAP_BEST_X
) {
  const computation = getHandicapComputation(roundResults, window, bestX);
  if (!computation) {
    return {
      nextHandicap: currentHandicap,
      reason: "No qualifying Stableford rounds available yet.",
    };
  }

  return {
    nextHandicap: computation.nextHandicap,
    reason: computation.reason,
  };
}

export function calculateInitialHandicap(
  roundResults: HandicapRound[],
  window = DEFAULT_HANDICAP_WINDOW,
  bestX = DEFAULT_HANDICAP_BEST_X
) {
  const computation = getHandicapComputation(roundResults, window, bestX);
  if (!computation) {
    return null;
  }

  return {
    nextHandicap: computation.nextHandicap,
    reason: computation.reason,
  };
}

export function calculateHandicapTransition({
  currentHandicap,
  handicapStatus,
  officialHandicapAssignedAt,
  roundResults,
  window = DEFAULT_HANDICAP_WINDOW,
  bestX = DEFAULT_HANDICAP_BEST_X,
  cardsToEstablish = DEFAULT_CARDS_TO_ESTABLISH_HANDICAP,
  effectiveAt,
}: {
  currentHandicap: number;
  handicapStatus: HandicapStatus;
  officialHandicapAssignedAt?: Date | null;
  roundResults: HandicapRound[];
  window?: number;
  bestX?: number;
  cardsToEstablish?: number;
  effectiveAt: Date;
}): HandicapTransition {
  // ── Probation: no handicap until N stroke cards are in ─────────────────
  // FourPlay rule: a new player plays stroke only (no points). Once he has
  // N cards, his handicap = average slope-adjusted score of those cards and
  // it becomes official. From then on it moves on best X of Y Stableford.
  if (handicapStatus !== "official") {
    const cards = roundResults
      .filter((r) => typeof r.differential === "number")
      .slice()
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    if (cards.length < cardsToEstablish) {
      return {
        nextHandicap: currentHandicap,
        handicapStatus: "provisional",
        officialHandicapAssignedAt: null,
        reason: `Probation: ${cards.length} of ${cardsToEstablish} cards played. Handicap is set after card ${cardsToEstablish}.`,
        changeType: "provisional_update",
        qualifyingRoundCount: cards.length,
        calculationRoundIds: [],
        calculationWindow: cardsToEstablish,
        usedAllAvailableRounds: true,
      };
    }

    const used = cards.slice(0, cardsToEstablish);
    const average =
      used.reduce((sum, r) => sum + (r.differential as number), 0) / used.length;
    const nextHandicap = Math.max(0, Number(average.toFixed(1)));
    return {
      nextHandicap,
      handicapStatus: "official",
      officialHandicapAssignedAt: effectiveAt,
      reason: `Handicap set from the average slope-adjusted score of ${used.length} stroke cards (${used
        .map((r) => r.differential)
        .join(", ")}) = ${nextHandicap}.`,
      changeType: "initial_allocation",
      qualifyingRoundCount: cards.length,
      calculationRoundIds: used.map((r) => r.roundId),
      calculationWindow: cardsToEstablish,
      usedAllAvailableRounds: cards.length <= cardsToEstablish,
    };
  }

  // ── Official: move on best X of the last Y Stableford rounds ───────────
  // Probation rounds are excluded (scored off no handicap).
  const computation = getHandicapComputation(
    roundResults.filter((r) => r.countsForHandicap !== false),
    window,
    bestX
  );

  if (!computation) {
    return {
      nextHandicap: currentHandicap,
      handicapStatus,
      officialHandicapAssignedAt:
        handicapStatus === "official" ? officialHandicapAssignedAt ?? null : null,
      reason: "No qualifying Stableford rounds available yet.",
      changeType:
        handicapStatus === "official" ? "movement" : "provisional_update",
      qualifyingRoundCount: 0,
      calculationRoundIds: [],
      calculationWindow: window,
      usedAllAvailableRounds: true,
    };
  }

  const reachesOfficialWindow = computation.qualifyingRoundCount >= window;
  const nextStatus =
    handicapStatus === "official" || reachesOfficialWindow
      ? "official"
      : "provisional";
  const changeType =
    handicapStatus !== "official" && nextStatus === "official"
      ? "initial_allocation"
      : handicapStatus === "official"
        ? "movement"
        : "provisional_update";

  // Only an already-official handicap moves incrementally from its current
  // value. The first time a handicap goes official (initial_allocation) —
  // and every provisional update before that — there is no existing official
  // number to adjust from, so setting it straight from the qualifying-round
  // average is correct.
  const nextHandicap =
    changeType === "movement"
      ? applyOfficialHandicapMovement(currentHandicap, computation.nextHandicap)
      : computation.nextHandicap;

  const reason =
    changeType === "movement"
      ? `${computation.reason} Handicap moved from ${currentHandicap} to ${nextHandicap} (target average is 36).`
      : computation.reason;

  return {
    nextHandicap,
    handicapStatus: nextStatus,
    officialHandicapAssignedAt:
      nextStatus === "official" ? officialHandicapAssignedAt ?? effectiveAt : null,
    reason,
    changeType,
    qualifyingRoundCount: computation.qualifyingRoundCount,
    calculationRoundIds: computation.calculationRoundIds,
    calculationWindow: window,
    usedAllAvailableRounds: computation.usedAllAvailableRounds,
  };
}

function getRecentStablefordRounds(
  roundResults: HandicapRound[],
  window: number
) {
  return roundResults
    .filter((roundResult) => roundResult.stableford > 0)
    .slice()
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, window);
}

function getBestRounds(rounds: HandicapRound[], bestX: number) {
  return rounds
    .slice()
    .sort((a, b) => b.stableford - a.stableford)
    .slice(0, bestX);
}

function getHandicapComputation(
  roundResults: HandicapRound[],
  window: number,
  bestX: number
) {
  const qualifyingRounds = roundResults
    .filter((roundResult) => roundResult.stableford > 0)
    .slice()
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  const windowRounds = qualifyingRounds.slice(0, window);
  const effectiveBestX = Math.min(bestX, windowRounds.length);
  const roundsUsed = getBestRounds(windowRounds, effectiveBestX);

  if (roundsUsed.length === 0) return null;

  const total = roundsUsed.reduce((sum, roundResult) => sum + roundResult.stableford, 0);
  const nextHandicap = Number((total / roundsUsed.length).toFixed(1));
  const usedAllAvailableRounds = qualifyingRounds.length <= window;
  const usingBestX = bestX < windowRounds.length;
  const roundLabel = roundsUsed.length === 1 ? "qualifying round" : "qualifying rounds";
  const reason = usingBestX
    ? `Average Stableford from the best ${roundsUsed.length} of ${windowRounds.length} qualifying rounds is ${nextHandicap}.`
    : usedAllAvailableRounds
    ? `Average Stableford from all ${roundsUsed.length} ${roundLabel} is ${nextHandicap}.`
    : `Average Stableford from the last ${roundsUsed.length} of ${qualifyingRounds.length} qualifying rounds is ${nextHandicap}.`;

  return {
    nextHandicap,
    reason,
    qualifyingRoundCount: qualifyingRounds.length,
    calculationRoundIds: roundsUsed.map((roundResult) => roundResult.roundId),
    usedAllAvailableRounds,
  };
}

/**
 * Handicap outcome for one member when a round is published.
 * Only players who were IN this round get a handicap movement. Everyone else
 * is left exactly as they are (returns null) — otherwise each publish would
 * re-apply the same movement to people who sat the round out.
 */
export function getPublishHandicapTransition(
  playedThisRound: boolean,
  args: Parameters<typeof calculateHandicapTransition>[0]
): HandicapTransition | null {
  if (!playedThisRound) return null;
  return calculateHandicapTransition(args);
}

// ── GA-style (WHS) handicap ─────────────────────────────────────────────────
//
// A third handicap mode modelled on Golf Australia's World Handicap System:
//   • each Stableford card becomes a score differential:
//       adjusted gross = par + playing handicap (handicapAtTime) + 36 − points
//       differential   = (113 ÷ slope) × (adjusted gross − course rating)
//   • handicap = average of the best 8 of the last 20 differentials, rolling
//     across seasons (no reset each season)
//   • the record starts as 20 placeholder differentials equal to the player's
//     earliest admin-entered handicap; each usable round pushes out the oldest
//   • soft cap / hard cap against the lowest handicap of the last 12 months
//   • exceptional-score reductions; no PCC
// Rounds without slope or course rating (or par / playing handicap / points)
// are skipped and the reason recorded.

export const WHS_RECORD_SIZE = 20;
export const WHS_BEST_COUNT = 8;
export const WHS_SOFT_CAP_THRESHOLD = 3;
export const WHS_HARD_CAP = 5;
const WHS_LOW_HANDICAP_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;

const roundTenth = (value: number) => Number(value.toFixed(1));
const isPositiveNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

export type WhsRoundInput = {
  roundId: string;
  date: Date;
  /** Shown in previews, e.g. "R3 Growling Frog". */
  label?: string;
  stableford: number | null | undefined;
  par: number | null | undefined;
  /** Playing (daily) handicap frozen on the card: scorecards.handicapAtTime. */
  handicapAtTime: number | null | undefined;
  slopeRating: number | null | undefined;
  courseRating: number | null | undefined;
};

export type WhsSkippedRound = {
  roundId: string;
  date: Date;
  label?: string;
  reason: string;
};

export type WhsScoredRound = {
  roundId: string;
  date: Date;
  label?: string;
  stableford: number;
  adjustedGross: number;
  differential: number;
  handicapBefore: number;
  handicapAfter: number;
  /** Uncapped best-8 average. */
  rawHandicap: number;
  lowHandicap: number;
  cap: "none" | "soft" | "hard";
  exceptionalReduction: 0 | 1 | 2;
  /** Real rounds inside the best 8 after this round. */
  bestRoundIds: string[];
  placeholdersInBest: number;
};

export type WhsSeed = { handicap: number; date: Date };

export type WhsCalculation = {
  seed: WhsSeed;
  handicap: number;
  scored: WhsScoredRound[];
  skipped: WhsSkippedRound[];
  /** Placeholder differentials still in the record. */
  placeholdersRemaining: number;
};

export function getWhsSkipReason(round: WhsRoundInput): string | null {
  if (!isPositiveNumber(round.stableford)) return "No Stableford points on the card";
  const missing: string[] = [];
  if (!isPositiveNumber(round.slopeRating)) missing.push("slope rating");
  if (!isPositiveNumber(round.courseRating)) missing.push("course rating");
  if (!isPositiveNumber(round.par)) missing.push("par");
  if (typeof round.handicapAtTime !== "number" || !Number.isFinite(round.handicapAtTime)) {
    missing.push("playing handicap (handicapAtTime)");
  }
  return missing.length > 0 ? `Missing ${missing.join(", ")}` : null;
}

export function calculateWhsAdjustedGross({
  par,
  handicapAtTime,
  stableford,
}: {
  par: number;
  handicapAtTime: number;
  stableford: number;
}) {
  return par + handicapAtTime + 36 - stableford;
}

export function calculateWhsDifferential({
  adjustedGross,
  slopeRating,
  courseRating,
}: {
  adjustedGross: number;
  slopeRating: number;
  courseRating: number;
}) {
  return roundTenth((113 / slopeRating) * (adjustedGross - courseRating));
}

/** 7.0–9.9 better than the handicap in effect → 1; 10.0+ → 2. */
export function getExceptionalScoreReduction(
  handicapInEffect: number,
  differential: number
): 0 | 1 | 2 {
  const margin = roundTenth(handicapInEffect - differential);
  if (margin >= 10) return 2;
  if (margin >= 7) return 1;
  return 0;
}

/**
 * Soft cap: any rise more than 3.0 above the 12-month low counts at 50%.
 * Hard cap: never more than 5.0 above that low.
 */
export function applyWhsCaps(rawHandicap: number, lowHandicap: number) {
  const rise = roundTenth(rawHandicap - lowHandicap);
  if (rise <= WHS_SOFT_CAP_THRESHOLD) {
    return { handicap: rawHandicap, cap: "none" as const };
  }
  const softCapped = lowHandicap + WHS_SOFT_CAP_THRESHOLD + (rise - WHS_SOFT_CAP_THRESHOLD) / 2;
  if (softCapped > lowHandicap + WHS_HARD_CAP) {
    return { handicap: roundTenth(lowHandicap + WHS_HARD_CAP), cap: "hard" as const };
  }
  return { handicap: roundTenth(softCapped), cap: "soft" as const };
}

/**
 * Lowest handicap in effect during the 12 months before `date`: every value
 * issued in that window plus the one already in effect when it opened.
 */
function getLowHandicap(issued: Array<{ date: Date; handicap: number }>, date: Date) {
  const windowStart = date.getTime() - WHS_LOW_HANDICAP_WINDOW_MS;
  const inWindow = issued.filter((entry) => entry.date.getTime() >= windowStart);
  const before = issued.filter((entry) => entry.date.getTime() < windowStart);
  const candidates = before.length > 0 ? [...inWindow, before[before.length - 1]] : inWindow;
  if (candidates.length === 0) return issued[issued.length - 1].handicap;
  return Math.min(...candidates.map((entry) => entry.handicap));
}

/**
 * Replays a player's WHS record from their seed. Rounds dated on or before
 * the seed are skipped: the starting handicap already reflects them (only
 * probation seeds carry a real date; admin seeds count every round).
 */
export function calculateWhsHandicap({
  seed,
  rounds,
}: {
  seed: WhsSeed;
  rounds: WhsRoundInput[];
}): WhsCalculation {
  type Entry = { value: number; roundId: string | null };
  let record: Entry[] = Array.from({ length: WHS_RECORD_SIZE }, () => ({
    value: seed.handicap,
    roundId: null,
  }));
  const issued = [{ date: seed.date, handicap: seed.handicap }];
  let current = seed.handicap;
  const scored: WhsScoredRound[] = [];
  const skipped: WhsSkippedRound[] = [];

  const chronological = rounds
    .slice()
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.roundId.localeCompare(b.roundId));

  for (const round of chronological) {
    const base = { roundId: round.roundId, date: round.date, label: round.label };
    if (round.date.getTime() <= seed.date.getTime()) {
      skipped.push({ ...base, reason: "Played before the starting handicap was set (already reflected in it)" });
      continue;
    }
    const reason = getWhsSkipReason(round);
    if (reason) {
      skipped.push({ ...base, reason });
      continue;
    }

    const stableford = round.stableford as number;
    const adjustedGross = calculateWhsAdjustedGross({
      par: round.par as number,
      handicapAtTime: round.handicapAtTime as number,
      stableford,
    });
    const differential = calculateWhsDifferential({
      adjustedGross,
      slopeRating: round.slopeRating as number,
      courseRating: round.courseRating as number,
    });
    const lowHandicap = getLowHandicap(issued, round.date);

    record = [...record, { value: differential, roundId: round.roundId }].slice(-WHS_RECORD_SIZE);

    const exceptionalReduction = getExceptionalScoreReduction(current, differential);
    if (exceptionalReduction > 0) {
      record = record.map((entry) => ({
        ...entry,
        value: roundTenth(entry.value - exceptionalReduction),
      }));
    }

    const best = record
      .slice()
      .sort((a, b) => a.value - b.value)
      .slice(0, WHS_BEST_COUNT);
    const rawHandicap = roundTenth(best.reduce((sum, entry) => sum + entry.value, 0) / best.length);
    const capped = applyWhsCaps(rawHandicap, lowHandicap);
    const handicapAfter = Math.max(0, capped.handicap);

    scored.push({
      ...base,
      stableford,
      adjustedGross,
      differential,
      handicapBefore: current,
      handicapAfter,
      rawHandicap,
      lowHandicap,
      cap: capped.cap,
      exceptionalReduction,
      bestRoundIds: best.flatMap((entry) => (entry.roundId ? [entry.roundId] : [])),
      placeholdersInBest: best.filter((entry) => entry.roundId == null).length,
    });
    issued.push({ date: round.date, handicap: handicapAfter });
    current = handicapAfter;
  }

  return {
    seed,
    handicap: current,
    scored,
    skipped,
    placeholdersRemaining: record.filter((entry) => entry.roundId == null).length,
  };
}

export type WhsSeedHistoryEntry = {
  source: string;
  roundId: string | null;
  previousHandicap: number;
  newHandicap: number;
  changeType?: string | null;
  roundDate?: Date | null;
  createdAt: Date;
};

/**
 * Where a player's WHS record starts:
 *   • a player who came through probation starts from the handicap their
 *     stroke cards set, counting only rounds after it;
 *   • otherwise the earliest admin-entered handicap, counting every round
 *     (later admin overrides are ignored — the record replays from the start);
 *   • players with neither start from the handicap before their first
 *     published round (or `fallbackHandicap`), counting every round.
 */
export function resolveWhsSeed({
  history,
  fallbackHandicap,
}: {
  history: WhsSeedHistoryEntry[];
  fallbackHandicap: number;
}): WhsSeed & { source: "admin" | "probation" | "fallback" } {
  const probation = history
    .filter((entry) => entry.source === "published_round" && entry.changeType === "initial_allocation")
    .map((entry) => ({ handicap: entry.newHandicap, date: entry.roundDate ?? entry.createdAt }))
    .sort((a, b) => b.date.getTime() - a.date.getTime())[0];
  if (probation) {
    return { ...probation, source: "probation" };
  }
  const earliestAdmin = history
    .filter((entry) => entry.source === "manual_admin")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
  if (earliestAdmin) {
    return { handicap: earliestAdmin.newHandicap, date: new Date(0), source: "admin" };
  }
  const firstPublished = history
    .filter((entry) => entry.source === "published_round")
    .sort(
      (a, b) =>
        (a.roundDate ?? a.createdAt).getTime() - (b.roundDate ?? b.createdAt).getTime()
    )[0];
  return {
    handicap: firstPublished?.previousHandicap ?? fallbackHandicap,
    date: new Date(0),
    source: "fallback",
  };
}

/**
 * The handicap-history row for one round under GA-style mode. `calculation`
 * must include every round up to and including `roundId`.
 */
export function getWhsHandicapTransition({
  calculation,
  roundId,
  officialHandicapAssignedAt,
}: {
  calculation: WhsCalculation;
  roundId: string;
  officialHandicapAssignedAt: Date | null;
}): HandicapTransition {
  const scoredRound = calculation.scored.find((round) => round.roundId === roundId);
  const skippedRound = calculation.skipped.find((round) => round.roundId === roundId);
  const lastScored = calculation.scored[calculation.scored.length - 1];

  let reason: string;
  if (scoredRound) {
    const notes = [
      `GA-style: adjusted gross ${scoredRound.adjustedGross}, differential ${scoredRound.differential}.`,
      `Best ${WHS_BEST_COUNT} of last ${WHS_RECORD_SIZE} = ${scoredRound.rawHandicap}` +
        (scoredRound.placeholdersInBest > 0
          ? ` (${scoredRound.placeholdersInBest} starting-handicap placeholders in the best ${WHS_BEST_COUNT}).`
          : "."),
    ];
    if (scoredRound.exceptionalReduction > 0) {
      notes.push(`Exceptional score: −${scoredRound.exceptionalReduction}.`);
    }
    if (scoredRound.cap !== "none") {
      notes.push(
        `${scoredRound.cap === "soft" ? "Soft" : "Hard"} cap against 12-month low ${scoredRound.lowHandicap}.`
      );
    }
    notes.push(`Handicap ${scoredRound.handicapBefore} → ${scoredRound.handicapAfter}.`);
    reason = notes.join(" ");
  } else {
    reason = `GA-style: round not used (${skippedRound?.reason ?? "not in record"}). Handicap stays ${calculation.handicap}.`;
  }

  return {
    nextHandicap: calculation.handicap,
    handicapStatus: "official",
    officialHandicapAssignedAt,
    reason,
    changeType: "movement",
    qualifyingRoundCount: calculation.scored.length,
    calculationRoundIds: lastScored?.bestRoundIds ?? [],
    calculationWindow: WHS_RECORD_SIZE,
    usedAllAvailableRounds: calculation.placeholdersRemaining > 0,
  };
}
