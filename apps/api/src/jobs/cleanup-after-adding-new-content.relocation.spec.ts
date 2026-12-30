import { CleanupAfterAddingNewContentJob } from './cleanup-after-adding-new-content.job';
import type { JobContext, JsonObject } from './jobs.types';
import type { SettingsService } from '../settings/settings.service';
import type { PlexServerService } from '../plex/plex-server.service';
import type { PlexWatchlistService } from '../plex/plex-watchlist.service';
import { PlexDuplicatesService } from '../plex/plex-duplicates.service';
import type { RadarrService } from '../radarr/radarr.service';
import type { SonarrService } from '../sonarr/sonarr.service';

const KEEP_FILE = '/data/new-disk/Media/Title/Title.mkv';
const MOVED_FILE = '/data/old-disk/Media/Title/Title.mkv';
const OTHER_RELEASE_FILE = '/data/new-disk/Media/Title/Title.720p.mkv';

function createContext(input: JsonObject): JobContext {
  const log = jest.fn(() => Promise.resolve());
  let summary: JsonObject | null = null;
  return {
    jobId: 'mediaAddedCleanup',
    runId: 'run-1',
    userId: 'user-1',
    dryRun: false,
    trigger: 'auto',
    input,
    getSummary: () => summary,
    setSummary: jest.fn((next: JsonObject | null) => {
      summary = next;
      return Promise.resolve();
    }),
    patchSummary: jest.fn((patch: JsonObject) => {
      summary = { ...(summary ?? {}), ...patch };
      return Promise.resolve();
    }),
    log,
    debug: log,
    info: log,
    warn: log,
    error: log,
  };
}

const itemDetails = (ratingKey: string, file: string, size: number) => ({
  ratingKey,
  title: 'Title',
  type: 'movie',
  year: 2020,
  addedAt: 1,
  tmdbIds: [100],
  tvdbIds: [],
  grandparentTitle: 'Show',
  grandparentRatingKey: 'show',
  parentIndex: 1,
  index: 2,
  librarySectionId: '1',
  librarySectionTitle: 'Library',
  media: [
    {
      id: `media-${ratingKey}`,
      videoResolution: '1080',
      parts: [{ id: `part-${ratingKey}`, key: `/p/${ratingKey}`, file, size }],
    },
  ],
});

const MOVIE_SECTIONS = [{ key: '1', title: 'Movies', type: 'movie' }];
const SHOW_SECTION = { key: '1', title: 'TV', type: 'show' };

const movieReads = () => ({
  getSections: jest.fn().mockResolvedValue(MOVIE_SECTIONS),
  listMoviesWithTmdbIdsForSectionKey: jest.fn().mockResolvedValue(
    ['keep', 'other'].map((ratingKey) => ({
      ratingKey,
      title: 'Title',
      tmdbId: 100,
      addedAt: 1,
      year: 2020,
    })),
  ),
});

const duplicateEpisodeReads = () => ({
  getSections: jest.fn().mockResolvedValue([SHOW_SECTION]),
  listDuplicateEpisodeRatingKeysForSectionKey: jest
    .fn()
    .mockResolvedValue([{ ratingKey: 'keep' }, { ratingKey: 'other' }]),
});

const crossLibraryEpisodeReads = () => ({
  getSections: jest
    .fn()
    .mockResolvedValue([SHOW_SECTION, { ...SHOW_SECTION, key: '2' }]),
  getTvdbShowMapForSectionKey: jest.fn(
    ({ librarySectionKey }: { librarySectionKey: string }) =>
      Promise.resolve(new Map([[5, `show-${librarySectionKey}`]])),
  ),
  listEpisodesForShow: jest.fn(({ showRatingKey }: { showRatingKey: string }) =>
    Promise.resolve([
      {
        ratingKey: showRatingKey === 'show-1' ? 'keep' : 'other',
        seasonNumber: 1,
        episodeNumber: 2,
      },
    ]),
  ),
});

function createPlex(reads: Record<string, jest.Mock>, otherFile: string) {
  const details: Record<string, unknown> = {
    keep: itemDetails('keep', KEEP_FILE, 30_000),
    other: itemDetails('other', otherFile, 1_000),
  };
  const known: Record<string, jest.Mock> = {
    ...reads,
    getMetadataDetails: jest.fn(({ ratingKey }: { ratingKey: string }) =>
      Promise.resolve(details[ratingKey] ?? null),
    ),
    deleteMetadataByRatingKey: jest.fn().mockResolvedValue(undefined),
  };
  // Every other Plex read answers empty, so each scenario depends only on its own calls.
  return new Proxy(known, {
    get: (target, name: string) =>
      (target[name] ??= jest.fn().mockResolvedValue([])),
  });
}

async function runJob(scenario: Scenario, otherFile: string) {
  const plex = createPlex(scenario.reads(), otherFile);
  const settings = {
    getInternalSettings: jest.fn().mockResolvedValue({
      settings: {
        plex: { baseUrl: 'http://plex.local' },
        jobs: {
          mediaAddedCleanup: {
            features: {
              deleteDuplicates: true,
              unmonitorInArr: false,
              removeFromWatchlist: false,
            },
          },
        },
      },
      secrets: { plex: { token: 'token' } },
    }),
  };
  const server = plex as unknown as PlexServerService;
  const job = new CleanupAfterAddingNewContentJob(
    settings as unknown as SettingsService,
    server,
    {} as PlexWatchlistService,
    new PlexDuplicatesService(server),
    {} as RadarrService,
    {} as SonarrService,
  );
  await job.run(createContext(scenario.input));
  return plex.deleteMetadataByRatingKey;
}

type Scenario = {
  name: string;
  input: JsonObject;
  reads: () => Record<string, jest.Mock>;
};

const EPISODE_INPUT: JsonObject = {
  mediaType: 'episode',
  showTitle: 'Show',
  seasonNumber: 1,
  episodeNumber: 2,
  ratingKey: 'keep',
};

const SCENARIOS: Scenario[] = [
  { name: 'movies in a full sweep', input: {}, reads: movieReads },
  {
    name: 'movies in a library sweep',
    input: {
      mediaType: 'movie',
      title: 'Title',
      year: 2020,
      ratingKey: 'keep',
    },
    reads: movieReads,
  },
  {
    name: 'episodes in a full sweep',
    input: {},
    reads: duplicateEpisodeReads,
  },
  {
    name: 'episodes across libraries in a full sweep',
    input: {},
    reads: crossLibraryEpisodeReads,
  },
  {
    name: 'episodes in a library sweep',
    input: EPISODE_INPUT,
    reads: duplicateEpisodeReads,
  },
];

describe.each(SCENARIOS)(
  'mediaAddedCleanup relocation guard: $name',
  (scenario) => {
    it('does not delete a Plex item that holds the moved file', async () => {
      const deleteItem = await runJob(scenario, MOVED_FILE);

      expect(deleteItem).not.toHaveBeenCalled();
    });

    it('still deletes a real duplicate item', async () => {
      const deleteItem = await runJob(scenario, OTHER_RELEASE_FILE);

      expect(deleteItem).toHaveBeenCalledWith(
        expect.objectContaining({ ratingKey: 'other' }),
      );
    });
  },
);
