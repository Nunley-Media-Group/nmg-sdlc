# Contribution Gate Contract

**Consumed by**: `onboard-project` for new projects and `upgrade-project` when analyzing or applying managed project artifacts.

Use this reference to install or reconcile the nmg-sdlc-managed GitHub Actions contribution gate in consumer projects. The gate is project content, not plugin metadata: keep it additive, stack-agnostic, safe for public repositories, and non-destructive toward project-authored workflows.

## Constants

| Name | Value |
|------|-------|
| Approved workflow path | `.github/workflows/nmg-sdlc-contribution-gate.yml` |
| Managed marker | `# nmg-sdlc-managed: contribution-gate` |
| Managed version | `# nmg-sdlc-managed-version: 8` |
| Current numeric version | `8` |
| Maximum selected spec directories | `5` |
| Expected artifacts per selected spec | `requirements.md`, `design.md`, `tasks.md`, `feature.gherkin` |
| Maximum paths per diagnostic | `20` |

Only files containing the managed marker are nmg-sdlc-owned. A file at the approved path without that marker is a path collision and must never be overwritten.

## Inputs

| Input | Purpose |
|-------|---------|
| Pull request title and body | Current issue, spec, steering, verification, and exception evidence |
| Pull request changed files | Spec discovery, path classification, traceability, and exception validation |
| `CONTRIBUTING.md` | Contributor-facing remediation target |
| `steering/manifest.json` and the four managed modules | Required steering runtime |
| Selected `specs/{N}-{slug}` artifacts | Issue correlation and task evidence |
| Committed `verification-report.md` or `verification.md` artifacts | Specific verification and path evidence |


Treat pull-request content, changed paths, issue metadata, and repository files as inert text. Never interpolate them into shell commands or evaluate them as JavaScript.

## Workflow Template

Write this exact workflow to the approved path when the gate is missing or when an older managed version is present:

```yaml
# nmg-sdlc-managed: contribution-gate
# nmg-sdlc-managed-version: 9
name: nmg-sdlc contribution gate

on:
  pull_request:
    types: [opened, synchronize, reopened, edited, ready_for_review]

permissions:
  contents: read
  pull-requests: read

jobs:
  contribution-gate:
    name: Validate nmg-sdlc contribution evidence
    runs-on: ubuntu-latest
    steps:
      - name: Check issue, spec, path, steering, and verification evidence
        uses: actions/github-script@v7
        with:
          script: |
            const owner = context.repo.owner;
            const repo = context.repo.repo;
            const pr = context.payload.pull_request;
            const ref = pr.head.sha;
            const prText = `${pr.title || ''}\n${pr.body || ''}`;
            const MAX_SPEC_DIRECTORIES = 5;
            // Both spec shapes (#824): one file, spec.md, or the feature files.
            const SPEC_ARTIFACTS = ['spec.md', 'requirements.md', 'design.md', 'tasks.md', 'feature.gherkin'];
            const MAX_VERIFICATION_REPORTS = 10;
            const MAX_DIAGNOSTIC_PATHS = 20;
            const failures = [];

            const files = await github.paginate(github.rest.pulls.listFiles, {
              owner,
              repo,
              pull_number: pr.number,
              per_page: 100,
            });
            const changedPaths = files.map((file) => normalizePath(file.filename)).filter(Boolean);

            function normalizePath(value) {
              return String(value || '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/');
            }

            function escapeRegex(value) {
              return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            }

            function stripQuotedHistory(value) {
              const kept = [];
              let inFence = false;
              let inHistoricalSection = false;
              const withoutComments = String(value || '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
              for (const line of withoutComments.split(/\r?\n/)) {
                if (/^\s*```/.test(line)) {
                  inFence = !inFence;
                  continue;
                }
                if (inFence || /^\s*>/.test(line)) continue;
                const heading = line.match(/^\s*#{1,6}\s+(.+?)\s*$/);
                if (heading) {
                  inHistoricalSection = /^(?:change\s+)?history|historical|prior\s+(?:work|context|failures?)$/i.test(heading[1].trim());
                  if (inHistoricalSection) continue;
                }
                if (!inHistoricalSection) kept.push(line);
              }
              return kept.join('\n');
            }

            function extractIssueNumbers(value) {
              const current = stripQuotedHistory(value);
              const numbers = new Set();
              const patterns = [
                /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/gi,
                /^\s*\*\*Issue\*\*\s*:\s*#(\d+)\s*$/gim,
                /(^|[\s(])#(\d+)\b/g,
              ];
              for (const pattern of patterns) {
                for (const match of current.matchAll(pattern)) {
                  const source = match[1] && /^\d+$/.test(match[1]) ? match[1] : match[2] || match[1];
                  for (const number of String(source || '').matchAll(/#?(\d+)\b/g)) numbers.add(Number(number[1]));
                }
              }
              return numbers;
            }

            function extractSingularIssue(value) {
              const match = stripQuotedHistory(value).match(/^\s*\*\*Issue\*\*\s*:\s*#(\d+)\s*$/m);
              return match ? Number(match[1]) : null;
            }

            function directoryIssueNumber(directory) {
              const match = String(directory || '').match(/^specs\/(\d+)-/);
              return match ? Number(match[1]) : null;
            }

            function resolveSpecDirectories(value, paths) {
              const directories = new Set();
              for (const path of paths) {
                const match = path.match(/^specs\/(\d+)-[^/]+\/(?:spec|requirements|design|tasks)\.md$/)
                  || path.match(/^specs\/(\d+)-[^/]+\/(?:feature\.gherkin|verification-report\.md)$/);
                if (match) directories.add(path.slice(0, path.lastIndexOf('/')));
              }
              for (const match of stripQuotedHistory(value).matchAll(/\bspecs\/\d+-[a-z0-9-]+\b/gi)) {
                directories.add(normalizePath(match[0]));
              }
              return [...directories].sort().slice(0, MAX_SPEC_DIRECTORIES);
            }

            function classifyChangedPath(path) {
              if (/^(?:workflows|scripts|references|agents)\//.test(path)
                || /(^|\/)templates\//.test(path)
                || /^\.github\/workflows\//.test(path)) return 'relevant';
              if (/^specs\/\d+-[^/]+\//.test(path)) return 'spec';
              if (/^docs\/decisions\/.+\.md$/i.test(path)) return 'adr';
              if (/(^|\/)(?:verification-report|verification)\.md$/i.test(path)) return 'evidence';
              if (/^(?:README|CONTRIBUTING|CHANGELOG)\.md$/i.test(path)
                || /^docs\/.+\.md$/i.test(path)
                || /^steering\/.+\.md$/i.test(path)) return 'documentation';
              return 'relevant';
            }

            function extractVerificationSection(value) {
              const lines = stripQuotedHistory(value).split(/\r?\n/);
              const sections = [];
              let capturing = false;
              for (const line of lines) {
                const heading = line.match(/^\s*#{1,6}\s+(.+?)\s*$/);
                if (heading) {
                  capturing = /^(?:verification|test plan|validation)(?:\s+results?)?$/i.test(heading[1].trim());
                  continue;
                }
                if (capturing) sections.push(line);
                if (/^\s*(?:Verification|Test Plan|Validation)\s*:\s*\S/i.test(line)) sections.push(line);
              }
              return sections.join('\n').trim();
            }

            function pathMentioned(path, evidence) {
              const exact = new RegExp(`(^|[\\s\u0060'\"(])${escapeRegex(path)}(?=$|[\\s\u0060'\"),:;])`, 'm');
              if (exact.test(evidence)) return true;
              const parts = path.split('/');
              for (let index = parts.length - 1; index > 0; index -= 1) {
                const prefix = `${parts.slice(0, index).join('/')}/`;
                const directory = new RegExp(`(^|[\\s\u0060'\"(])${escapeRegex(prefix)}(?=$|[\\s\u0060'\"),:;])`, 'm');
                if (directory.test(evidence)) return true;
              }
              const behavior = new RegExp(`\\bBehavior\\s*(?:for|:|\\[|\\()\\s*${escapeRegex(path)}(?:\\]|\\))?\\s*[:—-]\\s*\\S`, 'i');
              return behavior.test(evidence);
            }

            function hasSpecificVerification(evidence, reportTexts, relevantPaths) {
              const normalizedEvidence = normalizePath(evidence);
              const commandOutcome = /(?:`[^`\n]+`|\b(?:command|run)\s*:\s*\S[^\n]*)[\s\S]{0,160}\b(?:pass(?:ed)?|fail(?:ed)?|succeed(?:ed)?|exit\s+(?:code\s+)?0|\d+\s+tests?\s+passed)\b/i.test(evidence);
              const acceptanceResult = /\bAC\d+\s*[:=-]\s*(?:pass(?:ed)?|fail(?:ed)?)\b/i.test(evidence);
              const pathResult = relevantPaths.some((path) => {
                const pathPattern = new RegExp(`${escapeRegex(path)}[\\s\\S]{0,160}\\b(?:pass(?:ed)?|fail(?:ed)?|verified|covered)\\b`, 'i');
                return pathPattern.test(normalizedEvidence);
              });
              const nonEmptyReport = reportTexts.some((text) => text.trim().length > 0);
              return commandOutcome || acceptanceResult || pathResult || nonEmptyReport;
            }

            function summarizePaths(paths) {
              const shown = paths.slice(0, MAX_DIAGNOSTIC_PATHS);
              const remaining = paths.length - shown.length;
              return `${shown.join(', ')}${remaining > 0 ? ` (+${remaining} more)` : ''}`;
            }

            function docsOnlyDeclaration(value) {
              const match = stripQuotedHistory(value).match(/\bSDLC-Exception\s*:\s*docs-only\s*(?:—|--?\s*|:)\s*(\S[^\n]*)/i);
              return match ? match[1].trim() : null;
            }

            function repositoryRewriteDeclaration(value) {
              const match = stripQuotedHistory(value).match(/\bSDLC-Exception\s*:\s*repository-rewrite\s*(?:—|--?\s*|:)\s*(\S[^\n]*)/i);
              return match ? match[1].trim() : null;
            }

            async function pathExists(path) {
              try {
                await github.rest.repos.getContent({ owner, repo, path, ref });
                return true;
              } catch (error) {
                if (error.status === 404) return false;
                throw error;
              }
            }

            async function readText(path) {
              try {
                const response = await github.rest.repos.getContent({ owner, repo, path, ref });
                if (Array.isArray(response.data) || response.data.type !== 'file') return '';
                return Buffer.from(response.data.content || '', response.data.encoding || 'base64').toString('utf8');
              } catch (error) {
                if (error.status === 404) return '';
                throw error;
              }
            }

            const prIssueNumbers = extractIssueNumbers(prText);
            const specDirectories = resolveSpecDirectories(prText, changedPaths);
            const specRecords = await Promise.all(specDirectories.map(async (directory) => {
              const artifacts = await Promise.all(SPEC_ARTIFACTS.map((artifact) => readText(`${directory}/${artifact}`)));
              const text = artifacts.join('\n');
              const shape = artifacts[0] ? 'one-file' : artifacts[1] && artifacts[4] ? 'feature' : 'unknown';
              return { directory, text, shape, tasksText: `${artifacts[0]}\n${artifacts[3]}`, issueNumbers: extractIssueNumbers(text) };
            }));
            const specText = specRecords.map((record) => record.text).join('\n');
            const mismatchedSpecs = specRecords.filter((record) => {
              const dirN = directoryIssueNumber(record.directory);
              if (dirN === null) return true;
              if (prIssueNumbers.has(dirN)) return false;
              return extractSingularIssue(record.text) !== dirN;
            });
            const correlatedIssueNumbers = new Set(specRecords.flatMap((record) => {
              const dirN = directoryIssueNumber(record.directory);
              return dirN !== null && (prIssueNumbers.has(dirN) || extractSingularIssue(record.text) === dirN) ? [dirN] : [];
            }));

            // The changelog fragment directory (#822): a fragment is documentation, never a path tasks must map.
            let fragmentsDir = 'changes';
            try {
              const manifest = JSON.parse(await readText('steering/manifest.json') || '{}');
              if (typeof manifest?.changelog?.fragments?.dir === 'string') fragmentsDir = normalizePath(manifest.changelog.fragments.dir);
            } catch { /* the default directory */ }
            const isFragment = (path) => path.startsWith(`${fragmentsDir}/`) && /^\d+\.md$/.test(path.slice(fragmentsDir.length + 1));
            const pathClasses = new Map(changedPaths.map((path) => [path, isFragment(path) ? 'documentation' : classifyChangedPath(path)]));
            const relevantPaths = changedPaths.filter((path) => pathClasses.get(path) === 'relevant');
            const verificationPaths = changedPaths
              .filter((path) => /(^|\/)(?:verification-report|verification)\.md$/i.test(path))
              .slice(0, MAX_VERIFICATION_REPORTS);
            const verificationReports = (await Promise.all(verificationPaths.map(readText))).map(stripQuotedHistory);
            const verificationEvidence = [extractVerificationSection(prText), ...verificationReports].filter(Boolean).join('\n');
            const taskEvidence = specRecords.map((record) => stripQuotedHistory(record.tasksText)).join('\n');
            const mappingEvidence = normalizePath(`${taskEvidence}\n${verificationEvidence}`);
            const unmatchedPaths = relevantPaths.filter((path) => !pathMentioned(path, mappingEvidence));

            const prTextWithoutHistory = stripQuotedHistory(prText);
            const docsMarkerPresent = /\bSDLC-Exception\s*:\s*docs-only\b/i.test(prTextWithoutHistory);
            const rewriteMarkerPresent = /\bSDLC-Exception\s*:\s*repository-rewrite\b/i.test(prTextWithoutHistory);
            const docsReason = docsOnlyDeclaration(prText);
            const rewriteReason = repositoryRewriteDeclaration(prText);
            const docsOnlyEligible = Boolean(docsReason)
              && changedPaths.length > 0
              && changedPaths.every((path) => pathClasses.get(path) === 'documentation');
            function writeSpecOnlyEligible() {
              const titleMatch = String(pr.title || '').trim().match(/^docs: approve spec for #(\d+)$/);
              if (!titleMatch) return false;
              const issueN = Number(titleMatch[1]);
              if (!prIssueNumbers.has(issueN)) return false;
              if (changedPaths.length === 0) return false;
              if (!changedPaths.every((path) => pathClasses.get(path) === 'spec')) return false;
              const directories = new Set();
              for (const changedPath of changedPaths) {
                const match = changedPath.match(/^(specs\/(\d+)-[^/]+)\//);
                if (!match || Number(match[2]) !== issueN) return false;
                directories.add(match[1]);
              }
              return directories.size === 1;
            }

            const specOnlyEligible = writeSpecOnlyEligible();
            const rewriteRequiredPaths = [
              'package.json',
              'VERSION',
              'README.md',
              'CONTRIBUTING.md',
              '.github/workflows/nmg-sdlc-contribution-gate.yml',
              'references/rewrite-contract.json',
              'references/rewrite-contract.md',
              'references/rewrite-verification.md',
            ];
            // Steering templates are pinned by the steering writer; a rewrite must
            // change at least one steering/ path (for example steering/snippets/).
            const rewriteSteeringChanged = changedPaths.some((path) => path.startsWith('steering/'));
            const rewriteEligible = Boolean(rewriteReason)
              && /^feat!:/i.test(String(pr.title || '').trim())
              && rewriteRequiredPaths.every((path) => changedPaths.includes(path))
              && rewriteSteeringChanged;
            if (docsMarkerPresent && rewriteMarkerPresent) {
              failures.push('Invalid SDLC exception: declare exactly one reduced-evidence mode.');
            } else if (docsMarkerPresent && !docsReason) {
              failures.push('Invalid docs-only exception: provide a non-empty rationale after `SDLC-Exception: docs-only —`.');
            } else if (docsReason && !docsOnlyEligible) {
              const invalidating = changedPaths.filter((path) => pathClasses.get(path) !== 'documentation');
              failures.push(`Invalid docs-only exception: only documentation paths are allowed; invalidating paths: ${summarizePaths(invalidating) || 'none'}.`);
            } else if (rewriteMarkerPresent && !rewriteReason) {
              failures.push('Invalid repository-rewrite exception: provide a non-empty rationale after `SDLC-Exception: repository-rewrite —`.');
            } else if (rewriteReason && !rewriteEligible) {
              const missing = [
                ...rewriteRequiredPaths.filter((path) => !changedPaths.includes(path)),
                ...(rewriteSteeringChanged ? [] : ['steering/**']),
              ];
              failures.push(`Invalid repository-rewrite exception: require a feat!: PR and all rewrite contract paths; missing paths: ${summarizePaths(missing) || 'none'}.`);
            }

            const reducedMode = docsOnlyEligible ? 'docs-only' : rewriteEligible ? 'repository-rewrite' : specOnlyEligible ? 'spec-only' : null;

            if (prIssueNumbers.size === 0 && !rewriteEligible) {
              failures.push('Missing issue evidence: add a current issue reference such as `Closes #123` or `**Issue**: #123`.');
            }

            if (!docsOnlyEligible && !rewriteEligible) {
              if (specDirectories.length === 0) {
                failures.push('Missing spec evidence: name or change the relevant `specs/{N}-{slug}` directory.');
              } else if (mismatchedSpecs.length > 0) {
                failures.push(`Issue/spec mismatch: PR issues ${[...prIssueNumbers].map((number) => `#${number}`).join(', ') || 'none'} do not match ${mismatchedSpecs.map((record) => record.directory).join(', ')}.`);
              }
            }

            const steeringFiles = [
              'steering/manifest.json',
              'steering/modules/product.mjs',
              'steering/modules/tech.mjs',
              'steering/modules/structure.mjs',
              'steering/modules/verification.mjs',
            ];
            const steeringPresence = await Promise.all(steeringFiles.map(pathExists));
            const missingSteering = steeringFiles.filter((_, index) => !steeringPresence[index]);
            const currentEvidence = stripQuotedHistory(`${prText}\n${specText}`);
            const steeringReferenced = /\bsteering\b|steering\/manifest\.json|steering\/(?:modules|snippets)\//i.test(currentEvidence)
              || changedPaths.some((path) => /^steering\/(?:manifest\.json|modules\/|snippets\/)/.test(path));
            if (missingSteering.length > 0) {
              failures.push(`Missing steering artifacts: expected ${missingSteering.join(', ')}.`);
            } else if (!steeringReferenced && reducedMode !== 'spec-only') {
              failures.push('Missing steering evidence: explain alignment with the registered managed steering runtime.');
            }

            if (reducedMode !== 'docs-only' && unmatchedPaths.length > 0) {
              failures.push(`Unmatched changed paths: ${summarizePaths(unmatchedPaths)}. Name each path, an explicit containing directory, or a path-specific behavior in tasks or verification evidence.`);
            }

            if (reducedMode !== 'docs-only' && reducedMode !== 'spec-only' && !hasSpecificVerification(verificationEvidence, verificationReports, relevantPaths)) {
              failures.push('Missing specific verification: provide a command with its outcome, a non-empty report, an AC result, or a changed-path-specific result.');
            }

            // Version and changelog stay off issue branches (#822): an issue adds one changelog fragment, and only a
            // release (`chore: release vX.Y.Z`) changes VERSION or CHANGELOG.md.
            const releasePr = /^chore: release v\d+\.\d+\.\d+$/.test(String(pr.title || '').trim());
            if (!releasePr) {
              const versionPaths = changedPaths.filter((path) => path === 'VERSION' || path === 'CHANGELOG.md');
              if (versionPaths.length && !rewriteEligible) failures.push(`Version artifacts change only at release: ${versionPaths.join(', ')}. Add a changelog fragment \`${fragmentsDir}/<N>.md\` instead.`);
              const fragment = changedPaths.some((path) => [...prIssueNumbers].some((number) => path === `${fragmentsDir}/${number}.md`));
              if (!reducedMode && relevantPaths.length > 0 && !fragment) failures.push(`Missing changelog fragment: add \`${fragmentsDir}/<N>.md\` for the issue this pull request closes.`);
            }
            for (const record of specRecords) core.info(`Spec ${record.directory}: ${record.shape} shape.`);

            if (!(await pathExists('CONTRIBUTING.md'))) {
              failures.push('Missing `CONTRIBUTING.md`: run /sdlc-onboard-project or /sdlc-upgrade-project so contributors can remediate this gate.');
            }

            if (failures.length > 0) {
              for (const failure of failures) core.error(`${failure} See CONTRIBUTING.md for the nmg-sdlc contribution checklist.`);
              core.setFailed(`nmg-sdlc contribution gate failed with ${failures.length} broken evidence edge(s).`);
            } else {
              core.info(`nmg-sdlc contribution evidence is consistent${reducedMode ? ` under the validated ${reducedMode} reduced-evidence contract` : ''}.`);
            }
```

## Evidence Graph

Evaluate evidence in this order:

1. Extract issue numbers only from current pull-request text. Ignore fenced examples, blockquotes, HTML comments, and explicitly historical sections. Plural `**Issues**` is not current evidence.
2. Resolve executable spec directories from changed `specs/{N}-{slug}` artifacts and explicit pull-request paths. Deduplicate, sort, and cap at five directories. Read the four required artifacts.
3. Require every selected directory's leading number to appear in PR issue numbers or in that directory's singular `**Issue**: #N`.
4. Classify each changed path. `specs/{N}-{slug}/` is spec evidence. Legacy `feature-*` / `bug-*` / `epic-*` paths are relevant only, so a leftover rename PR must name them in tasks.
5. Require every relevant path to appear as an exact normalized path, an explicit containing-directory prefix ending in `/`, or a structured `Behavior for <path>: <description>` entry in selected task or verification evidence. Basename-only and similarly named paths do not match.
6. Accept verification only from the current Verification, Test Plan, or Validation section plus at most ten committed verification artifacts. A command paired with an outcome, a non-empty report, an `ACN: passed|failed` result, or a changed-path-specific result is concrete; generic keywords are not.
7. Validate reduced-evidence predicates before applying them. Documentation-only work retains current issue linkage. A repository rewrite may waive only current issue/spec identity when a `feat!:` PR changes every required repository contract path, including the explicit rewrite contract; steering, relevant-path mapping, specific verification, and guide discoverability remain mandatory.

Path diagnostics show at most 20 paths and append the remaining count so large pull requests stay actionable without producing unbounded annotations.

## Validated Exceptions

| Mode | Predicate | Reduced checks | Invalidating paths |
|------|-----------|----------------|--------------------|
| Documentation-only | Current PR text contains `SDLC-Exception: docs-only — <non-empty reason>` and every changed path is project documentation | Spec correlation, relevant-path mapping, and specific verification are not required | Any source, workflow, script, skill, template, shared reference, spec, ADR, or other non-documentation path |
| Repository rewrite | Current PR text contains `SDLC-Exception: repository-rewrite — <non-empty reason>`; title starts `feat!:`; `package.json`, `VERSION`, public guides, a steering change (any `steering/**` path), the managed gate, and `references/rewrite-contract.{json,md}` and `references/rewrite-verification.md` change | Current issue/spec identity only | Missing rewrite contract path, non-breaking title, unmatched relevant path, missing steering, or missing specific verification |
| Spec-only write-spec | Title matches `^docs: approve spec for #(\d+)$`; that issue number appears in current PR text; every changed path is class `spec` under exactly one `specs/{N}-{slug}/` whose leading number is that issue | Steering alignment text and specific verification are not required | Any non-spec path; title mismatch; multiple spec directories; issue number mismatch |

There is no spike/ADR reduced-evidence mode. Leftover `spike` labels do not waive verification.

## Process

Classify the approved workflow path before writing:

| State | Detection | Action | Status |
|-------|-----------|--------|--------|
| Missing workflow | Approved path absent | Create `.github/workflows/` and write the template | `created` |
| Current managed workflow | Marker present and version equals current | Leave unchanged | `already present` |
| Outdated managed workflow | Marker present and numeric version lower than current | Replace only the managed workflow with the template | `updated` |
| Future managed workflow | Marker present and numeric version higher than current | Leave unchanged and record a gap | `skipped (newer managed version)` |
| Unmanaged path collision | Approved path exists without marker | Leave unchanged and record manual remediation | `skipped (unmanaged file at path)` |

Preserve every unrelated workflow under `.github/workflows/` byte-for-byte. Do not move, delete, sort, or reformat project-authored workflows.

## Lifecycle Behavior

- `onboard-project` applies the gate after steering exists because the workflow is a managed setup artifact.
- `upgrade-project` presents missing or outdated managed workflow findings in its normal non-destructive upgrade batch.
- Path collisions are reported as gaps and left for manual remediation.
- Record every created, updated, already-present, or skipped outcome in the final summary.

## Output

Return this stable result shape to the calling skill:

```text
Contribution Gate:
- Workflow: created | updated | already present | skipped (<reason>)
- Path: .github/workflows/nmg-sdlc-contribution-gate.yml
- Gaps: none | <comma-separated gaps>
```

Use these exact status words so summaries and tests can compare results consistently.

## Safety Rules

- Never overwrite an unmanaged file at `.github/workflows/nmg-sdlc-contribution-gate.yml`.
- Never modify unrelated workflows under `.github/workflows/`.
- Never create branch protection rules, repository settings, secrets, or required-check configuration.
- Never use `pull_request_target` in the default workflow.
- Never require repository secrets by default.
- Never execute untrusted pull-request or repository content as code.
- Never run stack-specific build, test, package, or install commands from the default contribution gate.
