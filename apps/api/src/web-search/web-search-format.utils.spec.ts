import { formatWebSearchResultsForPrompt } from './web-search-format.utils';

describe('formatWebSearchResultsForPrompt', () => {
  it('numbers results and leaves out missing parts', () => {
    expect(
      formatWebSearchResultsForPrompt([
        { title: 'One', snippet: 'First', link: 'https://a.test' },
        { title: '', snippet: 'Untitled', link: 'https://b.test' },
        { title: 'No link', snippet: 'x', link: '' },
        { title: 'No snippet', snippet: '', link: 'https://c.test' },
      ]),
    ).toBe(
      [
        '1. One\nSnippet: First\nLink: https://a.test\n',
        '2. (untitled)\nSnippet: Untitled\nLink: https://b.test\n',
        '4. No snippet\nLink: https://c.test',
      ].join('\n'),
    );
  });
});
