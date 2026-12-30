import {
  PlexDuplicatesService,
  type PlexDuplicateCleanupResult,
} from './plex-duplicates.service';
import type {
  PlexMetadataDetails,
  PlexServerService,
} from './plex-server.service';

type PlexMock = Pick<
  PlexServerService,
  'getMetadataDetails' | 'deleteMediaVersion' | 'deletePartByKey'
>;

const CONNECTION = { baseUrl: 'http://plex.local', token: 'token' };

const details = (
  ratingKey: string,
  files: Array<{ file: string; size: number }>,
): PlexMetadataDetails =>
  ({
    ratingKey,
    title: 'Example',
    type: 'movie',
    tmdbIds: [],
    tvdbIds: [],
    year: 2020,
    parentIndex: null,
    index: null,
    media: files.map(({ file, size }, i) => ({
      id: `media-${i}`,
      videoResolution: '1080',
      parts: [{ id: `part-${i}`, key: `/parts/${i}`, file, size }],
    })),
  }) as unknown as PlexMetadataDetails;

function createService() {
  const plex: jest.Mocked<PlexMock> = {
    getMetadataDetails: jest.fn(),
    deleteMediaVersion: jest.fn().mockResolvedValue(undefined),
    deletePartByKey: jest.fn().mockResolvedValue(undefined),
  };
  const service = new PlexDuplicatesService(
    plex as unknown as PlexServerService,
  );
  return { service, plex };
}

const cleanupMovie = (
  service: PlexDuplicatesService,
  dryRun = false,
): Promise<PlexDuplicateCleanupResult> =>
  service.cleanupMovieDuplicates({
    ...CONNECTION,
    ratingKey: '1',
    dryRun,
    deletePreference: 'smallest_file',
    preserveQualityTerms: [],
  });

describe('PlexDuplicatesService relocation guard', () => {
  const movedMovie = details('1', [
    { file: '/data/old-disk/Movies/Film (2020)/Film.mkv', size: 30_000 },
    { file: '/data/new-disk/Movies/Film (2020)/Film.mkv', size: 1_000 },
  ]);

  it('keeps both movie versions when one file is mid-move to another folder', async () => {
    const { service, plex } = createService();
    plex.getMetadataDetails.mockResolvedValue(movedMovie);

    const result = await cleanupMovie(service);

    expect(plex.deleteMediaVersion).not.toHaveBeenCalled();
    expect(plex.deletePartByKey).not.toHaveBeenCalled();
    expect(result.deleted).toBe(0);
    expect(result.warnings.join(' ')).toContain('same file name');
  });

  it('reports nothing to delete for a moving movie on a dry run', async () => {
    const { service, plex } = createService();
    plex.getMetadataDetails.mockResolvedValue(movedMovie);

    const result = await cleanupMovie(service, true);

    expect(result.wouldDelete).toBe(0);
  });

  it('still deletes a real duplicate release of a movie', async () => {
    const { service, plex } = createService();
    plex.getMetadataDetails.mockResolvedValue(
      details('1', [
        { file: '/data/Movies/Film (2020)/Film.1080p.mkv', size: 30_000 },
        { file: '/data/Movies/Film (2020)/Film.720p.mkv', size: 1_000 },
      ]),
    );

    const result = await cleanupMovie(service);

    expect(plex.deleteMediaVersion).toHaveBeenCalledTimes(1);
    expect(plex.deleteMediaVersion).toHaveBeenCalledWith(
      expect.objectContaining({ mediaId: 'media-1' }),
    );
    expect(result.deleted).toBe(1);
  });

  it('keeps both episode versions when one file is mid-move to another folder', async () => {
    const { service, plex } = createService();
    plex.getMetadataDetails.mockResolvedValue(
      details('1', [
        { file: '/data/old-disk/Show/S01/Show S01E01.mkv', size: 3_000 },
        { file: '/data/new-disk/Show/S01/Show S01E01.mkv', size: 100 },
      ]),
    );

    const result = await service.cleanupEpisodeDuplicates({
      ...CONNECTION,
      ratingKey: '1',
      dryRun: false,
    });

    expect(plex.deleteMediaVersion).not.toHaveBeenCalled();
    expect(plex.deletePartByKey).not.toHaveBeenCalled();
    expect(result.deleted).toBe(0);
  });

  describe('withoutRelocatedCopies', () => {
    const filter = (service: PlexDuplicatesService, deleteKeys: string[]) =>
      service.withoutRelocatedCopies({
        ...CONNECTION,
        keepRatingKey: 'keep',
        deleteRatingKeys: deleteKeys,
      });

    const byKey = (items: Record<string, PlexMetadataDetails | null>) =>
      jest.fn(({ ratingKey }: { ratingKey: string }) =>
        Promise.resolve(items[ratingKey] ?? null),
      );

    it('drops an item holding the same file name as the kept item', async () => {
      const { service, plex } = createService();
      plex.getMetadataDetails.mockImplementation(
        byKey({
          keep: details('keep', [{ file: '/new/Film/Film.mkv', size: 1 }]),
          moved: details('moved', [{ file: '/old/Film/Film.mkv', size: 9 }]),
        }),
      );

      await expect(filter(service, ['moved'])).resolves.toEqual([]);
    });

    it('keeps a real duplicate item in the delete list', async () => {
      const { service, plex } = createService();
      plex.getMetadataDetails.mockImplementation(
        byKey({
          keep: details('keep', [{ file: '/a/Film/Film.1080p.mkv', size: 9 }]),
          dupe: details('dupe', [{ file: '/a/Film/Film.720p.mkv', size: 1 }]),
        }),
      );

      await expect(filter(service, ['dupe'])).resolves.toEqual(['dupe']);
    });

    it('never deletes an item whose files cannot be read', async () => {
      const { service, plex } = createService();
      plex.getMetadataDetails.mockImplementation(
        byKey({
          keep: details('keep', [{ file: '/a/Film/Film.mkv', size: 9 }]),
        }),
      );

      await expect(filter(service, ['unknown'])).resolves.toEqual([]);
    });

    it('deletes nothing when the kept item cannot be read', async () => {
      const { service, plex } = createService();
      plex.getMetadataDetails.mockRejectedValue(new Error('plex down'));

      await expect(filter(service, ['dupe'])).resolves.toEqual([]);
    });
  });
});
