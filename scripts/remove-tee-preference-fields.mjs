/**
 * One-off: strip the retired `usesSeniorTees` / `usesProBackTees` fields from
 * every doc in `users` and `members`. Dry run by default; pass --commit to write.
 *
 *   node --env-file=.env.local scripts/remove-tee-preference-fields.mjs [--commit]
 */

import { FieldValue } from "firebase-admin/firestore";
import { initAdmin, projectId } from "./admin-app.mjs";

const FIELDS = ["usesSeniorTees", "usesProBackTees"];
const COLLECTIONS = ["users", "members"];
const commit = process.argv.includes("--commit");

const { db } = initAdmin();
console.log(`Project ${projectId()} — ${commit ? "COMMIT" : "dry run"}\n`);

let total = 0;
for (const name of COLLECTIONS) {
  const snap = await db.collection(name).get();
  const hits = snap.docs.filter((d) => FIELDS.some((f) => f in d.data()));
  console.log(`${name}: ${hits.length} of ${snap.size} docs have the fields`);
  for (const d of hits) {
    const data = d.data();
    const set = FIELDS.filter((f) => data[f] === true);
    console.log(`  ${d.id}  ${data.displayName ?? ""}${set.length ? `  (true: ${set.join(", ")})` : ""}`);
  }
  total += hits.length;

  if (commit) {
    for (let i = 0; i < hits.length; i += 400) {
      const batch = db.batch();
      for (const d of hits.slice(i, i + 400)) {
        batch.update(d.ref, Object.fromEntries(FIELDS.map((f) => [f, FieldValue.delete()])));
      }
      await batch.commit();
    }
  }
}

console.log(`\n${commit ? "Removed fields from" : "Would remove fields from"} ${total} docs.`);
