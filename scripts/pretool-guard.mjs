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
const GIT_CMD_RE = /(?:^|[;\n|&]\s*)git(?:\s|$)/;
const GH_CMD_RE = /(?:^|[;\n|&]\s*)gh(?:\s|$)/;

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

function isGitCommitOrPushWithBypassFlag(command) {
  const segments = command.split(/(?:&&|\|\||;|\n|\|)/);
  for (const seg of segments) {
    if (!/\bgit\b/.test(seg)) continue;
    const isCommit = /\bcommit\b/.test(seg);
    const isPush = /\bpush\b/.test(seg);
    if (!isCommit && !isPush) continue;
    if (/(?:^|\s)--no-verify(?:\s|$)/.test(seg)) return true;
    if (/(?:^|\s)-c\s+core\.hooksPath\s*=/.test(seg)) return true;
    if (isCommit && /(?:^|\s)-[A-Za-z]*n[A-Za-z]*(?:\s|$)/.test(seg)) return true;
    if (isPush && /(?:^|\s)-n(?:\s|$)/.test(seg)) return true;
  }
  return false;
}

function classifyGhPrAction(command) {
  if (/\bgh\s+pr\s+create\b/.test(command)) return 'pr_create';
  if (/\bgh\s+pr\s+merge\b/.test(command)) return 'pr_merge';
  if (/\bgh\s+api\b/.test(command)) {
    if (/\/pulls\/\d+\/merge\b/.test(command)) return 'pr_merge';
    const isPullsCollection = /\/pulls(?:\s|['"]|$)/.test(command);
    const isWriteMethod =
      /(?:--method|-X)\s*=?\s*POST\b/i.test(command) ||
      /(?:^|\s)(?:-f|-F|--raw-field|--field|--input)(?:\s|=)/.test(command);
    if (isPullsCollection && isWriteMethod) return 'pr_create';
  }
  return null;
}

function isDraftPrCreateCommand(command, targetDir, defaultCwd) {
  if (/\bgh\s+pr\s+create\b/.test(command)) {
    return /(?:^|\s)(?:--draft|-d)(?:\s|$)/.test(command);
  }
  if (/(?:^|\s)(?:-f|-F|--raw-field|--field)\s*=?\s*draft=true(?:\s|$)/i.test(command)) {
    return true;
  }
  const inputMatch = /--input\s*=?\s*("[^"]+"|'[^']+'|\S+)/.exec(command);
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

  const hasBypass = BYPASS_RE.test(command);
  const maybeGit = GIT_CMD_RE.test(command);
  const maybeGh = GH_CMD_RE.test(command);
  const prAction = maybeGh ? classifyGhPrAction(command) : null;

  if (!hasBypass && !maybeGit && !prAction) {
    return { decision: 'allow' };
  }

  const defaultCwd = path.resolve(
    payload?.cwd || payload?.workspacePaths?.[0] || process.cwd(),
  );
  const targetDir = extractTargetDirectory(command, defaultCwd);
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

  if (maybeGit && hasRepoHooks(repoRoot) && isGitCommitOrPushWithBypassFlag(command)) {
    return {
      decision: 'deny',
      reason:
        'Blocked git --no-verify / -n / hooksPath override in a repository with nmg-sdlc hooks (.agents/sdlc-hooks.json or .githooks/pre-push).',
    };
  }

  if (!prAction) {
    return { decision: 'allow' };
  }

  if (prAction === 'pr_create' && isDraftPrCreateCommand(command, targetDir, defaultCwd)) {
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

  if (prAction === 'pr_create') {
    const hasPathHook = hasExplicitPathHookMatch(hooksConfig, ['before:pr', 'pre-push'], changedFiles);
    if (docsOnly && !hasPathHook) {
      return { decision: 'allow' };
    }

    const candidates = ['before:pr', 'pre-push']
      .map((ev) => ({ ev, entry: stamp.events?.[ev] }))
      .filter((item) => item.entry && isEventStampFresh(repoRoot, item.entry, { stamp, run }));

    const runnableOrUnrunnableOk = candidates.some(
      (item) => item.entry.status === 'passed' || item.entry.status === 'unrunnable',
    );
    if (!runnableOrUnrunnableOk) {
      const failedEntry = candidates.find((item) => item.entry.status === 'failed');
      return {
        decision: 'deny',
        reason: failedEntry
          ? `Cannot create ready-for-review PR: "${failedEntry.ev}" hook failed at HEAD. Fix failures and re-run run-hooks.mjs --hook before:pr (or open a Draft PR).`
          : 'Cannot create ready-for-review PR: missing or stale hook stamp for HEAD. Run run-hooks.mjs --hook before:pr (or open a Draft PR).',
      };
    }
    return { decision: 'allow' };
  }

  // pr_merge
  const hasMergePathHook = hasExplicitPathHookMatch(
    hooksConfig,
    ['before:merge', 'before:pr', 'pre-push'],
    changedFiles,
  );
  if (!docsOnly || hasMergePathHook) {
    const mergeCandidates = ['before:merge', 'before:pr', 'pre-push']
      .map((ev) => ({ ev, entry: stamp.events?.[ev] }))
      .filter((item) => item.entry && isEventStampFresh(repoRoot, item.entry, { stamp, run }));

    const passed = mergeCandidates.some((item) => item.entry.status === 'passed');
    if (!passed) {
      const unrunnable = mergeCandidates.find((item) => item.entry.status === 'unrunnable');
      if (unrunnable) {
        return {
          decision: 'deny',
          reason: `Cannot merge PR: platform-mismatched hooks (${(unrunnable.entry.unrunnableHooks ?? []).join(', ') || unrunnable.ev}) are unrunnable on this host. Verify on a supported OS before merging.`,
        };
      }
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
