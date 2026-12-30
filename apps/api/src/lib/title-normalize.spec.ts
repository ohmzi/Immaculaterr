import { decodePlexTextEntities, toTitleMatchKey } from './title-normalize';

describe('toTitleMatchKey', () => {
  it('matches the old ASCII behavior', () => {
    expect(toTitleMatchKey('WALL_E: The Movie!', '')).toBe('wallethemovie');
    expect(toTitleMatchKey('  Spider-Man  2 ', ' ')).toBe('spider man 2');
  });
  it('keeps Arabic and accented letters', () => {
    expect(toTitleMatchKey('وثائقي', '')).toBe('وثائقي');
    expect(toTitleMatchKey('Amélie', '')).toBe('amélie');
  });
  it('keeps combining marks', () => {
    expect(toTitleMatchKey('हिन्दी', '')).toBe('हिन्दी');
  });
  it('returns empty for punctuation, null and undefined', () => {
    expect(toTitleMatchKey('!!! 🎬', '')).toBe('');
    expect(toTitleMatchKey(null, '')).toBe('');
    expect(toTitleMatchKey(undefined, ' ')).toBe('');
  });
});

describe('decodePlexTextEntities', () => {
  it.each([
    ['&#1608;&#1606;', 'ون'],
    ['&#x648;', 'و'],
    ['Tom &amp; Jerry', 'Tom & Jerry'],
    ['John&#39;s', "John's"],
    ['&amp;#1608;', 'و'],
    ['Plain Title', 'Plain Title'],
    ['ون', 'ون'],
    ['&unknown;', '&unknown;'],
  ])('decodes %s', (input, expected) => {
    expect(decodePlexTextEntities(input)).toBe(expected);
  });
});
