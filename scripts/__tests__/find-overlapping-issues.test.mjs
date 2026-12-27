import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildExcerpt,
  DEFAULT_EXCERPT_LENGTH,
  DEFAULT_LIMIT,
  findOverlappingIssues,
  MAX_LIMIT,
  OVERLAP_CHECK_UNAVAILABLE,
  runCli,
  scoreIssueOverlap,
  tokenize,
} from '../find-overlapping-issues.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function makeFakeRun({
  remoteUrl = 'git@github.com:Nunley-Media-Group/demo.git',
  remoteStatus = 0,
  remoteError = null,
  pages = [[]],
  ghStatus = 0,
  ghStderr = '',
  ghError = null,
  ghSignal = null,
  rawStdout = null,
} = {}) {
  const calls = [];
  const run = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    if (cmd === 'git' && args[0] === 'remote' && args[1] === 'get-url' && args[2] === 'origin') {
      if (remoteError) return { status: null, stdout: '', stderr: '', error: remoteError };
      return { status: remoteStatus, stdout: `${remoteUrl}\n`, stderr: remoteStatus === 0 ? '' : 'fatal: No such remote' };
    }
    if (cmd === 'gh' && args[0] === 'api') {
      const joined = args.join(' ');
      if (joined.includes('graphql')) {
        throw new Error('GraphQL must never be called');
      }
      if (joined.includes('issues?')) {
        return { status: 1, stdout: '', stderr: 'unexpected query string on endpoint path' };
      }
      if (ghError || ghSignal) {
        return { status: null, stdout: '', stderr: ghStderr, error: ghError, signal: ghSignal };
      }
      if (ghStatus !== 0) {
        return { status: ghStatus, stdout: '', stderr: ghStderr || 'API failure' };
      }
      if (rawStdout !== null) {
        return { status: 0, stdout: rawStdout, stderr: '' };
      }
      const pageArg = args.find((a) => a.startsWith('page='));
      const pageNum = pageArg ? Number(pageArg.split('=')[1]) : 1;
      const chunk = pages[pageNum - 1] ?? [];
      return { status: 0, stdout: JSON.stringify(chunk), stderr: '' };
    }
    return { status: 1, stdout: '', stderr: `Unexpected command: ${cmd} ${args.join(' ')}` };
  };
  return { run, calls };
}

function captureCli(argv, run, env = {}) {
  let stdout = '';
  let stderr = '';
  const code = runCli(argv, {
    run,
    env,
    stdout: { write: (s) => { stdout += s; } },
    stderr: { write: (s) => { stderr += s; } },
  });
  return { code, stdout, stderr };
}

test('AC1: paginates REST open issues, filters PRs, and ranks title/label matches above body matches', () => {
  // Build 100 rows on page 1 (including 2 PR rows) + 2 rows on page 2
  const fillerPage1 = Array.from({ length: 97 }, (_, idx) => ({
    number: idx + 1,
    title: `Unrelated housekeeping task ${idx + 1}`,
    body: 'Routine maintenance item',
    labels: [{ name: 'chore' }],
    milestone: null,
  }));
  const page1 = [
    ...fillerPage1,
    {
      number: 101,
      title: 'Body-only mention of overlap detection',
      body: 'This issue mentions sdlc-draft-issue overlap checking only in the body.',
      labels: [{ name: 'enhancement' }],
      milestone: { title: 'v6' },
    },
    {
      number: 102,
      title: 'PR: Detect overlapping open issues in sdlc-draft-issue',
      body: 'Pull request row should be excluded',
      labels: [{ name: 'enhancement' }],
      pull_request: { url: 'https://api.github.com/repos/Nunley-Media-Group/demo/pulls/102' },
    },
    {
      number: 103,
      title: 'PR: Another pull request',
      body: 'Also excluded',
      pull_request: {},
    },
  ];
  const page2 = [
    // Duplicate of #101 across page boundary should be deduplicated
    {
      number: 101,
      title: 'Body-only mention of overlap detection',
      body: 'This issue mentions sdlc-draft-issue overlap checking only in the body.',
      labels: [{ name: 'enhancement' }],
      milestone: { title: 'v6' },
    },
    {
      number: 104,
      title: 'Add overlap check for sdlc-draft-issue',
      body: '## Summary\nScan existing open issues before creating duplicates.',
      labels: [{ name: 'enhancement' }, { name: 'draft-issue' }],
      milestone: { title: 'v6' },
    },
    {
      number: 105,
      title: 'Improve duplicate detection',
      body: 'Avoid filing duplicate tickets.',
      labels: [{ name: 'overlap' }],
      milestone: null,
    },
  ];

  const { run, calls } = makeFakeRun({ pages: [page1, page2] });
  const { code, stdout, stderr } = captureCli(
    ['--project', '/repo', '--query', 'sdlc-draft-issue overlap detection'],
    run,
  );

  assert.equal(code, 0);
  assert.equal(stderr, '');

  const parsed = JSON.parse(stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.repository, 'Nunley-Media-Group/demo');
  assert.equal(parsed.status, 'matches_found');
  // 97 filler + 101 + 104 + 105 = 100 open issues (PRs 102 and 103 excluded)
  assert.equal(parsed.totalOpenIssues, 100);
  assert.deepEqual(
    parsed.candidates.map((c) => c.number),
    [104, 101, 105],
  );
  assert.ok(parsed.candidates[0].score > parsed.candidates[1].score);
  assert.equal(parsed.candidates[0].milestone, 'v6');
  assert.deepEqual(parsed.candidates[0].labels, ['enhancement', 'draft-issue']);
  assert.ok(parsed.candidates[0].matchedTerms.includes('overlap'));
  assert.ok(parsed.candidates[0].matchedTerms.includes('draft'));
  assert.equal(parsed.candidates[0].excerpt, 'Summary Scan existing open issues before creating duplicates.');

  // Verify strict REST-only calls: 1 git remote + 2 paginated gh api GET calls
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].args, ['remote', 'get-url', 'origin']);
  assert.equal(calls[1].cmd, 'gh');
  assert.ok(calls[1].args.includes('page=1'));
  assert.ok(calls[2].args.includes('page=2'));
  assert.equal(typeof calls[1].options.timeout, 'number');
  assert.ok(calls[1].options.timeout > 0);
});

test('AC1: supports repeatable --query flags, --limit, --exclude (repeated and comma-separated), and bounded excerpts', () => {
  const longBody = `## Background\n${'word '.repeat(80)}`;
  const issues = [
    { number: 10, title: 'CarPlay navigation routing', body: longBody, labels: ['ui'], milestone: { title: 'v2' } },
    { number: 11, title: 'CarPlay audio routing', body: 'Audio focus handling', labels: ['audio'], milestone: null },
    { number: 12, title: 'Android Auto routing', body: 'Routing parity with CarPlay', labels: ['ui'], milestone: null },
    { number: 13, title: 'Routing cache bug', body: 'Cache invalidation', labels: ['bug'], milestone: null },
  ];

  const { run } = makeFakeRun({ pages: [issues] });
  const { code, stdout } = captureCli(
    [
      '--project', '/repo',
      '--query', 'CarPlay routing',
      '--query', 'ui navigation',
      '--exclude', '10,12',
      '--exclude', '13',
      '--limit', '1',
    ],
    run,
  );
  assert.equal(code, 0);
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.status, 'matches_found');
  assert.equal(parsed.totalOpenIssues, 4);
  assert.deepEqual(parsed.candidates.map((c) => c.number), [11]);

  // Verify --limit caps candidates and excerpt length is bounded
  const limited = captureCli(['--project', '/repo', '--query', 'routing', '--limit', '2'], run);
  assert.equal(limited.code, 0);
  const limitedParsed = JSON.parse(limited.stdout);
  assert.equal(limitedParsed.candidates.length, 2);
  const issue10 = limitedParsed.candidates.find((c) => c.number === 10);
  assert.ok(issue10);
  assert.ok(issue10.excerpt.length <= DEFAULT_EXCERPT_LENGTH);
  assert.ok(issue10.excerpt.endsWith('...'));
});

test('AC1: tokenization filters stopwords/1-char noise, preserves 2-char domain terms, and scores stem/phrase/milestone hits deterministically', () => {
  assert.deepEqual(tokenize('The UI and PR checks in v6 for a b c!'), ['checks', 'pr', 'ui', 'v6']);
  assert.equal(buildExcerpt(''), '');
  assert.equal(buildExcerpt('short body', 50), 'short body');
  assert.equal(buildExcerpt('abcdef', 3), 'abc');

  // Exact title > stem title, reverse stem (term.startsWith(candidate)), exact milestone, body phrase bonus, word-boundary phrase check
  const exactTitle = scoreIssueOverlap(
    { title: 'Detect overlap in draft', labels: [], milestone: null, body: '' },
    ['draft', 'overlap'],
    ['detect overlap'],
  );
  const stemTitle = scoreIssueOverlap(
    { title: 'Detecting overlapping drafts', labels: [], milestone: null, body: '' },
    ['draft', 'overlap'],
    ['detect overlap'],
  );
  const reverseStem = scoreIssueOverlap(
    { title: 'Overlap check helper', labels: [], milestone: null, body: '' },
    ['overlapping'],
    [],
  );
  const labelOnly = scoreIssueOverlap(
    { title: 'Unrelated', labels: ['overlapping'], milestone: 'drafting', body: '' },
    ['draft', 'overlap'],
    [],
  );
  const exactMilestone = scoreIssueOverlap(
    { title: 'Unrelated', labels: [], milestone: 'v6', body: '' },
    ['v6'],
    [],
  );
  const bodyOnly = scoreIssueOverlap(
    { title: 'Unrelated', labels: [], milestone: null, body: 'Mentions overlapping drafts in details' },
    ['draft', 'overlap'],
    [],
  );
  const bodyPhrase = scoreIssueOverlap(
    { title: 'Unrelated', labels: [], milestone: null, body: 'Should run draft overlap checks first' },
    ['draft', 'overlap'],
    ['draft overlap'],
  );
  const bodyNoBoundaryPhrase = scoreIssueOverlap(
    { title: 'Unrelated', labels: [], milestone: null, body: 'Should run redraft overlapping checks first' },
    ['draft', 'overlap'],
    ['draft overlap'],
  );

  assert.ok(exactTitle.score > stemTitle.score);
  assert.equal(reverseStem.score, 4);
  assert.deepEqual(reverseStem.matchedTerms, ['overlapping']);
  assert.equal(exactMilestone.score, 2);
  assert.deepEqual(exactMilestone.matchedTerms, ['v6']);
  assert.ok(labelOnly.score > bodyOnly.score);
  // Exact body phrase (+2) beats non-phrase body match of same terms
  assert.equal(bodyPhrase.score, 6);
  assert.equal(bodyNoBoundaryPhrase.score, 1);
  assert.deepEqual(exactTitle.matchedTerms, ['draft', 'overlap']);
  assert.deepEqual(stemTitle.matchedTerms, ['draft', 'overlap']);
  assert.deepEqual(labelOnly.matchedTerms, ['draft', 'overlap']);

  // Tie-breakers: equal score prefers more matchedTerms, then lower issue number ascending
  const tieIssues = [
    { number: 10, title: 'Alpha task', body: '', labels: [], milestone: null }, // score 6, 1 matchedTerm
    { number: 30, title: 'Other', body: 'beta details', labels: ['alpha'], milestone: null }, // score 4+2=6, 2 matchedTerms
    { number: 20, title: 'Other', body: 'beta details', labels: ['alpha'], milestone: null }, // score 4+2=6, 2 matchedTerms
  ];
  const { run } = makeFakeRun({ pages: [tieIssues] });
  const result = findOverlappingIssues({ projectRoot: '/repo', queries: ['alpha beta'], run });
  assert.deepEqual(result.candidates.map((c) => c.number), [20, 30, 10]);

  // Programmatic limit validation rejects non-positive / NaN / oversized values
  assert.throws(() => findOverlappingIssues({ projectRoot: '/repo', queries: ['alpha'], limit: 0, run }), RangeError);
  assert.throws(() => findOverlappingIssues({ projectRoot: '/repo', queries: ['alpha'], limit: -1, run }), RangeError);
  assert.throws(() => findOverlappingIssues({ projectRoot: '/repo', queries: ['alpha'], limit: Number.NaN, run }), RangeError);
  assert.throws(() => findOverlappingIssues({ projectRoot: '/repo', queries: ['alpha'], limit: MAX_LIMIT + 1, run }), RangeError);
});

test('AC4: returns exit 0 with no_matches on zero open issues or zero keyword overlap', () => {
  const emptyMock = makeFakeRun({ pages: [[]] });
  const emptyRes = captureCli(['--project', '/repo', '--query', 'anything'], emptyMock.run);
  assert.equal(emptyRes.code, 0);
  assert.deepEqual(JSON.parse(emptyRes.stdout), {
    ok: true,
    repository: 'Nunley-Media-Group/demo',
    status: 'no_matches',
    totalOpenIssues: 0,
    candidates: [],
  });

  const nonMatchingMock = makeFakeRun({
    pages: [[{ number: 5, title: 'Fix billing invoice PDF', body: 'Stripe receipt export', labels: ['bug'] }]],
  });
  const noMatchRes = captureCli(['--project', '/repo', '--query', 'kubernetes terraform cluster'], nonMatchingMock.run);
  assert.equal(noMatchRes.code, 0);
  const parsed = JSON.parse(noMatchRes.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.status, 'no_matches');
  assert.equal(parsed.totalOpenIssues, 1);
  assert.deepEqual(parsed.candidates, []);

  // Stopword-only query yields no_matches cleanly without crashing
  const stopwordRes = captureCli(['--project', '/repo', '--query', 'the and for with'], nonMatchingMock.run);
  assert.equal(stopwordRes.code, 0);
  assert.equal(JSON.parse(stopwordRes.stdout).status, 'no_matches');
});

test('AC4: emits structured overlap_check_unavailable JSON and exit 1 on remote, auth, timeout, and malformed API failures', () => {
  const cases = [
    {
      name: 'missing origin remote',
      mock: makeFakeRun({ remoteStatus: 1 }),
      expectMatch: /not a GitHub repository/i,
      expectNoGhCalls: true,
    },
    {
      name: 'git remote timeout (ETIMEDOUT)',
      mock: makeFakeRun({ remoteError: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }) }),
      expectMatch: /not a GitHub repository/i,
      expectNoGhCalls: true,
    },
    {
      name: 'unparseable local path origin',
      mock: makeFakeRun({ remoteUrl: '/local/bare/repo.git' }),
      expectMatch: /not a GitHub repository/i,
      expectNoGhCalls: true,
    },
    {
      name: 'non-GitHub HTTPS remote (GitLab)',
      mock: makeFakeRun({ remoteUrl: 'https://gitlab.com/org/repo.git' }),
      expectMatch: /not a GitHub repository/i,
      expectNoGhCalls: true,
    },
    {
      name: 'non-GitHub SSH remote (Bitbucket)',
      mock: makeFakeRun({ remoteUrl: 'git@bitbucket.org:org/repo.git' }),
      expectMatch: /not a GitHub repository/i,
      expectNoGhCalls: true,
    },
    {
      name: 'gh CLI non-zero / unauthenticated',
      mock: makeFakeRun({ ghStatus: 1, ghStderr: 'HTTP 401: Bad credentials' }),
      expectMatch: /Bad credentials/,
    },
    {
      name: 'gh CLI spawn error with empty stderr preserves error.message',
      mock: makeFakeRun({ ghStderr: '', ghError: Object.assign(new Error('spawnSync gh ENOBUFS'), { code: 'ENOBUFS' }) }),
      expectMatch: /spawnSync gh ENOBUFS/,
    },
    {
      name: 'gh CLI wall-clock timeout (ETIMEDOUT)',
      mock: makeFakeRun({ ghError: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }) }),
      expectMatch: /timed out/i,
    },
    {
      name: 'gh CLI wall-clock timeout (SIGTERM)',
      mock: makeFakeRun({ ghSignal: 'SIGTERM' }),
      expectMatch: /timed out/i,
    },
    {
      name: 'malformed JSON response',
      mock: makeFakeRun({ rawStdout: '{broken-json' }),
      expectMatch: /malformed JSON/i,
    },
    {
      name: 'non-array response',
      mock: makeFakeRun({ rawStdout: JSON.stringify({ message: 'unexpected object' }) }),
      expectMatch: /non-array/i,
    },
    {
      name: 'invalid issue row',
      mock: makeFakeRun({ pages: [[{ number: -1, title: null }]] }),
      expectMatch: /invalid issue row/i,
    },
  ];

  for (const tc of cases) {
    const { code, stdout, stderr } = captureCli(['--project', '/repo', '--query', 'overlap'], tc.mock.run);
    assert.equal(code, 1, tc.name);
    assert.equal(stderr, '', tc.name);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, false, tc.name);
    assert.equal(parsed.reasonCode, OVERLAP_CHECK_UNAVAILABLE, tc.name);
    assert.match(parsed.message, tc.expectMatch, tc.name);
    if (tc.expectNoGhCalls) {
      assert.equal(
        tc.mock.calls.filter((c) => c.cmd === 'gh').length,
        0,
        `${tc.name} must not call gh`,
      );
    }
  }

  // Custom enterprise GH_HOST injected via env is accepted cleanly
  const enterpriseMock = makeFakeRun({
    remoteUrl: 'https://git.corp.example.com/team/app.git',
    pages: [[{ number: 7, title: 'Overlap enterprise check', body: '', labels: [] }]],
  });
  const enterpriseRes = captureCli(
    ['--project', '/repo', '--query', 'overlap'],
    enterpriseMock.run,
    { GH_HOST: 'git.corp.example.com' },
  );
  assert.equal(enterpriseRes.code, 0);
  const enterpriseParsed = JSON.parse(enterpriseRes.stdout);
  assert.equal(enterpriseParsed.ok, true);
  assert.equal(enterpriseParsed.repository, 'team/app');
  assert.deepEqual(enterpriseParsed.candidates.map((c) => c.number), [7]);

  // Max pages safeguard via findOverlappingIssues
  const fullPage = [{ number: 1, title: 'One', body: '', labels: [] }];
  const { run: maxPageRun } = makeFakeRun({ pages: [fullPage, fullPage, fullPage] });
  assert.throws(
    () =>
      findOverlappingIssues({
        projectRoot: '/repo',
        queries: ['one'],
        run: maxPageRun,
        pageSize: 1,
        maxPages: 2,
      }),
    (err) => err.reasonCode === OVERLAP_CHECK_UNAVAILABLE && /exceeded 2 pages/i.test(err.message),
  );
});

test('AC5: validates CLI arguments strictly and supports --help', () => {
  const { run } = makeFakeRun();

  const helpRes = captureCli(['--help'], run);
  assert.equal(helpRes.code, 0);
  assert.match(helpRes.stdout, /Usage: find-overlapping-issues\.mjs/);
  assert.equal(helpRes.stderr, '');

  const invalidCases = [
    { name: 'missing --project', args: ['--query', 'overlap'], match: /--project is required/ },
    { name: 'blank --project', args: ['--project', '   ', '--query', 'overlap'], match: /--project is required/ },
    { name: 'missing --query', args: ['--project', '/repo'], match: /--query is required/ },
    { name: 'blank --query', args: ['--project', '/repo', '--query', '   '], match: /--query is required/ },
    { name: 'zero --limit', args: ['--project', '/repo', '--query', 'x', '--limit', '0'], match: /--limit/ },
    { name: 'negative --limit', args: ['--project', '/repo', '--query', 'x', '--limit', '-3'], match: /--limit/ },
    { name: 'non-numeric --limit', args: ['--project', '/repo', '--query', 'x', '--limit', 'ten'], match: /--limit/ },
    { name: 'excessive --limit', args: ['--project', '/repo', '--query', 'x', '--limit', String(MAX_LIMIT + 1)], match: /--limit/ },
    { name: 'invalid --exclude', args: ['--project', '/repo', '--query', 'x', '--exclude', 'abc'], match: /--exclude/ },
    { name: 'zero --exclude', args: ['--project', '/repo', '--query', 'x', '--exclude', '0'], match: /--exclude/ },
    { name: 'trailing comma --exclude', args: ['--project', '/repo', '--query', 'x', '--exclude', '10,'], match: /--exclude/ },
    { name: 'unknown flag', args: ['--project', '/repo', '--query', 'x', '--bogus'], match: /Argument error/ },
    { name: 'unexpected positional', args: ['--project', '/repo', '--query', 'x', 'extra'], match: /Argument error/ },
  ];

  for (const tc of invalidCases) {
    const { code, stdout, stderr } = captureCli(tc.args, run);
    assert.equal(code, 2, tc.name);
    assert.equal(stdout, '', tc.name);
    assert.match(stderr, tc.match, tc.name);
  }

  // Default limit sanity check
  assert.equal(DEFAULT_LIMIT, 10);
});

test('AC2/AC3/AC4: sdlc-draft-issue SKILL.md defines overlap scan, four resolution paths, REST PATCH, and non-blocking fallback', () => {
  const skillText = readFileSync(path.join(REPO_ROOT, 'skills', 'sdlc-draft-issue', 'SKILL.md'), 'utf8');
  assert.match(skillText, /scripts\/find-overlapping-issues\.mjs/);
  assert.match(skillText, /overlap_check_unavailable/);
  assert.match(skillText, /Stop and reuse existing/i);
  assert.match(skillText, /Update \/ expand existing issue/i);
  assert.match(skillText, /--method PATCH/);
  assert.match(skillText, /Narrow new issue/i);
  assert.match(skillText, /Proceed separately/i);
  assert.match(skillText, /gh-issue-deps\.mjs/);
  assert.doesNotMatch(skillText, /CLAUDE_PLUGIN_ROOT|AskUserQuestion|ExitPlanMode/);
});

test('AC3: --stitch-node detects shared Stitch nodes across open issues, filters by --stitch-project, and validates IDs', () => {
  const issues = [
    {
      number: 1013,
      title: 'Refine route sheet header',
      body: '## Design Reference\n- Project ID: `proj_1`\n| Node | Title | ETag | Link |\n| --- | --- | --- | --- |\n| `node_shared` | Route Sheet | `"e1"` | https://stitch.google.com/projects/proj_1?node-id=node_shared |\n',
      labels: ['enhancement'],
      milestone: null,
    },
    {
      number: 1020,
      title: 'Unrelated backend issue',
      body: 'Nothing about Stitch here.',
      labels: ['bug'],
      milestone: null,
    },
    {
      number: 1021,
      title: 'Other project same node name',
      body: '## Design Reference\n- https://stitch.google.com/projects/proj_2?node-id=node_shared\n',
      labels: ['enhancement'],
      milestone: null,
    },
  ];
  const { run } = makeFakeRun({ pages: [issues] });

  // Node-only query (no --query) filtered to proj_1
  const res = captureCli(['--project', '/repo', '--stitch-node', 'node_shared', '--stitch-project', 'proj_1'], run);
  assert.equal(res.code, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.status, 'matches_found');
  assert.equal(parsed.stitchNodeOverlaps.length, 1);
  assert.equal(parsed.stitchNodeOverlaps[0].nodeId, 'node_shared');
  assert.deepEqual(parsed.stitchNodeOverlaps[0].issues.map((i) => i.number), [1013]);
  assert.equal(parsed.stitchNodeOverlaps[0].issues[0].etag, '"e1"');
  assert.deepEqual(parsed.candidates.map((c) => c.number), [1013]);
  assert.deepEqual(parsed.candidates[0].matchedStitchNodes, ['node_shared']);

  // --exclude removes self issue cleanly
  const excludedRes = captureCli(
    ['--project', '/repo', '--stitch-node', 'node_shared', '--stitch-project', 'proj_1', '--exclude', '1013'],
    run,
  );
  assert.equal(excludedRes.code, 0);
  const excludedParsed = JSON.parse(excludedRes.stdout);
  assert.equal(excludedParsed.status, 'no_matches');
  assert.deepEqual(excludedParsed.stitchNodeOverlaps, []);

  // Invalid Stitch IDs fail with exit 2
  const badNode = captureCli(['--project', '/repo', '--stitch-node', '../bad'], run);
  assert.equal(badNode.code, 2);
  assert.match(badNode.stderr, /invalid Stitch ID/i);
  const badProj = captureCli(['--project', '/repo', '--stitch-node', 'node_a', '--stitch-project=--out'], run);
  assert.equal(badProj.code, 2);
  assert.match(badProj.stderr, /invalid Stitch ID/i);
});
