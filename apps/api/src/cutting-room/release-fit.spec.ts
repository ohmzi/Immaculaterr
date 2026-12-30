import { hasFittingRelease } from './release-fit';

const GIB = 1024 ** 3;
// Wording as returned by live Radarr v5 and Sonarr v4 for titles that have a file.
const MEETS_CUTOFF =
  'Existing file meets cutoff: WEB 1080p (WEBDL-1080p, WEBRip-1080p) [Original-Language]';
const NO_UPGRADES =
  'Existing file and the Quality profile does not allow upgrades';

const fits = (release: Record<string, unknown>, minGb = 5, maxGb = 10) =>
  hasFittingRelease([release], minGb, maxGb);

describe('hasFittingRelease', () => {
  it.each([
    ['inside the window', 7 * GIB, true],
    ['too small', 4 * GIB, false],
    ['too large', 11 * GIB, false],
    ['exactly the maximum', 10 * GIB, true],
    ['exactly the minimum', 5 * GIB, false],
    ['10.7 GB, which is under 10 GiB', 10.699e9, true],
  ])('judges a release that is %s', (_label, size, expected) => {
    expect(fits({ size, rejected: false, rejections: [] })).toBe(expected);
  });

  it.each([[[MEETS_CUTOFF]], [[NO_UPGRADES]], [[MEETS_CUTOFF, NO_UPGRADES]]])(
    'accepts a release rejected only because of the current file: %j',
    (rejections) => {
      expect(fits({ size: 7 * GIB, rejected: true, rejections })).toBe(true);
    },
  );

  it.each([
    [['Wrong movie']],
    [[MEETS_CUTOFF, 'WEBDL-2160p is not wanted in profile']],
    [['Unable to determine release group for the existing file']],
    [[]],
    [undefined],
    [[{ reason: MEETS_CUTOFF }]],
  ])('refuses a release rejected with %j', (rejections) => {
    expect(fits({ size: 7 * GIB, rejected: true, rejections })).toBe(false);
  });

  it('refuses a release without a usable size, and an empty list', () => {
    expect(fits({ rejected: false, rejections: [] })).toBe(false);
    expect(fits({ size: Number.NaN, rejected: false })).toBe(false);
    expect(hasFittingRelease([], 5, 10)).toBe(false);
  });

  it('needs only one fitting release', () => {
    expect(
      hasFittingRelease(
        [
          { size: 40 * GIB, rejected: false },
          { size: 7 * GIB, rejected: true, rejections: [MEETS_CUTOFF] },
        ],
        5,
        10,
      ),
    ).toBe(true);
  });
});
