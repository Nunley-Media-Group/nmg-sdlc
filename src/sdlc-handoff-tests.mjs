// The tests the implement handoff names for each file it changed (#808, #820). Implement answers every review-checklist
// row with the `file:line` that satisfies it and the test that shows it, so a new file is tied to its tests before the
// gate runs anything.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function implementHandoffPath(issue) { return `.nmg-sdlc/handoffs/${issue}-implement.json`; }

/** `{ [path]: [test] }` from the implement handoff's `checklist` rows; `{}` when there is no readable handoff. */
export function handoffNamedTests(root, issue) {
  let handoff;
  try { handoff = JSON.parse(readFileSync(join(root, implementHandoffPath(issue)), "utf8")); } catch { return {}; }
  const named = {};
  for (const row of Array.isArray(handoff?.checklist) ? handoff.checklist : []) {
    const files = (Array.isArray(row?.files) ? row.files : [row?.file]).filter((file) => typeof file === "string" && file);
    const tests = (Array.isArray(row?.tests) ? row.tests : [row?.test]).filter((test) => typeof test === "string" && test && !test.startsWith("-"));
    for (const file of files) {
      const path = file.replace(/:\d+(?::\d+)?$/, "");
      named[path] = [...new Set([...(named[path] ?? []), ...tests])];
    }
  }
  return named;
}
