import { resolveWebSearchConfig } from './web-search-config.utils';

const GOOGLE_SETTINGS = { google: { enabled: true, searchEngineId: 'cse-1' } };
const GOOGLE_SECRETS = { google: { apiKey: 'google-key' } };
const GOOGLE_CONFIG = {
  provider: 'google',
  apiKey: 'google-key',
  searchEngineId: 'cse-1',
};
const KEENABLE_SECRETS = { keenable: { apiKey: 'keen-key' } };

describe('resolveWebSearchConfig', () => {
  it('prefers keenable when it is enabled and has a key', () => {
    expect(
      resolveWebSearchConfig(
        { ...GOOGLE_SETTINGS, keenable: { enabled: true } },
        { ...GOOGLE_SECRETS, ...KEENABLE_SECRETS },
      ),
    ).toEqual({ provider: 'keenable', apiKey: 'keen-key' });
  });

  it.each([
    ['enabled without a key', { keenable: { enabled: true } }, {}],
    ['disabled', { keenable: { enabled: false } }, KEENABLE_SECRETS],
    ['never switched on', {}, KEENABLE_SECRETS],
  ])('uses google when keenable is %s', (_case, settings, secrets) => {
    expect(
      resolveWebSearchConfig(
        { ...GOOGLE_SETTINGS, ...settings },
        { ...GOOGLE_SECRETS, ...secrets },
      ),
    ).toEqual(GOOGLE_CONFIG);
  });

  it.each([
    ['nothing is configured', {}, {}],
    ['google is disabled', { google: { searchEngineId: 'c' } }, GOOGLE_SECRETS],
    ['google has no key', GOOGLE_SETTINGS, {}],
    [
      'the google engine id is only in secrets',
      { google: { enabled: true } },
      { google: { apiKey: 'google-key', searchEngineId: 'cse-1' } },
    ],
  ])('returns null when %s', (_case, settings, secrets) => {
    expect(resolveWebSearchConfig(settings, secrets)).toBeNull();
  });
});
