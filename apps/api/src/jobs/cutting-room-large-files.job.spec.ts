import { DEFAULT_CUTTING_ROOM_RULES } from '../cutting-room/cutting-room-scoring';
import { CuttingRoomLargeFilesJob } from './cutting-room-large-files.job';
import type { JobContext } from './jobs.types';

const BLOCK_SCORE = -10000;
const CREDS = { baseUrl: 'http://arr.local', apiKey: 'key' };

const MOVIE_ITEM = {
  kind: 'movie',
  title: 'Heat',
  sizeBytes: 40e9,
  movieId: 7,
  arrInstanceId: 'radarr-1',
};
const EPISODE_ITEM = {
  kind: 'episode',
  title: 'Pilot',
  showTitle: 'Lost',
  sizeBytes: 8e9,
  path: '/tv/Lost/s01e01.mkv',
};

const GIB = 1024 ** 3;
const MOVIE_WINDOW = { replacementMinMovieGb: 5, replacementMaxMovieGb: 15 };
const EPISODE_WINDOW = {
  replacementMinEpisodeGb: 1,
  replacementMaxEpisodeGb: 4,
};

type Named = { id: number; name: string };
type CreatedProfile = {
  name: string;
  formatItems: Array<{ name: string; score: number }>;
};

function createArr(existing: {
  profiles?: Named[];
  formats?: Named[];
  releaseSize?: number;
}) {
  const formats = [...(existing.formats ?? [])];
  return {
    listTags: jest.fn().mockResolvedValue([{ id: 1, label: 'size-reduction' }]),
    createTag: jest.fn(),
    listQualityProfiles: jest.fn().mockResolvedValue(existing.profiles ?? []),
    listCustomFormats: jest.fn(() => Promise.resolve([...formats])),
    createCustomFormat: jest.fn(
      ({ format }: { format: Record<string, unknown> }) => {
        const created = {
          ...format,
          id: 100 + formats.length,
          name: String(format['name']),
        };
        formats.push(created);
        return Promise.resolve(created);
      },
    ),
    getQualityProfileSchema: jest.fn().mockResolvedValue({ items: [] }),
    createQualityProfile: jest.fn().mockResolvedValue({ id: 55 }),
    // Fits both windows used below.
    listReleases: jest
      .fn()
      .mockResolvedValue([
        { size: existing.releaseSize ?? 0, rejected: false, rejections: [] },
      ]),
  };
}

function setup(
  params: {
    rules?: Partial<typeof DEFAULT_CUTTING_ROOM_RULES>;
    profiles?: Named[];
  } = {},
) {
  const radarr = {
    ...createArr({ profiles: params.profiles, releaseSize: 8 * GIB }),
    listMovies: jest.fn().mockResolvedValue([{ id: 7, movieFileId: 70 }]),
    updateMoviesEditor: jest.fn().mockResolvedValue(undefined),
    deleteMovieFile: jest.fn().mockResolvedValue(undefined),
    searchMovies: jest.fn().mockResolvedValue(undefined),
  };
  const sonarr = {
    ...createArr({ profiles: params.profiles, releaseSize: 2 * GIB }),
    listSeries: jest.fn().mockResolvedValue([
      {
        id: 3,
        title: 'Lost',
        path: '/tv/Lost',
        rootFolderPath: '/tv',
        tags: [],
        seasons: [{ seasonNumber: 1, monitored: false }],
      },
    ]),
    getEpisodeFiles: jest
      .fn()
      .mockResolvedValue([{ id: 30, path: EPISODE_ITEM.path }]),
    getEpisodesBySeries: jest
      .fn()
      .mockResolvedValue([
        { id: 300, episodeFileId: 30, seasonNumber: 1, monitored: true },
      ]),
    updateSeries: jest.fn().mockResolvedValue(undefined),
    setEpisodeMonitored: jest.fn().mockResolvedValue(undefined),
    deleteEpisodeFile: jest.fn().mockResolvedValue(undefined),
    searchEpisodes: jest.fn().mockResolvedValue(undefined),
  };
  const prisma = { pruneRecord: { create: jest.fn().mockResolvedValue({}) } };
  const job = new CuttingRoomLargeFilesJob(
    prisma as never,
    {
      getInternalSettings: jest
        .fn()
        .mockResolvedValue({ settings: {}, secrets: {} }),
    } as never,
    { resolveInstance: jest.fn().mockResolvedValue(CREDS) } as never,
    {} as never,
    radarr as never,
    sonarr as never,
    {
      getRules: jest
        .fn()
        .mockResolvedValue({ ...DEFAULT_CUTTING_ROOM_RULES, ...params.rules }),
    } as never,
  );
  const warn = jest.fn().mockResolvedValue(undefined);
  const run = async (
    item: Record<string, unknown> | Array<Record<string, unknown>>,
    dryRun = false,
  ) => {
    const result = await job.run({
      jobId: 'cuttingRoomLargeFiles',
      runId: 'run-1',
      userId: 'user-1',
      dryRun,
      trigger: 'manual',
      input: { items: Array.isArray(item) ? item : [item] },
      patchSummary: jest.fn().mockResolvedValue(undefined),
      info: jest.fn().mockResolvedValue(undefined),
      warn,
      error: jest.fn().mockResolvedValue(undefined),
    } as unknown as JobContext);
    return (result.summary as { raw: Record<string, unknown> }).raw;
  };
  return { radarr, sonarr, prisma, warn, run };
}

const scoresOf = (createQualityProfile: jest.Mock) => {
  const calls = createQualityProfile.mock.calls as Array<
    [{ profile: CreatedProfile }]
  >;
  const { profile } = calls[0][0];
  return {
    name: profile.name,
    scores: Object.fromEntries(
      profile.formatItems.map((item) => [item.name, item.score]),
    ),
  };
};

describe('CuttingRoomLargeFilesJob replacement window', () => {
  it('reuses the existing default profile without creating anything', async () => {
    const { radarr, run } = setup({
      profiles: [{ id: 9, name: 'Immaculaterr 10GB Movie Cap' }],
    });

    const raw = await run(MOVIE_ITEM);

    expect(raw).toMatchObject({ replaced: 1, failed: 0 });
    expect(radarr.createCustomFormat).not.toHaveBeenCalled();
    expect(radarr.createQualityProfile).not.toHaveBeenCalled();
    expect(radarr.updateMoviesEditor).toHaveBeenCalledWith(
      expect.objectContaining({ movieIds: [7], qualityProfileId: 9 }),
    );
  });

  it('creates and assigns a new movie profile for a configured window', async () => {
    const { radarr, run } = setup({
      rules: { replacementMinMovieGb: 5, replacementMaxMovieGb: 15 },
      profiles: [{ id: 9, name: 'Immaculaterr 10GB Movie Cap' }],
    });

    await run(MOVIE_ITEM);

    expect(scoresOf(radarr.createQualityProfile)).toEqual({
      name: 'Immaculaterr 5-15GB Movie Cap',
      scores: {
        'Immaculaterr: Block >15GB Movie': BLOCK_SCORE,
        'Immaculaterr: Block <5GB Movie': BLOCK_SCORE,
      },
    });
    expect(radarr.updateMoviesEditor).toHaveBeenCalledWith(
      expect.objectContaining({ qualityProfileId: 55 }),
    );
  });

  it('creates and assigns a new episode profile for a configured window', async () => {
    const { sonarr, run } = setup({
      rules: { replacementMinEpisodeGb: 1, replacementMaxEpisodeGb: 4 },
    });

    await run(EPISODE_ITEM);

    expect(scoresOf(sonarr.createQualityProfile)).toEqual({
      name: 'Immaculaterr 1-4GB Episode Cap',
      scores: {
        'Immaculaterr: Block >4GB Episode': BLOCK_SCORE,
        'Immaculaterr: Block <1GB Episode': BLOCK_SCORE,
      },
    });
    expect(sonarr.updateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        series: expect.objectContaining({ qualityProfileId: 55 }) as unknown,
      }),
    );
  });

  it('names the new profile in a dry run without creating it', async () => {
    const { radarr, run } = setup({
      rules: { replacementMinMovieGb: 5, replacementMaxMovieGb: 15 },
    });

    const raw = await run(MOVIE_ITEM, true);

    expect(raw['profiles']).toEqual({
      movies: 'would create + switch to "Immaculaterr 5-15GB Movie Cap"',
    });
    expect(radarr.createQualityProfile).not.toHaveBeenCalled();
    expect(radarr.deleteMovieFile).not.toHaveBeenCalled();
  });

  it('keeps movies when a minimum is set and the profile fails', async () => {
    const { radarr, prisma, warn, run } = setup({
      rules: { replacementMinMovieGb: 5, replacementMaxMovieGb: 15 },
    });
    radarr.createQualityProfile.mockRejectedValue(new Error('HTTP 500'));

    const raw = await run(MOVIE_ITEM);

    expect(raw).toMatchObject({ replaced: 0, failed: 0, skipped: 1 });
    expect(radarr.updateMoviesEditor).not.toHaveBeenCalled();
    expect(radarr.deleteMovieFile).not.toHaveBeenCalled();
    expect(radarr.searchMovies).not.toHaveBeenCalled();
    expect(prisma.pruneRecord.create).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('files kept'),
      expect.objectContaining({ titles: ['Heat'] }),
    );
  });

  it('keeps episodes when a minimum is set and the profile fails', async () => {
    const { sonarr, run } = setup({
      rules: { replacementMinEpisodeGb: 1, replacementMaxEpisodeGb: 4 },
    });
    sonarr.createQualityProfile.mockRejectedValue(new Error('HTTP 500'));

    const raw = await run(EPISODE_ITEM);

    expect(raw).toMatchObject({ replaced: 0, failed: 0, skipped: 1 });
    expect(sonarr.updateSeries).not.toHaveBeenCalled();
    expect(sonarr.deleteEpisodeFile).not.toHaveBeenCalled();
    expect(sonarr.searchEpisodes).not.toHaveBeenCalled();
  });

  it('still replaces without a minimum when the profile fails', async () => {
    const { radarr, sonarr, run } = setup();
    radarr.createQualityProfile.mockRejectedValue(new Error('HTTP 500'));
    sonarr.createQualityProfile.mockRejectedValue(new Error('HTTP 500'));

    expect(await run(MOVIE_ITEM)).toMatchObject({ replaced: 1, skipped: 0 });
    expect(await run(EPISODE_ITEM)).toMatchObject({ replaced: 1, skipped: 0 });
    expect(radarr.deleteMovieFile).toHaveBeenCalledTimes(1);
    expect(sonarr.deleteEpisodeFile).toHaveBeenCalledTimes(1);
  });
});

describe('CuttingRoomLargeFilesJob release check', () => {
  const NO_FIT = [{ size: 60 * GIB, rejected: false, rejections: [] }];
  const MOVIE_B = { ...MOVIE_ITEM, title: 'Ronin', movieId: 8 };

  function expectMovieUntouched(radarr: ReturnType<typeof setup>['radarr']) {
    expect(radarr.updateMoviesEditor).not.toHaveBeenCalled();
    expect(radarr.deleteMovieFile).not.toHaveBeenCalled();
    expect(radarr.searchMovies).not.toHaveBeenCalled();
  }

  function expectSeriesUntouched(sonarr: ReturnType<typeof setup>['sonarr']) {
    expect(sonarr.updateSeries).not.toHaveBeenCalled();
    expect(sonarr.setEpisodeMonitored).not.toHaveBeenCalled();
    expect(sonarr.deleteEpisodeFile).not.toHaveBeenCalled();
    expect(sonarr.searchEpisodes).not.toHaveBeenCalled();
  }

  it('checks, updates, deletes and searches in that order', async () => {
    const { radarr, run } = setup({ rules: MOVIE_WINDOW });

    expect(await run(MOVIE_ITEM)).toMatchObject({ replaced: 1, skipped: 0 });

    const order = [
      radarr.listReleases,
      radarr.updateMoviesEditor,
      radarr.deleteMovieFile,
      radarr.searchMovies,
    ].map((fn) => fn.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(radarr.listReleases).toHaveBeenCalledWith({ ...CREDS, movieId: 7 });
  });

  it('leaves a movie untouched when no release fits', async () => {
    const { radarr, prisma, warn, run } = setup({ rules: MOVIE_WINDOW });
    radarr.listReleases.mockResolvedValue(NO_FIT);

    expect(await run(MOVIE_ITEM)).toMatchObject({
      replaced: 0,
      failed: 0,
      skipped: 1,
      freedBytes: 0,
    });
    expectMovieUntouched(radarr);
    expect(prisma.pruneRecord.create).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Heat'));
  });

  it('changes only the movies that have a fitting release', async () => {
    const { radarr, run } = setup({ rules: MOVIE_WINDOW });
    radarr.listMovies.mockResolvedValue([
      { id: 7, movieFileId: 70 },
      { id: 8, movieFileId: 80 },
    ]);
    radarr.listReleases.mockImplementation(({ movieId }: { movieId: number }) =>
      Promise.resolve(movieId === 7 ? NO_FIT : [{ size: 8 * GIB }]),
    );

    expect(await run([MOVIE_ITEM, MOVIE_B])).toMatchObject({
      replaced: 1,
      skipped: 1,
    });
    expect(radarr.updateMoviesEditor).toHaveBeenCalledWith(
      expect.objectContaining({ movieIds: [8] }),
    );
    expect(radarr.deleteMovieFile).toHaveBeenCalledTimes(1);
    expect(radarr.deleteMovieFile).toHaveBeenCalledWith(
      expect.objectContaining({ movieFileId: 80 }),
    );
    expect(radarr.searchMovies).toHaveBeenCalledWith(
      expect.objectContaining({ movieIds: [8] }),
    );
  });

  it('keeps files when the release lookup fails', async () => {
    const { radarr, sonarr, run } = setup({
      rules: { ...MOVIE_WINDOW, ...EPISODE_WINDOW },
    });
    radarr.listReleases.mockRejectedValue(new Error('timeout'));
    sonarr.listReleases.mockRejectedValue(new Error('timeout'));

    expect(await run([MOVIE_ITEM, EPISODE_ITEM])).toMatchObject({
      replaced: 0,
      failed: 0,
      skipped: 2,
    });
    expectMovieUntouched(radarr);
    expectSeriesUntouched(sonarr);
  });

  it('keeps files when the arr update fails and a minimum is set', async () => {
    const { radarr, sonarr, run } = setup({
      rules: { ...MOVIE_WINDOW, ...EPISODE_WINDOW },
    });
    radarr.updateMoviesEditor.mockRejectedValue(new Error('HTTP 500'));
    sonarr.updateSeries.mockRejectedValue(new Error('HTTP 500'));

    expect(await run([MOVIE_ITEM, EPISODE_ITEM])).toMatchObject({
      replaced: 0,
      failed: 0,
      skipped: 2,
    });
    expect(radarr.deleteMovieFile).not.toHaveBeenCalled();
    expect(radarr.searchMovies).not.toHaveBeenCalled();
    expect(sonarr.deleteEpisodeFile).not.toHaveBeenCalled();
    expect(sonarr.searchEpisodes).not.toHaveBeenCalled();
  });

  it('never looks up releases without a minimum', async () => {
    const { radarr, sonarr, run } = setup();
    radarr.updateMoviesEditor.mockRejectedValue(new Error('HTTP 500'));

    expect(await run([MOVIE_ITEM, EPISODE_ITEM])).toMatchObject({
      replaced: 2,
      skipped: 0,
    });
    expect(radarr.listReleases).not.toHaveBeenCalled();
    expect(sonarr.listReleases).not.toHaveBeenCalled();
  });

  it('checks in a dry run without changing anything', async () => {
    const { radarr, sonarr, run } = setup({
      rules: { ...MOVIE_WINDOW, ...EPISODE_WINDOW },
    });
    radarr.listReleases.mockResolvedValue(NO_FIT);

    expect(await run([MOVIE_ITEM, EPISODE_ITEM], true)).toMatchObject({
      replaced: 1,
      skipped: 1,
    });
    expectMovieUntouched(radarr);
    expectSeriesUntouched(sonarr);
  });

  it('leaves the series untouched when no episode has a fit', async () => {
    const { sonarr, run } = setup({ rules: EPISODE_WINDOW });
    sonarr.listReleases.mockResolvedValue(NO_FIT);

    expect(await run(EPISODE_ITEM)).toMatchObject({ replaced: 0, skipped: 1 });
    expectSeriesUntouched(sonarr);
  });

  it('needs a fit for every episode in a double-episode file', async () => {
    const { sonarr, run } = setup({ rules: EPISODE_WINDOW });
    sonarr.getEpisodesBySeries.mockResolvedValue([
      { id: 300, episodeFileId: 30, seasonNumber: 1, monitored: true },
      { id: 301, episodeFileId: 30, seasonNumber: 1, monitored: true },
    ]);
    sonarr.listReleases.mockImplementation(
      ({ episodeId }: { episodeId: number }) =>
        Promise.resolve(episodeId === 300 ? [{ size: 2 * GIB }] : NO_FIT),
    );

    expect(await run(EPISODE_ITEM)).toMatchObject({ replaced: 0, skipped: 1 });
    expectSeriesUntouched(sonarr);
  });

  it('keeps a file that Sonarr links to no episode', async () => {
    const { sonarr, run } = setup({ rules: EPISODE_WINDOW });
    sonarr.getEpisodesBySeries.mockResolvedValue([]);

    expect(await run(EPISODE_ITEM)).toMatchObject({ replaced: 0, skipped: 1 });
    expectSeriesUntouched(sonarr);
  });

  it('monitors only the seasons of episodes that have a fit', async () => {
    const { sonarr, run } = setup({ rules: EPISODE_WINDOW });
    const second = {
      ...EPISODE_ITEM,
      title: 'Two',
      path: '/tv/Lost/s02e01.mkv',
    };
    sonarr.listSeries.mockResolvedValue([
      {
        id: 3,
        title: 'Lost',
        path: '/tv/Lost',
        rootFolderPath: '/tv',
        tags: [],
        seasons: [
          { seasonNumber: 1, monitored: false },
          { seasonNumber: 2, monitored: false },
        ],
      },
    ]);
    sonarr.getEpisodeFiles.mockResolvedValue([
      { id: 30, path: EPISODE_ITEM.path },
      { id: 31, path: second.path },
    ]);
    sonarr.getEpisodesBySeries.mockResolvedValue([
      { id: 300, episodeFileId: 30, seasonNumber: 1, monitored: true },
      { id: 301, episodeFileId: 31, seasonNumber: 2, monitored: true },
    ]);
    sonarr.listReleases.mockImplementation(
      ({ episodeId }: { episodeId: number }) =>
        Promise.resolve(episodeId === 301 ? [{ size: 2 * GIB }] : NO_FIT),
    );

    expect(await run([EPISODE_ITEM, second])).toMatchObject({
      replaced: 1,
      skipped: 1,
    });
    expect(sonarr.updateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        series: expect.objectContaining({
          seasons: [
            { seasonNumber: 1, monitored: false },
            { seasonNumber: 2, monitored: true },
          ],
        }) as unknown,
      }),
    );
    expect(sonarr.deleteEpisodeFile).toHaveBeenCalledTimes(1);
    expect(sonarr.deleteEpisodeFile).toHaveBeenCalledWith(
      expect.objectContaining({ episodeFileId: 31 }),
    );
  });
});
