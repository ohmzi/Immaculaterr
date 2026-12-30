import { PlexUsersService } from './plex-users.service';

describe('PlexUsersService title precedence', () => {
  function createService() {
    const prisma = {
      plexUser: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        create: jest.fn(),
      },
      $transaction: jest.fn(),
      $executeRaw: jest.fn(),
      user: {
        findFirst: jest.fn(),
      },
    };

    const settingsService = {
      getInternalSettings: jest.fn(),
    };
    const plexService = {
      whoami: jest.fn(),
    };

    const service = new PlexUsersService(
      prisma as never,
      settingsService as never,
      plexService as never,
    );

    return {
      service,
      prisma,
    };
  }

  it('keeps existing display title when incoming shared title is username style', async () => {
    const { service, prisma } = createService();
    prisma.plexUser.findUnique.mockResolvedValue({
      id: 'plex-user-1',
      plexAccountId: 691675664,
      plexAccountTitle: 'plex laking',
      isAdmin: false,
    });
    prisma.plexUser.findFirst.mockResolvedValue(null);
    prisma.plexUser.update.mockImplementation(async (input: unknown) => {
      const obj = input as { data: { plexAccountTitle: string } };
      return {
        id: 'plex-user-1',
        plexAccountId: 691675664,
        plexAccountTitle: obj.data.plexAccountTitle,
        isAdmin: false,
      };
    });

    const user = await service.getOrCreateByPlexAccount({
      plexAccountId: 691675664,
      plexAccountTitle: 'plexlaking',
    });

    expect(user?.plexAccountTitle).toBe('plex laking');
  });

  it('upgrades Unknown title when a concrete title arrives', async () => {
    const { service, prisma } = createService();
    prisma.plexUser.findUnique.mockResolvedValue({
      id: 'plex-user-1',
      plexAccountId: 691675664,
      plexAccountTitle: 'Unknown',
      isAdmin: false,
    });
    prisma.plexUser.findFirst.mockResolvedValue(null);
    prisma.plexUser.update.mockImplementation(async (input: unknown) => {
      const obj = input as { data: { plexAccountTitle: string } };
      return {
        id: 'plex-user-1',
        plexAccountId: 691675664,
        plexAccountTitle: obj.data.plexAccountTitle,
        isAdmin: false,
      };
    });

    const user = await service.getOrCreateByPlexAccount({
      plexAccountId: 691675664,
      plexAccountTitle: 'plexlaking',
    });

    expect(user?.plexAccountTitle).toBe('plexlaking');
  });
});

type StoredUser = {
  id: string;
  plexAccountId: number | null;
  plexAccountTitle: string;
  isAdmin: boolean;
};

describe('PlexUsersService names stored with entity codes', () => {
  // `&#1605;&#1581;&#1605;&#1583;` is how older versions stored `محمد`.
  const ENCODED = '&#1605;&#1581;&#1605;&#1583;';
  const NAME = 'محمد';

  function createServiceWithUsers(stored: StoredUser[]) {
    const users = new Map(stored.map((user) => [user.id, { ...user }]));
    const find = (match: (user: StoredUser) => boolean) =>
      Promise.resolve([...users.values()].find(match) ?? null);
    const plexUser = {
      findUnique: jest.fn(({ where }: { where: { plexAccountId: number } }) =>
        find((user) => user.plexAccountId === where.plexAccountId),
      ),
      findFirst: jest.fn(({ where }: { where: { plexAccountTitle: string } }) =>
        find((user) => user.plexAccountTitle === where.plexAccountTitle),
      ),
      findMany: jest.fn(
        ({
          where,
        }: {
          where: {
            plexAccountTitle: { contains: string };
            plexAccountId?: null;
          };
        }) =>
          Promise.resolve(
            [...users.values()].filter(
              (user) =>
                user.plexAccountTitle.includes(
                  where.plexAccountTitle.contains,
                ) &&
                (where.plexAccountId === undefined ||
                  user.plexAccountId === where.plexAccountId),
            ),
          ),
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<StoredUser>;
        }) => {
          const next = { ...users.get(where.id)!, ...data };
          users.set(where.id, next);
          return Promise.resolve(next);
        },
      ),
      create: jest.fn(({ data }: { data: Omit<StoredUser, 'id'> }) => {
        const created = { id: `created-${users.size}`, ...data };
        users.set(created.id, created);
        return Promise.resolve(created);
      }),
      delete: jest.fn(({ where }: { where: { id: string } }) => {
        users.delete(where.id);
        return Promise.resolve();
      }),
    };
    const library = { updateMany: jest.fn().mockResolvedValue({ count: 0 }) };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      immaculateTasteMovieLibrary: library,
      immaculateTasteShowLibrary: library,
      watchedMovieRecommendationLibrary: library,
      watchedShowRecommendationLibrary: library,
      plexUser,
    };
    const prisma = {
      plexUser,
      $transaction: jest.fn((run: (client: typeof tx) => Promise<void>) =>
        run(tx),
      ),
    };
    const service = new PlexUsersService(
      prisma as never,
      {} as never,
      {} as never,
    );
    return { service, users };
  }

  const user = (overrides: Partial<StoredUser> = {}): StoredUser => ({
    id: 'user-1',
    plexAccountId: 11,
    plexAccountTitle: ENCODED,
    isAdmin: false,
    ...overrides,
  });

  it.each([
    [ENCODED, NAME],
    ['John&#39;s TV', "John's TV"],
    ['Tom&amp;Jerry', 'Tom&Jerry'],
  ])(
    'saves the clean name when %s is found by account id',
    async (stored, clean) => {
      const { service, users } = createServiceWithUsers([
        user({ plexAccountTitle: stored }),
      ]);

      const result = await service.getOrCreateByPlexAccount({
        plexAccountId: 11,
        plexAccountTitle: clean,
      });

      expect(result).toMatchObject({ id: 'user-1', plexAccountTitle: clean });
      expect(users.size).toBe(1);
    },
  );

  it('finds the stored user by name alone instead of creating a duplicate', async () => {
    const { service, users } = createServiceWithUsers([user()]);

    const result = await service.getOrCreateByPlexAccount({
      plexAccountTitle: NAME,
    });

    expect(result).toMatchObject({
      id: 'user-1',
      plexAccountId: 11,
      plexAccountTitle: NAME,
    });
    expect(users.size).toBe(1);
  });

  it('decodes an incoming name saved in the input of an older run', async () => {
    const { service, users } = createServiceWithUsers([
      user({ plexAccountTitle: NAME }),
    ]);

    const result = await service.getOrCreateByPlexAccount({
      plexAccountTitle: ENCODED,
    });

    expect(result).toMatchObject({ id: 'user-1', plexAccountTitle: NAME });
    expect(users.size).toBe(1);
  });

  it('links an account id to the stored user that has none', async () => {
    const { service, users } = createServiceWithUsers([
      user({ plexAccountId: null }),
    ]);

    const result = await service.getOrCreateByPlexAccount({
      plexAccountId: 11,
      plexAccountTitle: NAME,
    });

    expect(result).toMatchObject({ id: 'user-1', plexAccountId: 11 });
    expect(users.size).toBe(1);
  });

  it('never takes over a stored user that belongs to another account', async () => {
    const { service, users } = createServiceWithUsers([user()]);

    const result = await service.getOrCreateByPlexAccount({
      plexAccountId: 22,
      plexAccountTitle: NAME,
    });

    expect(result?.id).not.toBe('user-1');
    expect(users.get('user-1')).toMatchObject({ plexAccountId: 11 });
  });

  it('creates a new user when no stored name matches after decoding', async () => {
    const { service, users } = createServiceWithUsers([user()]);

    const result = await service.getOrCreateByPlexAccount({
      plexAccountTitle: 'سارة',
    });

    expect(result?.id).not.toBe('user-1');
    expect(users.size).toBe(2);
  });
});
