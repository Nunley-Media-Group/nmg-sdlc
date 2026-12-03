import { describe, expect, test } from '@jest/globals';

import {
  classifyPrDeliveryState,
  deliveryFingerprint,
  parseCli,
} from '../pr-delivery-state.mjs';

const head = 'a'.repeat(40);

function snapshot(overrides = {}) {
  const value = {
    schemaVersion: 1,
    issue: { number: 177, state: 'OPEN' },
    pullRequest: {
      number: 200,
      state: 'OPEN',
      isDraft: false,
      headRefOid: head,
      baseRefName: 'main',
      headRefName: '177-feature',
      mergeStateStatus: 'CLEAN',
      mergedAt: null,
      mergeCommitOid: null,
    },
    checks: [{ name: 'test', event: 'pull_request', state: 'SUCCESS', required: true, url: 'https://example.test/check' }],
    reviews: [{ id: 'R1', author: { login: 'reviewer', __typename: 'User' }, state: 'APPROVED', submittedAt: '2026-08-16T12:00:00Z' }],
    threads: [{ id: 'T1', isResolved: true, isOutdated: false, url: 'https://example.test/thread' }],
    pagination: { checksComplete: true, reviewsComplete: true, threadsComplete: true },
    requiredChecksConfigured: true,
    declaredPrOnlyChecks: [],
    verification: { status: 'pass', headSha: head },
  };
  return {
    ...value,
    ...overrides,
    issue: { ...value.issue, ...(overrides.issue ?? {}) },
    pullRequest: { ...value.pullRequest, ...(overrides.pullRequest ?? {}) },
    pagination: { ...value.pagination, ...(overrides.pagination ?? {}) },
    verification: { ...value.verification, ...(overrides.verification ?? {}) },
  };
}

describe('@SCN023 exact-head PR delivery state', () => {
  test('classifies only a fully clean exact head as merge ready', () => {
    const result = classifyPrDeliveryState(snapshot(), { issueNumber: 177, expectedHead: head });
    expect(result).toMatchObject({ status: 'merge_ready', reasonCode: 'exact_head_clean', headSha: head });
    expect(result.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  test('invalidates evidence when the head or pagination changes', () => {
    expect(classifyPrDeliveryState(snapshot(), { issueNumber: 177, expectedHead: 'b'.repeat(40) })).toMatchObject({
      status: 'unverifiable',
      reasonCode: 'evidence_incomplete_or_invalid',
    });
    expect(classifyPrDeliveryState(snapshot({ pagination: { threadsComplete: false } }), { issueNumber: 177 })).toMatchObject({ status: 'unverifiable' });
  });

  test('distinguishes pending checks, failures, reviews, threads, and mergeability', () => {
    expect(classifyPrDeliveryState(snapshot({ checks: [{ name: 'test', event: 'pull_request', state: 'PENDING' }] }), { issueNumber: 177 }).status).toBe('pending');
    expect(classifyPrDeliveryState(snapshot({ checks: [{ name: 'test', event: 'pull_request', state: 'FAILURE' }] }), { issueNumber: 177 }).status).toBe('remediate');
    expect(classifyPrDeliveryState(snapshot({ reviews: [{ id: 'R2', author: { login: 'reviewer', __typename: 'User' }, state: 'CHANGES_REQUESTED', submittedAt: '2026-08-16T13:00:00Z' }] }), { issueNumber: 177 })).toMatchObject({ status: 'external_blocker', reasonCode: 'human_review' });
    expect(classifyPrDeliveryState(snapshot({ threads: [{ id: 'T2', isResolved: false, isOutdated: false, author: { login: 'coderabbitai', __typename: 'User' }, path: 'src/feature.mjs' }] }), { issueNumber: 177 }).reasonCode).toBe('review_threads_unresolved');
    expect(classifyPrDeliveryState(snapshot({ pullRequest: { mergeStateStatus: 'BEHIND' } }), { issueNumber: 177 }).reasonCode).toBe('mergeability_defect');
  });

  test.each(['PENDING', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED'])(
    'keeps %s check evidence pending',
    (state) => {
      expect(classifyPrDeliveryState(snapshot({
        pullRequest: { mergeStateStatus: 'BLOCKED' },
        checks: [{ name: 'test', event: 'pull_request', state, required: true }],
      }), { issueNumber: 177 })).toMatchObject({
        status: 'pending',
        reasonCode: 'checks_pending',
      });
    },
  );

  test('keeps registering required and declared checks pending', () => {
    const required = classifyPrDeliveryState(snapshot({
      checks: [],
      requiredChecksConfigured: true,
    }), { issueNumber: 177 });
    expect(required).toMatchObject({ status: 'pending', reasonCode: 'checks_pending' });
    expect(required.gaps).toContain('required checks have not registered');

    const declared = classifyPrDeliveryState(snapshot({
      checks: [],
      declaredPrOnlyChecks: ['Python CI / verify'],
    }), { issueNumber: 177 });
    expect(declared).toMatchObject({ status: 'pending', reasonCode: 'checks_pending' });
    expect(declared.evidence.pendingDeclaredPrOnlyChecks).toEqual(['Python CI / verify']);
  });

  test('attributes BLOCKED to CI only while check evidence is incomplete', () => {
    const blockedPending = classifyPrDeliveryState(snapshot({
      pullRequest: { mergeStateStatus: 'BLOCKED' },
      checks: [],
      declaredPrOnlyChecks: ['test'],
    }), { issueNumber: 177 });
    expect(blockedPending).toMatchObject({ status: 'pending', reasonCode: 'checks_pending' });

    const blockedSuccessful = classifyPrDeliveryState(snapshot({
      pullRequest: { mergeStateStatus: 'BLOCKED' },
    }), { issueNumber: 177 });
    expect(blockedSuccessful).toMatchObject({
      status: 'external_blocker',
      reasonCode: 'merge_blocked_by_external_policy',
    });
  });

  test('lets explicit check failure override BLOCKED and incomplete declarations', () => {
    const result = classifyPrDeliveryState(snapshot({
      pullRequest: { mergeStateStatus: 'BLOCKED' },
      checks: [
        { name: 'test', event: 'pull_request', state: 'FAILURE', required: true },
        { name: 'registering', event: 'pull_request', state: 'PENDING' },
      ],
      declaredPrOnlyChecks: ['not-yet-registered'],
    }), { issueNumber: 177 });
    expect(result).toMatchObject({ status: 'remediate', reasonCode: 'checks_failed' });
  });

  test.each([
    ['provider bot', { login: 'provider-check', __typename: 'Bot' }, []],
    ['built-in bot', { login: 'CodeRabbitAI', __typename: 'User' }, []],
    ['configured bot', { login: 'Project-Automation', __typename: 'User' }, ['project-automation']],
  ])('attributes %s changes requests without granting human review authority', (_name, author, botLogins) => {
    const reviews = [{ id: 'R2', author, state: 'CHANGES_REQUESTED', submittedAt: '2026-08-16T13:00:00Z' }];
    const threads = [{ id: 'T2', isResolved: false, isOutdated: false, author, path: 'src/feature.mjs' }];
    expect(classifyPrDeliveryState(snapshot({ reviews }), { issueNumber: 177, botLogins })).toMatchObject({
      status: 'external_blocker', reasonCode: 'automatic_review_unactionable',
    });
    expect(classifyPrDeliveryState(snapshot({ reviews, threads }), { issueNumber: 177, botLogins })).toMatchObject({
      status: 'remediate', reasonCode: 'changes_requested',
    });
    expect(classifyPrDeliveryState(snapshot({ reviews, threads: [{ ...threads[0], path: null }] }), { issueNumber: 177, botLogins })).toMatchObject({
      status: 'external_blocker', reasonCode: 'automatic_review_unactionable',
    });
  });

  test('never lets actionable automation override human or unattributed review', () => {
    const bot = { login: 'review-robot', __typename: 'Bot' };
    const automaticThread = { id: 'bot-thread', isResolved: false, isOutdated: false, author: bot, path: 'src/feature.mjs' };
    for (const author of [{ login: 'maintainer', __typename: 'User' }, null]) {
      const result = classifyPrDeliveryState(snapshot({
        threads: [automaticThread, { id: 'human-thread', isResolved: false, isOutdated: false, author, path: 'src/feature.mjs' }],
      }), { issueNumber: 177 });
      expect(result).toMatchObject({ status: 'external_blocker', reasonCode: 'human_review' });
    }
  });

  test('uses the latest review per author without dismissing another human request', () => {
    const author = { login: 'maintainer', __typename: 'User' };
    const requested = { id: 'request', author, state: 'CHANGES_REQUESTED', submittedAt: '2026-08-16T12:00:00Z' };
    const approved = { id: 'approval', author, state: 'APPROVED', submittedAt: '2026-08-16T13:00:00Z' };
    expect(classifyPrDeliveryState(snapshot({ reviews: [approved, requested] }), { issueNumber: 177 }).status).toBe('merge_ready');
    expect(classifyPrDeliveryState(snapshot({
      reviews: [approved, requested, { ...requested, id: 'other-request', author: { login: 'other-maintainer', __typename: 'User' } }],
    }), { issueNumber: 177 })).toMatchObject({ status: 'external_blocker', reasonCode: 'human_review' });
  });

  test('rejects incomplete review pagination even when the visible bot review is approved', () => {
    expect(classifyPrDeliveryState(snapshot({
      reviews: [{ id: 'bot-approval', author: { login: 'robot', __typename: 'Bot' }, state: 'APPROVED' }],
      pagination: { reviewsComplete: false },
    }), { issueNumber: 177 })).toMatchObject({ status: 'unverifiable', reasonCode: 'evidence_incomplete_or_invalid' });
  });
  test('lets failing checks override UNSTABLE without changing clean-check mergeability', () => {
    const failedUnstable = classifyPrDeliveryState(snapshot({
      pullRequest: { mergeStateStatus: 'UNSTABLE' },
      checks: [
        { name: 'contract-tests', event: 'pull_request', state: 'SUCCESS' },
        {
          name: 'Validate nmg-sdlc contribution evidence',
          event: 'pull_request',
          state: 'FAILURE',
        },
      ],
    }), { issueNumber: 177 });

    expect(failedUnstable).toMatchObject({
      status: 'remediate',
      reasonCode: 'checks_failed',
    });
    expect(classifyPrDeliveryState(snapshot({
      pullRequest: { mergeStateStatus: 'UNSTABLE' },
    }), { issueNumber: 177 })).toMatchObject({
      status: 'pending',
      reasonCode: 'mergeability_pending',
    });
    expect(classifyPrDeliveryState(snapshot(), { issueNumber: 177 })).toMatchObject({
      status: 'merge_ready',
      reasonCode: 'exact_head_clean',
    });
  });


  test('rejects missing check-event provenance without dropping snapshot evidence', () => {
    const checks = [
      { name: 'test', event: 'pull_request', state: 'SUCCESS' },
      { name: 'extra', state: 'SUCCESS' },
    ];
    const result = classifyPrDeliveryState(snapshot({ checks }), { issueNumber: 177 });

    expect(result).toMatchObject({ status: 'unverifiable', reasonCode: 'evidence_incomplete_or_invalid' });
    expect(result.gaps).toContain('check extra is missing event provenance');
    expect(result.evidence.checks).toHaveLength(2);
    expect(result.evidence.checks.map((check) => check.name)).toEqual(['extra', 'test']);
  });

  test('a successful push check beside the same-name pull_request check reaches merge_ready', () => {
    const checks = [
      { name: 'test', event: 'pull_request', state: 'SUCCESS' },
      { name: 'test', event: 'push', state: 'SUCCESS' },
    ];
    const result = classifyPrDeliveryState(snapshot({ checks }), { issueNumber: 177, expectedHead: head });

    expect(result).toMatchObject({ status: 'merge_ready', reasonCode: 'exact_head_clean', headSha: head });
    expect(result.gaps).toEqual([]);
  });

  test('a push check never satisfies a declared PR-only check', () => {
    const result = classifyPrDeliveryState(snapshot({
      checks: [{ name: 'test', event: 'push', state: 'SUCCESS' }],
      declaredPrOnlyChecks: ['test'],
    }), { issueNumber: 177 });

    expect(result).toMatchObject({ status: 'pending', reasonCode: 'checks_pending' });
    expect(result.status).not.toBe('merge_ready');
  });

  test('a failed push check blocks merge even beside a successful pull_request check', () => {
    const checks = [
      { name: 'test', event: 'pull_request', state: 'SUCCESS' },
      { name: 'test', event: 'push', state: 'FAILURE' },
    ];
    const result = classifyPrDeliveryState(snapshot({ checks }), { issueNumber: 177 });

    expect(result).toMatchObject({ status: 'remediate', reasonCode: 'checks_failed' });
    expect(result.status).not.toBe('merge_ready');
  });

  test('rejects an absent declared check even when an unrelated check was returned', () => {
    const result = classifyPrDeliveryState(snapshot({
      checks: [{ name: 'unrelated', event: 'pull_request', state: 'SUCCESS' }],
      declaredPrOnlyChecks: ['test'],
    }), { issueNumber: 177 });

    expect(result).toMatchObject({ status: 'unverifiable', reasonCode: 'evidence_incomplete_or_invalid' });
    expect(result.gaps).toContain('declared PR-only check was not returned: test');
  });

  test('observes workflow-qualified declarations through canonical check identity', () => {
    const result = classifyPrDeliveryState(snapshot({
      checks: [{
        name: 'verify',
        workflow: 'Python CI',
        event: 'pull_request',
        state: 'SUCCESS',
        url: 'https://example.test/check',
      }],
      declaredPrOnlyChecks: ['Python CI / verify'],
    }), { issueNumber: 177 });

    expect(result).toMatchObject({ status: 'merge_ready', reasonCode: 'exact_head_clean' });
    expect(result.evidence.checks[0]).toMatchObject({
      name: 'verify',
      workflow: 'Python CI',
    });
  });

  test('rejects a colliding bare declaration across workflows', () => {
    const result = classifyPrDeliveryState(snapshot({
      checks: [
        { name: 'verify', workflow: 'Python CI', event: 'pull_request', state: 'SUCCESS' },
        { name: 'verify', workflow: 'Node CI', event: 'pull_request', state: 'SUCCESS' },
      ],
      declaredPrOnlyChecks: ['verify'],
    }), { issueNumber: 177 });

    expect(result).toMatchObject({ status: 'unverifiable', reasonCode: 'evidence_incomplete_or_invalid' });
    expect(result.gaps).toContain('declared PR-only check was not returned: verify');
  });

  test('requires merged PR proof and child closure before completion', () => {
    const merged = snapshot({
      issue: { state: 'CLOSED' },
      pullRequest: { state: 'MERGED', mergedAt: '2026-08-16T14:00:00Z', mergeCommitOid: 'c'.repeat(40) },
    });
    expect(classifyPrDeliveryState(merged, { issueNumber: 177 })).toMatchObject({
      status: 'complete',
      reasonCode: 'merged_exact_head_and_issue_closed',
    });
    expect(classifyPrDeliveryState({ ...merged, issue: { number: 177, state: 'OPEN' } }, { issueNumber: 177 })).toMatchObject({
      status: 'external_blocker',
      reasonCode: 'merged_pr_child_still_open',
    });
  });

  test('fingerprint and CLI parsing are deterministic', () => {
    expect(deliveryFingerprint({ b: 2, a: 1 })).toBe(deliveryFingerprint({ a: 1, b: 2 }));
    expect(parseCli(['--evidence', '/tmp/state.json', '--issue', '177', '--expected-head', head, '--json'])).toMatchObject({ issueNumber: 177, expectedHead: head });
  });
});
