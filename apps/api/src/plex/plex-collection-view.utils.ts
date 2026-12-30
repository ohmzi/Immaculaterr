export const COLLECTION_VIEW_MODES = [
  'default',
  'hideCollection',
  'hideItems',
  'showBoth',
] as const;

export type CollectionViewMode = (typeof COLLECTION_VIEW_MODES)[number];

export type PlexCollectionMode = -1 | 0 | 1 | 2;

const PLEX_COLLECTION_MODE_BY_VIEW: Record<
  CollectionViewMode,
  PlexCollectionMode
> = {
  default: -1,
  hideCollection: 0,
  hideItems: 1,
  showBoth: 2,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function readCollectionViewMode(
  settings: Record<string, unknown>,
): CollectionViewMode {
  const plex = settings['plex'];
  const collections = isPlainObject(plex) ? plex['collections'] : undefined;
  const raw = isPlainObject(collections)
    ? collections['libraryViewMode']
    : undefined;
  return COLLECTION_VIEW_MODES.find((mode) => mode === raw) ?? 'default';
}

export function toPlexCollectionMode(
  mode: CollectionViewMode,
): PlexCollectionMode {
  return PLEX_COLLECTION_MODE_BY_VIEW[mode];
}
