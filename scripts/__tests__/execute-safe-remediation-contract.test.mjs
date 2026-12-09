import { describe, expect, it } from '@jest/globals';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderInteractiveWorkflow } from '../../src/sdlc-commands.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflow = renderInteractiveWorkflow('sdlc-execute', repoRoot, '');
const lines = workflow.split('\n');

function section(heading) {
  const start = lines.indexOf(`### ${heading}`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const next = rest.findIndex((line) => line.startsWith('## ') || line.startsWith('### '));
  return rest.slice(0, next < 0 ? undefined : next).join('\n');
}

const intro = workflow.slice(0, workflow.indexOf('## Preflight'));
const safeActions = section('Safe actions');
const hungWorker = section('Hung worker processes');
const gates = section('Gates stay with the controller');
const haltRow = lines.find((line) => line.startsWith('| `halt --text'));
const anythingElseRow = lines.find((line) => line.startsWith('| Anything else |'));

describe('rendered /sdlc-execute safe remediation contract (SCN001–SCN005)', () => {
  it('SCN001: authorizes any safe, reversible action that moves delivery at every stage without asking', () => {
    expect(safeActions).toContain('start, implement, verify, deliver');
    expect(safeActions).toContain('after a non-report controller exit');
    expect(safeActions).toContain('safe, reversible, and moves the issue toward delivery of its spec');
    expect(safeActions).toContain('without asking the person');
    expect(safeActions).toContain('Do not wait for the action to appear on the list below');
    expect(safeActions).toContain('changes no tracked repository file, loses no work or data that cannot be regenerated, and touches no shared or production system');
    expect(safeActions).toContain('`prompt` the worker');
    expect(safeActions).toContain('`redispatch` the same stage with guidance that names the fix');
    expect(safeActions).toContain('rerun `supervise` when the controller already exited');
    expect(workflow).not.toContain('### Environmental verify failures');
  });

  it('SCN002: states the examples are not exhaustive and names every example', () => {
    expect(safeActions).toContain('These examples illustrate that rule. They are not an exhaustive list:');
    const examples = safeActions.split('\n').filter((line) => line.startsWith('- '));
    expect(examples).toHaveLength(9);
    for (const example of [
      "the local container or Kubernetes runtime that the project's steering names",
      'boot an iOS simulator or Android emulator',
      'restart a stopped host service or port forward',
      'stop a hung test or build process the run itself started',
      '`.nmg-sdlc/` to `.git/info/exclude`',
      'wait for a transient network or GitHub failure to clear, then rerun `supervise`',
      'wait for still-running required PR checks to finish, then `redispatch` deliver',
      'run every `supervise`, `decide`, and `wait` command from the project root',
      'free regenerable caches when the disk is full',
    ]) {
      expect(safeActions).toContain(example);
    }
  });

  it('SCN003: limits halt to the four cases the person must handle', () => {
    expect(haltRow).toBeDefined();
    expect(haltRow).toContain('a login or credential the person must enter interactively');
    expect(haltRow).toContain('a product decision that the spec, the issue and the repository cannot settle');
    expect(haltRow).toContain('an action that spends money, is destructive, irreversible, or touches shared or production systems');
    expect(haltRow).toContain('A spec that turns out wrong, work that takes longer than expected, and a red gate are not reasons to halt');
    expect(haltRow).toContain('a blocker still present after a remediation based on a different hypothesis');
    expect(workflow).not.toContain('No worker can fix it');
  });

  it('SCN004: keeps the prohibitions and the full-green gate in force during remediation', () => {
    expect(intro).toContain('Never edit product code, specs, or any other tracked repository file');
    expect(intro).toContain('open PRs, commit, or push');
    expect(intro).toContain('bypass branch protection or required checks');
    expect(safeActions).toContain('never edit product code, specs, or other tracked repository files');
    expect(safeActions).toContain('never commit, push, or open PRs');
    expect(safeActions).toContain('never bypass branch protection or required checks');
    expect(safeActions).toContain('held to the same full registered gate at the exact source head');
    // Herdr pane and server commands left with the Herdr transport; the rendered workflow names none of them.
    expect(workflow.toLowerCase()).not.toContain('herdr');
    expect(gates).toContain('full-green registered gate at the exact source head');
  });

  it('SCN005: diagnoses a hung worker process instead of choosing continue again', () => {
    expect(hungWorker).toContain('`activity_unchanged`');
    expect(hungWorker).toContain('`activity` object shows no recent tool calls or transcript text');
    expect(hungWorker).toContain('about 0% CPU for several minutes');
    expect(hungWorker).toContain("Check that process's activity");
    expect(hungWorker).toContain('stop the hung process');
    expect(hungWorker).toContain('`prompt` the worker');
    expect(hungWorker).toContain('Do not answer `continue` again');
  });

  it('reruns supervise from the project root after a transient or remediable controller exit', () => {
    expect(anythingElseRow).toBeDefined();
    expect(anythingElseRow).toContain('`pr_evidence_unavailable`');
    expect(anythingElseRow).toContain('`execute_session_unknown`');
    expect(anythingElseRow).toContain('apply the safe remediation under **Safe actions**');
    expect(anythingElseRow).toContain('rerun `supervise` from the project root');
    expect(anythingElseRow).toContain('Otherwise stop with its exit code');
  });
});

describe('rendered /sdlc-execute long-running and spec-defect contract (#648)', () => {
  const longRunning = section('Long-running stages');
  const specWrong = section('A finding that the spec is wrong');
  const row = (decision) => lines.find((line) => line.startsWith(`| \`${decision}`));

  it('@SCN003: decides a long_running report by naming the operation, continues needed work, and halts only for shared systems or money', () => {
    expect(longRunning).toContain('`long_running`');
    expect(longRunning).toContain('`longRunning: { elapsedSeconds, thresholdSeconds }`');
    expect(longRunning).toContain('name the one operation that is taking the time');
    expect(longRunning).toContain("`continue` when the operation is needed to make the change work properly and it is progressing, whether or not the spec's tasks name it");
    expect(longRunning).toContain('when the change does not need it, or when it is not progressing');
    expect(longRunning).toContain('only when the operation builds for or publishes to a shared or production system, or spends money');
    expect(longRunning).toContain('doubles the wait before the next one, up to 30 minutes');
    expect(longRunning).toContain('`activity_unchanged`, `waiting_marker_stale` and `long_running` reports are never delayed');
  });

  it('@SCN004: sends a finding that the approved spec is wrong to the repair with the finding, and halts only for shared systems, money, data loss or credentials', () => {
    expect(specWrong).toContain('a statement in the approved spec is false');
    expect(specWrong).toContain('a remedy the spec does not declare');
    expect(specWrong).toContain('so do not stop to ask');
    expect(specWrong).toContain('`accept` the failed review, so the branch goes to the implement repair');
    expect(specWrong).toContain("`prompt` it with the finding, the statement that is false, and the fix the review asked for");
    expect(specWrong).toContain('`halt --text` with the finding and what each option would cost only when the remedy builds for or publishes to a shared or production system, spends money, deletes data that cannot be regenerated, or needs a credential the person must enter');
  });

  it('triages a red gate: environment failures and one flaky failure rerun at the same head, real defects go to repair', () => {
    const redGate = section('A red gate');
    expect(redGate).toContain('1. Clear the cause under **Safe actions**.');
    expect(redGate).toContain('2. Prove it is gone before you rerun');
    expect(redGate).toContain('If you cannot clear it, or the check still fails, `accept`');
    expect(redGate).toContain('`redispatch --text "environment rerun: <what failed>; fixed: <what you did>; proof: <the check and its output>"`');
    expect(redGate).toContain('That reruns verify at the same head with the same full registered gate');
    expect(redGate).toContain('4. Rerun at most once for each cause.');
    expect(redGate).toContain('Never `halt` for a red gate.');
    expect(redGate).toContain('A timeout counts only when you measured the host\'s load for the time it failed');
    expect(redGate).toContain('Anything that is fixed by changing a tracked file is code, not the environment');
    expect(redGate).not.toContain('cold cache or router');
    expect(redGate).toContain('`redispatch` once to rerun the gate at the same head. When it fails again, `accept`');
    expect(redGate).toContain('**The code or the tests, in this change or in code it did not touch:** `accept`');
    expect(redGate).toContain('When you cannot tell which, `accept`');
  });

  it('answers a message from the person during a run without stopping it', () => {
    const writes = section('When the person writes during a run');
    expect(writes).toContain('is not a stop');
    expect(writes).toContain('run it again as printed');
    expect(writes).toContain('`halt` only when the person asks you to stop the run');
  });

  it('@SCN005: says redispatch reruns verify on a failed verify report and accept routes to the repair', () => {
    expect(row('redispatch')).toContain('On a failed verify report this runs verify again at the same head');
    expect(row('redispatch')).toContain('`accept` is what sends the branch to the implement repair');
    expect(row('continue')).toContain('see **Long-running stages**');
  });

  it('@SCN006: tells a stage worker to start a long command only when the change needs it', async () => {
    const { workerPrompt } = await import('../sdlc-execute.mjs');
    for (const step of ['implement', 'verify']) {
      expect(workerPrompt({ step, issue: 42 })).toContain(
        'Before you start a single command you expect to run longer than 30 minutes, make sure the change needs it to work properly');
      expect(workerPrompt({ step, issue: 42 })).toContain(
        'Never start one that builds for or publishes to a shared or production system, or spends money, unless the spec\'s tasks name it');
    }
  });
});

describe('rendered /sdlc-execute overdue-wait contract (#655)', () => {
  const overdue = section('Overdue waits');
  const longRunning = section('Long-running stages');

  it('@SCN006: bounds a declared wait and refuses a reflex continue on an overdue one', () => {
    expect(longRunning).toContain('The doubling applies only while the marker is inside its expected duration');
    expect(overdue).toContain('`expected-minutes: N`');
    expect(overdue).toContain('`command`, `ageSeconds`, `expectedSeconds` (null when the marker declares none) and `overdueSeconds`');
    expect(overdue).toContain('A marker with no expected duration is bounded by the check-in interval');
    expect(overdue).toContain('`wait_overdue`');
    expect(overdue).toContain('`waiting.workerPrompted`');
    expect(overdue).toContain('It is not evidence that the awaited command is progressing');
    expect(overdue).toContain('Do not answer `continue` unless you have evidence of progress since the last report');
    expect(overdue).toContain('Check which process holds any lock the command waits on and whether that process is alive');
    expect(overdue).not.toMatch(/CPU/);
    expect(lines.find((line) => line.startsWith('| `continue`'))).toContain('inside its expected duration');
  });
});
