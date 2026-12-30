import { PlexManagedCollectionsService } from './plex-managed-collections.service';

type Deps = ConstructorParameters<typeof PlexManagedCollectionsService>;
type Collection = { ratingKey: string; title: string };

const ADMIN = { id: 'admin-1', plexAccountTitle: 'owner', isAdmin: true };
const ALICE = { id: 'alice-1', plexAccountTitle: 'alice', isAdmin: false };

function createService(params: {
  users?: Array<{ id: string; plexAccountTitle: string; isAdmin: boolean }>;
  profiles?: Array<Record<string, unknown>>;
  watchedMovieNames?: string[];
  collections: Record<string, Collection[]>;
}) {
  const names = (values: string[] = []) => ({
    findMany: jest.fn(() =>
      Promise.resolve(values.map((collectionName) => ({ collectionName }))),
    ),
  });
  const prisma = {
    plexUser: {
      findMany: jest.fn(() => Promise.resolve(params.users ?? [ADMIN, ALICE])),
    },
    immaculateTasteProfile: {
      findMany: jest.fn(() => Promise.resolve(params.profiles ?? [])),
    },
    watchedMovieRecommendation: names(params.watchedMovieNames),
    watchedShowRecommendation: names(),
    watchedMovieRecommendationLibrary: names(),
    watchedShowRecommendationLibrary: names(),
  };
  const plexServer = {
    listCollectionsForSectionKey: jest.fn(
      ({ librarySectionKey }: { librarySectionKey: string }) =>
        Promise.resolve(params.collections[librarySectionKey] ?? []),
    ),
  };
  return new PlexManagedCollectionsService(
    prisma as unknown as Deps[0],
    plexServer as unknown as Deps[1],
  );
}

function listMovies(service: PlexManagedCollectionsService) {
  return service.list({
    baseUrl: 'http://plex.local:32400',
    token: 'token',
    sectionKeys: [{ key: '1', type: 'movie' }],
  });
}

describe('PlexManagedCollectionsService', () => {
  it('returns curated, Fresh Out and import collections with their owner', async () => {
    const service = createService({
      collections: {
        '1': [
          { ratingKey: '10', title: 'Change of Movie Taste (alice)' },
          { ratingKey: '11', title: 'Fresh Out Of The Oven (owner)' },
          { ratingKey: '12', title: 'Netflix Import Picks (owner)' },
        ],
        '2': [{ ratingKey: '20', title: 'Fresh Out Of The Oven Show (alice)' }],
      },
    });

    await expect(
      service.list({
        baseUrl: 'http://plex.local:32400',
        token: 'token',
        sectionKeys: [
          { key: '1', type: 'movie' },
          { key: '2', type: 'show' },
        ],
      }),
    ).resolves.toEqual([
      {
        ratingKey: '10',
        title: 'Change of Movie Taste (alice)',
        librarySectionKey: '1',
        mediaType: 'movie',
        plexUserId: 'alice-1',
        ownerIsAdmin: false,
      },
      {
        ratingKey: '11',
        title: 'Fresh Out Of The Oven (owner)',
        librarySectionKey: '1',
        mediaType: 'movie',
        plexUserId: 'admin-1',
        ownerIsAdmin: true,
      },
      {
        ratingKey: '12',
        title: 'Netflix Import Picks (owner)',
        librarySectionKey: '1',
        mediaType: 'movie',
        plexUserId: 'admin-1',
        ownerIsAdmin: true,
      },
      {
        ratingKey: '20',
        title: 'Fresh Out Of The Oven Show (alice)',
        librarySectionKey: '2',
        mediaType: 'tv',
        plexUserId: 'alice-1',
        ownerIsAdmin: false,
      },
    ]);
  });

  it('returns custom profile collections, which carry no user name', async () => {
    const service = createService({
      profiles: [
        {
          movieCollectionBaseName: 'Family Night',
          showCollectionBaseName: null,
          userOverrides: [
            {
              plexUserId: 'alice-1',
              movieCollectionBaseName: 'Alice Picks',
              showCollectionBaseName: null,
            },
          ],
        },
      ],
      collections: {
        '1': [
          { ratingKey: '10', title: 'Family Night' },
          { ratingKey: '11', title: 'Alice Picks' },
          { ratingKey: '12', title: 'Family Night (alice)' },
        ],
      },
    });

    const result = await listMovies(service);

    expect(result.map((c) => [c.title, c.plexUserId])).toEqual([
      ['Family Night', 'admin-1'],
      ['Alice Picks', 'alice-1'],
      ['Family Night (alice)', 'alice-1'],
    ]);
  });

  it('returns collections whose base name only exists in stored recommendations', async () => {
    const service = createService({
      watchedMovieNames: ['Older Picks'],
      collections: { '1': [{ ratingKey: '10', title: 'Older Picks (alice)' }] },
    });

    await expect(listMovies(service)).resolves.toHaveLength(1);
  });

  it('never returns a collection the user made by hand', async () => {
    const service = createService({
      collections: {
        '1': [
          { ratingKey: '10', title: 'My Favourites (alice)' },
          { ratingKey: '11', title: 'Marvel' },
          { ratingKey: '12', title: 'Change of Movie Taste (stranger)' },
          { ratingKey: '13', title: 'Change of Movie Taste' },
        ],
      },
    });

    await expect(listMovies(service)).resolves.toEqual([]);
  });

  it('matches a user whose name is not Latin, even when stored encoded', async () => {
    const service = createService({
      users: [
        ADMIN,
        {
          id: 'arabic-1',
          plexAccountTitle: '&#1605;&#1585;&#1610;&#1605;',
          isAdmin: false,
        },
      ],
      collections: {
        '1': [{ ratingKey: '10', title: 'Change of Movie Taste (مريم)' }],
      },
    });

    await expect(listMovies(service)).resolves.toEqual([
      expect.objectContaining({ ratingKey: '10', plexUserId: 'arabic-1' }),
    ]);
  });
});
