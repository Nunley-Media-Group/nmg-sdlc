import { describe, expect, it } from '@jest/globals';

import {
  applyBlockedByEdges,
  createIssueDependencyClient,
  eligibleIssues,
  issueDependencyStatus,
  parseLegacyDependencyEvidence,
  preflightBlockedByEdges,
  readDependencyGraph,
  readBlockedBy,
} from '../issue-dependencies.mjs';

function result(value, status = 0) {
  return { status, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' };
}

function fixture({ issues, blockers = {}, fail = () => false } = {}) {
  const calls = [];
  const byNumber = new Map(issues.map((issue) => [issue.number, {
    id: issue.id ?? issue.number * 100,
    number: issue.number,
    state: issue.state ?? 'open',
    title: issue.title ?? `Issue ${issue.number}`,
    body: issue.body ?? '',
    repository_url: Object.hasOwn(issue, 'repository_url')
      ? issue.repository_url
      : 'https://api.github.com/repos/acme/widgets',
    ...(Object.hasOwn(issue, 'repository') ? { repository: issue.repository } : {}),
  }]));
  const run = (command, args) => {
    calls.push([command, args]);
    if (fail(command, args, calls)) return result('', 1);
    if (args[0] === 'repo') return result({ nameWithOwner: 'acme/widgets' });
    if (args[0] === 'api' && args.length === 2) {
      const number = Number(args[1].split('/').at(-1));
      return byNumber.has(number) ? result(byNumber.get(number)) : result('', 1);
    }
    if (args.includes('--paginate')) {
      const number = Number(args.find((arg) => /dependencies\/blocked_by$/.test(arg)).match(/issues\/(\d+)/)[1]);
      return result([(blockers[number] ?? []).map((blocker) => byNumber.get(blocker))]);
    }
    if (args.includes('--method')) return result({});
    return result('', 1);
  };
  return { run, calls };
}

function clientGraph(input) {
  const f = fixture(input);
  const client = createIssueDependencyClient({ cwd: '/repo', run: f.run });
  return { ...f, client, graph: readDependencyGraph(client, [input.issues[0].number]) };
}

describe('official blocked-by adapter', () => {
  it('reads every paginated blocked-by response with explicit GET argv and normalizes REST ids', () => {
    const f = clientGraph({
      issues: [{ number: 3, id: 301 }, { number: 7, id: 701, state: 'closed' }],
      blockers: { 3: [7] },
    });
    expect(f.graph.nodes).toEqual([
      { id: 301, number: 3, state: 'OPEN', repository: 'acme/widgets', title: 'Issue 3' },
      { id: 701, number: 7, state: 'CLOSED', repository: 'acme/widgets', title: 'Issue 7' },
    ]);
    expect(f.calls.some(([, args]) => args.includes('--paginate') && args.includes('--slurp') && args.includes('per_page=100') && args.includes('GET'))).toBe(true);
  });

  it.each([
    ['open REST full_name', 'open', { repository: { full_name: 'acme/widgets' } }],
    ['closed REST full_name', 'closed', { repository: { full_name: 'acme/widgets' } }],
    ['GraphQL nameWithOwner', 'open', { repository: { nameWithOwner: 'acme/widgets' } }],
    ['string repository', 'open', { repository: 'acme/widgets' }],
    ['repository URL', 'open', {}],
    ['unrecognized repository object with URL fallback', 'open', { repository: {} }],
  ])('accepts %s blocker repository metadata', (_label, state, metadata) => {
    const f = fixture({
      issues: [{ number: 2 }, { number: 7, state, ...metadata }],
      blockers: { 2: [7] },
    });
    const blockers = readBlockedBy(createIssueDependencyClient({ cwd: '/repo', run: f.run }), 2);

    expect(blockers).toEqual([
      expect.objectContaining({ number: 7, state: state.toUpperCase(), repository: 'acme/widgets' }),
    ]);
  });

  it.each([
    ['REST full_name', { repository: { full_name: 'other/widgets' } }],
    ['GraphQL nameWithOwner', { repository: { nameWithOwner: 'other/widgets' } }],
    ['string repository', { repository: 'other/widgets' }],
    ['repository URL', { repository_url: 'https://api.github.com/repos/other/widgets' }],
  ])('rejects cross-repository %s blocker metadata as dangling', (_label, metadata) => {
    const f = fixture({
      issues: [{ number: 2 }, { number: 7, ...metadata }],
      blockers: { 2: [7] },
    });

    expect(() => readBlockedBy(createIssueDependencyClient({ cwd: '/repo', run: f.run }), 2))
      .toThrow(expect.objectContaining({ reasonCode: 'dependency_dangling', edgeTarget: 7 }));
  });

  it('recursively loads open blockers and leaves independent or closed-blocked issues eligible', () => {
    const f = fixture({ issues: [{ number: 2 }, { number: 3 }, { number: 5, state: 'closed' }], blockers: { 2: [3], 3: [5] } });
    const graph = readDependencyGraph(createIssueDependencyClient({ cwd: '/repo', run: f.run }), [2]);
    expect(issueDependencyStatus(graph, 2)).toEqual({ status: 'blocked', reasonCode: 'dependency_blocked', openBlockers: [3] });
    expect(issueDependencyStatus(graph, 3)).toEqual({ status: 'eligible', reasonCode: null, openBlockers: [] });
    expect(eligibleIssues(graph, [{ number: 2 }, { number: 3 }])).toEqual([{ number: 3 }]);
  });

  it('rejects a canonical open cycle', () => {
    const f = fixture({ issues: [{ number: 7 }, { number: 3 }], blockers: { 7: [3], 3: [7] } });
    expect(() => readDependencyGraph(createIssueDependencyClient({ cwd: '/repo', run: f.run }), [7]))
      .toThrow(expect.objectContaining({ reasonCode: 'dependency_cycle', cycle: [3, 7, 3] }));
  });

  it('fails closed for dangling and malformed evidence', () => {
    const missing = clientGraph({ issues: [{ number: 3 }], blockers: {} });
    expect(() => preflightBlockedByEdges(missing.graph, [{ issue: 3, blockedBy: 999 }]))
      .toThrow(expect.objectContaining({ reasonCode: 'dependency_dangling' }));

    const malformed = fixture({ issues: [{ number: 3 }] });
    const badRun = (command, args) => args.includes('--paginate') ? result('{', 0) : malformed.run(command, args);
    expect(() => readDependencyGraph(createIssueDependencyClient({ cwd: '/repo', run: badRun }), [3]))
      .toThrow(expect.objectContaining({ reasonCode: 'dependency_unreadable' }));
  });

  it('preflights merged edges and omits existing edges', () => {
    const f = clientGraph({ issues: [{ number: 2 }, { number: 3 }], blockers: { 2: [3] } });
    expect(preflightBlockedByEdges(f.graph, [{ issue: 2, blockedBy: 3 }])).toEqual([]);
    expect(() => preflightBlockedByEdges(f.graph, [{ issue: 3, blockedBy: 2 }]))
      .toThrow(expect.objectContaining({ reasonCode: 'dependency_cycle' }));
  });

  it('POSTs numeric REST database ids and rolls back only newly added edges', () => {
    let postCount = 0;
    const f = fixture({
      issues: [{ number: 2, id: 222 }, { number: 3, id: 333 }, { number: 4, id: 444 }],
      fail: (_command, args) => {
        if (args.includes('POST')) postCount += 1;
        return args.includes('POST') && postCount === 2;
      },
    });
    const client = createIssueDependencyClient({ cwd: '/repo', run: f.run });
    expect(() => applyBlockedByEdges(client, [{ issue: 2, blockedBy: 3 }, { issue: 2, blockedBy: 4 }]))
      .toThrow(expect.objectContaining({ reasonCode: 'dependency_apply_failed' }));
    const writes = f.calls.filter(([, args]) => args.includes('--method'));
    expect(writes[0][1]).toContain('issue_id=333');
    expect(writes.at(-1)[1]).toEqual([
      'api',
      '--method',
      'DELETE',
      '-H',
      'X-GitHub-Api-Version: 2022-11-28',
      'repos/acme/widgets/issues/2/dependencies/blocked_by/333',
    ]);
  });

  it('invalidates cached blocked-by reads after a successful write', () => {
    const f = fixture({
      issues: [{ number: 2, id: 222 }, { number: 3, id: 333 }],
      blockers: { 2: [] },
    });
    const client = createIssueDependencyClient({ cwd: '/repo', run: f.run });
    readBlockedBy(client, 2);
    applyBlockedByEdges(client, [{ issue: 2, blockedBy: 3 }]);
    readBlockedBy(client, 2);

    expect(f.calls.filter(([, args]) => args.includes('--paginate'))).toHaveLength(2);
  });

  it('classifies thrown POST and rollback transport failures with exact partial evidence', () => {
    const f = fixture({
      issues: [{ number: 2, id: 222 }, { number: 3, id: 333 }, { number: 4, id: 444 }],
    });
    let postCount = 0;
    const throwingRun = (command, args) => {
      if (args.includes('POST') && ++postCount === 2) throw new Error('connection reset');
      if (args.includes('DELETE')) throw new Error('rollback unavailable');
      return f.run(command, args);
    };
    const client = createIssueDependencyClient({ cwd: '/repo', run: throwingRun });
    let failure;
    try {
      applyBlockedByEdges(client, [{ issue: 2, blockedBy: 3 }, { issue: 2, blockedBy: 4 }]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      reasonCode: 'dependency_apply_partial',
      applied: [{ issue: 2, blockedBy: 3 }],
      remaining: [{ issue: 2, blockedBy: 4 }, { issue: 2, blockedBy: 3 }],
    });
  });

  it('keeps legacy text migration-only and ignores fenced, quoted, and ambiguous prose', () => {
    expect(parseLegacyDependencyEvidence([
      'Depends on: #7',
      '> Depends on: #8',
      '```',
      'Blocks: #9',
      '```',
      'Requires #10 and #11',
    ].join('\n'))).toEqual({
      edges: [{ relation: 'blockedBy', issue: 7, source: 'Depends on: #7' }],
      findings: [{ line: 'Requires #10 and #11', reason: 'ambiguous_dependency_evidence' }],
    });
  });

  it('drops qualified references from legacy lines without hiding genuine ones', () => {
    expect(parseLegacyDependencyEvidence([
      '| **Version / Commit** | Main after merged PR #307 |',
      'requires the fix after PR #307',
      'PennyScan issue #102 therefore fails',
      'depends on Other-Org/other-repo#12',
      'After issue #394 resumes a consumed dispatch',
      'Depends on: PR #5, #6',
    ].join('\n'))).toEqual({
      edges: [
        { relation: 'blockedBy', issue: 394, source: 'After issue #394 resumes a consumed dispatch' },
        { relation: 'blockedBy', issue: 6, source: 'Depends on: PR #5, #6' },
      ],
      findings: [],
    });
  });

  it('keeps a determiner-qualified local descriptor before a capitalized word as a local edge', () => {
    expect(parseLegacyDependencyEvidence('After the API issue #5 lands')).toEqual({
      edges: [{ relation: 'blockedBy', issue: 5, source: 'After the API issue #5 lands' }],
      findings: [],
    });
  });

  it('keeps a determiner before a run of capitalized words as a local edge', () => {
    expect(parseLegacyDependencyEvidence([
      'Depends on our Auth issue #7',
      'Depends on the Auth API issue #8',
    ].join('\n'))).toEqual({
      edges: [
        { relation: 'blockedBy', issue: 7, source: 'Depends on our Auth issue #7' },
        { relation: 'blockedBy', issue: 8, source: 'Depends on the Auth API issue #8' },
      ],
      findings: [],
    });
  });

  it('keeps undetermined and punctuated project qualifiers foreign', () => {
    expect(parseLegacyDependencyEvidence([
      'PennyScan issue #102 therefore fails',
      'Depends on nmg-pi issue #4',
      'After the nmg-pi issue #4 lands',
    ].join('\n'))).toEqual({ edges: [], findings: [] });
  });

  it('ignores inline code spans while keeping a reference outside them', () => {
    expect(parseLegacyDependencyEvidence('`Requires #9`')).toEqual({ edges: [], findings: [] });
    expect(parseLegacyDependencyEvidence('Depends on: `#7`')).toEqual({ edges: [], findings: [] });
    expect(parseLegacyDependencyEvidence('Requires `#9` and #10')).toEqual({
      edges: [{ relation: 'blockedBy', issue: 10, source: 'Requires `#9` and #10' }],
      findings: [],
    });
  });

  describe('#829 negated and past-tense mentions', () => {
    const none = { edges: [], findings: [] };
    const edgeTo5 = (source) => ({ edges: [{ relation: 'blockedBy', issue: 5, source }], findings: [] });

    it('@SCN001 proposes no edge for a reference that is the subject of a negated or past-tense statement', () => {
      for (const body of [
        '#221 did not change API dependencies',
        'After review, #221 did not change API dependencies',
        'After #5 was merged the API changed',
        'After the rebase #221 didn\u2019t touch the client',
        'Requires care: #7 never shipped',
      ]) expect(parseLegacyDependencyEvidence(body)).toEqual(none);
    });

    it('@SCN002 proposes no edge for a negated sequencing word', () => {
      for (const body of [
        'Not blocked by #5',
        'This no longer depends on #5',
        'It isn\'t blocked by #5',
        'This never requires #5',
        'After discussion, this is not blocked by #5',
        'This requires care but no longer depends on #5',
        'After triage: not blocked by #5',
      ]) expect(parseLegacyDependencyEvidence(body)).toEqual(none);
    });

    it('@SCN003 keeps genuine sequencing clauses and field lines', () => {
      for (const body of [
        'After #5 lands',
        'Blocked by #5, which has not landed',
        'Not urgent, but blocked by #5',
        'Blocked by: #5 was reopened',
      ]) expect(parseLegacyDependencyEvidence(body)).toEqual(edgeTo5(body));
    });
  });

  it('still rejects a dangling approved edge after legacy candidates become findings', () => {
    const f = clientGraph({ issues: [{ number: 2 }, { number: 3 }], blockers: {} });
    expect(() => preflightBlockedByEdges(f.graph, [{ issue: 2, blockedBy: 307 }]))
      .toThrow(expect.objectContaining({ reasonCode: 'dependency_dangling' }));
  });
});
