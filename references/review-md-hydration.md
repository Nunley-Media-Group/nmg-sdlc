# Hydrating REVIEW.md

`references/review-md-template.md` is the same for every project and holds hydrate markers where project facts go. A
project's `REVIEW.md` is written from it by filling each marker from the project's own files. Nothing here names a
language, framework or test runner: every fact comes from the project.

## Markers and their sources

Each marker is an HTML comment of the form `<!-- nmg-sdlc:hydrate <key> -->`. Replace the whole comment with the text
its key asks for, read from the sources listed. Keep every `<!-- nmg-sdlc:rule ... -->` marker: those are stable rule
ids that `detect`, `check` and `patch` read, not placeholders.

| Key | Write | Read from |
|-----|-------|-----------|
| `important-examples` | Up to three examples of this project's behavior-breaking defects: what a user or caller of this project depends on, in one line each. | The project's steering snippets for product direction, and its `CLAUDE.md` |
| `do-not-report` | One bullet per check the project's registered validations and merge-blocking CI steps already enforce, named by its validation or step, so that the review leaves it to them. Then one bullet for the generated, vendored and lockfile paths. | The validation registry in `steering/manifest.json`, the CI workflow definitions, the ignore file, the `linguist-generated` attribute in `.gitattributes`, the dependency lockfiles, and the directories where the project keeps vendored or generated output |
| `path-bars` | One line per path the project's steering marks as higher risk, stating the bar a change there must meet, with the path. Omit the marker when none is named. | The project's steering snippets and its design documents |
| `project-rules` | One always-check bullet per convention the project's steering or `CLAUDE.md` states that a reviewer must enforce, each followed by the evidence it needs. Omit the marker when none is stated. | The project's steering snippets and its `CLAUDE.md` |

## Procedure

1. Read each source the table names. Take only what the project's own files state. Do not add a rule the project does
   not state, and do not copy another project's file.
2. Fill each marker. A marker whose source is empty is removed, and the section keeps its generic bullets.
3. Keep the four sections (What Important means here, Cap the nits, Do not report, Always check) and both rule markers.
4. Write the result to `.nmg-sdlc/plans/REVIEW.md` and run `node <plugin-root>/scripts/sdlc-review-md.mjs check --file
   .nmg-sdlc/plans/REVIEW.md`. Fix every refusal the check names, then check again.

## What a hydrated file must not do

- Leave a `nmg-sdlc:hydrate` marker in place: `check` refuses it with `review_md_placeholder`.
- Exceed 150,000 bytes or hold more than 64 links: `check` refuses both. Cite a project file by its path instead of
  linking to it.
- Use external links or any wording that summarizes repeated defects as a count. Every instance is reported with its
  `file:line`.
- Drop, soften or reorder the every-instance and evidence rules. `check` refuses a file that lacks either rule marker
  with `review_md_rules_missing`, naming each one, because the next upgrade would otherwise report the file customized
  and propose the rules again.
- Repeat project context that belongs in `CLAUDE.md`. `REVIEW.md` holds only the review-only rules.
