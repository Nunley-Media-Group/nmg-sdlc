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
      'Rancher Desktop via `rdctl`',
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
    expect(haltRow).toContain('a product or spec decision');
    expect(haltRow).toContain('an action that is destructive, irreversible, or touches shared or production systems');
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

  it('@SCN003: decides a long_running report by naming the operation, and halts when the spec does not require it', () => {
    expect(longRunning).toContain('`long_running`');
    expect(longRunning).toContain('`longRunning: { elapsedSeconds, thresholdSeconds }`');
    expect(longRunning).toContain('name the one operation that is taking the time');
    expect(longRunning).toContain("`continue` when the spec's tasks require that operation and it is progressing");
    expect(longRunning).toContain('when the approved spec does not require the operation, when it will take hours more, or when it builds for or publishes to a shared or production system');
    expect(longRunning).toContain('doubles the wait before the next one, up to 30 minutes');
    expect(longRunning).toContain('`activity_unchanged`, `waiting_marker_stale` and `long_running` reports are never delayed');
  });

  it('@SCN004: halts on a finding that the approved spec is wrong instead of sending its remedy to repair', () => {
    expect(specWrong).toContain('a statement in the approved spec is false');
    expect(specWrong).toContain('a remedy the spec does not declare');
    expect(specWrong).toContain('That is a spec decision, not a repair');
    expect(specWrong).toContain('`halt --text` with the finding');
    expect(specWrong).toContain("Use `accept` when every finding is a repair inside the spec's declared scope");
  });

  it('@SCN005: says redispatch reruns verify on a failed verify report and accept routes to the repair', () => {
    expect(row('redispatch')).toContain('On a failed verify report this runs verify again at the same head');
    expect(row('redispatch')).toContain('`accept` is what sends the branch to the implement repair');
    expect(row('continue')).toContain('see **Long-running stages**');
  });

  it('@SCN006: tells a stage worker not to start an undeclared command over 30 minutes', async () => {
    const { workerPrompt } = await import('../sdlc-execute.mjs');
    for (const step of ['implement', 'verify']) {
      expect(workerPrompt({ step, issue: 42 })).toContain(
        "Do not start a single command you expect to run longer than 30 minutes unless the spec's tasks name it.");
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
