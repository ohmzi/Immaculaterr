import { Injectable } from '@nestjs/common';
import { truncateErrorMessage } from '../log.utils';
import { PrismaService } from '../db/prisma.service';
import { PlexCuratedCollectionsService } from '../plex/plex-curated-collections.service';
import { readCollectionViewMode } from '../plex/plex-collection-view.utils';
import { readPinPolicy } from '../plex/plex-pinning.utils';
import {
  CURATED_MOVIE_COLLECTION_HUB_ORDER,
  CURATED_TV_COLLECTION_HUB_ORDER,
  FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_BASE_NAME,
  IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME,
  IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME,
  buildImmaculateCollectionName,
  buildUserCollectionName,
  isImmaculateTasteDefaultCollectionBaseName,
  normalizeCollectionTitle,
} from '../plex/plex-collections.utils';
import { resolvePlexLibrarySelection } from '../plex/plex-library-selection.utils';
import { PlexServerService } from '../plex/plex-server.service';
import { PlexService } from '../plex/plex.service';
import { PlexUsersService } from '../plex/plex-users.service';
import { SettingsService } from '../settings/settings.service';
import { ImmaculateTasteCollectionService } from '../immaculate-taste-collection/immaculate-taste-collection.service';
import { ImmaculateTasteShowCollectionService } from '../immaculate-taste-collection/immaculate-taste-show-collection.service';
import { TmdbService } from '../tmdb/tmdb.service';
import type {
  JobContext,
  JobRunResult,
  JsonObject,
  JsonValue,
} from './jobs.types';
import type { JobReportV1 } from './job-report-v1';
import { issue, metricRow } from './job-report-v1';
import { immaculateTasteResetMarkerKey } from '../immaculate-taste-collection/immaculate-taste-reset';
import {
  buildCollectionOrder,
  tmdbCalendarDateStringToDate,
} from '../collection-ordering.utils';
import {
  SWEEP_ORDER,
  hasExplicitRefresherScopeInput,
  sortSweepUsers,
} from './refresher-sweep.utils';
import {
  isPlexUserExcludedFromMonitoring,
  resolvePlexUserMonitoringSelection,
} from '../plex/plex-user-selection.utils';
import {
  ImmaculateTasteProfileService,
  type ImmaculateTasteProfileView,
} from '../immaculate-taste-profiles/immaculate-taste-profile.service';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function pick(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (!isPlainObject(cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function pickString(obj: Record<string, unknown>, path: string): string {
  const v = pick(obj, path);
  return typeof v === 'string' ? v.trim() : '';
}

function pickNumber(obj: Record<string, unknown>, path: string): number | null {
  const v = pick(obj, path);
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number.parseFloat(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  const baseUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const parsed = new URL(baseUrl);
  if (!/^https?:$/i.test(parsed.protocol)) {
    throw new Error('baseUrl must be a valid http(s) URL');
  }
  return baseUrl;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function normalizeProfileId(value: unknown): string {
  if (typeof value !== 'string') return 'default';
  const trimmed = value.trim();
  return trimmed || 'default';
}

function normalizeOptionalProfileId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function resolveDatasetProfileId(
  requestedProfileId: string | null,
  profiles: ImmaculateTasteProfileView[],
): string | null {
  if (!requestedProfileId) return null;
  const normalized = normalizeProfileId(requestedProfileId);
  const match = profiles.find(
    (profile) => profile.datasetId === normalized || profile.id === normalized,
  );
  return match ? match.datasetId : normalized;
}

function includesMovies(mediaType: string): boolean {
  return mediaType === 'movie' || mediaType === 'both';
}

function includesShows(mediaType: string): boolean {
  return mediaType === 'show' || mediaType === 'both';
}

function dedupeCollectionNames(collectionNames: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const collectionName of collectionNames) {
    const normalized = normalizeCollectionTitle(collectionName);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(collectionName);
  }
  return out;
}

function sortProfilesForHubOrder(
  profiles: ImmaculateTasteProfileView[],
): ImmaculateTasteProfileView[] {
  return profiles.slice().sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (b.isDefault && !a.isDefault) return 1;
    const aCreatedAt = Date.parse(a.createdAt);
    const bCreatedAt = Date.parse(b.createdAt);
    const aHasDate = Number.isFinite(aCreatedAt);
    const bHasDate = Number.isFinite(bCreatedAt);
    if (aHasDate && bHasDate && aCreatedAt !== bCreatedAt) {
      return aCreatedAt - bCreatedAt;
    }
    if (aHasDate !== bHasDate) return aHasDate ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name);
  });
}

function buildProfileHubOrder(params: {
  profiles: ImmaculateTasteProfileView[];
  plexUserId: string;
  plexUserTitle: string;
  mediaType: 'movie' | 'tv';
}): string[] {
  const { profiles, plexUserId, plexUserTitle, mediaType } = params;
  const enabledProfiles = sortProfilesForHubOrder(
    profiles.filter((profile) => profile.enabled),
  );

  const orderedNames: string[] = [];
  for (const profile of enabledProfiles) {
    const override =
      profile.userOverrides.find((item) => item.plexUserId === plexUserId) ??
      null;
    if (profile.userOverrides.length > 0 && !override && !profile.scopeAllUsers)
      continue;
    const scopedMediaType = override?.mediaType ?? profile.mediaType;
    const scopedMovieBaseName =
      override?.movieCollectionBaseName ?? profile.movieCollectionBaseName;
    const scopedShowBaseName =
      override?.showCollectionBaseName ?? profile.showCollectionBaseName;

    if (mediaType === 'movie' && !includesMovies(scopedMediaType)) continue;
    if (mediaType === 'tv' && !includesShows(scopedMediaType)) continue;

    const baseName =
      mediaType === 'movie'
        ? scopedMovieBaseName || IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME
        : scopedShowBaseName || IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME;
    const collectionName = buildImmaculateCollectionName(
      baseName,
      plexUserTitle,
    );
    if (!collectionName.trim()) continue;
    orderedNames.push(collectionName);
  }

  return dedupeCollectionNames(orderedNames);
}

@Injectable()
export class ImmaculateTasteRefresherJob {
  private static readonly MOVIE_COLLECTION_NAME =
    IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME;
  private static readonly TV_COLLECTION_NAME =
    IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME;
  private static readonly ACTIVATION_POINTS = 50;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly plexServer: PlexServerService,
    private readonly plexCurated: PlexCuratedCollectionsService,
    private readonly plexUsers: PlexUsersService,
    private readonly plexService: PlexService,
    private readonly immaculateTaste: ImmaculateTasteCollectionService,
    private readonly immaculateTasteTv: ImmaculateTasteShowCollectionService,
    private readonly tmdb: TmdbService,
    private readonly immaculateTasteProfiles: ImmaculateTasteProfileService,
  ) {}

  async run(ctx: JobContext): Promise<JobRunResult> {
    const input = ctx.input ?? {};
    const mode: 'targeted' | 'sweep' = hasExplicitRefresherScopeInput(input)
      ? 'targeted'
      : 'sweep';

    if (mode === 'sweep') {
      return await this.runSweep(ctx, input);
    }

    const forceAllLibraries = input['__forceAllLibraries'] === true;
    const { plexUserId, plexUserTitle, pinCollections } =
      await this.resolvePlexUserContext(ctx);
    const pinTarget: 'admin' | 'friends' = pinCollections ? 'admin' : 'friends';
    const limitRaw = typeof input['limit'] === 'number' ? input['limit'] : null;
    const limit =
      typeof limitRaw === 'number' && Number.isFinite(limitRaw)
        ? Math.max(1, Math.trunc(limitRaw))
        : null;
    const includeMovies =
      typeof input['includeMovies'] === 'boolean'
        ? input['includeMovies']
        : true;
    const includeTv =
      typeof input['includeTv'] === 'boolean' ? input['includeTv'] : true;
    const inputMovieSectionKey =
      typeof input['movieSectionKey'] === 'string'
        ? input['movieSectionKey'].trim()
        : '';
    const inputTvSectionKey =
      typeof input['tvSectionKey'] === 'string'
        ? input['tvSectionKey'].trim()
        : '';
    const requestedProfileId = normalizeOptionalProfileId(input['profileId']);
    const inputMovieCollectionBaseName =
      typeof input['movieCollectionBaseName'] === 'string'
        ? input['movieCollectionBaseName'].trim()
        : '';
    const inputTvCollectionBaseName =
      typeof input['tvCollectionBaseName'] === 'string'
        ? input['tvCollectionBaseName'].trim()
        : typeof input['showCollectionBaseName'] === 'string'
          ? input['showCollectionBaseName'].trim()
          : '';
    const seedLibrarySectionId =
      typeof input['seedLibrarySectionId'] === 'number' &&
      Number.isFinite(input['seedLibrarySectionId'])
        ? String(Math.trunc(input['seedLibrarySectionId']))
        : typeof input['seedLibrarySectionId'] === 'string'
          ? input['seedLibrarySectionId'].trim()
          : '';

    const { settings, secrets } =
      await this.settingsService.getInternalSettings(ctx.userId);
    if (isPlexUserExcludedFromMonitoring({ settings, plexUserId })) {
      const summary: JsonObject = {
        mode,
        plexUserId,
        plexUserTitle,
        pinTarget,
        skipped: true,
        reason: 'user_toggled_off_by_admin',
      };
      await ctx.info(
        'immaculateTasteRefresher: skipped (user monitoring disabled)',
        {
          plexUserId,
          plexUserTitle,
        },
      );
      const report = buildImmaculateTasteRefresherReport({ ctx, raw: summary });
      return { summary: report as unknown as JsonObject };
    }
    const profiles: ImmaculateTasteProfileView[] =
      await this.immaculateTasteProfiles.list(ctx.userId).catch(() => []);
    const profileId =
      resolveDatasetProfileId(requestedProfileId, profiles) ?? 'default';
    const selectedProfile =
      profiles.find((profile) => profile.datasetId === profileId) ?? null;
    const selectedProfileOverride =
      selectedProfile?.userOverrides.find(
        (item) => item.plexUserId === plexUserId,
      ) ?? null;
    if (selectedProfile && selectedProfile.enabled === false) {
      const summary: JsonObject = {
        mode,
        profileId,
        skipped: true,
        reason: 'profile_disabled',
      };
      await ctx.info('immaculateTasteRefresher: skipped (profile disabled)', {
        profileId,
        profileName: selectedProfile.name,
      });
      const report = buildImmaculateTasteRefresherReport({ ctx, raw: summary });
      return { summary: report as unknown as JsonObject };
    }
    const movieCollectionBaseName =
      inputMovieCollectionBaseName ||
      selectedProfileOverride?.movieCollectionBaseName ||
      selectedProfile?.movieCollectionBaseName ||
      ImmaculateTasteRefresherJob.MOVIE_COLLECTION_NAME;
    const tvCollectionBaseName =
      inputTvCollectionBaseName ||
      selectedProfileOverride?.showCollectionBaseName ||
      selectedProfile?.showCollectionBaseName ||
      ImmaculateTasteRefresherJob.TV_COLLECTION_NAME;

    // Progress (UI): only when this is the primary job (not when chained from another job)
    if (ctx.jobId === 'immaculateTasteRefresher') {
      void ctx
        .patchSummary({
          progress: {
            step: 'dataset',
            message: 'Locating Immaculate Taste datasets…',
            updatedAt: new Date().toISOString(),
          },
        })
        .catch(() => undefined);
    }

    const plexBaseUrlRaw =
      pickString(settings, 'plex.baseUrl') || pickString(settings, 'plex.url');
    const plexToken =
      pickString(secrets, 'plex.token') || pickString(secrets, 'plexToken');
    if (!plexBaseUrlRaw) throw new Error('Plex baseUrl is not set');
    if (!plexToken) throw new Error('Plex token is not set');
    const plexBaseUrl = normalizeHttpUrl(plexBaseUrlRaw);

    let preferredMovieSectionKey =
      inputMovieSectionKey || seedLibrarySectionId || '';
    let preferredTvSectionKey = inputTvSectionKey || seedLibrarySectionId || '';

    const sections = await this.plexServer.getSections({
      baseUrl: plexBaseUrl,
      token: plexToken,
    });
    const librarySelection = resolvePlexLibrarySelection({
      settings,
      sections,
    });
    const selectedSectionKeySet = new Set(librarySelection.selectedSectionKeys);
    const allMovieSectionKeySet = new Set(
      sections
        .filter((s) => (s.type ?? '').toLowerCase() === 'movie')
        .map((s) => s.key),
    );
    const allTvSectionKeySet = new Set(
      sections
        .filter((s) => (s.type ?? '').toLowerCase() === 'show')
        .map((s) => s.key),
    );
    const movieSectionsAll = sections.filter(
      (s) =>
        (s.type ?? '').toLowerCase() === 'movie' &&
        selectedSectionKeySet.has(s.key),
    );
    const tvSectionsAll = sections.filter(
      (s) =>
        (s.type ?? '').toLowerCase() === 'show' &&
        selectedSectionKeySet.has(s.key),
    );

    if (ctx.jobId === 'immaculateTasteRefresher') {
      void ctx
        .patchSummary({
          progress: {
            step: 'plex_libraries',
            message: 'Scanning Plex movie + TV libraries…',
            updatedAt: new Date().toISOString(),
          },
        })
        .catch(() => undefined);
    }

    // Optional scope: when a section key is provided, only refresh that library.
    // This is primarily used by the chained refresher after a points update to avoid
    // needlessly rebuilding unrelated libraries.
    const movieSections = inputMovieSectionKey
      ? movieSectionsAll.filter((s) => s.key === inputMovieSectionKey)
      : movieSectionsAll;
    const tvSections = inputTvSectionKey
      ? tvSectionsAll.filter((s) => s.key === inputTvSectionKey)
      : tvSectionsAll;
    const explicitMovieScopeExcluded =
      Boolean(inputMovieSectionKey) &&
      allMovieSectionKeySet.has(inputMovieSectionKey) &&
      !selectedSectionKeySet.has(inputMovieSectionKey);
    const explicitTvScopeExcluded =
      Boolean(inputTvSectionKey) &&
      allTvSectionKeySet.has(inputTvSectionKey) &&
      !selectedSectionKeySet.has(inputTvSectionKey);

    if (inputMovieSectionKey && includeMovies && !movieSections.length) {
      await ctx.warn(
        explicitMovieScopeExcluded
          ? 'immaculateTasteRefresher: requested movieSectionKey is excluded (skipping movie scope)'
          : 'immaculateTasteRefresher: requested movieSectionKey not found in selected libraries (falling back to selected movie libraries)',
        {
          movieSectionKey: inputMovieSectionKey,
          excluded: explicitMovieScopeExcluded,
        },
      );
    }
    if (inputTvSectionKey && includeTv && !tvSections.length) {
      await ctx.warn(
        explicitTvScopeExcluded
          ? 'immaculateTasteRefresher: requested tvSectionKey is excluded (skipping TV scope)'
          : 'immaculateTasteRefresher: requested tvSectionKey not found in selected libraries (falling back to selected TV libraries)',
        {
          tvSectionKey: inputTvSectionKey,
          excluded: explicitTvScopeExcluded,
        },
      );
    }

    const effectiveMovieSections =
      inputMovieSectionKey && includeMovies && !movieSections.length
        ? explicitMovieScopeExcluded
          ? []
          : movieSectionsAll
        : movieSections;
    const effectiveTvSections =
      inputTvSectionKey && includeTv && !tvSections.length
        ? explicitTvScopeExcluded
          ? []
          : tvSectionsAll
        : tvSections;

    // Default targeted behavior prefers a single relevant library unless explicitly scoped.
    let scopedMovieSections = effectiveMovieSections.slice();
    let scopedTvSections = effectiveTvSections.slice();
    let movieScopeSource = inputMovieSectionKey
      ? 'input_movieSectionKey'
      : 'auto';
    let tvScopeSource = inputTvSectionKey ? 'input_tvSectionKey' : 'auto';

    if (forceAllLibraries && includeMovies) {
      const movieRows = await this.prisma.immaculateTasteMovieLibrary.findMany({
        where: { plexUserId, profileId },
        select: { librarySectionKey: true },
        distinct: ['librarySectionKey'],
      });
      const movieKeySet = new Set(
        movieRows.map((row) => row.librarySectionKey),
      );
      scopedMovieSections = scopedMovieSections.filter((s) =>
        movieKeySet.has(s.key),
      );
      movieScopeSource = 'dataset_movie_libraries';
      if (
        preferredMovieSectionKey &&
        !movieKeySet.has(preferredMovieSectionKey)
      ) {
        preferredMovieSectionKey = '';
      }
    }

    if (forceAllLibraries && includeTv) {
      const tvRows = await this.prisma.immaculateTasteShowLibrary.findMany({
        where: { plexUserId, profileId },
        select: { librarySectionKey: true },
        distinct: ['librarySectionKey'],
      });
      const tvKeySet = new Set(tvRows.map((row) => row.librarySectionKey));
      scopedTvSections = scopedTvSections.filter((s) => tvKeySet.has(s.key));
      tvScopeSource = 'dataset_tv_libraries';
      if (preferredTvSectionKey && !tvKeySet.has(preferredTvSectionKey)) {
        preferredTvSectionKey = '';
      }
    }

    if (
      includeMovies &&
      scopedMovieSections.length &&
      !inputMovieSectionKey &&
      !forceAllLibraries
    ) {
      const scopedMovieSectionKeys = new Set(
        scopedMovieSections.map((s) => s.key),
      );
      const recentMovieLibraries =
        await this.prisma.immaculateTasteMovieLibrary.findMany({
          where: {
            plexUserId,
            profileId,
            librarySectionKey: { in: scopedMovieSections.map((s) => s.key) },
          },
          select: { librarySectionKey: true, updatedAt: true },
          orderBy: { updatedAt: 'desc' },
          distinct: ['librarySectionKey'],
        });
      const latestScopedMovieSectionKey = recentMovieLibraries
        .map((row) => row.librarySectionKey)
        .find((key) => scopedMovieSectionKeys.has(key));
      const fallbackMovieSection =
        scopedMovieSections.find((s) => s.key === preferredMovieSectionKey) ??
        scopedMovieSections.find((s) => s.title.toLowerCase() === 'movies') ??
        scopedMovieSections[0];
      const selectedMovieSectionKey =
        preferredMovieSectionKey &&
        scopedMovieSectionKeys.has(preferredMovieSectionKey)
          ? preferredMovieSectionKey
          : (latestScopedMovieSectionKey ?? fallbackMovieSection?.key ?? '');
      if (selectedMovieSectionKey) {
        scopedMovieSections = scopedMovieSections.filter(
          (s) => s.key === selectedMovieSectionKey,
        );
        preferredMovieSectionKey = selectedMovieSectionKey;
        movieScopeSource = latestScopedMovieSectionKey
          ? 'latest_movie_dataset'
          : 'default_movie_library';
      }
    }

    if (
      includeTv &&
      scopedTvSections.length &&
      !inputTvSectionKey &&
      !forceAllLibraries
    ) {
      const scopedTvSectionKeys = new Set(scopedTvSections.map((s) => s.key));
      const recentTvLibraries =
        await this.prisma.immaculateTasteShowLibrary.findMany({
          where: {
            plexUserId,
            profileId,
            librarySectionKey: { in: scopedTvSections.map((s) => s.key) },
          },
          select: { librarySectionKey: true, updatedAt: true },
          orderBy: { updatedAt: 'desc' },
          distinct: ['librarySectionKey'],
        });
      const latestScopedTvSectionKey = recentTvLibraries
        .map((row) => row.librarySectionKey)
        .find((key) => scopedTvSectionKeys.has(key));
      const fallbackTvSection =
        scopedTvSections.find((s) => s.key === preferredTvSectionKey) ??
        scopedTvSections.find((s) => s.title.toLowerCase() === 'tv shows') ??
        scopedTvSections.find((s) => s.title.toLowerCase() === 'shows') ??
        scopedTvSections[0];
      const selectedTvSectionKey =
        preferredTvSectionKey && scopedTvSectionKeys.has(preferredTvSectionKey)
          ? preferredTvSectionKey
          : (latestScopedTvSectionKey ?? fallbackTvSection?.key ?? '');
      if (selectedTvSectionKey) {
        scopedTvSections = scopedTvSections.filter(
          (s) => s.key === selectedTvSectionKey,
        );
        preferredTvSectionKey = selectedTvSectionKey;
        tvScopeSource = latestScopedTvSectionKey
          ? 'latest_tv_dataset'
          : 'default_tv_library';
      }
    }

    let orderedMovieSections = scopedMovieSections.slice().sort((a, b) => {
      if (a.key === preferredMovieSectionKey) return -1;
      if (b.key === preferredMovieSectionKey) return 1;
      return a.title.localeCompare(b.title);
    });

    const machineIdentifier = await this.plexServer.getMachineIdentifier({
      baseUrl: plexBaseUrl,
      token: plexToken,
    });

    const maxPoints =
      Math.trunc(pickNumber(settings, 'immaculateTaste.maxPoints') ?? 50) || 50;
    const isCustomMovieCollectionBaseName =
      !isImmaculateTasteDefaultCollectionBaseName(movieCollectionBaseName);
    const curatedMovieSnapshotName =
      profileId === 'default' || isCustomMovieCollectionBaseName
        ? movieCollectionBaseName
        : `${movieCollectionBaseName} [${profileId}]`;
    const plexMovieCollectionName = buildImmaculateCollectionName(
      movieCollectionBaseName,
      plexUserTitle,
    );
    const plexTvCollectionName = buildImmaculateCollectionName(
      tvCollectionBaseName,
      plexUserTitle,
    );
    const movieProfileHubOrder = buildProfileHubOrder({
      profiles,
      plexUserId,
      plexUserTitle,
      mediaType: 'movie',
    });
    const tvProfileHubOrder = buildProfileHubOrder({
      profiles,
      plexUserId,
      plexUserTitle,
      mediaType: 'tv',
    });
    const movieCollectionHubOrder = dedupeCollectionNames([
      buildUserCollectionName(
        CURATED_MOVIE_COLLECTION_HUB_ORDER[0],
        plexUserTitle,
      ),
      buildUserCollectionName(
        CURATED_MOVIE_COLLECTION_HUB_ORDER[1],
        plexUserTitle,
      ),
      ...(movieProfileHubOrder.length
        ? movieProfileHubOrder
        : [plexMovieCollectionName]),
      buildUserCollectionName(
        FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_BASE_NAME,
        plexUserTitle,
      ),
    ]);
    const tvCollectionHubOrder = dedupeCollectionNames([
      buildUserCollectionName(
        CURATED_TV_COLLECTION_HUB_ORDER[0],
        plexUserTitle,
      ),
      buildUserCollectionName(
        CURATED_TV_COLLECTION_HUB_ORDER[1],
        plexUserTitle,
      ),
      ...(tvProfileHubOrder.length
        ? tvProfileHubOrder
        : [plexTvCollectionName]),
    ]);

    await ctx.info('immaculateTasteRefresher: start', {
      mode,
      dryRun: ctx.dryRun,
      plexUserId,
      plexUserTitle,
      pinCollections,
      pinTarget,
      forceAllLibraries,
      includeMovies,
      includeTv,
      movieLibraries: includeMovies
        ? orderedMovieSections.map((s) => s.title)
        : [],
      tvLibraries: includeTv ? scopedTvSections.map((s) => s.title) : [],
      profileId,
      movieScopeSource,
      tvScopeSource,
      collectionName: movieCollectionBaseName,
      tvCollectionName: tvCollectionBaseName,
      plexMovieCollectionName,
      plexTvCollectionName,
      maxPoints,
      activationPoints: ImmaculateTasteRefresherJob.ACTIVATION_POINTS,
      limit,
    });

    const tmdbApiKey =
      pickString(secrets, 'tmdb.apiKey') ||
      pickString(secrets, 'tmdbApiKey') ||
      pickString(secrets, 'tmdb.api_key') ||
      '';

    let movieSummary: JsonObject = {
      skipped: true,
      reason: 'no_selected_movie_libraries',
    };
    let tvSummary: JsonObject = {
      skipped: true,
      reason: 'no_selected_tv_libraries',
    };

    // Always do movies first, then TV, to avoid spiking Plex load across media types.
    if (includeMovies && orderedMovieSections.length) {
      // Build TMDB mapping across all movie libraries so we can refresh the collection in each one.
      const sectionTmdbToItem = new Map<
        string,
        Map<number, { ratingKey: string; title: string }>
      >();

      for (const sec of orderedMovieSections) {
        const tmdbMap = new Map<number, { ratingKey: string; title: string }>();
        const rows = await this.plexServer.listMoviesWithTmdbIdsForSectionKey({
          baseUrl: plexBaseUrl,
          token: plexToken,
          librarySectionKey: sec.key,
          sectionTitle: sec.title,
        });
        for (const r of rows) {
          if (!r.tmdbId) continue;
          if (!tmdbMap.has(r.tmdbId))
            tmdbMap.set(r.tmdbId, { ratingKey: r.ratingKey, title: r.title });
        }
        sectionTmdbToItem.set(sec.key, tmdbMap);
      }

      const canonicalMovieSectionKey = (() => {
        const movies = scopedMovieSections.find(
          (s) => s.title.toLowerCase() === 'movies',
        );
        if (movies) return movies.key;
        const sorted = scopedMovieSections.slice().sort((a, b) => {
          const aCount = sectionTmdbToItem.get(a.key)?.size ?? 0;
          const bCount = sectionTmdbToItem.get(b.key)?.size ?? 0;
          if (aCount !== bCount) return bCount - aCount; // largest first
          return a.title.localeCompare(b.title);
        });
        return sorted[0]?.key ?? scopedMovieSections[0].key;
      })();

      const canonicalMovieLibraryName =
        scopedMovieSections.find((s) => s.key === canonicalMovieSectionKey)
          ?.title ?? scopedMovieSections[0].title;

      orderedMovieSections = scopedMovieSections.slice().sort((a, b) => {
        if (a.key === preferredMovieSectionKey) return -1;
        if (b.key === preferredMovieSectionKey) return 1;
        if (a.key === canonicalMovieSectionKey) return -1;
        if (b.key === canonicalMovieSectionKey) return 1;
        return a.title.localeCompare(b.title);
      });

      await ctx.info('immaculateTasteRefresher: canonical library selected', {
        canonicalMovieLibraryName,
        canonicalMovieSectionKey,
      });

      // One-time best-effort bootstrap: if older global datasets exist, copy them into
      // the new per-library tables so existing setups don't look "empty" after upgrade.
      if (!ctx.dryRun) {
        const legacyRows = await this.prisma.immaculateTasteMovie
          .findMany({
            select: {
              tmdbId: true,
              title: true,
              status: true,
              points: true,
              tmdbVoteAvg: true,
              tmdbVoteCount: true,
            },
          })
          .catch(() => []);

        if (legacyRows.length) {
          let bootstrapped = 0;
          for (const sec of orderedMovieSections) {
            const resetMarkerKey = immaculateTasteResetMarkerKey({
              mediaType: 'movie',
              librarySectionKey: sec.key,
            });
            const resetMarker = await this.prisma.setting
              .findUnique({ where: { key: resetMarkerKey } })
              .catch(() => null);
            if (resetMarker) {
              await ctx.info(
                'immaculateTasteRefresher: skipping legacy bootstrap for reset library',
                { library: sec.title, movieSectionKey: sec.key },
              );
              continue;
            }

            const existing =
              await this.prisma.immaculateTasteMovieLibrary.count({
                where: { plexUserId, librarySectionKey: sec.key, profileId },
              });
            if (existing > 0) continue;

            const batches = chunk(legacyRows, 200);
            for (const batch of batches) {
              await this.prisma.immaculateTasteMovieLibrary.createMany({
                data: batch.map((r) => ({
                  plexUserId,
                  librarySectionKey: sec.key,
                  profileId,
                  tmdbId: r.tmdbId,
                  title: r.title ?? undefined,
                  status: r.status,
                  points: r.points,
                  tmdbVoteAvg: r.tmdbVoteAvg ?? undefined,
                  tmdbVoteCount: r.tmdbVoteCount ?? undefined,
                })),
              });
            }
            bootstrapped += 1;
          }

          if (bootstrapped) {
            await ctx.info(
              'immaculateTasteRefresher: bootstrapped per-library movie datasets',
              {
                librariesBootstrapped: bootstrapped,
                legacyRows: legacyRows.length,
              },
            );
          }
        }
      }

      // Seed legacy points into the preferred/canonical library dataset (best-effort).
      const seedLibrarySectionKey =
        preferredMovieSectionKey || canonicalMovieSectionKey;
      await this.immaculateTaste.ensureLegacyImported({
        ctx,
        plexUserId,
        librarySectionKey: seedLibrarySectionKey,
        profileId,
        maxPoints,
      });

      // For each movie library, use its own dataset (prevents multi-library overrides).
      const plexByLibrary: JsonObject[] = [];
      let canonicalSnapshot: Array<{ ratingKey: string; title: string }> = [];
      let activatedNowTotal = 0;
      let tmdbBackfilledTotal = 0;

      for (const sec of orderedMovieSections) {
        const tmdbMap =
          sectionTmdbToItem.get(sec.key) ??
          new Map<number, { ratingKey: string; title: string }>();

        // Activate pending suggestions that now exist in THIS library.
        const pendingRows =
          await this.prisma.immaculateTasteMovieLibrary.findMany({
            where: {
              plexUserId,
              librarySectionKey: sec.key,
              profileId,
              status: 'pending',
            },
            select: { tmdbId: true },
          });
        const toActivate = pendingRows
          .map((p) => p.tmdbId)
          .filter((id) => tmdbMap.has(id));
        const sentToRadarr = Math.max(
          0,
          pendingRows.length - toActivate.length,
        );

        const activatedNow = ctx.dryRun
          ? toActivate.length
          : (
              await this.immaculateTaste.activatePendingNowInPlex({
                ctx,
                plexUserId,
                librarySectionKey: sec.key,
                profileId,
                tmdbIds: toActivate,
                pointsOnActivation:
                  ImmaculateTasteRefresherJob.ACTIVATION_POINTS,
                tmdbApiKey,
              })
            ).activated;
        activatedNowTotal += activatedNow;

        if (ctx.dryRun && activatedNow) {
          await ctx.info(
            'immaculateTasteRefresher: dry-run would activate pending titles now in Plex',
            {
              library: sec.title,
              movieSectionKey: sec.key,
              activated: activatedNow,
              pointsOnActivation: ImmaculateTasteRefresherJob.ACTIVATION_POINTS,
            },
          );
        }

        // Load active items for THIS library (eligible for collections).
        const activeRows =
          await this.prisma.immaculateTasteMovieLibrary.findMany({
            where: {
              plexUserId,
              librarySectionKey: sec.key,
              profileId,
              status: 'active',
              points: { gt: 0 },
            },
            select: {
              tmdbId: true,
              title: true,
              points: true,
              tmdbVoteAvg: true,
              tmdbVoteCount: true,
              releaseDate: true,
            },
          });

        if (!activeRows.length) {
          plexByLibrary.push({
            library: sec.title,
            movieSectionKey: sec.key,
            totalInLibrary: 0,
            totalApplying: 0,
            skipped: true,
            reason: 'no_active_rows_for_library',
            sentToRadarr,
          });
          continue;
        }

        // Best-effort: backfill TMDB ratings for active items missing vote_average (per library).
        let tmdbBackfilled = 0;
        const backfillLimit = 200;
        const backfillIds: number[] = activeRows
          .filter(
            (m) =>
              (m.tmdbVoteAvg === null || m.releaseDate === null) &&
              typeof m.tmdbId === 'number',
          )
          .map((m) => Math.trunc(m.tmdbId))
          .slice(0, backfillLimit);

        if (!ctx.dryRun && backfillIds.length && tmdbApiKey) {
          const batches = chunk(backfillIds, 6);
          for (const batch of batches) {
            await Promise.all(
              batch.map(async (tmdbId) => {
                const details = await this.tmdb
                  .getMovieVoteStats({ apiKey: tmdbApiKey, tmdbId })
                  .catch(() => null);
                const voteAvg = details?.vote_average ?? null;
                const voteCount = details?.vote_count ?? null;
                const releaseDateDb = tmdbCalendarDateStringToDate(
                  details?.release_date ?? null,
                );
                if (
                  voteAvg === null &&
                  voteCount === null &&
                  releaseDateDb === null
                ) {
                  return;
                }

                await this.prisma.immaculateTasteMovieLibrary
                  .update({
                    where: {
                      plexUserId_librarySectionKey_profileId_tmdbId: {
                        plexUserId,
                        librarySectionKey: sec.key,
                        profileId,
                        tmdbId,
                      },
                    },
                    data: {
                      ...(voteAvg !== null ? { tmdbVoteAvg: voteAvg } : {}),
                      ...(voteCount !== null
                        ? { tmdbVoteCount: voteCount }
                        : {}),
                      ...(releaseDateDb ? { releaseDate: releaseDateDb } : {}),
                    },
                  })
                  .catch(() => null);

                // Update local cache for ordering.
                const row = activeRows.find((r) => r.tmdbId === tmdbId);
                if (row) {
                  row.tmdbVoteAvg = voteAvg ?? row.tmdbVoteAvg;
                  row.tmdbVoteCount = voteCount ?? row.tmdbVoteCount;
                  row.releaseDate = releaseDateDb ?? row.releaseDate;
                }

                tmdbBackfilled += 1;
              }),
            );
          }
        } else if (backfillIds.length && !tmdbApiKey) {
          await ctx.warn(
            'immaculateTasteRefresher: TMDB apiKey missing; cannot backfill ratings',
            {
              library: sec.title,
              movieSectionKey: sec.key,
              missingRatings: backfillIds.length,
            },
          );
        }
        tmdbBackfilledTotal += tmdbBackfilled;

        let movieWatchedIds: Set<number> | undefined;
        try {
          const userToken = await this.resolveUserPlexToken({
            adminToken: plexToken,
            plexUserId,
            machineIdentifier,
          });
          if (userToken) {
            const watchedTmdbIds =
              await this.plexServer.listWatchedMovieTmdbIdsForSectionKey({
                baseUrl: plexBaseUrl,
                token: userToken,
                librarySectionKey: sec.key,
              });
            movieWatchedIds = new Set(watchedTmdbIds);
          }
        } catch {
          // Best-effort: fall back to ordering without watched data.
        }

        const orderedTmdb = buildCollectionOrder({
          items: activeRows.map((m) => ({
            id: m.tmdbId,
            tmdbVoteAvg: m.tmdbVoteAvg ?? null,
            tmdbVoteCount: m.tmdbVoteCount ?? null,
            releaseDate: m.releaseDate ?? null,
          })),
          watchedIds: movieWatchedIds,
        });

        const desiredInLibrary = orderedTmdb
          .map((id) => tmdbMap.get(id))
          .filter((v): v is { ratingKey: string; title: string } => Boolean(v));

        const desiredLimited =
          limit && desiredInLibrary.length > limit
            ? desiredInLibrary.slice(0, limit)
            : desiredInLibrary;

        if (sec.key === canonicalMovieSectionKey) {
          canonicalSnapshot = desiredLimited;
        }

        if (!desiredLimited.length) {
          await ctx.info(
            'immaculateTasteRefresher: skipping library (no matches)',
            {
              library: sec.title,
              movieSectionKey: sec.key,
            },
          );
          plexByLibrary.push({
            library: sec.title,
            movieSectionKey: sec.key,
            totalInLibrary: desiredInLibrary.length,
            totalApplying: 0,
            skipped: true,
            reason: 'no_matches',
          });
          continue;
        }

        await ctx.info(
          'immaculateTasteRefresher: rebuilding library collection',
          {
            library: sec.title,
            movieSectionKey: sec.key,
            totalInLibrary: desiredInLibrary.length,
            totalApplying: desiredLimited.length,
          },
        );

        let plex: JsonObject | null = null;
        if (!ctx.dryRun) {
          try {
            plex = await this.plexCurated.rebuildMovieCollection({
              ctx,
              baseUrl: plexBaseUrl,
              token: plexToken,
              machineIdentifier,
              movieSectionKey: sec.key,
              collectionName: plexMovieCollectionName,
              plexUserId,
              desiredItems: desiredLimited,
              randomizeOrder: false,
              artworkFallback: 'immaculate',
              artworkTarget: {
                kind: 'immaculate_profile',
                id: profileId,
              },
              libraryViewMode: readCollectionViewMode(settings),
              pinPolicy: readPinPolicy(settings),
              pinCollections: true,
              pinTarget,
              collectionHubOrder: movieCollectionHubOrder,
            });
          } catch (err) {
            const msg = truncateErrorMessage(err);
            await ctx.warn('immaculateTasteRefresher: rebuild failed (movie)', {
              library: sec.title,
              movieSectionKey: sec.key,
              error: msg,
            });
            plex = { error: msg };
          }
        }

        plexByLibrary.push({
          library: sec.title,
          movieSectionKey: sec.key,
          totalInLibrary: desiredInLibrary.length,
          totalApplying: desiredLimited.length,
          plex,
          activatedNow,
          sentToRadarr,
          tmdbBackfilled,
          top3: desiredLimited.slice(0, 3).map((d) => d.title),
          sampleTop10: desiredLimited.slice(0, 10).map((d) => d.title),
        });
      }

      // Persist snapshot to curated collections (replace items)
      let dbSaved = false;
      let curatedCollectionId: string | null = null;
      if (!ctx.dryRun) {
        const col = await this.prisma.curatedCollection.upsert({
          where: { name: curatedMovieSnapshotName },
          update: {},
          create: { name: curatedMovieSnapshotName },
          select: { id: true },
        });
        curatedCollectionId = col.id;

        await this.prisma.curatedCollectionItem.deleteMany({
          where: { collectionId: col.id },
        });

        const canonicalLimited =
          limit && canonicalSnapshot.length > limit
            ? canonicalSnapshot.slice(0, limit)
            : canonicalSnapshot;

        const batches = chunk(canonicalLimited, 200);
        for (const batch of batches) {
          await this.prisma.curatedCollectionItem.createMany({
            data: batch.map((it) => ({
              collectionId: col.id,
              ratingKey: it.ratingKey,
              title: it.title,
            })),
          });
        }

        dbSaved = true;
        await ctx.info('immaculateTasteRefresher: db snapshot saved', {
          curatedCollectionId,
          movieLibraryName: canonicalMovieLibraryName,
          movieSectionKey: canonicalMovieSectionKey,
          savedItems: canonicalLimited.length,
          activatedNow: activatedNowTotal,
          tmdbBackfilled: tmdbBackfilledTotal,
        });
      }

      movieSummary = {
        collectionName: movieCollectionBaseName,
        totalLibraries: orderedMovieSections.length,
        dbSaved,
        curatedCollectionId,
        activatedNow: activatedNowTotal,
        tmdbBackfilled: tmdbBackfilledTotal,
        plexByLibrary,
      };

      await ctx.info('immaculateTasteRefresher(movie): done', movieSummary);
    } else if (!includeMovies) {
      movieSummary = { skipped: true, reason: 'disabled' };
      await ctx.info(
        'immaculateTasteRefresher: movies disabled (skipping movie collection)',
      );
    } else {
      await ctx.info(
        'immaculateTasteRefresher: no selected movie libraries (skipping movie collection)',
      );
    }

    if (includeTv && scopedTvSections.length) {
      // Build TVDB mapping across all TV libraries so we can refresh the collection in each one.
      const sectionTvdbToItem = new Map<
        string,
        Map<number, { ratingKey: string; title: string }>
      >();
      for (const sec of scopedTvSections) {
        const tvdbMap = new Map<number, { ratingKey: string; title: string }>();
        const rows = await this.plexServer.listShowsWithTvdbIdsForSectionKey({
          baseUrl: plexBaseUrl,
          token: plexToken,
          librarySectionKey: sec.key,
          sectionTitle: sec.title,
        });
        for (const r of rows) {
          if (!r.tvdbId) continue;
          if (!tvdbMap.has(r.tvdbId))
            tvdbMap.set(r.tvdbId, { ratingKey: r.ratingKey, title: r.title });
        }
        sectionTvdbToItem.set(sec.key, tvdbMap);
      }

      const canonicalTvSectionKey = (() => {
        const preferred =
          scopedTvSections.find((s) => s.title.toLowerCase() === 'tv shows') ??
          scopedTvSections.find((s) => s.title.toLowerCase() === 'shows') ??
          null;
        if (preferred) return preferred.key;
        const sorted = scopedTvSections.slice().sort((a, b) => {
          const aCount = sectionTvdbToItem.get(a.key)?.size ?? 0;
          const bCount = sectionTvdbToItem.get(b.key)?.size ?? 0;
          if (aCount !== bCount) return bCount - aCount; // largest first
          return a.title.localeCompare(b.title);
        });
        return sorted[0]?.key ?? scopedTvSections[0].key;
      })();

      const canonicalTvLibraryName =
        scopedTvSections.find((s) => s.key === canonicalTvSectionKey)?.title ??
        scopedTvSections[0].title;

      const orderedTvSections = scopedTvSections.slice().sort((a, b) => {
        if (a.key === preferredTvSectionKey) return -1;
        if (b.key === preferredTvSectionKey) return 1;
        if (a.key === canonicalTvSectionKey) return -1;
        if (b.key === canonicalTvSectionKey) return 1;
        return a.title.localeCompare(b.title);
      });

      await ctx.info(
        'immaculateTasteRefresher(tv): canonical library selected',
        {
          canonicalTvLibraryName,
          canonicalTvSectionKey,
        },
      );

      if (!ctx.dryRun) {
        const legacyRows = await this.prisma.immaculateTasteShow
          .findMany({
            select: {
              tvdbId: true,
              tmdbId: true,
              title: true,
              status: true,
              points: true,
              tmdbVoteAvg: true,
              tmdbVoteCount: true,
            },
          })
          .catch(() => []);

        if (legacyRows.length) {
          let bootstrapped = 0;
          for (const sec of orderedTvSections) {
            const resetMarkerKey = immaculateTasteResetMarkerKey({
              mediaType: 'tv',
              librarySectionKey: sec.key,
            });
            const resetMarker = await this.prisma.setting
              .findUnique({ where: { key: resetMarkerKey } })
              .catch(() => null);
            if (resetMarker) {
              await ctx.info(
                'immaculateTasteRefresher: skipping legacy bootstrap for reset library',
                { library: sec.title, tvSectionKey: sec.key },
              );
              continue;
            }

            const existing = await this.prisma.immaculateTasteShowLibrary.count(
              {
                where: { plexUserId, librarySectionKey: sec.key, profileId },
              },
            );
            if (existing > 0) continue;

            const batches = chunk(legacyRows, 200);
            for (const batch of batches) {
              await this.prisma.immaculateTasteShowLibrary.createMany({
                data: batch.map((r) => ({
                  plexUserId,
                  librarySectionKey: sec.key,
                  profileId,
                  tvdbId: r.tvdbId,
                  tmdbId: r.tmdbId ?? undefined,
                  title: r.title ?? undefined,
                  status: r.status,
                  points: r.points,
                  tmdbVoteAvg: r.tmdbVoteAvg ?? undefined,
                  tmdbVoteCount: r.tmdbVoteCount ?? undefined,
                })),
              });
            }
            bootstrapped += 1;
          }

          if (bootstrapped) {
            await ctx.info(
              'immaculateTasteRefresher: bootstrapped per-library tv datasets',
              {
                librariesBootstrapped: bootstrapped,
                legacyRows: legacyRows.length,
              },
            );
          }
        }
      }

      // For each TV library, use its own dataset (prevents multi-library overrides).
      const plexByLibrary: JsonObject[] = [];
      let activatedNowTotal = 0;
      let tmdbBackfilledTotal = 0;

      for (const sec of orderedTvSections) {
        const tvdbMap =
          sectionTvdbToItem.get(sec.key) ??
          new Map<number, { ratingKey: string; title: string }>();

        // Activate pending suggestions that now exist in THIS library.
        const pendingRows =
          await this.prisma.immaculateTasteShowLibrary.findMany({
            where: {
              plexUserId,
              librarySectionKey: sec.key,
              profileId,
              status: 'pending',
            },
            select: { tvdbId: true },
          });
        const toActivate = pendingRows
          .map((p) => p.tvdbId)
          .filter((id) => tvdbMap.has(id));
        const sentToSonarr = Math.max(
          0,
          pendingRows.length - toActivate.length,
        );

        const activatedNow = ctx.dryRun
          ? toActivate.length
          : (
              await this.immaculateTasteTv.activatePendingNowInPlex({
                ctx,
                plexUserId,
                librarySectionKey: sec.key,
                profileId,
                tvdbIds: toActivate,
                pointsOnActivation:
                  ImmaculateTasteRefresherJob.ACTIVATION_POINTS,
                tmdbApiKey,
              })
            ).activated;
        activatedNowTotal += activatedNow;

        if (ctx.dryRun && activatedNow) {
          await ctx.info(
            'immaculateTasteRefresher(tv): dry-run would activate pending shows now in Plex',
            {
              library: sec.title,
              tvSectionKey: sec.key,
              activated: activatedNow,
              pointsOnActivation: ImmaculateTasteRefresherJob.ACTIVATION_POINTS,
            },
          );
        }

        const activeRows =
          await this.prisma.immaculateTasteShowLibrary.findMany({
            where: {
              plexUserId,
              librarySectionKey: sec.key,
              profileId,
              status: 'active',
              points: { gt: 0 },
            },
            select: {
              tvdbId: true,
              tmdbId: true,
              title: true,
              points: true,
              tmdbVoteAvg: true,
              tmdbVoteCount: true,
              firstAirDate: true,
            },
          });

        if (!activeRows.length) {
          plexByLibrary.push({
            library: sec.title,
            tvSectionKey: sec.key,
            totalInLibrary: 0,
            totalApplying: 0,
            skipped: true,
            reason: 'no_active_rows_for_library',
            sentToSonarr,
          });
          continue;
        }

        // Best-effort: backfill TMDB ratings for active items missing vote_average (per library).
        let tmdbBackfilled = 0;
        const backfillLimit = 200;
        const backfillIds: number[] = Array.from(
          new Set<number>(
            activeRows
              .map((m) =>
                (m.tmdbVoteAvg === null || m.firstAirDate === null) &&
                typeof m.tmdbId === 'number'
                  ? Math.trunc(m.tmdbId)
                  : null,
              )
              .filter((tmdbId): tmdbId is number => tmdbId !== null),
          ),
        ).slice(0, backfillLimit);

        if (!ctx.dryRun && backfillIds.length && tmdbApiKey) {
          const batches = chunk(backfillIds, 6);
          for (const batch of batches) {
            await Promise.all(
              batch.map(async (tmdbId) => {
                const details = await this.tmdb
                  .getTvVoteStats({ apiKey: tmdbApiKey, tmdbId })
                  .catch(() => null);
                const voteAvg = details?.vote_average ?? null;
                const voteCount = details?.vote_count ?? null;
                const firstAirDateDb = tmdbCalendarDateStringToDate(
                  details?.first_air_date ?? null,
                );
                if (
                  voteAvg === null &&
                  voteCount === null &&
                  firstAirDateDb === null
                ) {
                  return;
                }

                await this.prisma.immaculateTasteShowLibrary
                  .updateMany({
                    where: {
                      plexUserId,
                      librarySectionKey: sec.key,
                      profileId,
                      tmdbId,
                    },
                    data: {
                      ...(voteAvg !== null ? { tmdbVoteAvg: voteAvg } : {}),
                      ...(voteCount !== null
                        ? { tmdbVoteCount: voteCount }
                        : {}),
                      ...(firstAirDateDb
                        ? { firstAirDate: firstAirDateDb }
                        : {}),
                    },
                  })
                  .catch(() => null);

                for (const row of activeRows) {
                  if (row.tmdbId !== tmdbId) continue;
                  row.tmdbVoteAvg = voteAvg ?? row.tmdbVoteAvg;
                  row.tmdbVoteCount = voteCount ?? row.tmdbVoteCount;
                  row.firstAirDate = firstAirDateDb ?? row.firstAirDate;
                }

                tmdbBackfilled += 1;
              }),
            );
          }
        } else if (backfillIds.length && !tmdbApiKey) {
          await ctx.warn(
            'immaculateTasteRefresher(tv): TMDB apiKey missing; cannot backfill ratings',
            {
              library: sec.title,
              tvSectionKey: sec.key,
              missingRatings: backfillIds.length,
            },
          );
        }
        tmdbBackfilledTotal += tmdbBackfilled;

        const candidates = activeRows
          .filter((m) => tvdbMap.has(m.tvdbId))
          .map((m) => ({
            id: m.tvdbId,
            tmdbVoteAvg: m.tmdbVoteAvg ?? null,
            tmdbVoteCount: m.tmdbVoteCount ?? null,
            releaseDate: m.firstAirDate ?? null,
          }));

        let tvWatchedIds: Set<number> | undefined;
        try {
          const userToken = await this.resolveUserPlexToken({
            adminToken: plexToken,
            plexUserId,
            machineIdentifier,
          });
          if (userToken) {
            const watchedTvdbIds =
              await this.plexServer.listWatchedShowTvdbIdsForSectionKey({
                baseUrl: plexBaseUrl,
                token: userToken,
                librarySectionKey: sec.key,
              });
            tvWatchedIds = new Set(watchedTvdbIds);
          }
        } catch {
          // Best-effort: fall back to ordering without watched data.
        }

        const orderedTvdb = buildCollectionOrder({
          items: candidates,
          watchedIds: tvWatchedIds,
        });

        const desiredInLibrary = orderedTvdb
          .map((id) => tvdbMap.get(id))
          .filter((v): v is { ratingKey: string; title: string } => Boolean(v));

        const desiredLimited =
          limit && desiredInLibrary.length > limit
            ? desiredInLibrary.slice(0, limit)
            : desiredInLibrary;

        if (!desiredLimited.length) {
          await ctx.info(
            'immaculateTasteRefresher(tv): skipping library (no matches)',
            {
              library: sec.title,
              tvSectionKey: sec.key,
            },
          );
          plexByLibrary.push({
            library: sec.title,
            tvSectionKey: sec.key,
            totalInLibrary: desiredInLibrary.length,
            totalApplying: 0,
            skipped: true,
            reason: 'no_matches',
          });
          continue;
        }

        await ctx.info(
          'immaculateTasteRefresher(tv): rebuilding library collection',
          {
            library: sec.title,
            tvSectionKey: sec.key,
            totalInLibrary: desiredInLibrary.length,
            totalApplying: desiredLimited.length,
          },
        );

        let plex: JsonObject | null = null;
        if (!ctx.dryRun) {
          try {
            plex = await this.plexCurated.rebuildMovieCollection({
              ctx,
              baseUrl: plexBaseUrl,
              token: plexToken,
              machineIdentifier,
              movieSectionKey: sec.key,
              itemType: 2,
              collectionName: plexTvCollectionName,
              plexUserId,
              desiredItems: desiredLimited,
              randomizeOrder: false,
              artworkFallback: 'immaculate',
              artworkTarget: {
                kind: 'immaculate_profile',
                id: profileId,
              },
              libraryViewMode: readCollectionViewMode(settings),
              pinPolicy: readPinPolicy(settings),
              pinCollections: true,
              pinTarget,
              collectionHubOrder: tvCollectionHubOrder,
            });
          } catch (err) {
            const msg = truncateErrorMessage(err);
            await ctx.warn('immaculateTasteRefresher: rebuild failed (tv)', {
              library: sec.title,
              tvSectionKey: sec.key,
              error: msg,
            });
            plex = { error: msg };
          }
        }

        plexByLibrary.push({
          library: sec.title,
          tvSectionKey: sec.key,
          totalInLibrary: desiredInLibrary.length,
          totalApplying: desiredLimited.length,
          plex,
          activatedNow,
          sentToSonarr,
          tmdbBackfilled,
          top3: desiredLimited.slice(0, 3).map((d) => d.title),
          sampleTop10: desiredLimited.slice(0, 10).map((d) => d.title),
        });
      }

      tvSummary = {
        collectionName: tvCollectionBaseName,
        totalLibraries: orderedTvSections.length,
        activatedNow: activatedNowTotal,
        tmdbBackfilled: tmdbBackfilledTotal,
        plexByLibrary,
      };

      await ctx.info('immaculateTasteRefresher(tv): done', tvSummary);
    } else if (!includeTv) {
      tvSummary = { skipped: true, reason: 'disabled' };
      await ctx.info(
        'immaculateTasteRefresher: TV disabled (skipping tv collection)',
      );
    } else {
      await ctx.info(
        'immaculateTasteRefresher: no selected TV libraries (skipping tv collection)',
      );
    }

    const summary: JsonObject = {
      mode,
      plexUserId,
      plexUserTitle,
      pinTarget,
      profileId,
      profileName: selectedProfile?.name ?? null,
      collectionName: movieCollectionBaseName,
      tvCollectionName: tvCollectionBaseName,
      movie: movieSummary,
      tv: tvSummary,
    };

    await ctx.info('immaculateTasteRefresher: done', summary);
    const report = buildImmaculateTasteRefresherReport({ ctx, raw: summary });
    return { summary: report as unknown as JsonObject };
  }

  private async runSweep(
    ctx: JobContext,
    input: JsonObject,
  ): Promise<JobRunResult> {
    const { settings } = await this.settingsService.getInternalSettings(
      ctx.userId,
    );
    const requestedProfileIdRaw =
      typeof input['profileId'] === 'string' ? input['profileId'].trim() : null;
    const profiles: ImmaculateTasteProfileView[] =
      await this.immaculateTasteProfiles.list(ctx.userId).catch(() => []);
    const requestedProfileId = resolveDatasetProfileId(
      requestedProfileIdRaw,
      profiles,
    );
    const profilesForSweep: Array<{ datasetId: string; name: string }> =
      requestedProfileId
        ? [
            {
              datasetId: requestedProfileId,
              name:
                profiles.find(
                  (p) =>
                    p.datasetId === requestedProfileId ||
                    p.id === requestedProfileId,
                )?.name ?? '',
            },
          ]
        : (() => {
            const enabled = sortProfilesForHubOrder(
              profiles.filter((p) => p.enabled),
            );
            if (enabled.length) {
              return enabled.map((p) => ({
                datasetId: p.datasetId,
                name: p.name,
              }));
            }
            return [{ datasetId: 'default', name: 'Default' }];
          })();
    const libraryProfileWhere = requestedProfileId
      ? { profileId: requestedProfileId }
      : {};
    const includeMovies =
      typeof input['includeMovies'] === 'boolean'
        ? input['includeMovies']
        : true;
    const includeTv =
      typeof input['includeTv'] === 'boolean' ? input['includeTv'] : true;
    const limitRaw = typeof input['limit'] === 'number' ? input['limit'] : null;
    const limit =
      typeof limitRaw === 'number' && Number.isFinite(limitRaw)
        ? Math.max(1, Math.trunc(limitRaw))
        : null;

    const userIds = new Set<string>();
    if (includeMovies) {
      const movieRows = await this.prisma.immaculateTasteMovieLibrary.findMany({
        where: libraryProfileWhere,
        select: { plexUserId: true },
        distinct: ['plexUserId'],
      });
      for (const row of movieRows) userIds.add(row.plexUserId);
    }
    if (includeTv) {
      const tvRows = await this.prisma.immaculateTasteShowLibrary.findMany({
        where: libraryProfileWhere,
        select: { plexUserId: true },
        distinct: ['plexUserId'],
      });
      for (const row of tvRows) userIds.add(row.plexUserId);
    }

    const users = userIds.size
      ? await this.prisma.plexUser.findMany({
          where: { id: { in: Array.from(userIds) } },
          select: {
            id: true,
            plexAccountId: true,
            plexAccountTitle: true,
            isAdmin: true,
            lastSeenAt: true,
          },
        })
      : [];
    const monitoringSelection = resolvePlexUserMonitoringSelection({
      settings,
      users,
    });
    const monitoredUserIdSet = new Set(monitoringSelection.selectedPlexUserIds);
    const usersExcludedByMonitoring = users.filter(
      (user) => !monitoredUserIdSet.has(user.id),
    );
    const orderedUsers = sortSweepUsers(
      users.filter((user) => monitoredUserIdSet.has(user.id)),
    );
    if (!orderedUsers.length) {
      const summary: JsonObject = {
        mode: 'sweep',
        sweepOrder: SWEEP_ORDER,
        profileId: requestedProfileId,
        profileSweepTargets: profilesForSweep.map((p) => ({
          profileId: p.datasetId,
          profileName: p.name,
        })),
        includeMovies,
        includeTv,
        ...(limit !== null ? { limit } : {}),
        usersProcessed: 0,
        usersSucceeded: 0,
        usersFailed: 0,
        usersSkippedByMonitoring: usersExcludedByMonitoring.length,
        users: [],
        skipped: true,
        reason: 'no_monitored_users',
      };
      await ctx.info(
        'immaculateTasteRefresher: sweep skipped (no monitored users)',
        {
          excludedPlexUserIds: monitoringSelection.excludedPlexUserIds,
        },
      );
      const report = buildImmaculateTasteRefresherReport({ ctx, raw: summary });
      return { summary: report as unknown as JsonObject };
    }
    const admin = await this.plexUsers.ensureAdminPlexUser({
      userId: ctx.userId,
    });
    const normalize = (value: string | null | undefined) =>
      String(value ?? '')
        .trim()
        .toLowerCase();
    const isAdminUser = (user: {
      id: string;
      plexAccountId: number | null;
      plexAccountTitle: string;
      isAdmin: boolean;
    }) => {
      if (user.id === admin.id) return true;
      if (
        user.plexAccountId !== null &&
        admin.plexAccountId !== null &&
        user.plexAccountId === admin.plexAccountId
      ) {
        return true;
      }
      const userTitle = normalize(user.plexAccountTitle);
      const adminTitle = normalize(admin.plexAccountTitle);
      if (userTitle && adminTitle && userTitle === adminTitle) return true;
      return user.isAdmin;
    };

    await ctx.info('immaculateTasteRefresher: sweep start', {
      mode: 'sweep',
      profileId: requestedProfileId,
      profileSweepTargets: profilesForSweep.map((p) => ({
        profileId: p.datasetId,
        profileName: p.name,
      })),
      includeMovies,
      includeTv,
      limit,
      sweepOrder: SWEEP_ORDER,
      usersSelected: orderedUsers.map((u) => ({
        plexUserId: u.id,
        plexUserTitle: u.plexAccountTitle,
        isAdmin: isAdminUser(u),
      })),
      usersSkippedByMonitoring: usersExcludedByMonitoring.map((u) => ({
        plexUserId: u.id,
        plexUserTitle: u.plexAccountTitle,
      })),
    });

    const usersSummary: JsonObject[] = [];
    let usersSucceeded = 0;
    let usersFailed = 0;

    for (const user of orderedUsers) {
      const userIsAdmin = isAdminUser(user);
      const pinTarget: 'admin' | 'friends' = userIsAdmin ? 'admin' : 'friends';
      const profileResults: JsonObject[] = [];
      let userFailed = false;

      for (const sweepProfile of profilesForSweep) {
        try {
          const childInput: JsonObject = {
            plexUserId: user.id,
            plexUserTitle: user.plexAccountTitle,
            includeMovies,
            includeTv,
            __forceAllLibraries: true,
            profileId: sweepProfile.datasetId,
            ...(limit !== null ? { limit } : {}),
          };
          const childRun = await this.run({
            ...ctx,
            input: childInput,
          });
          const childSummary = isPlainObject(childRun.summary)
            ? (childRun.summary as Record<string, unknown>)
            : null;
          const childRaw =
            childSummary && isPlainObject(childSummary['raw'])
              ? childSummary['raw']
              : null;

          profileResults.push({
            profileId: sweepProfile.datasetId,
            profileName: sweepProfile.name.trim()
              ? sweepProfile.name
              : childRaw && typeof childRaw.profileName === 'string'
                ? childRaw.profileName
                : null,
            movie:
              childRaw && isPlainObject(childRaw['movie'])
                ? (childRaw['movie'] as JsonObject)
                : ({ skipped: true, reason: 'missing' } as JsonObject),
            tv:
              childRaw && isPlainObject(childRaw['tv'])
                ? (childRaw['tv'] as JsonObject)
                : ({ skipped: true, reason: 'missing' } as JsonObject),
          });
        } catch (err) {
          userFailed = true;
          const msg = truncateErrorMessage(err);
          profileResults.push({
            profileId: sweepProfile.datasetId,
            profileName: sweepProfile.name || null,
            error: msg,
          });
          await ctx.warn(
            'immaculateTasteRefresher: sweep profile failed (continuing)',
            {
              plexUserId: user.id,
              plexUserTitle: user.plexAccountTitle,
              profileId: sweepProfile.datasetId,
              error: msg,
            },
          );
        }
      }

      usersSummary.push({
        plexUserId: user.id,
        plexUserTitle: user.plexAccountTitle,
        isAdmin: userIsAdmin,
        pinTarget,
        profiles: profileResults,
      });

      if (userFailed) {
        usersFailed += 1;
      } else {
        usersSucceeded += 1;
      }
    }

    const summary: JsonObject = {
      mode: 'sweep',
      sweepOrder: SWEEP_ORDER,
      profileId: requestedProfileId,
      profileSweepTargets: profilesForSweep.map((p) => ({
        profileId: p.datasetId,
        profileName: p.name,
      })),
      includeMovies,
      includeTv,
      ...(limit !== null ? { limit } : {}),
      usersProcessed: orderedUsers.length,
      usersSucceeded,
      usersFailed,
      usersSkippedByMonitoring: usersExcludedByMonitoring.length,
      users: usersSummary,
    };

    await ctx.info('immaculateTasteRefresher: sweep done', summary);
    const report = buildImmaculateTasteRefresherReport({ ctx, raw: summary });
    return { summary: report as unknown as JsonObject };
  }

  private async resolvePlexUserContext(ctx: JobContext) {
    const input = ctx.input ?? {};
    const admin = await this.plexUsers.ensureAdminPlexUser({
      userId: ctx.userId,
    });
    const plexUserIdRaw =
      typeof input['plexUserId'] === 'string' ? input['plexUserId'].trim() : '';
    const plexUserTitleRaw =
      typeof input['plexUserTitle'] === 'string'
        ? input['plexUserTitle'].trim()
        : '';
    const plexAccountIdRaw = input['plexAccountId'];
    const plexAccountId =
      typeof plexAccountIdRaw === 'number' && Number.isFinite(plexAccountIdRaw)
        ? Math.trunc(plexAccountIdRaw)
        : typeof plexAccountIdRaw === 'string' && plexAccountIdRaw.trim()
          ? Number.parseInt(plexAccountIdRaw.trim(), 10)
          : null;
    const plexAccountTitleRaw =
      typeof input['plexAccountTitle'] === 'string'
        ? input['plexAccountTitle'].trim()
        : '';
    const plexAccountTitle = plexAccountTitleRaw || plexUserTitleRaw;

    const fromInput = plexUserIdRaw
      ? await this.plexUsers.getPlexUserById(plexUserIdRaw)
      : null;
    const normalize = (value: string | null | undefined) =>
      String(value ?? '')
        .trim()
        .toLowerCase();
    const isAdminUser = (row: {
      id: string;
      plexAccountId: number | null;
      plexAccountTitle: string;
      isAdmin?: boolean;
    }) => {
      if (row.id === admin.id) return true;
      if (
        row.plexAccountId !== null &&
        admin.plexAccountId !== null &&
        row.plexAccountId === admin.plexAccountId
      ) {
        return true;
      }
      const rowTitle = normalize(row.plexAccountTitle);
      const adminTitle = normalize(admin.plexAccountTitle);
      if (rowTitle && adminTitle && rowTitle === adminTitle) return true;
      return row.isAdmin === true;
    };
    if (fromInput) {
      return {
        plexUserId: fromInput.id,
        plexUserTitle: fromInput.plexAccountTitle,
        pinCollections: isAdminUser(fromInput),
      };
    }

    if (plexAccountTitle) {
      const byTitle = await this.plexUsers.getOrCreateByPlexAccount({
        plexAccountTitle,
      });
      if (byTitle) {
        return {
          plexUserId: byTitle.id,
          plexUserTitle: byTitle.plexAccountTitle,
          pinCollections: isAdminUser(byTitle),
        };
      }
    }

    if (plexAccountId) {
      const byAccount = await this.plexUsers.getOrCreateByPlexAccount({
        plexAccountId,
        plexAccountTitle,
      });
      if (byAccount) {
        return {
          plexUserId: byAccount.id,
          plexUserTitle: byAccount.plexAccountTitle,
          pinCollections: isAdminUser(byAccount),
        };
      }
    }

    return {
      plexUserId: admin.id,
      plexUserTitle: admin.plexAccountTitle,
      pinCollections: true,
    };
  }

  private async resolveUserPlexToken(params: {
    adminToken: string;
    plexUserId: string;
    machineIdentifier: string;
  }): Promise<string | null> {
    const plexUser = await this.plexUsers
      .getPlexUserById(params.plexUserId)
      .catch(() => null);
    if (!plexUser) return params.adminToken;
    if (plexUser.isAdmin) return params.adminToken;

    try {
      const shared =
        await this.plexService.listSharedUsersWithAccessTokensForServer({
          plexToken: params.adminToken,
          machineIdentifier: params.machineIdentifier,
        });
      const match = shared.find((u) => {
        const accountId =
          typeof u.plexAccountId === 'number' &&
          Number.isFinite(u.plexAccountId)
            ? u.plexAccountId
            : null;
        const title = String(u.plexAccountTitle ?? '')
          .trim()
          .toLowerCase();
        const plexTitle = String(plexUser.plexAccountTitle ?? '')
          .trim()
          .toLowerCase();
        if (
          accountId !== null &&
          plexUser.plexAccountId !== null &&
          accountId === plexUser.plexAccountId
        ) {
          return true;
        }
        return title && plexTitle && title === plexTitle;
      });
      return match?.accessToken ?? params.adminToken;
    } catch {
      return params.adminToken;
    }
  }
}

function asNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function buildImmaculateTasteRefresherReport(params: {
  ctx: JobContext;
  raw: JsonObject;
}): JobReportV1 {
  const { ctx, raw } = params;
  const mode =
    typeof (raw as Record<string, unknown>).mode === 'string'
      ? String((raw as Record<string, unknown>).mode)
      : 'targeted';

  const tasks: JobReportV1['tasks'] = [];
  const issues: JobReportV1['issues'] = [];
  const collectionAdditionFacts: Array<{ label: string; value: JsonValue }> =
    [];
  const collectionAdditionsByLibrary: JsonObject[] = [];

  const asStringArray = (v: unknown): string[] => {
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const it of v) {
      const s = String(it ?? '').trim();
      if (!s) continue;
      out.push(s);
    }
    return out;
  };
  const asTrimmedString = (v: unknown): string =>
    typeof v === 'string' ? v.trim() : '';

  const addLibraryTasks = (params: {
    prefix: string;
    titlePrefix: string;
    byLibrary: unknown;
    mediaType: 'movie' | 'tv';
    collectionName?: string;
    scopeLabel?: string;
    sentLabel?: string;
    sentField?: 'sentToRadarr' | 'sentToSonarr';
    unit?: string;
  }) => {
    const byLibrary = Array.isArray(params.byLibrary)
      ? params.byLibrary.filter(
          (x): x is Record<string, unknown> =>
            Boolean(x) && typeof x === 'object' && !Array.isArray(x),
        )
      : [];

    for (const lib of byLibrary) {
      const libraryLabel =
        asTrimmedString(lib.library ?? lib.title) || 'Library';
      const name = libraryLabel || 'Library';
      const plex = isPlainObject(lib.plex) ? lib.plex : null;
      const plexSkipped = plex ? Boolean(plex.skipped) : false;
      const plexError =
        plex && typeof plex.error === 'string'
          ? String(plex.error).trim()
          : null;
      const skipped = Boolean(lib.skipped) || plexSkipped;
      const reason =
        typeof lib.reason === 'string'
          ? lib.reason
          : plex && typeof plex.reason === 'string'
            ? String(plex.reason)
            : null;

      const existingCount = plex ? asNum(plex.existingCount) : null;
      const desiredCount = plex
        ? asNum(plex.desiredCount)
        : (asNum(lib.totalApplying) ?? null);
      const plexItems = plex ? asStringArray(plex.collectionItems) : [];
      const newCollectionItems = plex
        ? asStringArray(plex.newCollectionItems)
        : [];
      const facts = plexItems.length
        ? [
            {
              label: 'Collection order',
              value: {
                count: plexItems.length,
                unit: params.unit ?? 'items',
                items: plexItems,
                order: 'plex',
              },
            },
          ]
        : [];

      const failed = Boolean(plexError);
      if (failed) {
        issues.push(
          issue('error', `${params.titlePrefix} ${name}: ${plexError}`),
        );
      } else if (skipped) {
        issues.push(
          issue(
            'warn',
            `${params.titlePrefix} ${name}: skipped${reason ? ` (${reason})` : ''}.`,
          ),
        );
      }

      tasks.push({
        id: `${params.prefix}_${name}`,
        title: `${params.titlePrefix} ${name}`,
        status: failed ? 'failed' : skipped ? 'skipped' : 'success',
        rows: [
          metricRow({
            label: 'Collection items',
            start: existingCount,
            changed:
              existingCount !== null && desiredCount !== null
                ? desiredCount - existingCount
                : null,
            end: desiredCount,
            unit: 'items',
          }),
          metricRow({
            label: 'Activated now',
            end: asNum(lib.activatedNow),
            unit: 'items',
          }),
          ...(params.sentLabel && params.sentField
            ? [
                metricRow({
                  label: params.sentLabel,
                  end: asNum(lib[params.sentField]),
                  unit: 'titles',
                }),
              ]
            : []),
          metricRow({
            label: 'TMDB ratings backfilled',
            end: asNum(lib.tmdbBackfilled),
            unit: 'items',
          }),
        ],
        facts: facts.length ? facts : undefined,
        issues: plexError ? [issue('error', plexError)] : undefined,
      });

      if (newCollectionItems.length) {
        const scopedPrefix = params.scopeLabel
          ? `${params.mediaType === 'movie' ? 'Movie collection' : 'TV collection'} (${params.scopeLabel})`
          : params.mediaType === 'movie'
            ? 'Movie collection'
            : 'TV collection';
        const label = libraryLabel
          ? `${scopedPrefix} — ${libraryLabel}`
          : scopedPrefix;
        collectionAdditionFacts.push({
          label,
          value: {
            count: newCollectionItems.length,
            unit: params.unit ?? 'items',
            items: newCollectionItems,
            order: 'plex',
          },
        });
        collectionAdditionsByLibrary.push({
          mediaType: params.mediaType,
          scopeLabel: params.scopeLabel ?? null,
          library: libraryLabel || null,
          collectionName: params.collectionName?.trim() || null,
          count: newCollectionItems.length,
          unit: params.unit ?? 'items',
          items: newCollectionItems,
        });
      }
    }
  };

  if (mode === 'sweep') {
    const usersRaw = (raw as Record<string, unknown>).users;
    const users = Array.isArray(usersRaw)
      ? usersRaw.filter(
          (u): u is Record<string, unknown> =>
            Boolean(u) && typeof u === 'object' && !Array.isArray(u),
        )
      : [];

    tasks.push({
      id: 'sweep_context',
      title: 'Sweep context',
      status: 'success',
      facts: [
        {
          label: 'Order',
          value:
            asTrimmedString((raw as Record<string, unknown>).sweepOrder) ||
            SWEEP_ORDER,
        },
        {
          label: 'Users processed',
          value: asNum((raw as Record<string, unknown>).usersProcessed),
        },
        {
          label: 'Users succeeded',
          value: asNum((raw as Record<string, unknown>).usersSucceeded),
        },
        {
          label: 'Users failed',
          value: asNum((raw as Record<string, unknown>).usersFailed),
        },
      ],
    });

    for (const user of users) {
      const userId = asTrimmedString(user.plexUserId) || 'unknown';
      const userTitle = asTrimmedString(user.plexUserTitle) || 'Unknown';
      const pinTarget = asTrimmedString(user.pinTarget);
      const userError =
        typeof user.error === 'string' && user.error.trim()
          ? user.error.trim()
          : null;

      const profilesRaw = user['profiles'];
      const nestedProfiles =
        Array.isArray(profilesRaw) && profilesRaw.length
          ? profilesRaw.filter(
              (p): p is Record<string, unknown> =>
                Boolean(p) && typeof p === 'object' && !Array.isArray(p),
            )
          : null;

      if (nestedProfiles && nestedProfiles.length) {
        for (const pr of nestedProfiles) {
          const profileId = asTrimmedString(pr.profileId);
          const profileName = asTrimmedString(pr.profileName);
          const profileLabel = profileName || profileId || 'profile';
          const profileError =
            typeof pr.error === 'string' && pr.error.trim()
              ? pr.error.trim()
              : null;
          const profileSlug = profileId || profileLabel.replace(/\s+/g, '_');

          tasks.push({
            id: `context_${userId}_${profileSlug}`,
            title: `Context — ${userTitle} (${profileLabel})`,
            status: profileError ? 'failed' : 'success',
            facts: [
              { label: 'Plex user', value: userTitle },
              { label: 'Plex user id', value: userId },
              { label: 'Pin target', value: pinTarget },
              ...(profileName
                ? [
                    {
                      label: 'Matched Immaculate Taste profile',
                      value: profileName,
                    },
                  ]
                : []),
              ...(profileId
                ? [{ label: 'Profile dataset id', value: profileId }]
                : []),
            ],
          });

          if (profileError) {
            issues.push(
              issue('error', `${userTitle} (${profileLabel}): ${profileError}`),
            );
            continue;
          }

          const movie = isPlainObject(pr.movie) ? pr.movie : null;
          const tv = isPlainObject(pr.tv) ? pr.tv : null;

          if (movie) {
            addLibraryTasks({
              prefix: `movie_library_${userId}_${profileSlug}`,
              titlePrefix: `Movie library (${userTitle} — ${profileLabel}):`,
              byLibrary: movie.plexByLibrary,
              mediaType: 'movie',
              collectionName: asTrimmedString(movie.collectionName),
              scopeLabel: `${userTitle} — ${profileLabel}`,
              sentLabel: 'Sent to Radarr',
              sentField: 'sentToRadarr',
              unit: 'movies',
            });
          }

          if (tv) {
            addLibraryTasks({
              prefix: `tv_library_${userId}_${profileSlug}`,
              titlePrefix: `TV library (${userTitle} — ${profileLabel}):`,
              byLibrary: tv.plexByLibrary,
              mediaType: 'tv',
              collectionName: asTrimmedString(tv.collectionName),
              scopeLabel: `${userTitle} — ${profileLabel}`,
              sentLabel: 'Sent to Sonarr',
              sentField: 'sentToSonarr',
              unit: 'shows',
            });
          }
        }
        continue;
      }

      tasks.push({
        id: `context_${userId}`,
        title: `Context — ${userTitle}`,
        status: userError ? 'failed' : 'success',
        facts: [
          { label: 'Plex user', value: userTitle },
          { label: 'Plex user id', value: userId },
          { label: 'Pin target', value: pinTarget },
          ...(typeof user.profileName === 'string' && user.profileName.trim()
            ? [
                {
                  label: 'Matched Immaculate Taste profile',
                  value: user.profileName.trim(),
                },
              ]
            : []),
          ...(typeof user.profileId === 'string' && user.profileId.trim()
            ? [{ label: 'Profile dataset id', value: user.profileId.trim() }]
            : []),
        ],
      });

      if (userError) {
        issues.push(issue('error', `${userTitle}: ${userError}`));
        continue;
      }

      const movie = isPlainObject(user.movie) ? user.movie : null;
      const tv = isPlainObject(user.tv) ? user.tv : null;

      if (movie) {
        addLibraryTasks({
          prefix: `movie_library_${userId}`,
          titlePrefix: `Movie library (${userTitle}):`,
          byLibrary: movie.plexByLibrary,
          mediaType: 'movie',
          collectionName: asTrimmedString(movie.collectionName),
          scopeLabel: userTitle || undefined,
          sentLabel: 'Sent to Radarr',
          sentField: 'sentToRadarr',
          unit: 'movies',
        });
      }

      if (tv) {
        addLibraryTasks({
          prefix: `tv_library_${userId}`,
          titlePrefix: `TV library (${userTitle}):`,
          byLibrary: tv.plexByLibrary,
          mediaType: 'tv',
          collectionName: asTrimmedString(tv.collectionName),
          scopeLabel: userTitle || undefined,
          sentLabel: 'Sent to Sonarr',
          sentField: 'sentToSonarr',
          unit: 'shows',
        });
      }
    }
  } else {
    const movie = isPlainObject(raw.movie) ? raw.movie : null;
    const tv = isPlainObject(raw.tv) ? raw.tv : null;
    const rawRecord = raw as Record<string, unknown>;
    const plexUserId = asTrimmedString(rawRecord.plexUserId);
    const plexUserTitle = asTrimmedString(rawRecord.plexUserTitle);
    const profileName = asTrimmedString(rawRecord.profileName);
    const profileId = asTrimmedString(rawRecord.profileId);
    const matchedProfileLabel = profileName || profileId;
    const contextFacts: Array<{ label: string; value: JsonValue }> = [];
    if (plexUserTitle)
      contextFacts.push({ label: 'Plex user', value: plexUserTitle });
    if (plexUserId)
      contextFacts.push({ label: 'Plex user id', value: plexUserId });
    if (matchedProfileLabel) {
      contextFacts.push({
        label: 'Matched Immaculate Taste profile',
        value: matchedProfileLabel,
      });
    }
    if (profileId) {
      contextFacts.push({ label: 'Profile dataset id', value: profileId });
    }
    if (contextFacts.length) {
      tasks.push({
        id: 'context',
        title: 'Context',
        status: 'success',
        facts: contextFacts,
      });
    }

    if (movie) {
      addLibraryTasks({
        prefix: 'movie_library',
        titlePrefix: 'Movie library:',
        byLibrary: movie.plexByLibrary,
        mediaType: 'movie',
        collectionName: asTrimmedString(movie.collectionName),
        scopeLabel: matchedProfileLabel || undefined,
        sentLabel: 'Sent to Radarr',
        sentField: 'sentToRadarr',
        unit: 'movies',
      });
    }

    if (tv) {
      addLibraryTasks({
        prefix: 'tv_library',
        titlePrefix: 'TV library:',
        byLibrary: tv.plexByLibrary,
        mediaType: 'tv',
        collectionName: asTrimmedString(tv.collectionName),
        scopeLabel: matchedProfileLabel || undefined,
        sentLabel: 'Sent to Sonarr',
        sentField: 'sentToSonarr',
        unit: 'shows',
      });
    }
  }

  tasks.push({
    id: 'collection_additions',
    title: 'Newly added to collection',
    status: collectionAdditionFacts.length ? 'success' : 'skipped',
    facts: collectionAdditionFacts.length
      ? collectionAdditionFacts
      : [{ label: 'Reason', value: 'no_new_collection_items' }],
  });

  const rawRecord = raw as Record<string, unknown>;
  const reportProfileName = asTrimmedString(rawRecord.profileName);
  const reportProfileId = asTrimmedString(rawRecord.profileId);
  const reportProfileLabel = reportProfileName || reportProfileId;
  const rawWithCollectionAdditions = {
    ...raw,
    collectionAdditionsByLibrary,
    collectionAdditionsTotal: collectionAdditionsByLibrary.reduce(
      (sum, row) => {
        const count = asNum(row.count);
        return sum + (count ?? 0);
      },
      0,
    ),
  } as JsonObject;

  return {
    template: 'jobReportV1',
    version: 1,
    jobId: ctx.jobId,
    dryRun: ctx.dryRun,
    trigger: ctx.trigger,
    headline:
      mode !== 'sweep' && reportProfileLabel
        ? `Refresher complete using profile "${reportProfileLabel}".`
        : 'Refresher complete.',
    // Keep Summary card clean; the per-library breakdown is shown in the step-by-step tasks.
    sections: [],
    tasks,
    issues,
    raw: rawWithCollectionAdditions,
  };
}
