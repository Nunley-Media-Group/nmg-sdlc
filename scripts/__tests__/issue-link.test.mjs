import { describe, expect, it } from '@jest/globals';

import { issueLinkNumber, parseGitHubRemote } from '../../src/host-events.mjs';

// The issue-link menu's pure matching (#690). The hooks module's Bun scenarios drive the same menu through the host;
// these scenarios cover the remote and link forms the helpers themselves decide, so the Jest coverage proof reaches
// parseGitHubRemote and issueLinkNumber.
const REPOSITORY = { owner: 'Nunley-Media-Group', repo: 'nmg-sdlc' };
const ISSUE_HREF = 'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690';

describe('@SCN001 #690 an issue link of this repository gets three rows', () => {
  // Each GitHub remote form, with or without `.git`, a trailing `/` or surrounding whitespace, names the repository.
  const REMOTES = [
    'https://github.com/Nunley-Media-Group/nmg-sdlc.git',
    'https://github.com/Nunley-Media-Group/nmg-sdlc',
    'https://github.com/Nunley-Media-Group/nmg-sdlc/',
    'git@github.com:Nunley-Media-Group/nmg-sdlc.git',
    'ssh://git@github.com/Nunley-Media-Group/nmg-sdlc',
    'https://github.com/Nunley-Media-Group/nmg-sdlc.git\n',
  ];
  REMOTES.forEach((remote) => {
    it(`reads ${JSON.stringify(remote)} as the repository`, () => {
      expect(parseGitHubRemote(remote)).toEqual(REPOSITORY);
    });
  });

  // An issue link of the repository, in any case and followed by the end, `/`, `?` or `#`, names its issue.
  const LINKS = [
    ISSUE_HREF,
    'https://github.com/nunley-media-group/NMG-SDLC/issues/690',
    'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690/',
    'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690?q=1',
    'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690#issuecomment-1',
  ];
  LINKS.forEach((href) => {
    it(`reads issue 690 from ${href}`, () => {
      expect(issueLinkNumber(href, REPOSITORY)).toBe(690);
    });
  });
});

describe('@SCN003 #690 other links and targets add no rows', () => {
  const OTHER = [
    { label: 'a pull request link', href: 'https://github.com/Nunley-Media-Group/nmg-sdlc/pull/700' },
    { label: 'an issue link of another repository', href: 'https://github.com/Nunley-Media-Group/other-repo/issues/690' },
    { label: 'an issue number followed by letters', href: 'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/690abc' },
    { label: 'a link to another site', href: 'https://example.com/issues/690' },
    { label: 'an issue number with a leading zero', href: 'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/0690' },
    { label: 'an issue number beyond a safe integer', href: 'https://github.com/Nunley-Media-Group/nmg-sdlc/issues/99999999999999999999' },
    { label: 'no link', href: undefined },
    { label: 'a link that is not a string', href: 690 },
  ];
  OTHER.forEach(({ label, href }) => {
    it(`names no issue for ${label}`, () => {
      expect(issueLinkNumber(href, REPOSITORY)).toBeNull();
    });
  });
});

describe('@SCN004 #690 an unusable remote adds no rows', () => {
  const UNUSABLE = [
    { label: 'a GitLab remote', remote: 'https://gitlab.com/group/nmg-sdlc.git' },
    { label: 'an empty remote', remote: '' },
    { label: 'a remote with no repository', remote: 'https://github.com/Nunley-Media-Group' },
    { label: 'no remote', remote: undefined },
    { label: 'a remote that is not a string', remote: { url: 'https://github.com/Nunley-Media-Group/nmg-sdlc' } },
  ];
  UNUSABLE.forEach(({ label, remote }) => {
    it(`reads no repository from ${label}`, () => {
      expect(parseGitHubRemote(remote)).toBeNull();
    });
  });

  it('names no issue when the repository could not be read', () => {
    expect(issueLinkNumber(ISSUE_HREF, parseGitHubRemote('https://gitlab.com/group/nmg-sdlc.git'))).toBeNull();
    expect(issueLinkNumber(ISSUE_HREF, null)).toBeNull();
  });
});
