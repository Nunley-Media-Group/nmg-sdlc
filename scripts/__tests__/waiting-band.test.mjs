import { describe, expect, it } from '@jest/globals';

import { waitingBandLines } from '../../src/host-events.mjs';

// The band's pure line function (#688). The hooks module's Bun scenarios drive the same rows through the host; these
// scenarios cover the lines the function itself decides, so the Jest coverage proof reaches waitingBandLines.
const REPORT_LINE = 'nmg-sdlc: report 3 for #686 verify waits for this session to go idle';
const SHORT_REPORT_LINE = 'nmg-sdlc: report 3 waits for this session to go idle';
const CONTINUE_LINE = (listed) => `nmg-sdlc: write-spec published ${listed}; the Continue picker opens when the prompt box is empty`;

describe('@SCN001 #688 a held report is named in the band', () => {
  it('names the issue and stage of a report whose file names both', () => {
    expect(waitingBandLines({ report: { seq: 3, issue: 686, stage: 'verify' } })).toEqual([REPORT_LINE]);
  });

  // A report file that does not read, or names no positive integer issue or no non-empty stage, names neither.
  const UNNAMED = [
    { label: 'neither field', report: { seq: 3, issue: undefined, stage: undefined } },
    { label: 'a zero issue', report: { seq: 3, issue: 0, stage: 'verify' } },
    { label: 'an issue that is not a number', report: { seq: 3, issue: '686', stage: 'verify' } },
    { label: 'an empty stage', report: { seq: 3, issue: 686, stage: '' } },
  ];
  UNNAMED.forEach(({ label, report }) => {
    it(`names neither the issue nor the stage when the report names ${label}`, () => {
      expect(waitingBandLines({ report })).toEqual([SHORT_REPORT_LINE]);
    });
  });
});

describe('@SCN002 #688 a pending write-spec continuation is named in the band', () => {
  const CASES = [
    { published: [{ issue: 687, slug: 'a' }], listed: '#687' },
    { published: [{ issue: 687, slug: 'a' }, { issue: 688, slug: 'b' }], listed: '#687, #688' },
  ];
  CASES.forEach(({ published, listed }) => {
    it(`names ${listed} in publication order while the continuation is pending`, () => {
      expect(waitingBandLines({ published, continuationPending: true })).toEqual([CONTINUE_LINE(listed)]);
    });
  });
});

describe('@SCN003 #688 nothing waiting draws no row', () => {
  it('returns no lines when no report is held and no continuation is pending', () => {
    expect(waitingBandLines()).toEqual([]);
    expect(waitingBandLines({ report: null, published: [{ issue: 687, slug: 'a' }], continuationPending: false })).toEqual([]);
    expect(waitingBandLines({ report: null, published: [], continuationPending: true })).toEqual([]);
  });
});

describe('@SCN004 #688 both rows are shown, report first', () => {
  it('returns the report line before the continuation line', () => {
    expect(waitingBandLines({
      report: { seq: 3, issue: 686, stage: 'verify' },
      published: [{ issue: 687, slug: 'a' }],
      continuationPending: true,
    })).toEqual([REPORT_LINE, CONTINUE_LINE('#687')]);
  });
});
