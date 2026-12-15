#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { defaultRun, isCliEntry } from './lib/github-rest.mjs';
import {
  getChangedFiles,
  getStampPath,
  isDocsAndAssetsOnlyDiff,
  isEventStampFresh,
  isReviewStampValid,
  loadHooksConfig,
  matchesAnyPath,
  readStamp,
  resolveBaseRef,
} from './lib/hooks-core.mjs';

const BYPASS_RE = /(?:^|[;\n|&\s])(?:export\s+|env\s+(?:[^\n;|&]*\s+)?)?NMG_SDLC_BYPASS\s*=/;
const LEADING_ENV_OR_WRAPPER_RE =
  /^(?:(?:env(?:\s+(?:-i|-u\s+\S+))*|command(?:\s+-[pvV]+)*|exec|time|nohup)\b|[A-Za-z_][A-Za-z0-9_]*=[^\s]*)\s+/;

export function splitShellSegments(command) {
  const segments = [];
  let raw = '';
  let unquoted = '';
  let quote = null;

  const pushSegment = () => {
    if (raw.trim() || unquoted.trim()) {
      segments.push({ raw, unquoted });
    }
    raw = '';
    unquoted = '';
  };

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      raw += ch;
      if (ch === '\\' && quote === '"' && i + 1 < command.length) {
        raw += command[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        unquoted += quote;
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      raw += ch;
      unquoted += ch;
      continue;
    }

    const two = command.slice(i, i + 2);
    if (two === '&&' || two === '||') {
      pushSegment();
      i += 1;
      continue;
    }
    if (ch === ';' || ch === '\n' || ch === '|') {
      pushSegment();
      continue;
    }

    raw += ch;
    unquoted += ch;
  }

  pushSegment();
  return segments;
}

export function stripQuotedStrings(command) {
  return splitShellSegments(command)
    .map((s) => s.unquoted)
    .join('; ');
}

function stripSegmentPrefixes(segment) {
  let current = String(segment ?? '').trim();
  while (LEADING_ENV_OR_WRAPPER_RE.test(current)) {
    current = current.replace(LEADING_ENV_OR_WRAPPER_RE, '').trim();
  }
  return current;
}

function hasCommandNamed(segments, binaryName) {
  const re = new RegExp(`^${binaryName}(?:\\s|$)`);
  return segments.some(({ unquoted }) => re.test(stripSegmentPrefixes(unquoted)));
}

export function detectHarness(payload) {
  if (payload && typeof payload === 'object') {
    if ('toolCall' in payload || 'hookEventName' in payload) return 'antigravity';
    if ('tool_input' in payload || 'hook_event_name' in payload) return 'claude';
  }
  return 'antigravity';
}

export function extractCommand(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (payload.toolCall?.args) {
    return String(payload.toolCall.args.CommandLine ?? payload.toolCall.args.command ?? '');
  }
  if (payload.tool_input) {
    return String(payload.tool_input.command ?? '');
  }
  return '';
}

export function formatGuardResponse(harness, decision, reason = '') {
  if (harness === 'claude') {
    if (decision === 'allow') return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
  }
  if (decision === 'allow') {
    return { decision: 'allow' };
  }
  return { decision: 'deny', reason };
}

function unquote(token) {
  const s = String(token ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function extractTargetDirectory(command, defaultCwd) {
  const gitCMatch = /\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/.exec(command);
  if (gitCMatch) {
    const candidate = unquote(gitCMatch[1]);
    return path.isAbsolute(candidate) ? candidate : path.resolve(defaultCwd, candidate);
  }
  const cdMatch = /^\s*cd\s+("[^"]+"|'[^']+'|[^;&\n]+?)\s*(?:&&|;)/.exec(command);
  if (cdMatch) {
    const candidate = unquote(cdMatch[1]);
    return path.isAbsolute(candidate) ? candidate : path.resolve(defaultCwd, candidate);
  }
  return defaultCwd;
}

function resolveRepoRoot(targetDir, run) {
  const res = run('git', ['rev-parse', '--show-toplevel'], { cwd: targetDir });
  if (res?.status === 0) {
    const top = String(res.stdout ?? '').trim();
    if (top) return path.resolve(top);
  }
  return path.resolve(targetDir);
}

function isSdlcRepo(repoRoot) {
  if (existsSync(path.join(repoRoot, '.agents', 'sdlc-hooks.json'))) return true;
  if (existsSync(path.join(repoRoot, '.githooks', 'pre-push'))) return true;
  const hasAgents = existsSync(path.join(repoRoot, 'AGENTS.md'));
  const hasReviewOrVersion =
    existsSync(path.join(repoRoot, 'REVIEW.md')) || existsSync(path.join(repoRoot, 'VERSION'));
  return hasAgents && hasReviewOrVersion;
}

function hasRepoHooks(repoRoot) {
  return (
    existsSync(path.join(repoRoot, '.agents', 'sdlc-hooks.json')) ||
    existsSync(path.join(repoRoot, '.githooks', 'pre-push'))
  );
}

function isGitCommitOrPushWithBypassFlag(segments) {
  for (const { unquoted } of segments) {
    const seg = stripSegmentPrefixes(unquoted);
    if (!/^git(?:\s|$)/.test(seg)) continue;
    const isCommit = /\bcommit\b/.test(seg);
    const isPush = /\bpush\b/.test(seg);
    if (!isCommit && !isPush) continue;
    if (/(?:^|\s)--no-verify(?:\s|$)/.test(seg)) return true;
    if (/(?:^|\s)-c\s+core\.hooksPath\s*=/i.test(seg)) return true;
    if (isCommit && /(?:^|\s)-[A-Za-z]*n[A-Za-z]*(?:\s|$)/.test(seg)) return true;
    if (isPush && /(?:^|\s)-n(?:\s|$)/.test(seg)) return true;
  }
  return false;
}

function isSegmentDraftPrCreate(rawSeg, unquotedSeg, targetDir, defaultCwd) {
  const seg = stripSegmentPrefixes(unquotedSeg);
  if (/^gh\s+pr\s+create\b/.test(seg)) {
    return /(?:^|\s)(?:--draft|-d)(?:\s|$)/.test(seg);
  }
  if (/(?:^|\s)(?:-f|-F|--raw-field|--field)\s*=?\s*["']?draft=true["']?(?:\s|$)/i.test(rawSeg)) {
    return true;
  }
  const inputMatch = /--input\s*=?\s*("[^"]+"|'[^']+'|\S+)/.exec(rawSeg);
  if (inputMatch) {
    const rawPath = unquote(inputMatch[1]);
    const candidates = path.isAbsolute(rawPath)
      ? [rawPath]
      : [path.resolve(targetDir, rawPath), path.resolve(defaultCwd, rawPath)];
    for (const resolved of candidates) {
      if (!existsSync(resolved)) continue;
      try {
        const body = JSON.parse(readFileSync(resolved, 'utf8'));
        if (body?.draft === true) return true;
      } catch {
        // Ignore unparseable payload files
      }
    }
  }
  return false;
}

function classifyGhPrActions(segments, targetDir, defaultCwd) {
  let hasMerge = false;
  let hasReadyCreate = false;
  let hasDraftCreate = false;

  for (const { raw: rawSeg, unquoted: unquotedSeg } of segments) {
    const seg = stripSegmentPrefixes(unquotedSeg);
    if (!/^gh(?:\s|$)/.test(seg)) continue;

    if (/^gh\s+pr\s+merge\b/.test(seg) || (/^gh\s+api\b/.test(seg) && /\/pulls\/\d+\/merge\b/.test(seg))) {
      hasMerge = true;
      continue;
    }

    const isRestCreate =
      /^gh\s+api\b/.test(seg) &&
      /\/pulls(?:\s|['"]|$)/.test(seg) &&
      (/(?:--method|-X)\s*=?\s*POST\b/i.test(seg) ||
        /(?:^|\s)(?:-f|-F|--raw-field|--field|--input)(?:\s|=)/.test(seg));

    if (/^gh\s+pr\s+create\b/.test(seg) || isRestCreate) {
      if (isSegmentDraftPrCreate(rawSeg, seg, targetDir, defaultCwd)) {
        hasDraftCreate = true;
      } else {
        hasReadyCreate = true;
      }
    }
  }

  return { hasMerge, hasReadyCreate, hasDraftCreate };
}

function hasExplicitPathHookMatch(hooksConfig, eventNames, changedFiles) {
  if (!hooksConfig?.hooks) return false;
  for (const ev of eventNames) {
    for (const hook of hooksConfig.hooks[ev] ?? []) {
      if (hook.paths?.length > 0 && matchesAnyPath(changedFiles, hook.paths)) {
        return true;
      }
    }
  }
  return false;
}

function hasApplicableBlockingHooks(hooksConfig, eventName, changedFiles, docsOnly) {
  const entries = hooksConfig?.hooks?.[eventName] ?? [];
  return entries.some((hook) => {
    if (hook.type !== 'command' || hook.onFail === 'warn') return false;
    if (hook.paths?.length > 0) return matchesAnyPath(changedFiles, hook.paths);
    return !docsOnly;
  });
}

function checkVersionBumped(repoRoot, run) {
  const versionPath = path.join(repoRoot, 'VERSION');
  if (!existsSync(versionPath)) return { ok: true };
  const currentVersion = readFileSync(versionPath, 'utf8').trim();
  const baseRef = resolveBaseRef(repoRoot, run);
  if (!baseRef) return { ok: true };
  const baseRes = run('git', ['show', `${baseRef}:VERSION`], { cwd: repoRoot });
  if (baseRes?.status !== 0) return { ok: true };
  const baseVersion = String(baseRes.stdout ?? '').trim();
  if (baseVersion && currentVersion === baseVersion) {
    return {
      ok: false,
      reason: `Root VERSION is still ${currentVersion} (unchanged from ${baseRef}). Run bump-version.mjs before merging.`,
    };
  }
  return { ok: true };
}

export function evaluatePreToolUse(payload, { run = defaultRun } = {}) {
  const command = extractCommand(payload).trim();
  if (!command) return { decision: 'allow' };

  const defaultCwd = path.resolve(
    payload?.cwd || payload?.workspacePaths?.[0] || process.cwd(),
  );
  const targetDir = extractTargetDirectory(command, defaultCwd);

  const segments = splitShellSegments(command);
  const hasBypass = segments.some(({ unquoted }) => BYPASS_RE.test(unquoted));
  const maybeGit = hasCommandNamed(segments, 'git');
  const maybeGh = hasCommandNamed(segments, 'gh');
  const prActions = maybeGh
    ? classifyGhPrActions(segments, targetDir, defaultCwd)
    : { hasMerge: false, hasReadyCreate: false, hasDraftCreate: false };

  if (!hasBypass && !maybeGit && !prActions.hasMerge && !prActions.hasReadyCreate) {
    return { decision: 'allow' };
  }

  const repoRoot = resolveRepoRoot(targetDir, run);

  if (!isSdlcRepo(repoRoot)) {
    return { decision: 'allow' };
  }

  if (hasBypass) {
    return {
      decision: 'deny',
      reason:
        'Blocked agent command setting NMG_SDLC_BYPASS. Only a human operator may bypass hooks interactively.',
    };
  }

  if (maybeGit && hasRepoHooks(repoRoot) && isGitCommitOrPushWithBypassFlag(segments)) {
    return {
      decision: 'deny',
      reason:
        'Blocked git --no-verify / -n / hooksPath override in a repository with nmg-sdlc hooks (.agents/sdlc-hooks.json or .githooks/pre-push).',
    };
  }

  if (!prActions.hasMerge && !prActions.hasReadyCreate) {
    return { decision: 'allow' };
  }

  let hooksConfig = null;
  try {
    hooksConfig = loadHooksConfig(repoRoot);
  } catch (error) {
    return {
      decision: 'deny',
      reason: `Invalid .agents/sdlc-hooks.json: ${error.message}`,
    };
  }

  const baseRef = resolveBaseRef(repoRoot, run);
  const changedFiles = getChangedFiles(repoRoot, run, baseRef);
  const docsOnly = isDocsAndAssetsOnlyDiff(changedFiles);
  const stampPath = getStampPath(repoRoot, run);
  const stamp = readStamp(stampPath);

  if (prActions.hasReadyCreate) {
    const hasPathHook = hasExplicitPathHookMatch(hooksConfig, ['before:pr', 'pre-push'], changedFiles);
    if (!docsOnly || hasPathHook) {
      const createEvents = ['before:pr', 'pre-push'];
      const freshByEvent = new Map(
        createEvents
          .map((ev) => [ev, stamp.events?.[ev]])
          .filter(([, entry]) => entry && isEventStampFresh(repoRoot, entry, { stamp, run })),
      );

      const failedEntry = [...freshByEvent.entries()].find(([, entry]) => entry.status === 'failed');
      if (failedEntry) {
        return {
          decision: 'deny',
          reason: `Cannot create ready-for-review PR: "${failedEntry[0]}" hook failed at HEAD. Fix failures and re-run run-hooks.mjs --hook ${failedEntry[0]} (or open a Draft PR).`,
        };
      }

      for (const requiredEv of createEvents) {
        if (!hasApplicableBlockingHooks(hooksConfig, requiredEv, changedFiles, docsOnly)) continue;
        const entry = freshByEvent.get(requiredEv);
        if (!entry || (entry.status !== 'passed' && entry.status !== 'unrunnable')) {
          return {
            decision: 'deny',
            reason: `Cannot create ready-for-review PR: missing or stale "${requiredEv}" hook stamp for HEAD. Run run-hooks.mjs --hook ${requiredEv} (or open a Draft PR).`,
          };
        }
      }

      const anyOk = [...freshByEvent.values()].some(
        (entry) => entry.status === 'passed' || entry.status === 'unrunnable',
      );
      if (!anyOk) {
        return {
          decision: 'deny',
          reason:
            'Cannot create ready-for-review PR: missing or stale hook stamp for HEAD. Run run-hooks.mjs --hook before:pr (or open a Draft PR).',
        };
      }
    }
    if (!prActions.hasMerge) {
      return { decision: 'allow' };
    }
  }

  // pr_merge
  const hasMergePathHook = hasExplicitPathHookMatch(
    hooksConfig,
    ['before:merge', 'before:pr', 'pre-push'],
    changedFiles,
  );
  if (!docsOnly || hasMergePathHook) {
    const mergeEvents = ['before:merge', 'before:pr', 'pre-push'];
    const freshByEvent = new Map(
      mergeEvents
        .map((ev) => [ev, stamp.events?.[ev]])
        .filter(([, entry]) => entry && isEventStampFresh(repoRoot, entry, { stamp, run })),
    );

    const failedEntry = [...freshByEvent.entries()].find(([, entry]) => entry.status === 'failed');
    if (failedEntry) {
      return {
        decision: 'deny',
        reason: `Cannot merge PR: "${failedEntry[0]}" hook failed at current HEAD. Fix failures and re-run run-hooks.mjs --hook ${failedEntry[0]}.`,
      };
    }

    const unrunnableEntry = [...freshByEvent.entries()].find(([, entry]) => entry.status === 'unrunnable');
    if (unrunnableEntry) {
      const [evName, entry] = unrunnableEntry;
      return {
        decision: 'deny',
        reason: `Cannot merge PR: platform-mismatched hooks (${(entry.unrunnableHooks ?? []).join(', ') || evName}) are unrunnable on this host. Verify on a supported OS before merging.`,
      };
    }

    for (const requiredEv of mergeEvents) {
      if (!hasApplicableBlockingHooks(hooksConfig, requiredEv, changedFiles, docsOnly)) continue;
      const entry = freshByEvent.get(requiredEv);
      if (!entry || entry.status !== 'passed') {
        return {
          decision: 'deny',
          reason: `Cannot merge PR: missing or stale "${requiredEv}" hook stamp for current HEAD. Run run-hooks.mjs --hook ${requiredEv} first.`,
        };
      }
    }

    const anyPassed = [...freshByEvent.values()].some((entry) => entry.status === 'passed');
    if (!anyPassed) {
      return {
        decision: 'deny',
        reason:
          'Cannot merge PR: missing, stale, or failed blocking hook stamp for current HEAD. Run run-hooks.mjs --hook before:pr (or before:merge) first.',
      };
    }
  }

  if (!docsOnly) {
    const versionCheck = checkVersionBumped(repoRoot, run);
    if (!versionCheck.ok) {
      return { decision: 'deny', reason: versionCheck.reason };
    }

    const reviewValidity = isReviewStampValid(repoRoot, stamp, { run });
    if (!reviewValidity.valid) {
      return {
        decision: 'deny',
        reason: `Cannot merge PR: HEAD-bound fresh-context review stamp is missing or stale (${reviewValidity.reason}). Run fresh-context review and record PASS via run-hooks.mjs --record-review --verdict PASS.`,
      };
    }
  }

  return { decision: 'allow' };
}

export function runCli(
  rawStdin,
  { run = defaultRun, stdout = process.stdout } = {},
) {
  let payload = null;
  const trimmed = String(rawStdin ?? '').trim();
  if (!trimmed) {
    stdout.write(`${JSON.stringify({ decision: 'allow' })}\n`);
    return 0;
  }

  try {
    payload = JSON.parse(trimmed);
  } catch {
    stdout.write(`${JSON.stringify({ decision: 'allow' })}\n`);
    return 0;
  }

  const harness = detectHarness(payload);
  const verdict = evaluatePreToolUse(payload, { run });
  const response = formatGuardResponse(harness, verdict.decision, verdict.reason);
  stdout.write(`${JSON.stringify(response)}\n`);
  return 0;
}

if (isCliEntry(import.meta.url)) {
  const chunks = [];
  process.stdin.on('data', (chunk) => chunks.push(chunk));
  process.stdin.on('end', () => {
    process.exitCode = runCli(Buffer.concat(chunks).toString('utf8'));
  });
}
