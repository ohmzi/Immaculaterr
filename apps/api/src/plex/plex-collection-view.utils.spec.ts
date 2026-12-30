import {
  readCollectionViewMode,
  toPlexCollectionMode,
} from './plex-collection-view.utils';

describe('readCollectionViewMode', () => {
  it.each([
    ['missing settings', {}],
    ['a non-string value', { plex: { collections: { libraryViewMode: 2 } } }],
    ['an unknown value', { plex: { collections: { libraryViewMode: 'x' } } }],
    ['a malformed parent', { plex: { collections: 'hideItems' } }],
  ])('reads %s as default', (_label, settings) => {
    expect(readCollectionViewMode(settings)).toBe('default');
  });

  it('reads a saved mode', () => {
    expect(
      readCollectionViewMode({
        plex: { collections: { libraryViewMode: 'hideItems' } },
      }),
    ).toBe('hideItems');
  });
});

describe('toPlexCollectionMode', () => {
  it.each([
    ['default', -1],
    ['hideCollection', 0],
    ['hideItems', 1],
    ['showBoth', 2],
  ] as const)('maps %s to %i', (mode, expected) => {
    expect(toPlexCollectionMode(mode)).toBe(expected);
  });
});
