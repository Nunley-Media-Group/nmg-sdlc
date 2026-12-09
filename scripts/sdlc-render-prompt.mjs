#!/usr/bin/env node

/** Renders an interactive /sdlc-* workflow prompt for the Claude Code hooks module,
 * which has no Node of its own. Prints the prompt on stdout, or one JSON error line
 * on stderr with exit 2. */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import {
  isInteractiveCommand,
  renderInteractiveWorkflow,
  renderWriteSpecContinuation,
  withArguments,
} from '../src/sdlc-commands.mjs';
import { packageRoot } from '../src/sdlc-workflows.mjs';
import { isCliEntry } from './plugin-controller-path.mjs';

function usage() {
  return 'Usage: sdlc-render-prompt.mjs --consumer <sdlc-command> --project <dir> [--args <text>] [--published <json>] [--gates decision-cards [--hands-off]]';
}

function parsePublished(value) {
  const published = JSON.parse(value);
  if (!Array.isArray(published) || published.length === 0 || !published.every((entry) =>
    Number.isSafeInteger(entry?.issue) && entry.issue > 0
    && typeof entry.slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug))) {
    throw new Error('published_invalid');
  }
  return published.map(({ issue, slug }) => ({ issue, slug }));
}

export function renderPromptCli(argv, { root = packageRoot } = {}) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        consumer: { type: 'string' },
        project: { type: 'string' },
        args: { type: 'string', default: '' },
        published: { type: 'string' },
        gates: { type: 'string' },
        'hands-off': { type: 'boolean', default: false },
      },
      strict: true,
    }));
  } catch {
    return { status: 2, stdout: '', stderr: `${JSON.stringify({ ok: false, reasonCode: 'usage', message: usage() })}\n` };
  }
  const { consumer, project } = values;
  const handsOff = values['hands-off'];
  // Hands-off planning is a write-spec run with decision-card gates and nothing else.
  const handsOffInvalid = handsOff && (consumer !== 'sdlc-write-spec' || values.gates !== 'decision-cards' || values.published !== undefined);
  if (!isInteractiveCommand(consumer) || !project || (values.gates !== undefined && values.gates !== 'decision-cards') || handsOffInvalid) {
    return { status: 2, stdout: '', stderr: `${JSON.stringify({ ok: false, reasonCode: 'usage', message: usage() })}\n` };
  }
  const projectRoot = resolve(project);
  try {
    if (values.published !== undefined) {
      if (consumer !== 'sdlc-write-spec') throw new Error('published_invalid');
      return { status: 0, stdout: renderWriteSpecContinuation(root, projectRoot, parsePublished(values.published)), stderr: '' };
    }
    const workflow = withArguments(renderInteractiveWorkflow(consumer, root, projectRoot), values.args);
    // A session with decision cards but no plan mode (a Projects thread) gets the card gate rules ahead of the workflow.
    const reference = (name) => `${readFileSync(join(root, 'references', name), 'utf8').trimEnd()}\n\n---\n\n`;
    const gates = values.gates === 'decision-cards' ? reference('projects-gates.md') : '';
    // Hands-off planning, which the person asked for, replaces the gates' questions and plan approval for this spec.
    const handsOffRules = handsOff ? reference('hands-off-planning.md') : '';
    return { status: 0, stdout: `${gates}${handsOffRules}${workflow}`, stderr: '' };
  } catch (error) {
    const reasonCode = typeof error?.reasonCode === 'string' ? error.reasonCode
      : /^[a-z_]+$/.test(error?.message ?? '') ? error.message : 'render_failed';
    return { status: 2, stdout: '', stderr: `${JSON.stringify({ ok: false, reasonCode, message: String(error?.message ?? error) })}\n` };
  }
}

if (isCliEntry(import.meta.url)) {
  const result = renderPromptCli(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status;
}
