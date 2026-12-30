import { BadRequestException } from '@nestjs/common';
import { ObservatoryService } from './observatory.service';

describe('ObservatoryService library selection guard', () => {
  function makeService() {
    const settings = {
      getInternalSettings: jest.fn(),
    };

    const service = new ObservatoryService(
      {} as never,
      settings as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    return { service, settings };
  }

  it('blocks listMovies for excluded libraries', async () => {
    const { service, settings } = makeService();
    settings.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          librarySelection: {
            excludedSectionKeys: ['2'],
          },
        },
      },
      secrets: {},
    });

    await expect(
      service.listMovies({
        userId: 'u1',
        librarySectionKey: '2',
        mode: 'review',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks apply for excluded libraries', async () => {
    const { service, settings } = makeService();
    settings.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          librarySelection: {
            excludedSectionKeys: ['9'],
          },
        },
      },
      secrets: {},
    });

    await expect(
      service.apply({
        userId: 'u1',
        librarySectionKey: '9',
        mediaType: 'movie',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ObservatoryService pin policy', () => {
  const library = () => ({
    findMany: jest.fn(() => Promise.resolve([])),
    deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
  });

  it.each(['applyMovies', 'applyTv'] as const)(
    '%s passes the user and the saved pin policy to the rebuild',
    async (method) => {
      const rebuildMovieCollection = jest.fn(() => Promise.resolve({}));
      const service = Object.assign(
        Object.create(ObservatoryService.prototype) as object,
        {
          prisma: {
            immaculateTasteMovieLibrary: library(),
            immaculateTasteShowLibrary: library(),
          },
          plexServer: {
            listMoviesWithTmdbIdsForSectionKey: jest.fn(() =>
              Promise.resolve([]),
            ),
            listShowsWithTvdbIdsForSectionKey: jest.fn(() =>
              Promise.resolve([]),
            ),
          },
          immaculateMovies: {
            getActiveMovies: jest.fn(() => Promise.resolve([])),
          },
          immaculateTv: { getActiveShows: jest.fn(() => Promise.resolve([])) },
          plexCurated: { rebuildMovieCollection },
        },
      ) as unknown as Record<
        typeof method,
        (params: Record<string, unknown>) => Promise<unknown>
      >;

      await service[method]({
        ctx: {},
        settings: { plex: { pinning: { excludedPlexUserIds: ['bob-id'] } } },
        secrets: {},
        plexBaseUrl: 'http://plex.local:32400',
        plexToken: 'token',
        machineIdentifier: 'machine-1',
        plexUserId: 'bob-id',
        plexUserTitle: 'Bob',
        pinTarget: 'friends',
        librarySectionKey: '1',
        approvalRequired: false,
        seerrModeSelected: false,
      });

      expect(rebuildMovieCollection).toHaveBeenCalledWith(
        expect.objectContaining({
          plexUserId: 'bob-id',
          pinPolicy: { sharedHomeRows: true, excludedPlexUserIds: ['bob-id'] },
        }),
      );
    },
  );
});
