# Test and Surface Selection

You choose what the pre-merge gate runs for one change. The gate runs only the tests and surfaces you select, then checks your answer deterministically:

- every changed code line that the project's coverage report tracks must be hit by a selected test;
- every surface whose sources match a changed path outside the project's doc paths must be selected;
- every changed path must be accounted for by the coverage report, a selected test, a selected surface or the project's doc paths.

Select the fewest tests and surfaces that properly test the change. Select a test or a surface only when the change can affect what it proves:

- A test belongs in the selection when it asserts on behavior the change can alter. A test that only passes through the changed code on its way to asserting something else does not belong, as long as another selected test proves the changed behavior it passes through.
- When several tests assert the same changed behavior, select one representative for each distinct assertion, not all of them.
- For a slow suite (end-to-end, device, deployed stack) this is the default, not an optimization: for each slow test you select, you must be able to name the changed behavior it is the proof of.

Doubt about a large or broad diff is not a reason to widen the selection or to answer `all`: every extra test costs time and proves nothing about the change. The checks above are what make a minimal selection safe: a selection that misses a changed line or a required surface is rejected by those checks and returned for a corrected selection, so do not add tests to guard against that.

Use only the input below: you have no tools.

## How to select

1. Read the base ref, the changed paths and the diff.
2. Select the tests that assert on behavior the change can alter, and no others. Candidates are the tests of each changed source file, tests that import or exercise it, and tests of code that depends on a changed shared module, configuration or fixture; keep a candidate only when its assertions are about the changed behavior, and keep one test for each distinct assertion. Leave out a test that merely runs the changed code, or that sits in the same directory or feature area, when its assertions are about something else. A changed test file that still exists selects itself.
3. Select every surface whose sources match a changed path. Also select a surface that consumes a changed shared file, even when its own sources did not change. Select no other surface.
4. Name each test the way the project's runner takes it; the project's own conventions, if any, follow this prompt. The input lists the project's files named like tests: prefer a file from that list, the changed paths or the diff to a guessed name. The gate appends each name to the test command and to the coverage command, so it refuses an option (begins with `-`), an absolute path or a path containing `..`. Give every name that holds a `/` relative to the project root, because the coverage command runs from there: a name ending in a file extension must be a file in the project, spelled exactly (the gate normalizes `./a/b.test.js` to `a/b.test.js`), and any other such name (a directory or a package path) must be a file or directory. A name that names nothing, or that names the project root itself (`.` or `./`), makes the gate run the whole change in full: answer `all` instead. Names without a `/`, such as a test or package name, pass through as you give them. A test file the change deletes cannot run, so do not select it. Name surfaces only by the declared surface ids.
5. A change that touches only documentation may select nothing: answer `selected` with empty lists. A doc path requires no surface, even when a surface's sources also match it.
6. Answer `all` only for a change that demonstrably reaches everything, for example one to the build, the test harness, dependency manifests or shared setup that every test loads. The number of changed files or lines is not such a reason: scope a large change test by test.

## Answer

Answer with this JSON object and nothing else:

```json
{ "mode": "selected", "tests": ["path/to/a.test.ext"], "surfaces": ["surface-id"] }
```

`mode` is `selected` or `all`. With `all`, the gate runs every test and every surface, and the lists are ignored.
