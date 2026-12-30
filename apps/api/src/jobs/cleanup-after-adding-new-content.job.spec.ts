import { CleanupAfterAddingNewContentJob } from './cleanup-after-adding-new-content.job';
import type { JobContext, JsonObject } from './jobs.types';
import { SettingsService } from '../settings/settings.service';
import { PlexServerService } from '../plex/plex-server.service';
import { PlexWatchlistService } from '../plex/plex-watchlist.service';
import { PlexDuplicatesService } from '../plex/plex-duplicates.service';
import { RadarrService } from '../radarr/radarr.service';
import { SonarrService } from '../sonarr/sonarr.service';

type SettingsMock = Pick<SettingsService, 'getInternalSettings'>;
type PlexServerMock = Pick<PlexServerService, 'getSections'>;
type RadarrMock = Pick<RadarrService, 'listMovies'>;
type SonarrMock = Pick<SonarrService, 'listSeries'>;

function createContext(input: JsonObject): JobContext {
  let currentSummary: JsonObject | null = null;
  const setSummary = jest.fn(async (summary: JsonObject | null) => {
    currentSummary = summary;
  });
  const patchSummary = jest.fn(async (patch: JsonObject) => {
    currentSummary = { ...(currentSummary ?? {}), ...patch };
  });
  const log = jest.fn(async () => undefined);

  return {
    jobId: 'mediaAddedCleanup',
    runId: 'run-1',
    userId: 'user-1',
    dryRun: false,
    trigger: 'auto',
    input,
    getSummary: () => currentSummary,
    setSummary,
    patchSummary,
    log,
    debug: log,
    info: log,
    warn: log,
    error: log,
  };
}

function createJob() {
  const settings: jest.Mocked<SettingsMock> = {
    getInternalSettings: jest.fn(),
  };
  const plexServer: jest.Mocked<PlexServerMock> = {
    getSections: jest.fn(),
  };
  const radarr: jest.Mocked<RadarrMock> = {
    listMovies: jest.fn(),
  };
  const sonarr: jest.Mocked<SonarrMock> = {
    listSeries: jest.fn(),
  };

  const job = new CleanupAfterAddingNewContentJob(
    settings as unknown as SettingsService,
    plexServer as unknown as PlexServerService,
    {} as PlexWatchlistService,
    {} as PlexDuplicatesService,
    radarr as unknown as RadarrService,
    sonarr as unknown as SonarrService,
  );

  return { job, settings, plexServer, radarr, sonarr };
}

describe('CleanupAfterAddingNewContentJob', () => {
  it('returns a no-op summary when all cleanup features are disabled', async () => {
    const { job, settings, plexServer, radarr, sonarr } = createJob();
    const ctx = createContext({});

    settings.getInternalSettings.mockResolvedValue({
      settings: {
        jobs: {
          mediaAddedCleanup: {
            features: {
              deleteDuplicates: false,
              unmonitorInArr: false,
              removeFromWatchlist: false,
            },
          },
        },
      },
      secrets: {},
    });

    const result = await job.run(ctx);
    const report = result.summary as unknown as Record<string, unknown>;
    const raw = report.raw as Record<string, unknown>;
    const features = raw.features as Record<string, unknown>;

    expect(raw.skipped).toBe(true);
    expect(raw.skipReason).toBe('no_features_enabled');
    expect(features.deleteDuplicates).toBe(false);
    expect(features.unmonitorInArr).toBe(false);
    expect(features.removeFromWatchlist).toBe(false);
    expect(plexServer.getSections).not.toHaveBeenCalled();
    expect(radarr.listMovies).not.toHaveBeenCalled();
    expect(sonarr.listSeries).not.toHaveBeenCalled();
  });

  it('does not execute duplicate or ARR mutation paths when those toggles are disabled', async () => {
    const { job, settings, plexServer, radarr, sonarr } = createJob();
    const ctx = createContext({
      mediaType: 'episode',
      showTitle: 'Example Show',
      seasonNumber: 1,
      episodeNumber: 2,
    });

    settings.getInternalSettings.mockResolvedValue({
      settings: {
        plex: { baseUrl: 'http://plex.local:32400' },
        jobs: {
          mediaAddedCleanup: {
            features: {
              deleteDuplicates: false,
              unmonitorInArr: false,
              removeFromWatchlist: true,
            },
          },
        },
      },
      secrets: {
        plex: { token: 'plex-token' },
      },
    });
    plexServer.getSections.mockResolvedValue([]);

    const result = await job.run(ctx);
    const report = result.summary as unknown as Record<string, unknown>;
    const raw = report.raw as Record<string, unknown>;
    const duplicates = raw.duplicates as Record<string, unknown>;
    const sonarrSummary = raw.sonarr as Record<string, unknown>;

    expect(duplicates.mode).toBe('disabled');
    expect(duplicates.reason).toBe('feature_disabled');
    expect(sonarrSummary.connected).toBeNull();
    expect(radarr.listMovies).not.toHaveBeenCalled();
    expect(sonarr.listSeries).not.toHaveBeenCalled();
  });

  it('treats disabled Radarr/Sonarr as not configured even when credentials are saved', async () => {
    const { job, settings, plexServer, radarr, sonarr } = createJob();
    const ctx = createContext({ mediaType: 'movie' });

    settings.getInternalSettings.mockResolvedValue({
      settings: {
        plex: { baseUrl: 'http://plex.local:32400' },
        radarr: { baseUrl: 'http://radarr.local:7878', enabled: false },
        sonarr: { baseUrl: 'http://sonarr.local:8989', enabled: false },
      },
      secrets: {
        plex: { token: 'plex-token' },
        radarr: { apiKey: 'radarr-key' },
        sonarr: { apiKey: 'sonarr-key' },
      },
    });
    plexServer.getSections.mockResolvedValue([]);

    const result = await job.run(ctx);
    const report = result.summary as unknown as Record<string, unknown>;
    const raw = report.raw as Record<string, unknown>;
    const rawRadarr = raw.radarr as Record<string, unknown>;
    const rawSonarr = raw.sonarr as Record<string, unknown>;

    expect(rawRadarr.configured).toBe(false);
    expect(rawSonarr.configured).toBe(false);
    expect(radarr.listMovies).not.toHaveBeenCalled();
    expect(sonarr.listSeries).not.toHaveBeenCalled();
  });
});

describe('CleanupAfterAddingNewContentJob title matching', () => {
  const ARABIC_TITLE = 'وثائقي';
  const OTHER_ARABIC_TITLE = 'رحلة';

  function createMatchingJob(params: {
    watchlistShow?: string;
    radarrTitle?: string;
    sonarrTitle?: string;
  }) {
    // Plex reads that a scenario does not set up answer empty.
    const plexReads: Record<string, jest.Mock> = {
      getSections: jest
        .fn()
        .mockResolvedValue([{ key: '2', title: 'TV', type: 'show' }]),
      getTvdbShowMapForSectionKey: jest
        .fn()
        .mockResolvedValue(new Map([[5, 'show-1']])),
      getEpisodesSet: jest.fn().mockResolvedValue(new Set(['1:1'])),
    };
    const plexServer = new Proxy(plexReads, {
      get: (target, name: string) =>
        (target[name] ??= jest.fn().mockResolvedValue([])),
    });
    const settings = {
      getInternalSettings: jest.fn().mockResolvedValue({
        settings: {
          plex: { baseUrl: 'http://plex.local' },
          radarr: { baseUrl: 'http://radarr.local', enabled: true },
          sonarr: { baseUrl: 'http://sonarr.local', enabled: true },
          jobs: {
            mediaAddedCleanup: {
              features: {
                deleteDuplicates: false,
                unmonitorInArr: true,
                removeFromWatchlist: Boolean(params.watchlistShow),
              },
            },
          },
        },
        secrets: {
          plex: { token: 'token' },
          radarr: { apiKey: 'key' },
          sonarr: { apiKey: 'key' },
        },
      }),
    };
    const watchlist = {
      listWatchlist: jest.fn(({ kind }: { kind: string }) =>
        Promise.resolve({
          ok: true,
          baseUrl: '',
          items:
            kind === 'show' && params.watchlistShow
              ? [{ ratingKey: 'w1', title: params.watchlistShow, year: null }]
              : [],
        }),
      ),
      removeFromWatchlistByRatingKey: jest.fn().mockResolvedValue(true),
    };
    const radarr = {
      listMovies: jest
        .fn()
        .mockResolvedValue(
          params.radarrTitle
            ? [{ id: 1, title: params.radarrTitle, monitored: true }]
            : [],
        ),
      setMovieMonitored: jest.fn().mockResolvedValue(true),
    };
    const sonarr = {
      listSeries: jest.fn().mockResolvedValue(
        params.sonarrTitle
          ? [
              {
                id: 3,
                title: params.sonarrTitle,
                tvdbId: 5,
                monitored: true,
              },
            ]
          : [],
      ),
      getEpisodesBySeries: jest
        .fn()
        .mockResolvedValue([{ id: 9, seasonNumber: 1, episodeNumber: 1 }]),
      updateSeries: jest.fn().mockResolvedValue(true),
    };
    const job = new CleanupAfterAddingNewContentJob(
      settings as unknown as SettingsService,
      plexServer as unknown as PlexServerService,
      watchlist as unknown as PlexWatchlistService,
      {} as PlexDuplicatesService,
      radarr as unknown as RadarrService,
      sonarr as unknown as SonarrService,
    );
    return { job, watchlist, radarr, sonarr };
  }

  it.each([
    ['a different Arabic movie', ARABIC_TITLE, OTHER_ARABIC_TITLE, 0],
    ['a movie when neither title has letters', '!!!', '???', 0],
    ['the same Arabic movie', ARABIC_TITLE, ARABIC_TITLE, 1],
  ])('unmonitoring %s', async (_name, added, inRadarr, expectedCalls) => {
    const { job, radarr } = createMatchingJob({ radarrTitle: inRadarr });

    await job.run(createContext({ mediaType: 'movie', title: added }));

    expect(radarr.listMovies).toHaveBeenCalled();
    expect(radarr.setMovieMonitored).toHaveBeenCalledTimes(expectedCalls);
  });

  it.each([
    ['a different Arabic series', ARABIC_TITLE, OTHER_ARABIC_TITLE, 0],
    ['a series when neither title has letters', '!!!', '???', 0],
    ['the same Arabic series', ARABIC_TITLE, ARABIC_TITLE, 1],
  ])(
    'reconciling the watchlist with %s',
    async (_name, onWatchlist, inSonarr, expectedCalls) => {
      const { job, watchlist, sonarr } = createMatchingJob({
        watchlistShow: onWatchlist,
        sonarrTitle: inSonarr,
      });

      await job.run(createContext({}));

      expect(sonarr.listSeries).toHaveBeenCalled();
      expect(sonarr.updateSeries).toHaveBeenCalledTimes(expectedCalls);
      expect(watchlist.removeFromWatchlistByRatingKey).toHaveBeenCalledTimes(
        expectedCalls,
      );
    },
  );
});
