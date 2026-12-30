import { sanitizePlexUserIds } from './plex-user-selection.utils';

export type PinFlags = {
  promotedToRecommended: number;
  promotedToOwnHome: number;
  promotedToSharedHome: number;
};

export type PinPolicy = {
  /** Show shared users' rows on Friends Home and in library recommendations. */
  sharedHomeRows: boolean;
  /** Users whose rows are never pinned. */
  excludedPlexUserIds: string[];
};

export const DEFAULT_PIN_POLICY: PinPolicy = {
  sharedHomeRows: true,
  excludedPlexUserIds: [],
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function readPinPolicy(settings: Record<string, unknown>): PinPolicy {
  const plex = settings['plex'];
  const raw = isPlainObject(plex) ? plex['pinning'] : undefined;
  const pinning = isPlainObject(raw) ? raw : {};
  return {
    sharedHomeRows: pinning['sharedHomeRows'] !== false,
    excludedPlexUserIds: sanitizePlexUserIds(pinning['excludedPlexUserIds']),
  };
}

export function isDefaultPinPolicy(policy: PinPolicy): boolean {
  return policy.sharedHomeRows && policy.excludedPlexUserIds.length === 0;
}

export function applyPinPolicy(params: {
  flags: PinFlags;
  policy: PinPolicy;
  plexUserId: string;
  pinTarget: 'admin' | 'friends';
}): PinFlags {
  const { flags, policy, plexUserId, pinTarget } = params;
  const excluded =
    Boolean(plexUserId) && policy.excludedPlexUserIds.includes(plexUserId);
  const sharedRowsOff = pinTarget === 'friends' && !policy.sharedHomeRows;
  if (!excluded && !sharedRowsOff) return flags;
  return {
    promotedToRecommended: 0,
    promotedToOwnHome: 0,
    promotedToSharedHome: 0,
  };
}
