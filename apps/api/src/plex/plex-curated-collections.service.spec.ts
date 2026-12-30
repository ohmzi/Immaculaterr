import type { CollectionViewMode } from './plex-collection-view.utils';
import { basename } from 'node:path';
import { CollectionArtworkService } from './collection-artwork.service';
import { PlexCuratedCollectionsService } from './plex-curated-collections.service';
import type { PinPolicy } from './plex-pinning.utils';
import type { PlexServerService } from './plex-server.service';

type SetCollectionHubVisibilityParams = Parameters<
  PlexServerService['setCollectionHubVisibility']
>[0];
type MoveHubRowParams = Parameters<PlexServerService['moveHubRow']>[0];
type AddItemToCollectionParams = Parameters<
  PlexServerService['addItemToCollection']
>[0];

function createTestCtx() {
  return {
    dryRun: false,
    info: jest.fn(() => Promise.resolve(undefined)),
    warn: jest.fn(() => Promise.resolve(undefined)),
    debug: jest.fn(() => Promise.resolve(undefined)),
    patchSummary: jest.fn(() => Promise.resolve(undefined)),
  };
}

type PinCuratedCollectionHubsParams = {
  ctx: ReturnType<typeof createTestCtx>;
  baseUrl: string;
  token: string;
  librarySectionKey: string;
  mediaType: 'movie' | 'tv';
  pinTarget: 'admin' | 'friends';
  primaryCollectionName?: string;
  pinVisibilityProfile?: 'default' | 'home_only' | 'shared_home_only';
  pinPolicy?: PinPolicy;
  plexUserId?: string;
  collectionHubOrder: string[];
  preferredHubTargets?: Array<{
    collectionName: string;
    collectionKey: string;
  }>;
};

async function callPinCuratedCollectionHubs(
  service: PlexCuratedCollectionsService,
  params: PinCuratedCollectionHubsParams,
) {
  const internal = service as unknown as {
    pinCuratedCollectionHubs: (
      params: PinCuratedCollectionHubsParams & {
        primaryCollectionName: string;
        primaryPinVisibilityProfile:
          | 'default'
          | 'home_only'
          | 'shared_home_only';
      },
    ) => Promise<void>;
  };
  await internal.pinCuratedCollectionHubs({
    ...params,
    primaryCollectionName:
      params.primaryCollectionName ?? params.collectionHubOrder[0] ?? '',
    primaryPinVisibilityProfile: params.pinVisibilityProfile ?? 'default',
  });
}

function createCollectionArtworkStub() {
  return {
    resolveArtworkPaths: jest.fn(() =>
      Promise.resolve({
        poster: null,
        background: null,
      }),
    ),
  };
}

describe('PlexCuratedCollectionsService hub pinning', () => {
  it('pins admin target to recommended+home and reorders as 1,2,3', async () => {
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() =>
        Promise.resolve([
          {
            ratingKey: '11',
            title: 'Based on your recently watched Movie (Alice)',
          },
          { ratingKey: '12', title: 'Change of Movie Taste (Alice)' },
          {
            ratingKey: '13',
            title: 'Inspired by your Immaculate Taste in Movies (Alice)',
          },
        ]),
      ),
      setCollectionHubVisibility: jest.fn<
        Promise<undefined>,
        [SetCollectionHubVisibilityParams]
      >(() => Promise.resolve(undefined)),
      getCollectionHubIdentifier: jest.fn(
        (args: { collectionRatingKey: string }) =>
          Promise.resolve(`hub-${args.collectionRatingKey}`),
      ),
      moveHubRow: jest.fn<Promise<undefined>, [MoveHubRowParams]>(() =>
        Promise.resolve(undefined),
      ),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    await callPinCuratedCollectionHubs(service, {
      ctx,
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '1',
      mediaType: 'movie',
      pinTarget: 'admin',
      // Intentionally old/wrong order to verify it is normalized before pinning.
      collectionHubOrder: [
        'Based on your recently watched Movie (Alice)',
        'Inspired by your Immaculate Taste in Movies (Alice)',
        'Change of Movie Taste (Alice)',
      ],
    });

    expect(plexServer.setCollectionHubVisibility).toHaveBeenCalledTimes(3);
    for (const call of plexServer.setCollectionHubVisibility.mock.calls) {
      expect(call[0]).toMatchObject({
        promotedToRecommended: 1,
        promotedToOwnHome: 1,
        promotedToSharedHome: 0,
      });
    }

    expect(plexServer.moveHubRow).toHaveBeenCalledTimes(3);
    expect(plexServer.moveHubRow.mock.calls[0][0]).toMatchObject({
      identifier: 'hub-13',
      after: null,
    });
    expect(plexServer.moveHubRow.mock.calls[1][0]).toMatchObject({
      identifier: 'hub-12',
      after: null,
    });
    expect(plexServer.moveHubRow.mock.calls[2][0]).toMatchObject({
      identifier: 'hub-11',
      after: null,
    });
  });

  it('pins friends target to recommended+shared home and matches by base when suffix differs', async () => {
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() =>
        Promise.resolve([
          {
            ratingKey: '31',
            title: 'Inspired by your Immaculate Taste in Shows (Bob)',
          },
          {
            ratingKey: '32',
            title: 'Based on your recently watched Show (Bob)',
          },
          { ratingKey: '33', title: 'Change of Show Taste (Bob)' },
        ]),
      ),
      setCollectionHubVisibility: jest.fn<
        Promise<undefined>,
        [SetCollectionHubVisibilityParams]
      >(() => Promise.resolve(undefined)),
      getCollectionHubIdentifier: jest.fn(
        (args: { collectionRatingKey: string }) =>
          Promise.resolve(`hub-${args.collectionRatingKey}`),
      ),
      moveHubRow: jest.fn<Promise<undefined>, [MoveHubRowParams]>(() =>
        Promise.resolve(undefined),
      ),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    await callPinCuratedCollectionHubs(service, {
      ctx,
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '2',
      mediaType: 'tv',
      pinTarget: 'friends',
      // Requested for a different user; fallback should still match Bob's rows by base type.
      collectionHubOrder: [
        'Based on your recently watched Show (Alice)',
        'Change of Show Taste (Alice)',
        'Inspired by your Immaculate Taste in Shows (Alice)',
      ],
    });

    expect(plexServer.setCollectionHubVisibility).toHaveBeenCalledTimes(3);
    for (const call of plexServer.setCollectionHubVisibility.mock.calls) {
      expect(call[0]).toMatchObject({
        promotedToRecommended: 1,
        promotedToOwnHome: 0,
        promotedToSharedHome: 1,
      });
    }

    expect(plexServer.moveHubRow).toHaveBeenCalledTimes(3);
    expect(plexServer.moveHubRow.mock.calls[0][0]).toMatchObject({
      identifier: 'hub-31',
      after: null,
    });
    expect(plexServer.moveHubRow.mock.calls[1][0]).toMatchObject({
      identifier: 'hub-33',
      after: null,
    });
    expect(plexServer.moveHubRow.mock.calls[2][0]).toMatchObject({
      identifier: 'hub-32',
      after: null,
    });
  });

  it('supports home-only visibility overrides for admin and shared users', async () => {
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() =>
        Promise.resolve([
          {
            ratingKey: '71',
            title: 'Fresh Out Of The Oven (Alice)',
          },
        ]),
      ),
      setCollectionHubVisibility: jest.fn<
        Promise<undefined>,
        [SetCollectionHubVisibilityParams]
      >(() => Promise.resolve(undefined)),
      getCollectionHubIdentifier: jest.fn(() => Promise.resolve('hub-71')),
      moveHubRow: jest.fn<Promise<undefined>, [MoveHubRowParams]>(() =>
        Promise.resolve(undefined),
      ),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    await callPinCuratedCollectionHubs(service, {
      ctx,
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '1',
      mediaType: 'movie',
      pinTarget: 'admin',
      pinVisibilityProfile: 'home_only',
      collectionHubOrder: ['Fresh Out Of The Oven (Alice)'],
    });
    await callPinCuratedCollectionHubs(service, {
      ctx,
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '1',
      mediaType: 'movie',
      pinTarget: 'friends',
      pinVisibilityProfile: 'shared_home_only',
      collectionHubOrder: ['Fresh Out Of The Oven (Alice)'],
    });

    expect(plexServer.setCollectionHubVisibility).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        promotedToRecommended: 0,
        promotedToOwnHome: 1,
        promotedToSharedHome: 0,
      }),
    );
    expect(plexServer.setCollectionHubVisibility).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        promotedToRecommended: 0,
        promotedToOwnHome: 0,
        promotedToSharedHome: 1,
      }),
    );
  });

  it('keeps other curated rows on default visibility when Fresh Out is ordered last', async () => {
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() =>
        Promise.resolve([
          {
            ratingKey: '81',
            title: 'Based on your recently watched Movie (Alice)',
          },
          { ratingKey: '82', title: 'Change of Movie Taste (Alice)' },
          {
            ratingKey: '83',
            title: 'Inspired by your Immaculate Taste in Movies (Alice)',
          },
          {
            ratingKey: '84',
            title: 'Fresh Out Of The Oven (Alice)',
          },
        ]),
      ),
      setCollectionHubVisibility: jest.fn<
        Promise<undefined>,
        [SetCollectionHubVisibilityParams]
      >(() => Promise.resolve(undefined)),
      getCollectionHubIdentifier: jest.fn(
        (args: { collectionRatingKey: string }) =>
          Promise.resolve(`hub-${args.collectionRatingKey}`),
      ),
      moveHubRow: jest.fn<Promise<undefined>, [MoveHubRowParams]>(() =>
        Promise.resolve(undefined),
      ),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    await callPinCuratedCollectionHubs(service, {
      ctx,
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '1',
      mediaType: 'movie',
      pinTarget: 'friends',
      primaryCollectionName: 'Fresh Out Of The Oven (Alice)',
      pinVisibilityProfile: 'shared_home_only',
      collectionHubOrder: [
        'Based on your recently watched Movie (Alice)',
        'Change of Movie Taste (Alice)',
        'Inspired by your Immaculate Taste in Movies (Alice)',
        'Fresh Out Of The Oven (Alice)',
      ],
    });

    expect(plexServer.setCollectionHubVisibility).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        promotedToRecommended: 1,
        promotedToOwnHome: 0,
        promotedToSharedHome: 1,
      }),
    );
    expect(plexServer.setCollectionHubVisibility).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        promotedToRecommended: 1,
        promotedToOwnHome: 0,
        promotedToSharedHome: 1,
      }),
    );
    expect(plexServer.setCollectionHubVisibility).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        promotedToRecommended: 1,
        promotedToOwnHome: 0,
        promotedToSharedHome: 1,
      }),
    );
    expect(plexServer.setCollectionHubVisibility).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        promotedToRecommended: 0,
        promotedToOwnHome: 0,
        promotedToSharedHome: 1,
      }),
    );
  });

  it('retries hub target resolution when a freshly rebuilt collection is not visible on first list call', async () => {
    const firstList = [
      {
        ratingKey: '41',
        title: 'Based on your recently watched Movie (plex laking)',
      },
      { ratingKey: '42', title: 'Change of Movie Taste (plex laking)' },
    ];
    const secondList = [
      ...firstList,
      {
        ratingKey: '43',
        title: 'Inspired by your Immaculate Taste in Movies (plex laking)',
      },
    ];

    const plexServer = {
      listCollectionsForSectionKey: jest
        .fn()
        .mockResolvedValueOnce(firstList)
        .mockResolvedValue(secondList),
      setCollectionHubVisibility: jest.fn<
        Promise<undefined>,
        [SetCollectionHubVisibilityParams]
      >(() => Promise.resolve(undefined)),
      getCollectionHubIdentifier: jest.fn(
        (args: { collectionRatingKey: string }) =>
          Promise.resolve(`hub-${args.collectionRatingKey}`),
      ),
      moveHubRow: jest.fn<Promise<undefined>, [MoveHubRowParams]>(() =>
        Promise.resolve(undefined),
      ),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    await callPinCuratedCollectionHubs(service, {
      ctx,
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '1',
      mediaType: 'movie',
      pinTarget: 'friends',
      collectionHubOrder: [
        'Based on your recently watched Movie (plex laking)',
        'Change of Movie Taste (plex laking)',
        'Inspired by your Immaculate Taste in Movies (plex laking)',
      ],
    });

    expect(plexServer.listCollectionsForSectionKey).toHaveBeenCalledTimes(2);
    expect(plexServer.setCollectionHubVisibility).toHaveBeenCalledTimes(3);
    expect(plexServer.moveHubRow).toHaveBeenCalledTimes(3);
  });

  it('pins the freshly rebuilt collection using preferred key even when list endpoint still misses it', async () => {
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() =>
        Promise.resolve([
          {
            ratingKey: '61',
            title: 'Based on your recently watched Movie (plex laking)',
          },
          { ratingKey: '62', title: 'Change of Movie Taste (plex laking)' },
        ]),
      ),
      setCollectionHubVisibility: jest.fn<
        Promise<undefined>,
        [SetCollectionHubVisibilityParams]
      >(() => Promise.resolve(undefined)),
      getCollectionHubIdentifier: jest
        .fn()
        .mockImplementation((args: { collectionRatingKey: string }) => {
          if (args.collectionRatingKey === '63') {
            // Simulate eventual consistency in hub manage endpoint.
            const getCollectionHubIdentifierMock =
              plexServer.getCollectionHubIdentifier;
            const seen = getCollectionHubIdentifierMock.mock.calls.filter(
              (call: Array<{ collectionRatingKey: string }>) =>
                call[0].collectionRatingKey === '63',
            ).length;
            return Promise.resolve(seen >= 2 ? 'hub-63' : null);
          }
          return Promise.resolve(`hub-${args.collectionRatingKey}`);
        }),
      moveHubRow: jest.fn<Promise<undefined>, [MoveHubRowParams]>(() =>
        Promise.resolve(undefined),
      ),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    await callPinCuratedCollectionHubs(service, {
      ctx,
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '1',
      mediaType: 'movie',
      pinTarget: 'friends',
      collectionHubOrder: [
        'Based on your recently watched Movie (plex laking)',
        'Change of Movie Taste (plex laking)',
        'Inspired by your Immaculate Taste in Movies (plex laking)',
      ],
      preferredHubTargets: [
        {
          collectionName:
            'Inspired by your Immaculate Taste in Movies (plex laking)',
          collectionKey: '63',
        },
      ],
    });

    expect(plexServer.listCollectionsForSectionKey).toHaveBeenCalledTimes(1);
    expect(plexServer.setCollectionHubVisibility).toHaveBeenCalledTimes(3);
    expect(plexServer.setCollectionHubVisibility).toHaveBeenCalledWith(
      expect.objectContaining({
        collectionRatingKey: '63',
        promotedToSharedHome: 1,
        promotedToOwnHome: 0,
        promotedToRecommended: 1,
      }),
    );
    expect(plexServer.moveHubRow).toHaveBeenCalledTimes(3);
    expect(plexServer.moveHubRow.mock.calls[0][0]).toMatchObject({
      identifier: 'hub-63',
      after: null,
    });
  });
});

describe('PlexCuratedCollectionsService pin policy', () => {
  const ALLOW_ALL: PinPolicy = {
    sharedHomeRows: true,
    excludedPlexUserIds: [],
  };
  const SHARED_ROWS_OFF: PinPolicy = { ...ALLOW_ALL, sharedHomeRows: false };
  const ALICE_EXCLUDED: PinPolicy = {
    ...ALLOW_ALL,
    excludedPlexUserIds: ['alice-id'],
  };
  const HIDDEN = {
    promotedToRecommended: 0,
    promotedToOwnHome: 0,
    promotedToSharedHome: 0,
  };

  async function pin(params: {
    collections: Array<{ ratingKey: string; title: string }>;
    collectionHubOrder: string[];
    pinTarget: 'admin' | 'friends';
    pinPolicy?: PinPolicy;
    plexUserId?: string;
  }) {
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() =>
        Promise.resolve(params.collections),
      ),
      setCollectionHubVisibility: jest.fn<
        Promise<undefined>,
        [SetCollectionHubVisibilityParams]
      >(() => Promise.resolve(undefined)),
      getCollectionHubIdentifier: jest.fn(
        (args: { collectionRatingKey: string }) =>
          Promise.resolve(`hub-${args.collectionRatingKey}`),
      ),
      moveHubRow: jest.fn<Promise<undefined>, [MoveHubRowParams]>(() =>
        Promise.resolve(undefined),
      ),
    };
    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    await callPinCuratedCollectionHubs(service, {
      ctx: createTestCtx(),
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      librarySectionKey: '1',
      mediaType: 'movie',
      pinTarget: params.pinTarget,
      collectionHubOrder: params.collectionHubOrder,
      plexUserId: params.plexUserId ?? 'alice-id',
      ...(params.pinPolicy ? { pinPolicy: params.pinPolicy } : {}),
    });
    return {
      flags: Object.fromEntries(
        plexServer.setCollectionHubVisibility.mock.calls.map(([call]) => [
          call.collectionRatingKey,
          {
            promotedToRecommended: call.promotedToRecommended,
            promotedToOwnHome: call.promotedToOwnHome,
            promotedToSharedHome: call.promotedToSharedHome,
          },
        ]),
      ),
      moved: plexServer.moveHubRow.mock.calls.map(([call]) => call.identifier),
    };
  }

  const ALICE_TASTE = 'Change of Movie Taste (Alice)';
  const ALICE_FRESH = 'Fresh Out Of The Oven (Alice)';
  const aliceRows = {
    collections: [
      { ratingKey: '1', title: ALICE_TASTE },
      { ratingKey: '2', title: ALICE_FRESH },
    ],
    collectionHubOrder: [ALICE_TASTE, ALICE_FRESH],
  };

  it('unpins shared rows, Fresh Out included, when shared rows are off', async () => {
    const { flags, moved } = await pin({
      ...aliceRows,
      pinTarget: 'friends',
      pinPolicy: SHARED_ROWS_OFF,
    });

    expect(flags).toEqual({ '1': HIDDEN, '2': HIDDEN });
    expect(moved).toEqual([]);
  });

  it('keeps admin rows pinned when shared rows are off', async () => {
    const { flags, moved } = await pin({
      ...aliceRows,
      pinTarget: 'admin',
      pinPolicy: SHARED_ROWS_OFF,
    });

    expect(flags).toEqual({
      '1': {
        promotedToRecommended: 1,
        promotedToOwnHome: 1,
        promotedToSharedHome: 0,
      },
      '2': {
        promotedToRecommended: 0,
        promotedToOwnHome: 1,
        promotedToSharedHome: 0,
      },
    });
    expect(moved).toHaveLength(2);
  });

  it('unpins the rows of an excluded user only', async () => {
    const excluded = await pin({
      ...aliceRows,
      pinTarget: 'friends',
      pinPolicy: ALICE_EXCLUDED,
    });
    const other = await pin({
      ...aliceRows,
      pinTarget: 'friends',
      pinPolicy: ALICE_EXCLUDED,
      plexUserId: 'bob-id',
    });

    expect(excluded.flags).toEqual({ '1': HIDDEN, '2': HIDDEN });
    expect(other.flags['1']).toMatchObject({ promotedToSharedHome: 1 });
  });

  it('leaves the row of another user alone while a policy is set', async () => {
    const request = {
      collections: [{ ratingKey: '9', title: 'Change of Movie Taste (Bob)' }],
      collectionHubOrder: [ALICE_TASTE],
      pinTarget: 'friends' as const,
    };

    const restricted = await pin({ ...request, pinPolicy: ALICE_EXCLUDED });
    const unrestricted = await pin({ ...request, pinPolicy: ALLOW_ALL });

    expect(restricted).toEqual({ flags: {}, moved: [] });
    expect(unrestricted.flags['9']).toMatchObject({ promotedToSharedHome: 1 });
  });

  it('applies the policy when a rebuild pins its collection', async () => {
    const setCollectionHubVisibility = jest.fn(() =>
      Promise.resolve(undefined),
    );
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() => Promise.resolve([])),
      findCollectionRatingKey: jest.fn(() => Promise.resolve(null)),
      createCollection: jest.fn(() => Promise.resolve('new-1')),
      getCollectionItems: jest.fn(() =>
        Promise.resolve([{ ratingKey: '7', title: 'Alien' }]),
      ),
      addItemToCollection: jest.fn(() => Promise.resolve(undefined)),
      setCollectionSort: jest.fn(() => Promise.resolve(undefined)),
      moveCollectionItem: jest.fn(() => Promise.resolve(undefined)),
      setCollectionHubVisibility,
      getCollectionHubIdentifier: jest.fn(() => Promise.resolve('hub-new-1')),
      moveHubRow: jest.fn(() => Promise.resolve(undefined)),
    };
    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );

    await service.rebuildMovieCollection({
      ctx: createTestCtx() as unknown as Parameters<
        PlexCuratedCollectionsService['rebuildMovieCollection']
      >[0]['ctx'],
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      machineIdentifier: 'machine-1',
      movieSectionKey: '1',
      collectionName: ALICE_TASTE,
      collectionHubOrder: [ALICE_TASTE],
      desiredItems: [
        { ratingKey: '7', title: 'Alien' },
        { ratingKey: '8', title: 'Heat' },
      ],
      pinTarget: 'friends',
      plexUserId: 'alice-id',
      pinPolicy: ALICE_EXCLUDED,
    });

    expect(setCollectionHubVisibility).toHaveBeenCalledWith(
      expect.objectContaining({ collectionRatingKey: 'new-1', ...HIDDEN }),
    );
  });

  it('still recognises a renamed row of the same user', async () => {
    const { flags } = await pin({
      collections: [{ ratingKey: '5', title: 'Change of Taste (Alice)' }],
      collectionHubOrder: [ALICE_TASTE],
      pinTarget: 'friends',
      pinPolicy: ALICE_EXCLUDED,
    });

    expect(flags).toEqual({ '5': HIDDEN });
  });
});

describe('PlexCuratedCollectionsService rebuild fallback', () => {
  it('reports items that are newly added compared with the previous collection contents', async () => {
    const desired = [
      { ratingKey: '233616', title: 'Game of Thrones' },
      { ratingKey: '233618', title: 'Severance' },
    ];

    const plexServer = {
      listCollectionsForSectionKey: jest
        .fn()
        .mockResolvedValueOnce([
          {
            ratingKey: 'old-tv',
            title: 'Based on your recently watched Show (ohmz_i)',
          },
        ])
        .mockResolvedValueOnce([]),
      deleteCollection: jest.fn(() => Promise.resolve(undefined)),
      getCollectionItems: jest
        .fn()
        // Snapshot old collection contents before deletion.
        .mockResolvedValueOnce([
          { ratingKey: '233616', title: 'Game of Thrones' },
          { ratingKey: '233617', title: 'Breaking Bad' },
        ])
        // Items immediately after create.
        .mockResolvedValueOnce([])
        // Final ordered collection snapshot.
        .mockResolvedValue([
          { ratingKey: '233616', title: 'Game of Thrones' },
          { ratingKey: '233618', title: 'Severance' },
        ]),
      findCollectionRatingKey: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('new-tv'),
      createCollection: jest.fn(() => Promise.resolve('new-tv')),
      addItemToCollection: jest.fn<
        Promise<undefined>,
        [AddItemToCollectionParams]
      >(() => Promise.resolve(undefined)),
      setCollectionSort: jest.fn(() => Promise.resolve(undefined)),
      moveCollectionItem: jest.fn(() => Promise.resolve(undefined)),
      uploadCollectionPoster: jest.fn(() => Promise.resolve(undefined)),
      uploadCollectionBackground: jest.fn(() => Promise.resolve(undefined)),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    const result = await service.rebuildMovieCollection({
      ctx: ctx as unknown as Parameters<
        PlexCuratedCollectionsService['rebuildMovieCollection']
      >[0]['ctx'],
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      machineIdentifier: 'machine-1',
      movieSectionKey: '3',
      itemType: 2,
      collectionName: 'Based on your recently watched Show (ohmz_i)',
      desiredItems: desired,
      randomizeOrder: false,
      pinCollections: false,
    });

    expect(result).toMatchObject({
      plexCollectionKey: 'new-tv',
      desiredCount: 2,
      newCollectionItems: ['Severance'],
    });
  });

  it('retries create without seed item when seeded create fails and still adds all desired items', async () => {
    const desired = [
      { ratingKey: '233616', title: 'Game of Thrones' },
      { ratingKey: '233617', title: 'Breaking Bad' },
    ];

    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() => Promise.resolve([])),
      findCollectionRatingKey: jest.fn(() => Promise.resolve(null)),
      createCollection: jest
        .fn()
        .mockRejectedValueOnce(new Error('HTTP 500'))
        .mockResolvedValueOnce('new-tv'),
      getCollectionItems: jest
        .fn()
        // Immediately after create-without-uri fallback: collection is empty.
        .mockResolvedValueOnce([])
        // Best-effort final order fetch after move operations.
        .mockResolvedValue([
          { ratingKey: '233616', title: 'Game of Thrones' },
          { ratingKey: '233617', title: 'Breaking Bad' },
        ]),
      addItemToCollection: jest.fn<
        Promise<undefined>,
        [AddItemToCollectionParams]
      >(() => Promise.resolve(undefined)),
      setCollectionSort: jest.fn(() => Promise.resolve(undefined)),
      moveCollectionItem: jest.fn(() => Promise.resolve(undefined)),
      uploadCollectionPoster: jest.fn(() => Promise.resolve(undefined)),
      uploadCollectionBackground: jest.fn(() => Promise.resolve(undefined)),
    };

    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = createTestCtx();

    const result = await service.rebuildMovieCollection({
      ctx: ctx as unknown as Parameters<
        PlexCuratedCollectionsService['rebuildMovieCollection']
      >[0]['ctx'],
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      machineIdentifier: 'machine-1',
      movieSectionKey: '3',
      itemType: 2,
      collectionName: 'Based on your recently watched Show (ohmz_i)',
      desiredItems: desired,
      randomizeOrder: false,
      pinCollections: false,
    });

    expect(plexServer.createCollection).toHaveBeenCalledTimes(2);
    const createCollectionCalls = plexServer.createCollection.mock
      .calls as Array<
      [
        {
          initialItemRatingKey: string | null;
          type: number;
          librarySectionKey: string;
        },
      ]
    >;
    expect(createCollectionCalls[0][0]).toMatchObject({
      initialItemRatingKey: '233616',
      type: 2,
      librarySectionKey: '3',
    });
    expect(createCollectionCalls[1][0]).toMatchObject({
      initialItemRatingKey: null,
      type: 2,
      librarySectionKey: '3',
    });

    expect(plexServer.addItemToCollection).toHaveBeenCalledTimes(2);
    expect(plexServer.addItemToCollection.mock.calls[0][0]).toMatchObject({
      collectionRatingKey: 'new-tv',
      itemRatingKey: '233616',
    });
    expect(plexServer.addItemToCollection.mock.calls[1][0]).toMatchObject({
      collectionRatingKey: 'new-tv',
      itemRatingKey: '233617',
    });

    expect(result).toMatchObject({
      plexCollectionKey: 'new-tv',
      desiredCount: 2,
    });
  });
});

describe('PlexCuratedCollectionsService library view mode', () => {
  async function rebuild(params: {
    libraryViewMode?: CollectionViewMode;
    setCollectionMode?: () => Promise<void>;
    dryRun?: boolean;
  }) {
    const plexServer = {
      listCollectionsForSectionKey: jest.fn(() => Promise.resolve([])),
      findCollectionRatingKey: jest.fn(() => Promise.resolve(null)),
      createCollection: jest.fn(() => Promise.resolve('new-1')),
      getCollectionItems: jest.fn(() =>
        Promise.resolve([{ ratingKey: '7', title: 'Alien' }]),
      ),
      addItemToCollection: jest.fn(() => Promise.resolve(undefined)),
      setCollectionSort: jest.fn(() => Promise.resolve(undefined)),
      setCollectionMode: jest.fn(
        params.setCollectionMode ?? (() => Promise.resolve()),
      ),
      moveCollectionItem: jest.fn(() => Promise.resolve(undefined)),
      uploadCollectionPoster: jest.fn(() => Promise.resolve(undefined)),
      uploadCollectionBackground: jest.fn(() => Promise.resolve(undefined)),
    };
    const service = new PlexCuratedCollectionsService(
      plexServer as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[0],
      createCollectionArtworkStub() as unknown as ConstructorParameters<
        typeof PlexCuratedCollectionsService
      >[1],
    );
    const ctx = { ...createTestCtx(), dryRun: params.dryRun ?? false };
    const result = await service.rebuildMovieCollection({
      ctx: ctx as unknown as Parameters<
        PlexCuratedCollectionsService['rebuildMovieCollection']
      >[0]['ctx'],
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      machineIdentifier: 'machine-1',
      movieSectionKey: '1',
      collectionName: 'Change of Movie Taste (alice)',
      desiredItems: [{ ratingKey: '7', title: 'Alien' }],
      pinCollections: false,
      ...(params.libraryViewMode
        ? { libraryViewMode: params.libraryViewMode }
        : {}),
    });
    return { plexServer, ctx, result };
  }

  it('sets the configured mode on the rebuilt collection', async () => {
    const { plexServer } = await rebuild({ libraryViewMode: 'hideItems' });

    expect(plexServer.setCollectionMode).toHaveBeenCalledTimes(1);
    expect(plexServer.setCollectionMode).toHaveBeenCalledWith({
      baseUrl: 'http://plex.local:32400',
      token: 'token',
      collectionRatingKey: 'new-1',
      mode: 1,
    });
  });

  it.each([undefined, 'default'] as const)(
    'leaves the Plex mode alone when the setting is %s',
    async (libraryViewMode) => {
      const { plexServer } = await rebuild({ libraryViewMode });

      expect(plexServer.setCollectionMode).not.toHaveBeenCalled();
    },
  );

  it('does not write the mode in a dry run', async () => {
    const { plexServer } = await rebuild({
      libraryViewMode: 'hideItems',
      dryRun: true,
    });

    expect(plexServer.setCollectionMode).not.toHaveBeenCalled();
  });

  it('finishes the rebuild with a warning when Plex rejects the mode', async () => {
    const { ctx, result } = await rebuild({
      libraryViewMode: 'showBoth',
      setCollectionMode: () => Promise.reject(new Error('HTTP 500')),
    });

    expect(result).toMatchObject({ plexCollectionKey: 'new-1' });
    expect(ctx.warn).toHaveBeenCalledWith(
      'collection: failed to set library view mode (continuing)',
      expect.objectContaining({ error: 'HTTP 500' }),
    );
  });
});

describe('PlexCuratedCollectionsService artwork mapping', () => {
  it('maps canonical curated names to the expected poster assets', () => {
    const artworkService = new CollectionArtworkService(
      {} as ConstructorParameters<typeof CollectionArtworkService>[0],
      {} as ConstructorParameters<typeof CollectionArtworkService>[1],
      {} as ConstructorParameters<typeof CollectionArtworkService>[2],
      {} as ConstructorParameters<typeof CollectionArtworkService>[3],
    );

    const cases: Array<{
      collectionName: string;
      expectedPosterBasename: string;
    }> = [
      {
        collectionName: 'Inspired by your Immaculate Taste in Movies (Alice)',
        expectedPosterBasename: 'immaculate_taste_collection.png',
      },
      {
        collectionName: 'Inspired by your Immaculate Taste in Shows (Alice)',
        expectedPosterBasename: 'immaculate_taste_collection.png',
      },
      {
        collectionName: 'Change of Movie Taste (Alice)',
        expectedPosterBasename: 'change_of_taste_collection.png',
      },
      {
        collectionName: 'Change of Show Taste (Alice)',
        expectedPosterBasename: 'change_of_taste_collection.png',
      },
    ];

    for (const testCase of cases) {
      const artwork = artworkService.resolveDefaultArtworkPaths({
        collectionName: testCase.collectionName,
      });
      expect(artwork.poster).toBeTruthy();
      expect(basename(String(artwork.poster))).toBe(
        testCase.expectedPosterBasename,
      );
    }

    const fallbackArtwork = artworkService.resolveDefaultArtworkPaths({
      collectionName: 'actions123',
      artworkFallback: 'immaculate',
    });
    expect(fallbackArtwork.poster).toBeTruthy();
    expect(basename(String(fallbackArtwork.poster))).toBe(
      'immaculate_taste_collection.png',
    );
  });
});
