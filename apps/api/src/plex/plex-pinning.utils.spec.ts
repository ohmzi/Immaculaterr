import {
  applyPinPolicy,
  defaultPinFlags,
  isDefaultPinPolicy,
  readPinPolicy,
  type PinPolicy,
} from './plex-pinning.utils';

const FRIEND_FLAGS = {
  promotedToRecommended: 1,
  promotedToOwnHome: 0,
  promotedToSharedHome: 1,
};
const ADMIN_FLAGS = {
  promotedToRecommended: 1,
  promotedToOwnHome: 1,
  promotedToSharedHome: 0,
};
const HIDDEN_FLAGS = {
  promotedToRecommended: 0,
  promotedToOwnHome: 0,
  promotedToSharedHome: 0,
};
const policy = (overrides: Partial<PinPolicy> = {}): PinPolicy => ({
  sharedHomeRows: true,
  excludedPlexUserIds: [],
  ...overrides,
});

describe('readPinPolicy', () => {
  it('pins everyone when nothing is saved', () => {
    expect(readPinPolicy({})).toEqual(policy());
  });

  it('reads the saved choices', () => {
    expect(
      readPinPolicy({
        plex: {
          pinning: { sharedHomeRows: false, excludedPlexUserIds: ['a', 'b'] },
        },
      }),
    ).toEqual({ sharedHomeRows: false, excludedPlexUserIds: ['a', 'b'] });
  });

  it('falls back to the defaults for values of the wrong type', () => {
    expect(
      readPinPolicy({
        plex: { pinning: { sharedHomeRows: 'no', excludedPlexUserIds: 'a' } },
      }),
    ).toEqual(policy());
  });
});

describe('isDefaultPinPolicy', () => {
  it('is true only when nothing is restricted', () => {
    expect(isDefaultPinPolicy(policy())).toBe(true);
    expect(isDefaultPinPolicy(policy({ sharedHomeRows: false }))).toBe(false);
    expect(isDefaultPinPolicy(policy({ excludedPlexUserIds: ['a'] }))).toBe(
      false,
    );
  });
});

describe('applyPinPolicy', () => {
  it('leaves the flags unchanged by default', () => {
    expect(
      applyPinPolicy({
        flags: FRIEND_FLAGS,
        policy: policy(),
        plexUserId: 'a',
        pinTarget: 'friends',
      }),
    ).toEqual(FRIEND_FLAGS);
    expect(
      applyPinPolicy({
        flags: ADMIN_FLAGS,
        policy: policy(),
        plexUserId: 'admin',
        pinTarget: 'admin',
      }),
    ).toEqual(ADMIN_FLAGS);
  });

  it('hides shared users only when shared rows are off', () => {
    const off = policy({ sharedHomeRows: false });
    expect(
      applyPinPolicy({
        flags: FRIEND_FLAGS,
        policy: off,
        plexUserId: 'a',
        pinTarget: 'friends',
      }),
    ).toEqual(HIDDEN_FLAGS);
    expect(
      applyPinPolicy({
        flags: ADMIN_FLAGS,
        policy: off,
        plexUserId: 'admin',
        pinTarget: 'admin',
      }),
    ).toEqual(ADMIN_FLAGS);
  });

  it.each([
    { pinTarget: 'friends' as const, flags: FRIEND_FLAGS },
    { pinTarget: 'admin' as const, flags: ADMIN_FLAGS },
  ])(
    'hides every row of an excluded user ($pinTarget)',
    ({ pinTarget, flags }) => {
      const excluded = policy({ excludedPlexUserIds: ['a'] });
      expect(
        applyPinPolicy({ flags, policy: excluded, plexUserId: 'a', pinTarget }),
      ).toEqual(HIDDEN_FLAGS);
      expect(
        applyPinPolicy({ flags, policy: excluded, plexUserId: 'b', pinTarget }),
      ).toEqual(flags);
    },
  );

  it('never treats a missing user id as excluded', () => {
    expect(
      applyPinPolicy({
        flags: FRIEND_FLAGS,
        policy: { sharedHomeRows: true, excludedPlexUserIds: [''] },
        plexUserId: '',
        pinTarget: 'friends',
      }),
    ).toEqual(FRIEND_FLAGS);
  });
});

describe('defaultPinFlags', () => {
  const OWN_HOME = { ...HIDDEN_FLAGS, promotedToOwnHome: 1 };
  const SHARED_HOME = { ...HIDDEN_FLAGS, promotedToSharedHome: 1 };

  it.each([
    ['default', 'admin', ADMIN_FLAGS],
    ['default', 'friends', FRIEND_FLAGS],
    ['home_only', 'admin', OWN_HOME],
    ['home_only', 'friends', SHARED_HOME],
    ['shared_home_only', 'admin', SHARED_HOME],
    ['shared_home_only', 'friends', SHARED_HOME],
  ] as const)('pins %s rows for %s', (profile, pinTarget, flags) => {
    expect(defaultPinFlags(profile, pinTarget)).toEqual(flags);
  });
});
