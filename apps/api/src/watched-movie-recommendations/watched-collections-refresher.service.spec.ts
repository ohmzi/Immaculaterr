import { WatchedCollectionsRefresherService } from './watched-collections-refresher.service';

type Deps = ConstructorParameters<typeof WatchedCollectionsRefresherService>;
type RefreshParams = Parameters<
  WatchedCollectionsRefresherService['refresh']
>[0];

describe('WatchedCollectionsRefresherService', () => {
  function createService() {
    const library = () => ({
      findMany: jest.fn(() => Promise.resolve([])),
      updateMany: jest.fn(() => Promise.resolve({ count: 0 })),
    });
    const prisma = {
      watchedMovieRecommendationLibrary: library(),
      watchedShowRecommendationLibrary: library(),
    };
    const plexServer = {
      listMoviesWithTmdbIdsForSectionKey: jest.fn(() => Promise.resolve([])),
      listShowsWithTvdbIdsForSectionKey: jest.fn(() => Promise.resolve([])),
    };
    const plexCurated = {
      rebuildMovieCollection: jest.fn((params: { itemType?: 1 | 2 }) =>
        Promise.resolve({ itemType: params.itemType ?? 1 }),
      ),
    };
    const service = new WatchedCollectionsRefresherService(
      prisma as unknown as Deps[0],
      plexServer as unknown as Deps[1],
      plexCurated as unknown as Deps[2],
    );
    return { service, plexCurated };
  }

  it('passes the view mode and pin policy to the movie and the TV rebuild', async () => {
    const { service, plexCurated } = createService();
    const pinPolicy = {
      sharedHomeRows: false,
      excludedPlexUserIds: ['user-2'],
    };

    await service.refresh({
      ctx: { dryRun: false } as RefreshParams['ctx'],
      plexBaseUrl: 'http://plex.local:32400',
      plexToken: 'token',
      machineIdentifier: 'machine-1',
      plexUserId: 'user-1',
      plexUserTitle: 'alice',
      movieSections: [{ key: '1', title: 'Movies' }],
      tvSections: [{ key: '2', title: 'Shows' }],
      movieCollectionBaseNames: ['Change of Movie Taste'],
      tvCollectionBaseNames: ['Change of Show Taste'],
      libraryViewMode: 'hideCollection',
      pinPolicy,
    });

    expect(
      plexCurated.rebuildMovieCollection.mock.calls.map(([params]) => params),
    ).toEqual([
      expect.objectContaining({
        itemType: 1,
        libraryViewMode: 'hideCollection',
        pinPolicy,
      }),
      expect.objectContaining({
        itemType: 2,
        libraryViewMode: 'hideCollection',
        pinPolicy,
      }),
    ]);
  });
});
