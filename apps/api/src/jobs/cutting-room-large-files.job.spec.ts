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

type Named = { id: number; name: string };
type CreatedProfile = {
  name: string;
  formatItems: Array<{ name: string; score: number }>;
};

function createArr(existing: { profiles?: Named[]; formats?: Named[] }) {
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
  };
}

function setup(
  params: {
    rules?: Partial<typeof DEFAULT_CUTTING_ROOM_RULES>;
    profiles?: Named[];
  } = {},
) {
  const radarr = {
    ...createArr({ profiles: params.profiles }),
    listMovies: jest.fn().mockResolvedValue([{ id: 7, movieFileId: 70 }]),
    updateMoviesEditor: jest.fn().mockResolvedValue(undefined),
    deleteMovieFile: jest.fn().mockResolvedValue(undefined),
    searchMovies: jest.fn().mockResolvedValue(undefined),
  };
  const sonarr = {
    ...createArr({ profiles: params.profiles }),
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
  const run = async (item: Record<string, unknown>, dryRun = false) => {
    const result = await job.run({
      jobId: 'cuttingRoomLargeFiles',
      runId: 'run-1',
      userId: 'user-1',
      dryRun,
      trigger: 'manual',
      input: { items: [item] },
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
