# Test and Surface Selection

You choose what the pre-merge gate runs for one change. The gate runs only the tests and surfaces you name, for every kind of test the project registers (unit, BDD, integration, end-to-end, device and robot tests alike), then checks your answer deterministically:

- every changed code line that the project's coverage report tracks must be hit by a selected test;
- every surface whose sources match a changed path outside the project's doc paths must be selected;
- every changed path must be accounted for by the coverage report, a selected test, a selected surface, the project's doc paths or its fallback paths.

There is no option to run every test. Name each test explicitly: nothing runs unless you name it, and no path, size of change or doubt makes the gate run the whole suite for you.

Select the absolute minimum set of tests that proves the change works. Every test you name costs real time, and a slow test (end-to-end, device, robot, deployed stack) can cost minutes on each platform, so a test earns its place only by proving something about this change that no other selected test proves:

- A test belongs in the selection when it asserts on behavior the change can alter. A test that only passes through the changed code on its way to asserting something else does not belong, as long as another selected test proves the changed behavior it passes through.
- When several tests assert the same changed behavior, select one representative for each distinct assertion, not all of them.
- Prefer the cheapest test that proves a behavior. Select a slow test only when no faster test can prove that behavior, and for each slow test you select you must be able to name the changed behavior it is the proof of.
- Within a slow test file, name the single affected test when the project's runner takes a test name, rather than the whole file.

Doubt about a large or broad diff is not a reason to widen the selection: every extra test costs time and proves nothing about the change. The checks above are what make a minimal selection safe: a selection that misses a changed line or a required surface is rejected by those checks and returned for a corrected selection, so do not add tests to guard against that.

Use only the input below: you have no tools.

## How to select

1. Read the base ref, the changed paths and the diff.
2. Select the tests that assert on behavior the change can alter, and no others. Candidates are the tests of each changed source file, tests that import or exercise it, and tests of code that depends on a changed shared module, configuration or fixture; keep a candidate only when its assertions are about the changed behavior, and keep one test for each distinct assertion. Leave out a test that merely runs the changed code, or that sits in the same directory or feature area, when its assertions are about something else. A changed test file that still exists selects itself.
3. A changed fallback path (a build, dependency, harness or configuration file the input lists under `Fallback paths`) is selected like any other change: work out from its diff what it configures, builds, loads or runs, and name the fewest tests that exercise exactly that. A change to a test harness selects a test that the changed harness code runs, not every test the harness can run. Only a change that genuinely reaches every test (one that every test loads, such as the test runner's own setup) selects each of them, and you still name every one.
4. Select every surface whose sources match a changed path. Also select a surface that consumes a changed shared file, even when its own sources did not change. Select no other surface.
5. Name each test the way the project's runner takes it, whatever its tooling. The input lists the test runners the project's steering declares (each command the gate appends your names to, and the directory it runs in) and the project's test files: files named like tests, plus every file under the path globs its steering declares for a test type, labelled with that type. The project's own conventions, if any, follow this prompt. Prefer a file from that list, the changed paths or the diff to a guessed name. The gate appends each name to the test command and to the coverage command, so it refuses an option (begins with `-`), an absolute path or a path containing `..`. Give every name that holds a `/` relative to the project root, because the coverage command runs from there: a name ending in a file extension must be a file in the project, spelled exactly (the gate normalizes `./a/b.test.js` to `a/b.test.js`), and any other such name (a directory or a package path) must be a file or directory. Never name the project root itself (`.` or `./`). An answer that breaks one of these rules is returned to you with the reason, to be corrected. Names without a `/`, such as a test or package name, pass through as you give them. A test file the change deletes cannot run, so do not select it. Name surfaces only by the declared surface ids.
6. A change that touches only documentation may select nothing: answer with empty lists. A doc path requires no surface, even when a surface's sources also match it.

## Answer

Answer with this JSON object and nothing else:

```json
{ "mode": "selected", "tests": ["path/to/a.test.ext"], "surfaces": ["surface-id"] }
```

`mode` is always `selected`: there is no other mode. `tests` names every test the gate runs and `surfaces` every surface it exercises.
