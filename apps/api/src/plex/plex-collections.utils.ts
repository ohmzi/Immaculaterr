import { decodePlexTextEntities } from '../lib/title-normalize';

export function normalizeCollectionTitle(value: string): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const normalized =
    typeof raw.normalize === 'function' ? raw.normalize('NFKD') : raw;
  return normalized
    .replace(/[\u2010-\u2015\u2212-]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export const RECENTLY_WATCHED_MOVIE_COLLECTION_BASE_NAME =
  'Based on your recently watched Movie';
export const CHANGE_OF_MOVIE_TASTE_COLLECTION_BASE_NAME =
  'Change of Movie Taste';
export const IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME =
  'Inspired by your Immaculate Taste in Movies';
export const FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_BASE_NAME =
  'Fresh Out Of The Oven';

export const RECENTLY_WATCHED_SHOW_COLLECTION_BASE_NAME =
  'Based on your recently watched Show';
export const CHANGE_OF_SHOW_TASTE_COLLECTION_BASE_NAME = 'Change of Show Taste';
export const IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME =
  'Inspired by your Immaculate Taste in Shows';
export const FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_BASE_NAME =
  'Fresh Out Of The Oven Show';

export const CURATED_MOVIE_COLLECTION_HUB_ORDER = [
  RECENTLY_WATCHED_MOVIE_COLLECTION_BASE_NAME,
  CHANGE_OF_MOVIE_TASTE_COLLECTION_BASE_NAME,
  IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME,
] as const;

export const FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_HUB_ORDER = [
  ...CURATED_MOVIE_COLLECTION_HUB_ORDER,
  FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_BASE_NAME,
] as const;

export const CURATED_TV_COLLECTION_HUB_ORDER = [
  RECENTLY_WATCHED_SHOW_COLLECTION_BASE_NAME,
  CHANGE_OF_SHOW_TASTE_COLLECTION_BASE_NAME,
  IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME,
] as const;

export const FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_HUB_ORDER = [
  ...CURATED_TV_COLLECTION_HUB_ORDER,
  FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_BASE_NAME,
] as const;

export const NETFLIX_IMPORT_SIMILAR_COLLECTION_BASE_NAME =
  'Netflix Import Picks';
export const NETFLIX_IMPORT_CONTRAST_COLLECTION_BASE_NAME =
  'Netflix Import: Change of Taste';
export const PLEX_HISTORY_SIMILAR_COLLECTION_BASE_NAME = 'Plex History Picks';
export const PLEX_HISTORY_CONTRAST_COLLECTION_BASE_NAME =
  'Plex History: Change of Taste';

export const IMPORT_COLLECTION_BASE_NAMES = [
  NETFLIX_IMPORT_SIMILAR_COLLECTION_BASE_NAME,
  NETFLIX_IMPORT_CONTRAST_COLLECTION_BASE_NAME,
  PLEX_HISTORY_SIMILAR_COLLECTION_BASE_NAME,
  PLEX_HISTORY_CONTRAST_COLLECTION_BASE_NAME,
] as const;

const IMMACULATE_TASTE_DEFAULT_BASE_NAME_SET = new Set(
  [
    IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME,
    IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME,
  ].map((name) => normalizeCollectionTitle(name)),
);

type CuratedMediaType = 'movie' | 'tv';

const CURATED_BASE_HINTS = {
  recentlyWatchedMovieLegacy: 'based on your recently watched movie',
  recentlyWatchedShowLegacy: 'based on your recently watched show',
  recentlyWatchedMovie: 'based on your recently watched movie',
  recentlyWatchedShow: 'based on your recently watched show',
  recentlyWatchedGeneric: 'based on your recently watched',
  changeOfMovieTaste: 'change of movie taste',
  changeOfShowTaste: 'change of show taste',
  changeOfTasteLegacy: 'change of taste',
  immaculateTasteMovies: 'inspired by your immaculate taste in movies',
  immaculateTasteShows: 'inspired by your immaculate taste in shows',
  immaculateTasteLegacy: 'inspired by your immaculate taste',
  freshOutOfTheOvenShow: 'fresh out of the oven show',
  freshOutOfTheOven: 'fresh out of the oven',
} as const;

const CURATED_ORDER_LOOKUP = {
  movie: new Map(
    CURATED_MOVIE_COLLECTION_HUB_ORDER.map((name, index) => [
      normalizeCollectionTitle(name),
      index,
    ]),
  ),
  tv: new Map(
    CURATED_TV_COLLECTION_HUB_ORDER.map((name, index) => [
      normalizeCollectionTitle(name),
      index,
    ]),
  ),
} satisfies Record<CuratedMediaType, Map<string, number>>;

export function buildUserCollectionName(
  baseName: string,
  plexUserTitle?: string | null,
): string {
  const base = String(baseName ?? '').trim();
  const title = decodePlexTextEntities(String(plexUserTitle ?? '')).trim();
  if (!base) return title;
  if (!title) return base;
  // New format: "Collection Name (username)"
  return `${base} (${title})`;
}

export function isImmaculateTasteDefaultCollectionBaseName(
  baseName: string,
): boolean {
  return IMMACULATE_TASTE_DEFAULT_BASE_NAME_SET.has(
    normalizeCollectionTitle(baseName),
  );
}

export function buildImmaculateCollectionName(
  baseName: string,
  plexUserTitle?: string | null,
): string {
  const base = String(baseName ?? '').trim();
  if (!base) return buildUserCollectionName(base, plexUserTitle);
  if (!isImmaculateTasteDefaultCollectionBaseName(base)) {
    // Custom names should be used as-is (no automatic user/profile suffix).
    return base;
  }
  return buildUserCollectionName(base, plexUserTitle);
}

export function stripUserCollectionSuffix(collectionName: string): string {
  const raw = String(collectionName ?? '').trim();
  if (!raw) return raw;

  // Format: "Collection Name (username)"
  const parenMatch = raw.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (parenMatch) {
    const before = parenMatch[1]?.trim() || '';
    const after = parenMatch[2]?.trim() || '';
    const baseHints = [
      'based on your',
      'change of movie taste',
      'change of show taste',
      'change of taste',
      'inspired by your immaculate taste',
      'fresh out of the oven',
    ];
    const looksLikeBase = (value: string) => {
      const lower = value.toLowerCase();
      return baseHints.some((hint) => lower.includes(hint));
    };
    if (before && after) {
      const beforeIsBase = looksLikeBase(before);
      const afterIsBase = looksLikeBase(after);
      if (beforeIsBase && !afterIsBase) return before;
      if (afterIsBase && !beforeIsBase) return after;
    }
    return before || after || raw;
  }

  // If no parentheses format found, return as-is
  return raw;
}

// Backwards-compat alias.

function normalizeCuratedBaseName(params: {
  collectionName: string;
  mediaType: CuratedMediaType;
}): string | null {
  const candidates = [
    normalizeCollectionTitle(params.collectionName),
    normalizeCollectionTitle(stripUserCollectionSuffix(params.collectionName)),
  ].filter(Boolean);

  for (const value of candidates) {
    if (value.includes(CURATED_BASE_HINTS.changeOfMovieTaste)) {
      return CHANGE_OF_MOVIE_TASTE_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.changeOfShowTaste)) {
      return CHANGE_OF_SHOW_TASTE_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.changeOfTasteLegacy)) {
      return params.mediaType === 'tv'
        ? CHANGE_OF_SHOW_TASTE_COLLECTION_BASE_NAME
        : CHANGE_OF_MOVIE_TASTE_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.immaculateTasteMovies)) {
      return IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.immaculateTasteShows)) {
      return IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.immaculateTasteLegacy)) {
      return params.mediaType === 'tv'
        ? IMMACULATE_TASTE_SHOWS_COLLECTION_BASE_NAME
        : IMMACULATE_TASTE_MOVIES_COLLECTION_BASE_NAME;
    }
    if (
      params.mediaType === 'tv' &&
      value.includes(CURATED_BASE_HINTS.freshOutOfTheOvenShow)
    ) {
      return FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_BASE_NAME;
    }
    if (
      params.mediaType === 'movie' &&
      value.includes(CURATED_BASE_HINTS.freshOutOfTheOven)
    ) {
      return FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.recentlyWatchedMovie)) {
      return RECENTLY_WATCHED_MOVIE_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.recentlyWatchedShow)) {
      return RECENTLY_WATCHED_SHOW_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.recentlyWatchedMovieLegacy)) {
      return RECENTLY_WATCHED_MOVIE_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.recentlyWatchedShowLegacy)) {
      return RECENTLY_WATCHED_SHOW_COLLECTION_BASE_NAME;
    }
    if (value.includes(CURATED_BASE_HINTS.recentlyWatchedGeneric)) {
      return params.mediaType === 'tv'
        ? RECENTLY_WATCHED_SHOW_COLLECTION_BASE_NAME
        : RECENTLY_WATCHED_MOVIE_COLLECTION_BASE_NAME;
    }
  }

  return null;
}

export function resolveCuratedCollectionBaseName(params: {
  collectionName: string;
  mediaType: CuratedMediaType;
}): string | null {
  return normalizeCuratedBaseName(params);
}

export function curatedCollectionOrderIndex(params: {
  collectionName: string;
  mediaType: CuratedMediaType;
}): number {
  const base = normalizeCuratedBaseName(params);
  if (!base) return Number.MAX_SAFE_INTEGER;
  return (
    CURATED_ORDER_LOOKUP[params.mediaType].get(
      normalizeCollectionTitle(base),
    ) ?? Number.MAX_SAFE_INTEGER
  );
}

export function hasSameCuratedCollectionBase(params: {
  left: string;
  right: string;
  mediaType: CuratedMediaType;
}): boolean {
  const a = normalizeCuratedBaseName({
    collectionName: params.left,
    mediaType: params.mediaType,
  });
  const b = normalizeCuratedBaseName({
    collectionName: params.right,
    mediaType: params.mediaType,
  });
  return Boolean(a) && a === b;
}

export function sortCollectionNamesByCuratedBaseOrder(params: {
  collectionNames: string[];
  mediaType: CuratedMediaType;
}): string[] {
  return params.collectionNames
    .map((collectionName, originalIndex) => ({ collectionName, originalIndex }))
    .sort((a, b) => {
      const ai = curatedCollectionOrderIndex({
        collectionName: a.collectionName,
        mediaType: params.mediaType,
      });
      const bi = curatedCollectionOrderIndex({
        collectionName: b.collectionName,
        mediaType: params.mediaType,
      });
      if (ai !== bi) return ai - bi;
      // Preserve caller-provided order among same-rank entries (e.g. custom profile collections).
      return a.originalIndex - b.originalIndex;
    })
    .map((item) => item.collectionName);
}

export function buildUserCollectionHubOrder(
  baseNames: readonly string[],
  plexUserTitle?: string | null,
): string[] {
  return baseNames.map((name) => buildUserCollectionName(name, plexUserTitle));
}

export function buildFreshOutMovieCollectionHubOrder(
  plexUserTitle?: string | null,
): string[] {
  return buildUserCollectionHubOrder(
    FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_HUB_ORDER,
    plexUserTitle,
  );
}

export function buildFreshOutShowCollectionHubOrder(
  plexUserTitle?: string | null,
): string[] {
  return buildUserCollectionHubOrder(
    FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_HUB_ORDER,
    plexUserTitle,
  );
}

export type PinVisibilityProfile = 'default' | 'home_only' | 'shared_home_only';

export function resolveCuratedCollectionPinVisibility(params: {
  collectionName: string;
  mediaType: CuratedMediaType;
  pinTarget: 'admin' | 'friends';
}): PinVisibilityProfile | null {
  const baseName = resolveCuratedCollectionBaseName({
    collectionName: params.collectionName,
    mediaType: params.mediaType,
  });
  if (
    baseName === FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_BASE_NAME ||
    baseName === FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_BASE_NAME
  ) {
    return params.pinTarget === 'friends' ? 'shared_home_only' : 'home_only';
  }
  return null;
}
