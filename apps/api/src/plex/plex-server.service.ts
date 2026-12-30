import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { fetchWithTransientRetry } from '../http.utils';
import { XMLParser } from 'fast-xml-parser';
import type { PlexCollectionMode } from './plex-collection-view.utils';
import { normalizeCollectionTitle } from './plex-collections.utils';
import { sanitizeUrlForLogs, truncateForLog } from '../log.utils';
import { LOG_BODY_MAX_LENGTH } from '../app.constants';
import { decodePlexTextEntities } from '../lib/title-normalize';

type PlexSection = {
  key: string;
  title: string;
  type?: string;
};

export type PlexSectionWithLocations = {
  key: string;
  title: string;
  type: string | null;
  locations: string[];
};

type PlexMetadata = Record<string, unknown> & {
  ratingKey?: string;
  title?: string;
  year?: number | string;
  addedAt?: number | string;
  viewCount?: number | string;
  lastViewedAt?: number | string;
  Guid?: unknown;
  Media?: unknown;
  parentIndex?: number | string;
  index?: number | string;
  type?: string;
};

type PlexXml = {
  MediaContainer?: Record<string, unknown>;
};

export type PlexMediaPart = {
  id: string | null;
  key: string | null;
  file: string | null;
  size: number | null;
};

export type PlexMediaVersion = {
  id: string | null;
  videoResolution: string | null;
  parts: PlexMediaPart[];
};

export type PlexPartPlayableProbeResult = {
  playable: boolean;
  probeFailureCount: number;
};

export type PlexVerifiedEpisodeAvailability = {
  verifiedEpisodes: Set<string>;
  metadataEpisodes: Set<string>;
  probeFailureCount: number;
};

export type PlexMetadataDetails = {
  ratingKey: string;
  title: string;
  type: string | null;
  year: number | null;
  addedAt: number | null;
  librarySectionId: string | null;
  librarySectionTitle: string | null;
  grandparentTitle: string | null;
  grandparentRatingKey: string | null;
  parentIndex: number | null;
  index: number | null;
  tmdbIds: number[];
  tvdbIds: number[];
  genres: string[];
  audioLanguages: string[];
  media: PlexMediaVersion[];
};

export type PlexActivityDetails = {
  uuid: string;
  type: string | null;
  title: string | null;
  subtitle: string | null;
  progress: number | null;
  cancellable: boolean | null;
  userId: number | null;
  librarySectionId: string | null;
};

export type PlexNowPlayingSession = {
  sessionKey: string;
  type: 'movie' | 'episode' | 'track' | 'unknown';
  ratingKey: string | null;

  title: string | null;
  year: number | null;

  // TV-only fields (for episodes)
  grandparentTitle: string | null;
  grandparentRatingKey: string | null;
  parentIndex: number | null; // season number
  index: number | null; // episode number

  librarySectionId: number | null;
  librarySectionTitle: string | null;

  viewOffsetMs: number | null;
  durationMs: number | null;

  // Best-effort user identity from Plex session XML
  userTitle: string | null;
  userId: number | null;
};

export type PlexRecentlyAddedItem = {
  type: string | null;
  ratingKey: string;
  title: string | null;
  year: number | null;
  addedAt: number | null;
  updatedAt: number | null;
  librarySectionId: number | null;
  librarySectionTitle: string | null;
  grandparentTitle: string | null;
  grandparentRatingKey: string | null;
  parentTitle: string | null;
  parentRatingKey: string | null;
  parentIndex: number | null;
  index: number | null;
};

export type PlexCuttingRoomItem = {
  ratingKey: string;
  librarySectionKey: string;
  mediaType: 'movie' | 'show';
  title: string | null;
  year: number | null;
  addedAt: number | null;
  viewCount: number;
  lastViewedAt: number | null;
  viewOffset: number | null;
  durationMs: number | null;
  rating: number | null;
  audienceRating: number | null;
  userRating: number | null;
  leafCount: number | null;
  viewedLeafCount: number | null;
  tmdbId: number | null;
  tvdbId: number | null;
  totalSizeBytes: number;
  fileCount: number;
  firstFilePath: string | null;
};

export type PlexHistoryEntry = {
  ratingKey: string | null;
  grandparentRatingKey: string | null;
  type: string | null;
  accountId: number | null;
  viewedAt: number | null;
};

export type PlexOnDeckEntry = {
  ratingKey: string;
  grandparentRatingKey: string | null;
  type: string | null;
};

export type PlexLargeEpisode = {
  ratingKey: string;
  librarySectionKey: string;
  title: string | null;
  showTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  sizeBytes: number;
  file: string | null;
};

export type PlexDuplicateGroup = {
  ratingKey: string;
  librarySectionKey: string;
  title: string | null;
  year: number | null;
  versions: Array<{
    mediaId: string | null;
    videoResolution: string | null;
    sizeBytes: number;
    file: string | null;
  }>;
  totalBytes: number;
  wasteBytes: number;
};

type PlexDirectory = Record<string, unknown> & {
  key?: unknown;
  title?: unknown;
  type?: unknown;
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: true,
  allowBooleanAttributes: true,
  processEntities: false,
  attributeValueProcessor: (_name: string, value: string) =>
    decodePlexTextEntities(value),
});

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function asUnknownArray(value: unknown): unknown[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function asPlexMetadataArray(
  container: Record<string, unknown> | undefined,
): PlexMetadata[] {
  // Plex can return items under different element names depending on endpoint.
  // IMPORTANT: some endpoints return mixed nodes (e.g. both Video + Directory). We want all of them.
  const items = [
    ...asUnknownArray(container?.Metadata),
    ...asUnknownArray(container?.Video),
    ...asUnknownArray(container?.Directory),
    ...asUnknownArray(container?.Track),
  ].filter((v): v is PlexMetadata => Boolean(v) && typeof v === 'object');

  return items;
}

function asPlexSessionItemArray(
  container: Record<string, unknown> | undefined,
): Array<Record<string, unknown>> {
  // /status/sessions returns current sessions under:
  // - MediaContainer.Video
  // - MediaContainer.Track
  // Some servers may return Metadata/Directory-like nodes; be defensive.
  const items = (container?.Video ??
    container?.Track ??
    container?.Metadata ??
    container?.Directory ??
    []) as unknown;
  return asUnknownArray(items).filter(
    (v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object',
  );
}

function toStringSafe(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return '';
}

function asPlexXml(value: unknown): PlexXml {
  return value && typeof value === 'object' ? (value as PlexXml) : {};
}

function asPlexMediaArray(value: unknown): Array<Record<string, unknown>> {
  return asUnknownArray(value).filter(
    (v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object',
  );
}

function asPlexPartArray(value: unknown): Array<Record<string, unknown>> {
  return asUnknownArray(value).filter(
    (v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object',
  );
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parsePlexFloat(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number.parseFloat(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parsePlexMediaVersions(value: unknown): PlexMediaVersion[] {
  return asPlexMediaArray(value).map((m) => {
    const mediaId = toStringSafe(m['id']).trim() || null;
    const videoResolution = toStringSafe(m['videoResolution']).trim() || null;
    const parts = asPlexPartArray(m['Part']).map((p) => ({
      id: toStringSafe(p['id']).trim() || null,
      key: toStringSafe(p['key']).trim() || null,
      file: toStringSafe(p['file']).trim() || null,
      size: parseFiniteNumber(p['size']),
    }));
    return { id: mediaId, videoResolution, parts };
  });
}

function normalizeBaseUrl(baseUrl: string) {
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

function toPlexUrl(baseUrl: string, pathOrUrl: string) {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const normalized = pathOrUrl.startsWith('/') ? pathOrUrl.slice(1) : pathOrUrl;
  return new URL(normalized, normalizeBaseUrl(baseUrl)).toString();
}

function buildPartAttemptUrls(baseUrl: string, partKey: string): string[] {
  const attemptUrls: string[] = [];
  attemptUrls.push(toPlexUrl(baseUrl, partKey));

  const match = partKey.match(/\/library\/parts\/(\d+)/i);
  if (match?.[1]) {
    attemptUrls.push(toPlexUrl(baseUrl, `library/parts/${match[1]}`));
  }

  return Array.from(new Set(attemptUrls));
}

function extractFirstInt(value: string): number | null {
  const match = value.match(/(\d{2,})/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isFinite(n) ? n : null;
}

function extractIdFromGuid(id: string, kind: 'tmdb' | 'tvdb'): number | null {
  // Python script approach: look for 'tmdb' or 'tvdb' anywhere in the string (case-insensitive)
  const lower = id.toLowerCase();
  const searchTerm = kind === 'tmdb' ? 'tmdb' : 'tvdb';

  if (!lower.includes(searchTerm)) {
    return null;
  }

  if (kind === 'tmdb') {
    // Radarr Python script: guid.id.split('//')[-1]
    // Split by '//' and take the last part
    const parts = id.split('//');
    if (parts.length > 1) {
      const lastPart = parts[parts.length - 1];
      // Remove query parameters and path segments, then extract integer
      const clean = lastPart.split('?')[0].split('&')[0].split('/')[0];
      const n = Number.parseInt(clean, 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
    // Fallback: try to extract first integer from the whole string
    const fallback = extractFirstInt(id);
    if (fallback) return fallback;
  } else {
    // Sonarr Python script: re.search(r"(\d+)", guid_id) - find first number
    // Match Python's get_tvdb_id_from_plex_series logic
    const match = id.match(/(\d+)/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }

  return null;
}

function extractIdsFromGuids(
  guidNode: unknown,
  kind: 'tmdb' | 'tvdb',
): number[] {
  const guids = asUnknownArray(guidNode);
  const ids: number[] = [];

  for (const g of guids) {
    if (!g || typeof g !== 'object') continue;
    // Plex XML GUIDs can be structured as { id: "..." } or just a string
    // Try 'id' property first (most common)
    let idValue: string | undefined;
    if ('id' in g) {
      const idProp = (g as Record<string, unknown>)['id'];
      if (typeof idProp === 'string') {
        idValue = idProp;
      }
    }
    // If no 'id' property, try using the object itself as a string (some XML parsers do this)
    if (!idValue && typeof g === 'string') {
      idValue = g;
    }
    // If still no value, try '#text' (some XML parsers put text content there)
    if (!idValue && '#text' in g) {
      const textProp = (g as Record<string, unknown>)['#text'];
      if (typeof textProp === 'string') {
        idValue = textProp;
      }
    }

    if (!idValue) continue;

    const parsed = extractIdFromGuid(idValue, kind);
    if (parsed) ids.push(parsed);
  }

  return ids;
}

@Injectable()
export class PlexServerService {
  private readonly logger = new Logger(PlexServerService.name);
  private readonly logHttp = process.env.PLEX_HTTP_LOGGING === 'true';

  async getMachineIdentifier(params: {
    baseUrl: string;
    token: string;
  }): Promise<string> {
    const { baseUrl, token } = params;
    const url = new URL('identity', normalizeBaseUrl(baseUrl)).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 10000));
    const machineId = toStringSafe(
      xml.MediaContainer?.machineIdentifier,
    ).trim();
    if (!machineId) {
      throw new BadGatewayException(
        'Failed to read Plex machineIdentifier from /identity',
      );
    }
    return machineId;
  }

  async listActivities(params: {
    baseUrl: string;
    token: string;
  }): Promise<PlexActivityDetails[]> {
    const { baseUrl, token } = params;
    const url = new URL('activities', normalizeBaseUrl(baseUrl)).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 15000));
    const container = xml.MediaContainer;
    if (!container) return [];

    const activityNodes = asUnknownArray(container['Activity'] ?? []).filter(
      (a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object',
    );

    const out: PlexActivityDetails[] = [];

    for (const node of activityNodes) {
      const uuid = toStringSafe(node['uuid']).trim();
      if (!uuid) continue;

      const type = (() => {
        const s = toStringSafe(node['type']).trim();
        return s ? s : null;
      })();
      const title = (() => {
        const s = toStringSafe(node['title']).trim();
        return s ? s : null;
      })();
      const subtitle = (() => {
        const s = toStringSafe(node['subtitle']).trim();
        return s ? s : null;
      })();
      const progress = (() => {
        const raw = node['progress'];
        if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
        if (typeof raw === 'string' && raw.trim()) {
          const n = Number.parseFloat(raw.trim());
          return Number.isFinite(n) ? n : null;
        }
        return null;
      })();
      const cancellable = (() => {
        const raw = node['cancellable'];
        if (typeof raw === 'boolean') return raw;
        if (typeof raw === 'number' && Number.isFinite(raw)) return raw !== 0;
        if (typeof raw === 'string' && raw.trim()) {
          const s = raw.trim().toLowerCase();
          if (s === '1' || s === 'true') return true;
          if (s === '0' || s === 'false') return false;
        }
        return null;
      })();
      const userId = (() => {
        const raw = node['userID'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        if (typeof raw === 'string' && raw.trim()) {
          const n = Number.parseInt(raw.trim(), 10);
          return Number.isFinite(n) ? n : null;
        }
        return null;
      })();
      const librarySectionId = (() => {
        const ctx = node['Context'];
        // Plex returns <Context librarySectionID="3" />
        if (!ctx || typeof ctx !== 'object') return null;
        const v = toStringSafe(
          (ctx as Record<string, unknown>)['librarySectionID'],
        ).trim();
        return v ? v : null;
      })();

      out.push({
        uuid,
        type,
        title,
        subtitle,
        progress,
        cancellable,
        userId,
        librarySectionId,
      });
    }

    return out;
  }

  async listNowPlayingSessions(params: {
    baseUrl: string;
    token: string;
  }): Promise<PlexNowPlayingSession[]> {
    const { baseUrl, token } = params;
    const url = new URL(
      'status/sessions',
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 15000));
    const container = xml.MediaContainer;
    if (!container) return [];

    const items = asPlexSessionItemArray(container);
    const out: PlexNowPlayingSession[] = [];

    for (const it of items) {
      const rawSessionKey = toStringSafe(it['sessionKey']).trim();
      const sessionKey = rawSessionKey || toStringSafe(it['session']).trim();
      if (!sessionKey) continue;

      const rawType = toStringSafe(it['type']).trim().toLowerCase();
      const type: PlexNowPlayingSession['type'] =
        rawType === 'movie'
          ? 'movie'
          : rawType === 'episode'
            ? 'episode'
            : rawType === 'track'
              ? 'track'
              : 'unknown';

      const ratingKey = (() => {
        const s = toStringSafe(it['ratingKey']).trim();
        return s ? s : null;
      })();

      const title = (() => {
        const s = toStringSafe(it['title']).trim();
        return s ? s : null;
      })();

      const year = (() => {
        const raw = it['year'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      const grandparentTitle = (() => {
        const s = toStringSafe(it['grandparentTitle']).trim();
        return s ? s : null;
      })();
      const grandparentRatingKey = (() => {
        const s = toStringSafe(it['grandparentRatingKey']).trim();
        return s ? s : null;
      })();
      const parentIndex = (() => {
        const raw = it['parentIndex'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const index = (() => {
        const raw = it['index'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      const librarySectionId = (() => {
        const raw = it['librarySectionID'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const librarySectionTitle = (() => {
        const s = toStringSafe(it['librarySectionTitle']).trim();
        return s ? s : null;
      })();

      const viewOffsetMs = (() => {
        const raw = it['viewOffset'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.max(0, Math.trunc(raw));
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? Math.max(0, n) : null;
      })();
      const durationMs = (() => {
        const raw = it['duration'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.max(0, Math.trunc(raw));
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? Math.max(0, n) : null;
      })();

      // Best-effort user info (Plex includes <User title="..."> in some session payloads)
      const userTitle = (() => {
        const user = it['User'];
        if (!user || typeof user !== 'object') return null;
        const userObj = user as Record<string, unknown>;
        const s = (
          toStringSafe(userObj['title']) ||
          toStringSafe(userObj['name']) ||
          toStringSafe(userObj['username'])
        ).trim();
        return s ? s : null;
      })();
      const userId = (() => {
        const user = it['User'];
        if (!user || typeof user !== 'object') return null;
        const userObj = user as Record<string, unknown>;
        const raw = userObj['id'] ?? userObj['accountID'] ?? userObj['userID'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      out.push({
        sessionKey,
        type,
        ratingKey,
        title,
        year,
        grandparentTitle,
        grandparentRatingKey,
        parentIndex,
        index,
        librarySectionId,
        librarySectionTitle,
        viewOffsetMs,
        durationMs,
        userTitle,
        userId,
      });
    }

    return out;
  }

  async listRecentlyAdded(params: {
    baseUrl: string;
    token: string;
    take?: number;
  }): Promise<PlexRecentlyAddedItem[]> {
    const { baseUrl, token } = params;
    const take = Number.isFinite(params.take ?? NaN)
      ? (params.take as number)
      : 50;

    const u = new URL('library/recentlyAdded', normalizeBaseUrl(baseUrl));
    // Plex uses these query params for pagination.
    u.searchParams.set('X-Plex-Container-Start', '0');
    u.searchParams.set(
      'X-Plex-Container-Size',
      String(Math.max(1, Math.min(200, take))),
    );
    const url = u.toString();

    const xml = asPlexXml(await this.fetchXml(url, token, 15000));
    const container = xml.MediaContainer;
    if (!container) return [];

    const items = asPlexMetadataArray(container);
    const out: PlexRecentlyAddedItem[] = [];

    for (const it of items) {
      const ratingKey = toStringSafe(it.ratingKey).trim();
      if (!ratingKey) continue;

      const type = (() => {
        const s = toStringSafe(it.type).trim();
        return s ? s : null;
      })();

      const title = (() => {
        const s = toStringSafe(it.title).trim();
        return s ? s : null;
      })();

      const year = (() => {
        const raw = it.year;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      const addedAt = (() => {
        const raw = it.addedAt;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const updatedAt = (() => {
        const raw = (it as Record<string, unknown>)['updatedAt'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      const librarySectionId = (() => {
        const raw = (it as Record<string, unknown>)['librarySectionID'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const librarySectionTitle = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['librarySectionTitle'],
        ).trim();
        return s ? s : null;
      })();

      const grandparentTitle = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['grandparentTitle'],
        ).trim();
        return s ? s : null;
      })();
      const grandparentRatingKey = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['grandparentRatingKey'],
        ).trim();
        return s ? s : null;
      })();
      const parentTitle = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['parentTitle'],
        ).trim();
        return s ? s : null;
      })();
      const parentRatingKey = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['parentRatingKey'],
        ).trim();
        return s ? s : null;
      })();

      const parentIndex = (() => {
        const raw = it.parentIndex;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const index = (() => {
        const raw = it.index;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      out.push({
        type,
        ratingKey,
        title,
        year,
        addedAt,
        updatedAt,
        librarySectionId,
        librarySectionTitle,
        grandparentTitle,
        grandparentRatingKey,
        parentTitle,
        parentRatingKey,
        parentIndex,
        index,
      });
    }

    return out;
  }

  async listRecentlyAddedForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    take?: number;
  }): Promise<PlexRecentlyAddedItem[]> {
    const { baseUrl, token, librarySectionKey } = params;
    const take = Number.isFinite(params.take ?? NaN)
      ? (params.take as number)
      : 50;

    const u = new URL(
      `library/sections/${encodeURIComponent(librarySectionKey)}/recentlyAdded`,
      normalizeBaseUrl(baseUrl),
    );
    // Plex uses these query params for pagination.
    u.searchParams.set('X-Plex-Container-Start', '0');
    u.searchParams.set(
      'X-Plex-Container-Size',
      String(Math.max(1, Math.min(200, take))),
    );
    const url = u.toString();

    const xml = asPlexXml(await this.fetchXml(url, token, 15000));
    const container = xml.MediaContainer;
    if (!container) return [];

    const items = asPlexMetadataArray(container);
    const out: PlexRecentlyAddedItem[] = [];

    for (const it of items) {
      const ratingKey = toStringSafe(it.ratingKey).trim();
      if (!ratingKey) continue;

      const type = (() => {
        const s = toStringSafe(it.type).trim();
        return s ? s : null;
      })();

      const title = (() => {
        const s = toStringSafe(it.title).trim();
        return s ? s : null;
      })();

      const year = (() => {
        const raw = it.year;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      const addedAt = (() => {
        const raw = it.addedAt;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const updatedAt = (() => {
        const raw = (it as Record<string, unknown>)['updatedAt'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      const librarySectionId = (() => {
        const raw = (it as Record<string, unknown>)['librarySectionID'];
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const librarySectionTitle = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['librarySectionTitle'],
        ).trim();
        return s ? s : null;
      })();

      const grandparentTitle = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['grandparentTitle'],
        ).trim();
        return s ? s : null;
      })();
      const grandparentRatingKey = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['grandparentRatingKey'],
        ).trim();
        return s ? s : null;
      })();
      const parentTitle = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['parentTitle'],
        ).trim();
        return s ? s : null;
      })();
      const parentRatingKey = (() => {
        const s = toStringSafe(
          (it as Record<string, unknown>)['parentRatingKey'],
        ).trim();
        return s ? s : null;
      })();

      const parentIndex = (() => {
        const raw = it.parentIndex;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();
      const index = (() => {
        const raw = it.index;
        if (typeof raw === 'number' && Number.isFinite(raw))
          return Math.trunc(raw);
        const s = toStringSafe(raw).trim();
        if (!s) return null;
        const n = Number.parseInt(s, 10);
        return Number.isFinite(n) ? n : null;
      })();

      out.push({
        type,
        ratingKey,
        title,
        year,
        addedAt,
        updatedAt,
        librarySectionId,
        librarySectionTitle,
        grandparentTitle,
        grandparentRatingKey,
        parentTitle,
        parentRatingKey,
        parentIndex,
        index,
      });
    }

    return out;
  }

  async getMetadataDetails(params: {
    baseUrl: string;
    token: string;
    ratingKey: string;
  }): Promise<PlexMetadataDetails | null> {
    const { baseUrl, token, ratingKey } = params;
    const rk = ratingKey.trim();
    if (!rk) return null;

    const url = new URL(
      `library/metadata/${encodeURIComponent(rk)}`,
      normalizeBaseUrl(baseUrl),
    );
    // Include GUIDs for tmdb/tvdb extraction (needed for Radarr/Sonarr mapping).
    url.searchParams.set('includeGuids', '1');

    const xml = asPlexXml(await this.fetchXml(url.toString(), token, 20000));
    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);
    const item = items[0];
    if (!item) return null;

    const title = typeof item.title === 'string' ? item.title : '';
    const type = typeof item.type === 'string' ? item.type : null;
    const librarySectionId = (() => {
      const raw = (item as Record<string, unknown>)['librarySectionID'];
      const s = toStringSafe(raw).trim();
      return s ? s : null;
    })();
    const librarySectionTitle = (() => {
      const raw = (item as Record<string, unknown>)['librarySectionTitle'];
      if (typeof raw !== 'string') return null;
      const s = raw.trim();
      return s ? s : null;
    })();
    const grandparentTitle = (() => {
      const raw = (item as Record<string, unknown>)['grandparentTitle'];
      if (typeof raw !== 'string') return null;
      const s = raw.trim();
      return s ? s : null;
    })();
    const grandparentRatingKey = (() => {
      const raw = (item as Record<string, unknown>)['grandparentRatingKey'];
      const s = toStringSafe(raw).trim();
      return s ? s : null;
    })();
    const year =
      typeof (item as Record<string, unknown>)['year'] === 'number'
        ? ((item as Record<string, unknown>)['year'] as number)
        : (() => {
            const raw = (item as Record<string, unknown>)['year'];
            if (typeof raw === 'string' && raw.trim()) {
              const n = Number.parseInt(raw.trim(), 10);
              return Number.isFinite(n) ? n : null;
            }
            return null;
          })();

    const addedAtRaw = item.addedAt;
    const addedAt =
      typeof addedAtRaw === 'number'
        ? Number.isFinite(addedAtRaw)
          ? addedAtRaw
          : null
        : typeof addedAtRaw === 'string' && addedAtRaw.trim()
          ? (() => {
              const n = Number.parseInt(addedAtRaw.trim(), 10);
              return Number.isFinite(n) ? n : null;
            })()
          : null;

    const parentIndexRaw = item.parentIndex;
    const parentIndex =
      typeof parentIndexRaw === 'number'
        ? Number.isFinite(parentIndexRaw)
          ? parentIndexRaw
          : null
        : typeof parentIndexRaw === 'string' && parentIndexRaw.trim()
          ? (() => {
              const n = Number.parseInt(parentIndexRaw.trim(), 10);
              return Number.isFinite(n) ? n : null;
            })()
          : null;

    const indexRaw = item.index;
    const index =
      typeof indexRaw === 'number'
        ? Number.isFinite(indexRaw)
          ? indexRaw
          : null
        : typeof indexRaw === 'string' && indexRaw.trim()
          ? (() => {
              const n = Number.parseInt(indexRaw.trim(), 10);
              return Number.isFinite(n) ? n : null;
            })()
          : null;

    const tmdbIds = extractIdsFromGuids(item.Guid, 'tmdb');
    const tvdbIds = extractIdsFromGuids(item.Guid, 'tvdb');
    const genres: string[] = asUnknownArray(
      (item as Record<string, unknown>)['Genre'],
    )
      .map((genreNode) => {
        if (genreNode && typeof genreNode === 'object') {
          return toStringSafe(
            (genreNode as Record<string, unknown>)['tag'],
          ).trim();
        }
        return toStringSafe(genreNode).trim();
      })
      .filter(Boolean);
    const audioLanguages: string[] = [];
    const audioLanguageSet = new Set<string>();
    for (const m of asPlexMediaArray(item.Media)) {
      for (const p of asPlexPartArray(m['Part'])) {
        for (const s of asUnknownArray(p['Stream'])) {
          if (!s || typeof s !== 'object') continue;
          const stream = s as Record<string, unknown>;
          const streamType = toStringSafe(stream['streamType']).trim();
          if (streamType !== '2') continue;
          const language = toStringSafe(stream['language']).trim();
          if (!language) continue;
          const key = language.toLowerCase();
          if (audioLanguageSet.has(key)) continue;
          audioLanguageSet.add(key);
          audioLanguages.push(language);
        }
      }
    }

    const media = parsePlexMediaVersions(item.Media);

    const out: PlexMetadataDetails = {
      ratingKey: rk,
      title,
      type,
      year,
      addedAt,
      librarySectionId,
      librarySectionTitle,
      grandparentTitle,
      grandparentRatingKey,
      parentIndex,
      index,
      tmdbIds,
      tvdbIds,
      genres,
      audioLanguages,
      media,
    };

    return out;
  }

  async deletePartByKey(params: {
    baseUrl: string;
    token: string;
    partKey: string;
  }): Promise<void> {
    const { baseUrl, token, partKey } = params;
    const key = partKey.trim();
    if (!key) {
      throw new Error('partKey is required');
    }

    const attemptUrls = buildPartAttemptUrls(baseUrl, key);
    let lastErr: unknown = null;
    for (const u of attemptUrls) {
      try {
        await this.fetchNoContent(u, token, 'DELETE', 30000);
        return;
      } catch (err) {
        lastErr = err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  async deleteMediaVersion(params: {
    baseUrl: string;
    token: string;
    ratingKey: string;
    mediaId: string;
  }): Promise<void> {
    const { baseUrl, token, ratingKey, mediaId } = params;
    const rk = ratingKey.trim();
    const mid = mediaId.trim();
    if (!rk) throw new Error('ratingKey is required');
    if (!mid) throw new Error('mediaId is required');

    // Plex supports deleting a specific media version under a metadata item:
    // DELETE /library/metadata/<ratingKey>/media/<mediaId>
    const url = new URL(
      `library/metadata/${encodeURIComponent(rk)}/media/${encodeURIComponent(mid)}`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    await this.fetchNoContent(url, token, 'DELETE', 30000);
  }

  async deleteMetadataByRatingKey(params: {
    baseUrl: string;
    token: string;
    ratingKey: string;
  }): Promise<void> {
    const { baseUrl, token, ratingKey } = params;
    const rk = ratingKey.trim();
    if (!rk) throw new Error('ratingKey is required');
    const url = new URL(
      `library/metadata/${encodeURIComponent(rk)}`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    await this.fetchNoContent(url, token, 'DELETE', 30000);
  }

  async probePartPlayable(params: {
    baseUrl: string;
    token: string;
    partKey: string;
    cache?: Map<string, PlexPartPlayableProbeResult>;
  }): Promise<PlexPartPlayableProbeResult> {
    const { baseUrl, token, partKey, cache } = params;
    const key = partKey.trim();
    if (!key) {
      throw new Error('partKey is required');
    }

    const cached = cache?.get(key);
    if (cached) return cached;

    const attemptUrls = buildPartAttemptUrls(baseUrl, key);
    let probeFailureCount = 0;

    for (const url of attemptUrls) {
      const status = await this.fetchProbeStatus(url, token, 15000).catch(
        () => null,
      );
      if (status === 200 || status === 206) {
        const result = { playable: true, probeFailureCount };
        cache?.set(key, result);
        return result;
      }
      if (
        status === null ||
        status === 401 ||
        status === 403 ||
        status >= 500
      ) {
        probeFailureCount += 1;
      }
    }

    const result = { playable: false, probeFailureCount };
    cache?.set(key, result);
    return result;
  }

  async verifyPlayableMetadataByRatingKey(params: {
    baseUrl: string;
    token: string;
    ratingKey: string;
    partProbeCache?: Map<string, PlexPartPlayableProbeResult>;
  }): Promise<PlexPartPlayableProbeResult> {
    const { baseUrl, token, ratingKey, partProbeCache } = params;
    const details = await this.getMetadataDetails({
      baseUrl,
      token,
      ratingKey,
    });
    if (!details) {
      return { playable: false, probeFailureCount: 0 };
    }
    return await this.verifyPlayableMediaVersions({
      baseUrl,
      token,
      media: details.media,
      partProbeCache,
    });
  }

  async getVerifiedEpisodeAvailabilityForShowRatingKey(params: {
    baseUrl: string;
    token: string;
    showRatingKey: string;
    partProbeCache?: Map<string, PlexPartPlayableProbeResult>;
  }): Promise<PlexVerifiedEpisodeAvailability> {
    const { baseUrl, token, showRatingKey, partProbeCache } = params;
    const url = new URL(
      `library/metadata/${encodeURIComponent(showRatingKey)}/allLeaves`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 60000));

    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    const verifiedEpisodes = new Set<string>();
    const metadataEpisodes = new Set<string>();
    let probeFailureCount = 0;

    for (const item of items) {
      const season = parseFiniteNumber(item.parentIndex);
      const episode = parseFiniteNumber(item.index);
      if (!season || !episode) continue;

      const key = `${season}:${episode}`;
      metadataEpisodes.add(key);

      const verification = await this.verifyPlayableMediaVersions({
        baseUrl,
        token,
        media: parsePlexMediaVersions(item.Media),
        partProbeCache,
      });
      probeFailureCount += verification.probeFailureCount;
      if (verification.playable) {
        verifiedEpisodes.add(key);
      }
    }

    return { verifiedEpisodes, metadataEpisodes, probeFailureCount };
  }

  async findMovieRatingKeyByTitle(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    title: string;
  }): Promise<{ ratingKey: string; title: string } | null> {
    const { baseUrl, token, librarySectionKey, title } = params;
    const q = title.trim();
    if (!q) return null;

    // Ensure librarySectionKey is in the expected safe format (numeric ID) to
    // prevent path manipulation or SSRF-style issues when constructing URLs.
    // Plex library section IDs are numeric, so reject anything else.
    if (!/^[1-9]\d*$/.test(librarySectionKey.trim())) {
      this.logger.warn(
        `Ignoring invalid Plex librarySectionKey: ${librarySectionKey}`,
      );
      return null;
    }

    const url = new URL(
      `library/sections/${librarySectionKey}/search?type=1&query=${encodeURIComponent(q)}`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    const xml = asPlexXml(await this.fetchXml(url, token, 20000));
    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    if (!items.length) return null;

    // Prefer exact title match, fall back to first result.
    const exact = items.find(
      (m) =>
        typeof m.title === 'string' &&
        m.title.toLowerCase() === q.toLowerCase(),
    );
    const best = exact ?? items[0];
    const ratingKey = best.ratingKey ? String(best.ratingKey) : '';
    const bestTitle = typeof best.title === 'string' ? best.title : q;
    if (!ratingKey) return null;
    return { ratingKey, title: bestTitle };
  }

  async findShowRatingKeyByTitle(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    title: string;
  }): Promise<{ ratingKey: string; title: string } | null> {
    const { baseUrl, token, librarySectionKey, title } = params;
    const q = title.trim();
    if (!q) return null;

    const url = new URL(
      `library/sections/${librarySectionKey}/search?type=2&query=${encodeURIComponent(q)}`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    const xml = asPlexXml(await this.fetchXml(url, token, 20000));
    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    if (!items.length) return null;

    const exact = items.find(
      (m) =>
        typeof m.title === 'string' &&
        m.title.toLowerCase() === q.toLowerCase(),
    );
    const best = exact ?? items[0];
    const ratingKey = best.ratingKey ? String(best.ratingKey) : '';
    const bestTitle = typeof best.title === 'string' ? best.title : q;
    if (!ratingKey) return null;
    return { ratingKey, title: bestTitle };
  }

  async getSections(params: {
    baseUrl: string;
    token: string;
  }): Promise<PlexSection[]> {
    const { baseUrl, token } = params;
    const url = new URL(
      'library/sections',
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 20000));

    const container = xml.MediaContainer;
    const dirs = asArray(
      (container?.Directory ?? []) as PlexDirectory | PlexDirectory[],
    );

    return dirs
      .map((d) => ({
        key: toStringSafe(d.key).trim(),
        title: toStringSafe(d.title).trim(),
        type: typeof d.type === 'string' ? d.type.trim() : undefined,
      }))
      .filter((d) => d.key && d.title);
  }

  /**
   * Returns a map of section key -> { title, type, locations[] }, where
   * `locations` are the on-disk folder paths Plex scans for that library.
   * The `library/sections` list endpoint carries the `Location` children;
   * the per-section detail endpoint does not.
   */
  async getSectionLocations(params: {
    baseUrl: string;
    token: string;
  }): Promise<Map<string, PlexSectionWithLocations>> {
    const { baseUrl, token } = params;
    const url = new URL(
      'library/sections',
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 20000));

    const container = xml.MediaContainer;
    const dirs = asArray(
      (container?.Directory ?? []) as PlexDirectory | PlexDirectory[],
    );

    const out = new Map<string, PlexSectionWithLocations>();
    for (const d of dirs) {
      const key = toStringSafe(d.key).trim();
      const title = toStringSafe(d.title).trim();
      if (!key || !title) continue;
      const type = typeof d.type === 'string' ? d.type.trim() : null;
      const locations: string[] = [];
      const seen = new Set<string>();
      const locationNodes = asArray(
        d['Location'] as
          | Record<string, unknown>
          | Record<string, unknown>[]
          | undefined,
      );
      for (const loc of locationNodes) {
        const path =
          loc && typeof loc === 'object'
            ? toStringSafe(loc['path']).trim()
            : '';
        if (!path || seen.has(path)) continue;
        seen.add(path);
        locations.push(path);
      }
      out.set(key, { key, title, type, locations });
    }
    return out;
  }

  /**
   * Triggers a targeted Plex library scan. When `path` is provided Plex only
   * scans that folder; otherwise it refreshes the whole section.
   */
  async refreshLibraryPath(params: {
    baseUrl: string;
    token: string;
    sectionKey: string;
    path?: string;
  }): Promise<void> {
    const { baseUrl, token, sectionKey } = params;
    const key = sectionKey.trim();
    if (!/^[1-9]\d*$/.test(key)) {
      throw new BadGatewayException(
        `Plex refresh failed: invalid section key ${JSON.stringify(sectionKey)}`,
      );
    }
    const url = new URL(
      `library/sections/${key}/refresh`,
      normalizeBaseUrl(baseUrl),
    );
    const path = params.path?.trim();
    if (path) url.searchParams.set('path', path);
    await this.fetchXml(url.toString(), token, 20000);
  }

  async listLibraryGenres(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<string[]> {
    const { baseUrl, token, librarySectionKey } = params;
    const key = librarySectionKey.trim();
    if (!key) return [];
    const url = new URL(
      `library/sections/${encodeURIComponent(key)}/genre`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 20000));
    const container = xml.MediaContainer;
    const nodes = asUnknownArray(
      container?.Directory ?? container?.Genre ?? container?.Metadata ?? [],
    ).filter(
      (node): node is Record<string, unknown> =>
        Boolean(node) && typeof node === 'object',
    );
    const out: string[] = [];
    const seen = new Set<string>();
    for (const node of nodes) {
      const value = (
        toStringSafe(node['title']) ||
        toStringSafe(node['tag']) ||
        toStringSafe(node['key'])
      ).trim();
      if (!value) continue;
      const k = value.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(value);
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  async listLibraryAudioLanguages(params: {
    baseUrl: string;
    token: string;
    librarySectionKey?: string;
  }): Promise<string[]> {
    const { baseUrl, token } = params;
    const key = (params.librarySectionKey ?? '').trim();
    if (key) {
      return this.listSectionLanguages({
        baseUrl,
        token,
        librarySectionKey: key,
      });
    }
    const sections = await this.getSections({ baseUrl, token });
    const eligibleSections = sections.filter((section) => {
      const type = (section.type ?? '').toLowerCase();
      return type === 'movie' || type === 'show';
    });
    const out: string[] = [];
    const seen = new Set<string>();
    for (const section of eligibleSections) {
      const langs = await this.listSectionLanguages({
        baseUrl,
        token,
        librarySectionKey: section.key,
      }).catch(() => []);
      for (const lang of langs) {
        const normalized = lang.trim();
        if (!normalized) continue;
        const k = normalized.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(normalized);
      }
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  async findSectionKeyByTitle(params: {
    baseUrl: string;
    token: string;
    title: string;
  }): Promise<string> {
    const { baseUrl, token, title } = params;
    const sections = await this.getSections({ baseUrl, token });
    const found = sections.find(
      (s) => s.title.toLowerCase() === title.toLowerCase(),
    );
    if (!found) {
      throw new BadGatewayException(`Plex library section not found: ${title}`);
    }
    return found.key;
  }

  private async listSectionLanguages(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<string[]> {
    const { baseUrl, token, librarySectionKey } = params;
    const key = librarySectionKey.trim();
    if (!key) return [];
    const url = new URL(
      `library/sections/${encodeURIComponent(key)}/language`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(
      await this.fetchXml(url, token, 20000, { quietStatuses: [404] }),
    );
    const container = xml.MediaContainer;
    const nodes = asUnknownArray(
      container?.Directory ?? container?.Language ?? container?.Metadata ?? [],
    ).filter(
      (node): node is Record<string, unknown> =>
        Boolean(node) && typeof node === 'object',
    );
    const out: string[] = [];
    const seen = new Set<string>();
    for (const node of nodes) {
      const value = (
        toStringSafe(node['title']) ||
        toStringSafe(node['tag']) ||
        toStringSafe(node['language'])
      ).trim();
      if (!value) continue;
      const normalized = value.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(value);
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  async listMoviesWithTmdbIds(params: {
    baseUrl: string;
    token: string;
    movieLibraryName: string;
  }): Promise<
    Array<{
      ratingKey: string;
      title: string;
      tmdbId: number | null;
      addedAt: number | null;
      year: number | null;
    }>
  > {
    const { baseUrl, token, movieLibraryName } = params;
    const sectionKey = await this.findSectionKeyByTitle({
      baseUrl,
      token,
      title: movieLibraryName,
    });

    return await this.listMoviesWithTmdbIdsForSectionKey({
      baseUrl,
      token,
      librarySectionKey: sectionKey,
      sectionTitle: movieLibraryName,
    });
  }

  async listShowsWithTvdbIds(params: {
    baseUrl: string;
    token: string;
    tvLibraryName: string;
  }): Promise<
    Array<{
      ratingKey: string;
      title: string;
      tvdbId: number | null;
      tmdbId: number | null;
      addedAt: number | null;
      year: number | null;
    }>
  > {
    const { baseUrl, token, tvLibraryName } = params;
    const sectionKey = await this.findSectionKeyByTitle({
      baseUrl,
      token,
      title: tvLibraryName,
    });

    return await this.listShowsWithTvdbIdsForSectionKey({
      baseUrl,
      token,
      librarySectionKey: sectionKey,
      sectionTitle: tvLibraryName,
    });
  }

  async listMoviesWithTmdbIdsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    sectionTitle?: string;
    duplicateOnly?: boolean;
  }): Promise<
    Array<{
      ratingKey: string;
      title: string;
      tmdbId: number | null;
      addedAt: number | null;
      year: number | null;
    }>
  > {
    const { baseUrl, token, librarySectionKey, duplicateOnly = false } = params;

    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 1,
      includeGuids: true,
      duplicate: duplicateOnly,
      timeoutMs: 60000,
    });

    const out: Array<{
      ratingKey: string;
      title: string;
      tmdbId: number | null;
      addedAt: number | null;
      year: number | null;
    }> = [];

    for (const it of items) {
      const rk = it.ratingKey ? String(it.ratingKey).trim() : '';
      if (!rk) continue;
      const title = typeof it.title === 'string' ? it.title : rk;
      const tmdbId = it.Guid
        ? (extractIdsFromGuids(it.Guid, 'tmdb')[0] ?? null)
        : null;
      const addedAt =
        typeof it.addedAt === 'number'
          ? Number.isFinite(it.addedAt)
            ? it.addedAt
            : null
          : typeof it.addedAt === 'string' && it.addedAt.trim()
            ? (() => {
                const n = Number.parseInt(it.addedAt.trim(), 10);
                return Number.isFinite(n) ? n : null;
              })()
            : null;
      const year =
        typeof it.year === 'number'
          ? Number.isFinite(it.year)
            ? it.year
            : null
          : typeof it.year === 'string' && it.year.trim()
            ? (() => {
                const n = Number.parseInt(it.year.trim(), 10);
                return Number.isFinite(n) ? n : null;
              })()
            : null;

      out.push({ ratingKey: rk, title, tmdbId, addedAt, year });
    }

    return out;
  }

  async listWatchedMovieTmdbIdsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<number[]> {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 1,
      includeGuids: true,
      timeoutMs: 60000,
    });

    const watchedTmdbIds = new Set<number>();
    for (const item of items) {
      const viewCountRaw = item.viewCount;
      const viewCount =
        typeof viewCountRaw === 'number'
          ? viewCountRaw
          : typeof viewCountRaw === 'string' && viewCountRaw.trim()
            ? Number.parseInt(viewCountRaw.trim(), 10)
            : NaN;
      const lastViewedAtRaw = item.lastViewedAt;
      const lastViewedAt =
        typeof lastViewedAtRaw === 'number'
          ? lastViewedAtRaw
          : typeof lastViewedAtRaw === 'string' && lastViewedAtRaw.trim()
            ? Number.parseInt(lastViewedAtRaw.trim(), 10)
            : NaN;
      if (
        (!Number.isFinite(viewCount) || viewCount <= 0) &&
        (!Number.isFinite(lastViewedAt) || lastViewedAt <= 0)
      ) {
        continue;
      }

      const tmdbId = item.Guid
        ? (extractIdsFromGuids(item.Guid, 'tmdb')[0] ?? null)
        : null;
      if (!tmdbId) continue;
      watchedTmdbIds.add(tmdbId);
    }

    return Array.from(watchedTmdbIds);
  }

  async listWatchedShowTvdbIdsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<number[]> {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 2,
      includeGuids: true,
      timeoutMs: 60000,
    });

    const watchedTvdbIds = new Set<number>();
    for (const item of items) {
      const viewCountRaw = item.viewCount;
      const viewCount =
        typeof viewCountRaw === 'number'
          ? viewCountRaw
          : typeof viewCountRaw === 'string' && viewCountRaw.trim()
            ? Number.parseInt(viewCountRaw.trim(), 10)
            : NaN;
      const lastViewedAtRaw = item.lastViewedAt;
      const lastViewedAt =
        typeof lastViewedAtRaw === 'number'
          ? lastViewedAtRaw
          : typeof lastViewedAtRaw === 'string' && lastViewedAtRaw.trim()
            ? Number.parseInt(lastViewedAtRaw.trim(), 10)
            : NaN;
      if (
        (!Number.isFinite(viewCount) || viewCount <= 0) &&
        (!Number.isFinite(lastViewedAt) || lastViewedAt <= 0)
      ) {
        continue;
      }

      const tvdbId = item.Guid
        ? (extractIdsFromGuids(item.Guid, 'tvdb')[0] ?? null)
        : null;
      if (!tvdbId) continue;
      watchedTvdbIds.add(tvdbId);
    }

    return Array.from(watchedTvdbIds);
  }

  async listWatchedMovieDetailsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<Array<{ tmdbId: number; title: string; lastViewedAt?: number }>> {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 1,
      includeGuids: true,
      timeoutMs: 60000,
    });

    const results: Array<{
      tmdbId: number;
      title: string;
      lastViewedAt?: number;
    }> = [];
    const seenTmdbIds = new Set<number>();

    for (const item of items) {
      const viewCount = this.parseIntField(item.viewCount);
      const lastViewedAt = this.parseIntField(item.lastViewedAt);
      if (
        (!Number.isFinite(viewCount) || viewCount <= 0) &&
        (!Number.isFinite(lastViewedAt) || lastViewedAt <= 0)
      ) {
        continue;
      }

      const tmdbId = item.Guid
        ? (extractIdsFromGuids(item.Guid, 'tmdb')[0] ?? null)
        : null;
      if (!tmdbId || seenTmdbIds.has(tmdbId)) continue;
      seenTmdbIds.add(tmdbId);

      const title = typeof item.title === 'string' ? item.title : '';
      results.push({
        tmdbId,
        title,
        ...(Number.isFinite(lastViewedAt) && lastViewedAt > 0
          ? { lastViewedAt }
          : {}),
      });
    }

    return results;
  }

  async listWatchedShowDetailsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<
    Array<{
      tmdbId: number;
      tvdbId: number | null;
      title: string;
      lastViewedAt?: number;
    }>
  > {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 2,
      includeGuids: true,
      timeoutMs: 60000,
    });

    const results: Array<{
      tmdbId: number;
      tvdbId: number | null;
      title: string;
      lastViewedAt?: number;
    }> = [];
    const seenTmdbIds = new Set<number>();

    for (const item of items) {
      const viewCount = this.parseIntField(item.viewCount);
      const lastViewedAt = this.parseIntField(item.lastViewedAt);
      if (
        (!Number.isFinite(viewCount) || viewCount <= 0) &&
        (!Number.isFinite(lastViewedAt) || lastViewedAt <= 0)
      ) {
        continue;
      }

      const tmdbId = item.Guid
        ? (extractIdsFromGuids(item.Guid, 'tmdb')[0] ?? null)
        : null;
      if (!tmdbId || seenTmdbIds.has(tmdbId)) continue;
      seenTmdbIds.add(tmdbId);

      const tvdbId = item.Guid
        ? (extractIdsFromGuids(item.Guid, 'tvdb')[0] ?? null)
        : null;
      const title = typeof item.title === 'string' ? item.title : '';
      results.push({
        tmdbId,
        tvdbId,
        title,
        ...(Number.isFinite(lastViewedAt) && lastViewedAt > 0
          ? { lastViewedAt }
          : {}),
      });
    }

    return results;
  }

  private parseIntField(raw: unknown): number {
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'string' && raw.trim())
      return Number.parseInt(raw.trim(), 10);
    return NaN;
  }

  async listShowsWithTvdbIdsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    sectionTitle?: string;
  }): Promise<
    Array<{
      ratingKey: string;
      title: string;
      tvdbId: number | null;
      tmdbId: number | null;
      addedAt: number | null;
      year: number | null;
    }>
  > {
    const { baseUrl, token, librarySectionKey } = params;

    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 2,
      includeGuids: true,
      duplicate: false,
      timeoutMs: 60000,
    });

    const out: Array<{
      ratingKey: string;
      title: string;
      tvdbId: number | null;
      tmdbId: number | null;
      addedAt: number | null;
      year: number | null;
    }> = [];

    for (const it of items) {
      const rk = it.ratingKey ? String(it.ratingKey).trim() : '';
      if (!rk) continue;
      const title = typeof it.title === 'string' ? it.title : rk;
      const tvdbId = it.Guid
        ? (extractIdsFromGuids(it.Guid, 'tvdb')[0] ?? null)
        : null;
      const tmdbId = it.Guid
        ? (extractIdsFromGuids(it.Guid, 'tmdb')[0] ?? null)
        : null;
      const addedAt =
        typeof it.addedAt === 'number'
          ? Number.isFinite(it.addedAt)
            ? it.addedAt
            : null
          : typeof it.addedAt === 'string' && it.addedAt.trim()
            ? (() => {
                const n = Number.parseInt(it.addedAt.trim(), 10);
                return Number.isFinite(n) ? n : null;
              })()
            : null;
      const year =
        typeof it.year === 'number'
          ? Number.isFinite(it.year)
            ? it.year
            : null
          : typeof it.year === 'string' && it.year.trim()
            ? (() => {
                const n = Number.parseInt(it.year.trim(), 10);
                return Number.isFinite(n) ? n : null;
              })()
            : null;

      out.push({ ratingKey: rk, title, tvdbId, tmdbId, addedAt, year });
    }

    if (params.sectionTitle) {
      this.logger.debug(
        `Plex TV list built section=${params.sectionTitle} items=${out.length}`,
      );
    }

    return out;
  }

  async getMovieRatingKeySetForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    sectionTitle?: string;
  }): Promise<Set<string>> {
    const { baseUrl, token, librarySectionKey, sectionTitle } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 1,
      includeGuids: false,
      duplicate: false,
      timeoutMs: 60000,
    });

    const set = new Set<string>();
    for (const it of items) {
      const rk = it.ratingKey ? String(it.ratingKey).trim() : '';
      if (rk) set.add(rk);
    }

    this.logger.log(
      `Plex movie ratingKey set size=${set.size} section=${sectionTitle ?? librarySectionKey} items=${items.length}`,
    );

    return set;
  }

  async listDuplicateMovieRatingKeys(params: {
    baseUrl: string;
    token: string;
    movieLibraryName: string;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, movieLibraryName } = params;
    const sectionKey = await this.findSectionKeyByTitle({
      baseUrl,
      token,
      title: movieLibraryName,
    });
    return await this.listDuplicateMovieRatingKeysForSectionKey({
      baseUrl,
      token,
      librarySectionKey: sectionKey,
    });
  }

  async listDuplicateMovieRatingKeysForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 1,
      includeGuids: false,
      duplicate: true,
      timeoutMs: 60000,
    });
    return items
      .map((it) => ({
        ratingKey: it.ratingKey ? String(it.ratingKey).trim() : '',
        title: typeof it.title === 'string' ? it.title : '',
      }))
      .filter((it) => it.ratingKey && it.title);
  }

  async listTvShows(params: {
    baseUrl: string;
    token: string;
    tvLibraryName: string;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, tvLibraryName } = params;
    const sectionKey = await this.findSectionKeyByTitle({
      baseUrl,
      token,
      title: tvLibraryName,
    });
    return await this.listTvShowsForSectionKey({
      baseUrl,
      token,
      librarySectionKey: sectionKey,
    });
  }

  async listTvShowsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 2,
      includeGuids: false,
      duplicate: false,
      timeoutMs: 60000,
    });
    return items
      .map((it) => ({
        ratingKey: it.ratingKey ? String(it.ratingKey).trim() : '',
        title: typeof it.title === 'string' ? it.title : '',
      }))
      .filter((it) => it.ratingKey && it.title);
  }

  async listDuplicateEpisodeRatingKeys(params: {
    baseUrl: string;
    token: string;
    tvLibraryName: string;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, tvLibraryName } = params;
    const sectionKey = await this.findSectionKeyByTitle({
      baseUrl,
      token,
      title: tvLibraryName,
    });
    return await this.listDuplicateEpisodeRatingKeysForSectionKey({
      baseUrl,
      token,
      librarySectionKey: sectionKey,
    });
  }

  async listDuplicateEpisodeRatingKeysForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 4,
      includeGuids: false,
      duplicate: true,
      timeoutMs: 60000,
    });
    return items
      .map((it) => ({
        ratingKey: it.ratingKey ? String(it.ratingKey).trim() : '',
        title: typeof it.title === 'string' ? it.title : '',
      }))
      .filter((it) => it.ratingKey && it.title);
  }

  async listEpisodesForShow(params: {
    baseUrl: string;
    token: string;
    showRatingKey: string;
    duplicateOnly?: boolean;
  }): Promise<
    Array<{
      ratingKey: string;
      title: string;
      seasonNumber: number | null;
      episodeNumber: number | null;
    }>
  > {
    const { baseUrl, token, showRatingKey, duplicateOnly = false } = params;
    const rk = showRatingKey.trim();
    if (!rk) return [];
    const url = new URL(
      `library/metadata/${encodeURIComponent(rk)}/allLeaves`,
      normalizeBaseUrl(baseUrl),
    );
    if (duplicateOnly) url.searchParams.set('duplicate', '1');
    const xml = asPlexXml(await this.fetchXml(url.toString(), token, 60000));
    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);
    return items
      .map((it) => ({
        ratingKey: it.ratingKey ? String(it.ratingKey).trim() : '',
        title: typeof it.title === 'string' ? it.title : '',
        seasonNumber: (() => {
          const raw = it.parentIndex;
          if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
          if (typeof raw === 'string' && raw.trim()) {
            const n = Number.parseInt(raw.trim(), 10);
            return Number.isFinite(n) ? n : null;
          }
          return null;
        })(),
        episodeNumber: (() => {
          const raw = it.index;
          if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
          if (typeof raw === 'string' && raw.trim()) {
            const n = Number.parseInt(raw.trim(), 10);
            return Number.isFinite(n) ? n : null;
          }
          return null;
        })(),
      }))
      .filter((it) => it.ratingKey && it.title);
  }

  async getAddedAtTimestampsForSection(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<number[]> {
    const { baseUrl, token, librarySectionKey } = params;
    const url = new URL(
      `library/sections/${librarySectionKey}/all`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 60000));

    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    const out: number[] = [];
    for (const it of items) {
      const raw = it.addedAt;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        out.push(raw);
        continue;
      }
      if (typeof raw === 'string' && raw.trim()) {
        const n = Number.parseInt(raw.trim(), 10);
        if (Number.isFinite(n)) out.push(n);
      }
    }
    return out;
  }

  async getMovieTmdbIdSet(params: {
    baseUrl: string;
    token: string;
    movieLibraryName: string;
  }): Promise<Set<number>> {
    const { baseUrl, token, movieLibraryName } = params;
    const sectionKey = await this.findSectionKeyByTitle({
      baseUrl,
      token,
      title: movieLibraryName,
    });

    // Include GUIDs in the response (required to get TMDB IDs)
    const url = new URL(
      `library/sections/${sectionKey}/all`,
      normalizeBaseUrl(baseUrl),
    );
    url.searchParams.set('includeGuids', '1');
    const urlString = url.toString();
    const xml = asPlexXml(await this.fetchXml(urlString, token, 60000));

    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    const set = new Set<number>();
    let itemsWithGuids = 0;
    let itemsWithoutGuids = 0;
    let totalGuidsProcessed = 0;

    for (const item of items) {
      if (!item.Guid) {
        itemsWithoutGuids++;
        continue;
      }

      itemsWithGuids++;
      const ids = extractIdsFromGuids(item.Guid, 'tmdb');
      totalGuidsProcessed += ids.length;
      for (const id of ids) set.add(id);
    }

    this.logger.log(
      `Plex TMDB set size=${set.size} section=${movieLibraryName} items=${items.length} withGuids=${itemsWithGuids} withoutGuids=${itemsWithoutGuids} totalGuids=${totalGuidsProcessed}`,
    );

    // Log a sample of GUIDs for debugging
    if (items.length > 0 && items[0]?.Guid) {
      const sampleGuids = asUnknownArray(items[0].Guid).slice(0, 3);
      this.logger.debug(
        `Sample GUID structure: ${JSON.stringify(sampleGuids)}`,
      );
    }

    return set;
  }

  async getMovieTmdbIdSetForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    sectionTitle?: string;
  }): Promise<Set<number>> {
    const map = await this.getMovieTmdbRatingKeysMapForSectionKey(params);
    return new Set(map.keys());
  }

  async getMovieTmdbRatingKeysMapForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    sectionTitle?: string;
  }): Promise<Map<number, string[]>> {
    const { baseUrl, token, librarySectionKey, sectionTitle } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 1,
      includeGuids: true,
      duplicate: false,
      timeoutMs: 60000,
    });

    const map = new Map<number, string[]>();
    let itemsWithGuids = 0;
    let itemsWithoutGuids = 0;
    let totalGuidsProcessed = 0;

    for (const item of items) {
      const ratingKey = item.ratingKey ? String(item.ratingKey) : '';
      if (!ratingKey) continue;

      if (!item.Guid) {
        itemsWithoutGuids++;
        continue;
      }

      itemsWithGuids++;
      const ids = extractIdsFromGuids(item.Guid, 'tmdb');
      totalGuidsProcessed += ids.length;
      for (const id of ids) {
        const ratingKeys = map.get(id) ?? [];
        if (!ratingKeys.includes(ratingKey)) ratingKeys.push(ratingKey);
        map.set(id, ratingKeys);
      }
    }

    this.logger.log(
      `Plex TMDB map size=${map.size} section=${sectionTitle ?? librarySectionKey} items=${items.length} withGuids=${itemsWithGuids} withoutGuids=${itemsWithoutGuids} totalGuids=${totalGuidsProcessed}`,
    );

    if (items.length > 0 && items[0]?.Guid) {
      const sampleGuids = asUnknownArray(items[0].Guid).slice(0, 3);
      this.logger.debug(
        `Sample GUID structure: ${JSON.stringify(sampleGuids)}`,
      );
    }

    return map;
  }

  async getTvdbShowMap(params: {
    baseUrl: string;
    token: string;
    tvLibraryName: string;
  }): Promise<Map<number, string>> {
    const { baseUrl, token, tvLibraryName } = params;
    const sectionKey = await this.findSectionKeyByTitle({
      baseUrl,
      token,
      title: tvLibraryName,
    });

    // Include GUIDs in the response (required to get TVDB IDs)
    const url = new URL(
      `library/sections/${sectionKey}/all`,
      normalizeBaseUrl(baseUrl),
    );
    url.searchParams.set('includeGuids', '1');
    const urlString = url.toString();
    const xml = asPlexXml(await this.fetchXml(urlString, token, 60000));

    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    const map = new Map<number, string>();
    let itemsWithGuids = 0;
    let itemsWithoutGuids = 0;
    let totalGuidsProcessed = 0;
    let itemsWithTvdbIds = 0;
    let itemsWithoutTvdbIds = 0;

    for (const item of items) {
      const ratingKey = item.ratingKey ? String(item.ratingKey) : '';
      if (!ratingKey) continue;

      if (!item.Guid) {
        itemsWithoutGuids++;
        continue;
      }

      itemsWithGuids++;
      const ids = extractIdsFromGuids(item.Guid, 'tvdb');
      totalGuidsProcessed += ids.length;

      if (ids.length > 0) {
        itemsWithTvdbIds++;
        for (const id of ids) {
          if (!map.has(id)) map.set(id, ratingKey);
        }
      } else {
        itemsWithoutTvdbIds++;
      }
    }

    this.logger.log(
      `Plex TVDB map size=${map.size} section=${tvLibraryName} items=${items.length} withGuids=${itemsWithGuids} withoutGuids=${itemsWithoutGuids} withTvdbIds=${itemsWithTvdbIds} withoutTvdbIds=${itemsWithoutTvdbIds} totalGuids=${totalGuidsProcessed}`,
    );

    // Log a sample of GUIDs for debugging
    if (items.length > 0 && items[0]?.Guid) {
      const sampleGuids = asUnknownArray(items[0].Guid).slice(0, 3);
      this.logger.debug(
        `Sample GUID structure: ${JSON.stringify(sampleGuids)}`,
      );
    }

    return map;
  }

  async getTvdbShowMapForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    sectionTitle?: string;
  }): Promise<Map<number, string>> {
    const ratingKeysMap =
      await this.getTvdbShowRatingKeysMapForSectionKey(params);
    const map = new Map<number, string>();
    for (const [tvdbId, ratingKeys] of ratingKeysMap.entries()) {
      const ratingKey = ratingKeys[0];
      if (ratingKey) map.set(tvdbId, ratingKey);
    }
    return map;
  }

  async getTvdbShowRatingKeysMapForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    sectionTitle?: string;
  }): Promise<Map<number, string[]>> {
    const { baseUrl, token, librarySectionKey, sectionTitle } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 2,
      includeGuids: true,
      duplicate: false,
      timeoutMs: 60000,
    });

    const map = new Map<number, string[]>();
    let itemsWithGuids = 0;
    let itemsWithoutGuids = 0;
    let totalGuidsProcessed = 0;
    let itemsWithTvdbIds = 0;
    let itemsWithoutTvdbIds = 0;

    for (const item of items) {
      const ratingKey = item.ratingKey ? String(item.ratingKey) : '';
      if (!ratingKey) continue;

      if (!item.Guid) {
        itemsWithoutGuids++;
        continue;
      }

      itemsWithGuids++;
      const ids = extractIdsFromGuids(item.Guid, 'tvdb');
      totalGuidsProcessed += ids.length;

      if (ids.length > 0) {
        itemsWithTvdbIds++;
        for (const id of ids) {
          const ratingKeys = map.get(id) ?? [];
          if (!ratingKeys.includes(ratingKey)) ratingKeys.push(ratingKey);
          map.set(id, ratingKeys);
        }
      } else {
        itemsWithoutTvdbIds++;
      }
    }

    this.logger.log(
      `Plex TVDB map size=${map.size} section=${sectionTitle ?? librarySectionKey} items=${items.length} withGuids=${itemsWithGuids} withoutGuids=${itemsWithoutGuids} withTvdbIds=${itemsWithTvdbIds} withoutTvdbIds=${itemsWithoutTvdbIds} totalGuids=${totalGuidsProcessed}`,
    );

    if (items.length > 0 && items[0]?.Guid) {
      const sampleGuids = asUnknownArray(items[0].Guid).slice(0, 3);
      this.logger.debug(
        `Sample GUID structure: ${JSON.stringify(sampleGuids)}`,
      );
    }

    return map;
  }

  async getEpisodesSet(params: {
    baseUrl: string;
    token: string;
    showRatingKey: string;
  }): Promise<Set<string>> {
    const { baseUrl, token, showRatingKey } = params;
    const url = new URL(
      `library/metadata/${encodeURIComponent(showRatingKey)}/allLeaves`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 60000));

    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    const set = new Set<string>();
    for (const item of items) {
      const season = Number(item.parentIndex);
      const episode = Number(item.index);
      if (!Number.isFinite(season) || !Number.isFinite(episode)) continue;
      set.add(`${season}:${episode}`);
    }
    return set;
  }

  private async verifyPlayableMediaVersions(params: {
    baseUrl: string;
    token: string;
    media: PlexMediaVersion[];
    partProbeCache?: Map<string, PlexPartPlayableProbeResult>;
  }): Promise<PlexPartPlayableProbeResult> {
    const { baseUrl, token, media, partProbeCache } = params;
    let probeFailureCount = 0;
    const seenPartKeys = new Set<string>();

    for (const version of media) {
      for (const part of version.parts) {
        const partKey = part.key?.trim() ?? '';
        if (!part.file?.trim() || !partKey || seenPartKeys.has(partKey)) {
          continue;
        }
        seenPartKeys.add(partKey);

        const probe = await this.probePartPlayable({
          baseUrl,
          token,
          partKey,
          cache: partProbeCache,
        });
        probeFailureCount += probe.probeFailureCount;
        if (probe.playable) {
          return { playable: true, probeFailureCount };
        }
      }
    }

    return { playable: false, probeFailureCount };
  }

  async findCollectionRatingKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    collectionName: string;
  }): Promise<string | null> {
    const { baseUrl, token, librarySectionKey, collectionName } = params;
    const target = normalizeCollectionTitle(collectionName);
    if (!target) return null;
    const url = new URL(
      `library/sections/${encodeURIComponent(
        librarySectionKey,
      )}/search?type=18&query=${encodeURIComponent(collectionName)}`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    const xml = asPlexXml(await this.fetchXml(url, token, 20000));
    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);

    for (const item of items) {
      const title = typeof item.title === 'string' ? item.title : '';
      if (!normalizeCollectionTitle(title)) continue;
      if (normalizeCollectionTitle(title) !== target) continue;
      const ratingKey = item.ratingKey ? String(item.ratingKey) : '';
      if (ratingKey) return ratingKey;
    }

    try {
      const fallbackItems = await this.listCollectionsForSectionKey({
        baseUrl,
        token,
        librarySectionKey,
        take: 400,
      });
      for (const item of fallbackItems) {
        if (!normalizeCollectionTitle(item.title)) continue;
        if (normalizeCollectionTitle(item.title) !== target) continue;
        if (item.ratingKey) return item.ratingKey;
      }
    } catch {
      // ignore fallback errors
    }

    return null;
  }

  async listCollectionsForSectionKey(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    take?: number;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, librarySectionKey } = params;
    const take = Number.isFinite(params.take ?? NaN)
      ? Math.max(1, Math.trunc(params.take as number))
      : 200;

    const fetchCollections = async (path: string) => {
      const pageSize = Math.max(1, Math.min(500, take));
      const out = new Map<string, { ratingKey: string; title: string }>();
      let start = 0;

      while (start < take) {
        const requestSize = Math.max(1, Math.min(pageSize, take - start));
        const url = new URL(path, normalizeBaseUrl(baseUrl));
        url.searchParams.set('X-Plex-Container-Start', String(start));
        url.searchParams.set('X-Plex-Container-Size', String(requestSize));

        const xml = asPlexXml(
          await this.fetchXml(url.toString(), token, 20000),
        );
        const container = xml.MediaContainer;
        const items = asPlexMetadataArray(container)
          .map((m) => ({
            ratingKey: m.ratingKey ? String(m.ratingKey) : '',
            title: typeof m.title === 'string' ? m.title : '',
          }))
          .filter((x) => x.ratingKey && x.title);

        for (const item of items) {
          if (!out.has(item.ratingKey)) {
            out.set(item.ratingKey, item);
          }
        }

        if (items.length < requestSize) break;

        const totalSizeRaw = container
          ? toStringSafe(container['totalSize']).trim()
          : '';
        const totalSize = totalSizeRaw
          ? Number.parseInt(totalSizeRaw, 10)
          : NaN;
        start += items.length;
        if (Number.isFinite(totalSize) && start >= totalSize) break;
      }

      return Array.from(out.values()).slice(0, take);
    };

    const primary = await fetchCollections(
      `library/sections/${encodeURIComponent(librarySectionKey)}/collections`,
    );
    if (primary.length > 0) return primary;

    return await fetchCollections(
      `library/sections/${encodeURIComponent(librarySectionKey)}/all?type=18`,
    );
  }

  async getCollectionItems(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
  }): Promise<Array<{ ratingKey: string; title: string }>> {
    const { baseUrl, token, collectionRatingKey } = params;
    const url = new URL(
      `library/metadata/${encodeURIComponent(collectionRatingKey)}/children`,
      normalizeBaseUrl(baseUrl),
    ).toString();
    const xml = asPlexXml(await this.fetchXml(url, token, 60000));

    const container = xml.MediaContainer;
    const items = asPlexMetadataArray(container);
    return items
      .map((m) => ({
        ratingKey: m.ratingKey ? String(m.ratingKey) : '',
        title: typeof m.title === 'string' ? m.title : '',
      }))
      .filter((x) => x.ratingKey && x.title);
  }

  async setCollectionSort(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
    sort: 'release' | 'alpha' | 'custom';
  }) {
    const { baseUrl, token, collectionRatingKey, sort } = params;
    const sortMap: Record<'release' | 'alpha' | 'custom', number> = {
      release: 0,
      alpha: 1,
      custom: 2,
    };
    const sortValue = sortMap[sort];

    // PlexAPI uses: /library/metadata/<collectionRatingKey>/prefs?collectionSort=<0|1|2>
    const url = new URL(
      `library/metadata/${encodeURIComponent(collectionRatingKey)}/prefs`,
      normalizeBaseUrl(baseUrl),
    );
    url.searchParams.set('collectionSort', String(sortValue));
    await this.fetchNoContent(url.toString(), token, 'PUT', 20000);
  }

  async setCollectionMode(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
    mode: PlexCollectionMode;
  }): Promise<void> {
    const { baseUrl, token, collectionRatingKey, mode } = params;

    // PlexAPI uses: /library/metadata/<collectionRatingKey>/prefs?collectionMode=<-1|0|1|2>
    const url = new URL(
      `library/metadata/${encodeURIComponent(collectionRatingKey)}/prefs`,
      normalizeBaseUrl(baseUrl),
    );
    url.searchParams.set('collectionMode', String(mode));
    await this.fetchNoContent(url.toString(), token, 'PUT', 20000);
  }

  async renameCollection(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    collectionRatingKey: string;
    collectionName: string;
  }): Promise<void> {
    const {
      baseUrl,
      token,
      librarySectionKey,
      collectionRatingKey,
      collectionName,
    } = params;
    const nextName = collectionName.trim();
    if (!nextName) return;

    const sectionUrl = new URL(
      `library/sections/${encodeURIComponent(librarySectionKey)}/all`,
      normalizeBaseUrl(baseUrl),
    );
    sectionUrl.searchParams.set('type', '18');
    sectionUrl.searchParams.set('id', collectionRatingKey);
    sectionUrl.searchParams.set('title.value', nextName);
    sectionUrl.searchParams.set('title.locked', '1');

    try {
      await this.fetchNoContent(sectionUrl.toString(), token, 'PUT', 20000);
      return;
    } catch {
      // Fallback: some servers accept metadata-level title update.
      const metadataUrl = new URL(
        `library/metadata/${encodeURIComponent(collectionRatingKey)}`,
        normalizeBaseUrl(baseUrl),
      );
      metadataUrl.searchParams.set('title.value', nextName);
      metadataUrl.searchParams.set('title.locked', '1');
      await this.fetchNoContent(metadataUrl.toString(), token, 'PUT', 20000);
    }
  }

  async moveCollectionItem(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
    itemRatingKey: string;
    after?: string | null;
  }) {
    const { baseUrl, token, collectionRatingKey, itemRatingKey, after } =
      params;
    // Prefer /library/collections/... first (this works on many Plex servers and avoids noisy 404 fallbacks).
    const collectionsPath = after
      ? `library/collections/${encodeURIComponent(collectionRatingKey)}/items/${encodeURIComponent(
          itemRatingKey,
        )}/move?after=${encodeURIComponent(after)}`
      : `library/collections/${encodeURIComponent(collectionRatingKey)}/items/${encodeURIComponent(
          itemRatingKey,
        )}/move`;
    const collectionsUrl = new URL(
      collectionsPath,
      normalizeBaseUrl(baseUrl),
    ).toString();

    try {
      await this.fetchNoContent(collectionsUrl, token, 'PUT', 20000);
      return;
    } catch {
      // Fallback: some servers accept /library/metadata/... paths
      const metaPath = after
        ? `library/metadata/${encodeURIComponent(collectionRatingKey)}/items/${encodeURIComponent(
            itemRatingKey,
          )}/move?after=${encodeURIComponent(after)}`
        : `library/metadata/${encodeURIComponent(collectionRatingKey)}/items/${encodeURIComponent(
            itemRatingKey,
          )}/move`;
      const metaUrl = new URL(metaPath, normalizeBaseUrl(baseUrl)).toString();
      await this.fetchNoContent(metaUrl, token, 'PUT', 20000);
    }
  }

  async deleteCollection(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
  }) {
    const { baseUrl, token, collectionRatingKey } = params;
    const metaUrl = new URL(
      `library/metadata/${encodeURIComponent(collectionRatingKey)}`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    try {
      await this.fetchNoContent(metaUrl, token, 'DELETE', 30000);
      return;
    } catch {
      // Fallback: some servers accept /library/collections/... paths
      const collectionsUrl = new URL(
        `library/collections/${encodeURIComponent(collectionRatingKey)}`,
        normalizeBaseUrl(baseUrl),
      ).toString();
      await this.fetchNoContent(collectionsUrl, token, 'DELETE', 30000);
    }
  }

  async createCollection(params: {
    baseUrl: string;
    token: string;
    machineIdentifier: string;
    librarySectionKey: string;
    collectionName: string;
    type: 1 | 2; // 1=movie, 2=show
    initialItemRatingKey?: string | null;
  }): Promise<string | null> {
    const {
      baseUrl,
      token,
      machineIdentifier,
      librarySectionKey,
      collectionName,
      type,
      initialItemRatingKey,
    } = params;

    const q = new URLSearchParams();
    q.set('type', String(type));
    q.set('title', collectionName);
    q.set('smart', '0');
    q.set('sectionId', librarySectionKey);

    if (initialItemRatingKey) {
      const uri = this.buildMetadataUri(
        machineIdentifier,
        initialItemRatingKey,
      );
      q.set('uri', uri);
    }

    const url = new URL(
      `library/collections?${q.toString()}`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    const safeUrl = sanitizeUrlForLogs(url);
    const startedAt = Date.now();

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/xml',
          'X-Plex-Token': token,
        },
        signal: controller.signal,
      });
      const text = await res.text().catch(() => '');
      const ms = Date.now() - startedAt;

      if (!res.ok) {
        this.logger.warn(
          `Plex HTTP POST ${safeUrl} -> ${res.status} (${ms}ms) ${truncateForLog(text, LOG_BODY_MAX_LENGTH)}`.trim(),
        );
        throw new BadGatewayException(
          `Plex request failed: POST -> HTTP ${res.status}`.trim(),
        );
      }

      if (this.logHttp) {
        this.logger.debug(
          `Plex HTTP POST ${safeUrl} -> ${res.status} (${ms}ms)`,
        );
      }
      const location = res.headers.get('location');
      if (location) {
        const match = location.match(/metadata\/(\d+)/i);
        if (match?.[1]) return match[1];
      }
      if (!text) return null;

      try {
        const xml = asPlexXml(parser.parse(text) as unknown);
        const container = xml.MediaContainer;
        const items = asPlexMetadataArray(container);
        const first = items[0];
        const ratingKey = first?.ratingKey
          ? String(first.ratingKey).trim()
          : '';
        return ratingKey || null;
      } catch {
        return null;
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  async addItemToCollection(params: {
    baseUrl: string;
    token: string;
    machineIdentifier: string;
    collectionRatingKey: string;
    itemRatingKey: string;
  }) {
    const {
      baseUrl,
      token,
      machineIdentifier,
      collectionRatingKey,
      itemRatingKey,
    } = params;
    const uri = this.buildMetadataUri(machineIdentifier, itemRatingKey);

    // Prefer /library/collections/... first (this works on many Plex servers and avoids noisy 404 fallbacks).
    const collectionsUrl = new URL(
      `library/collections/${encodeURIComponent(collectionRatingKey)}/items`,
      normalizeBaseUrl(baseUrl),
    );
    collectionsUrl.searchParams.set('uri', uri);

    try {
      await this.fetchNoContent(collectionsUrl.toString(), token, 'PUT', 30000);
      return;
    } catch {
      // Fallback: some servers accept /library/metadata/... paths
      const metaUrl = new URL(
        `library/metadata/${encodeURIComponent(collectionRatingKey)}/items`,
        normalizeBaseUrl(baseUrl),
      );
      metaUrl.searchParams.set('uri', uri);
      await this.fetchNoContent(metaUrl.toString(), token, 'PUT', 30000);
    }
  }

  async removeItemFromCollection(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
    itemRatingKey: string;
  }) {
    const { baseUrl, token, collectionRatingKey, itemRatingKey } = params;
    const metaUrl = new URL(
      `library/metadata/${encodeURIComponent(collectionRatingKey)}/items/${encodeURIComponent(
        itemRatingKey,
      )}`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    // Best-effort: Plex endpoints vary by server version.
    try {
      await this.fetchNoContent(metaUrl, token, 'DELETE', 30000);
    } catch {
      // Some servers accept PUT with ?remove=1 (metadata path)
      try {
        const fallback = `${metaUrl}?remove=1`;
        await this.fetchNoContent(fallback, token, 'PUT', 30000);
        return;
      } catch {
        // Fallback: try /library/collections/... paths
        const collectionsUrl = new URL(
          `library/collections/${encodeURIComponent(collectionRatingKey)}/items/${encodeURIComponent(
            itemRatingKey,
          )}`,
          normalizeBaseUrl(baseUrl),
        ).toString();
        try {
          await this.fetchNoContent(collectionsUrl, token, 'DELETE', 30000);
        } catch {
          const fallback = `${collectionsUrl}?remove=1`;
          await this.fetchNoContent(fallback, token, 'PUT', 30000);
        }
      }
    }
  }

  async uploadCollectionPoster(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
    filepath: string;
  }): Promise<void> {
    const { baseUrl, token, collectionRatingKey, filepath } = params;
    const { readFile } = await import('node:fs/promises');
    const fileData = await readFile(filepath);

    const url = new URL(
      `library/metadata/${encodeURIComponent(collectionRatingKey)}/posters`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    const safeUrl = sanitizeUrlForLogs(url);
    const startedAt = Date.now();

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'X-Plex-Token': token,
        },
        body: fileData,
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const ms = Date.now() - startedAt;
        this.logger.warn(
          `Plex HTTP POST ${safeUrl} -> ${res.status} (${ms}ms) ${truncateForLog(body, LOG_BODY_MAX_LENGTH)}`.trim(),
        );
        throw new BadGatewayException(
          `Plex upload poster failed: HTTP ${res.status}`.trim(),
        );
      }

      const ms = Date.now() - startedAt;
      if (this.logHttp) {
        this.logger.debug(
          `Plex HTTP POST ${safeUrl} -> ${res.status} (${ms}ms)`,
        );
      }
    } catch (err) {
      if (err instanceof BadGatewayException) throw err;
      const ms = Date.now() - startedAt;
      this.logger.warn(
        `Plex HTTP POST ${safeUrl} -> FAILED (${ms}ms): ${(err as Error)?.message ?? String(err)}`.trim(),
      );
      throw new BadGatewayException(
        `Plex upload poster failed: ${(err as Error)?.message ?? String(err)}`,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  async uploadCollectionArt(params: {
    baseUrl: string;
    token: string;
    collectionRatingKey: string;
    filepath: string;
  }): Promise<void> {
    const { baseUrl, token, collectionRatingKey, filepath } = params;
    const { readFile } = await import('node:fs/promises');
    const fileData = await readFile(filepath);

    const url = new URL(
      `library/metadata/${encodeURIComponent(collectionRatingKey)}/arts`,
      normalizeBaseUrl(baseUrl),
    ).toString();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    const safeUrl = sanitizeUrlForLogs(url);
    const startedAt = Date.now();

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'X-Plex-Token': token,
        },
        body: fileData,
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const ms = Date.now() - startedAt;
        this.logger.warn(
          `Plex HTTP POST ${safeUrl} -> ${res.status} (${ms}ms) ${truncateForLog(body, LOG_BODY_MAX_LENGTH)}`.trim(),
        );
        throw new BadGatewayException(
          `Plex upload art failed: HTTP ${res.status}`.trim(),
        );
      }

      const ms = Date.now() - startedAt;
      if (this.logHttp) {
        this.logger.debug(
          `Plex HTTP POST ${safeUrl} -> ${res.status} (${ms}ms)`,
        );
      }
    } catch (err) {
      if (err instanceof BadGatewayException) throw err;
      const ms = Date.now() - startedAt;
      this.logger.warn(
        `Plex HTTP POST ${safeUrl} -> FAILED (${ms}ms): ${(err as Error)?.message ?? String(err)}`.trim(),
      );
      throw new BadGatewayException(
        `Plex upload art failed: ${(err as Error)?.message ?? String(err)}`,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  async setCollectionHubVisibility(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    collectionRatingKey: string;
    promotedToRecommended: number;
    promotedToOwnHome: number;
    promotedToSharedHome?: number;
  }): Promise<void> {
    const {
      baseUrl,
      token,
      librarySectionKey,
      collectionRatingKey,
      promotedToRecommended,
      promotedToOwnHome,
      promotedToSharedHome = 0,
    } = params;

    const url = new URL(
      `hubs/sections/${encodeURIComponent(librarySectionKey)}/manage`,
      normalizeBaseUrl(baseUrl),
    );
    url.searchParams.set('metadataItemId', collectionRatingKey);
    url.searchParams.set(
      'promotedToRecommended',
      String(promotedToRecommended),
    );
    url.searchParams.set('promotedToOwnHome', String(promotedToOwnHome));
    url.searchParams.set('promotedToSharedHome', String(promotedToSharedHome));

    await this.fetchNoContent(url.toString(), token, 'POST', 20000);
  }

  async getCollectionHubIdentifier(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    collectionRatingKey: string;
  }): Promise<string | null> {
    const { baseUrl, token, librarySectionKey, collectionRatingKey } = params;
    const url = new URL(
      `hubs/sections/${encodeURIComponent(librarySectionKey)}/manage`,
      normalizeBaseUrl(baseUrl),
    );
    url.searchParams.set('metadataItemId', collectionRatingKey);

    const xml = asPlexXml(await this.fetchXml(url.toString(), token, 20000));
    const container = xml.MediaContainer;
    if (!container) return null;

    // Hub endpoint returns items directly (not under Metadata/Video/Directory)
    // Check for common item keys
    const items = asUnknownArray(
      container.Hub ?? container.Directory ?? container.Metadata ?? [],
    );

    if (items.length === 0) return null;
    const first = items[0];
    if (!first || typeof first !== 'object') return null;

    // Plex XML attributes are stored directly on the object (XMLParser with attributeNamePrefix: '')
    const identifier = (first as Record<string, unknown>)['identifier'];
    return typeof identifier === 'string' ? identifier : null;
  }

  async moveHubRow(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    identifier: string;
    after?: string | null;
  }): Promise<void> {
    const { baseUrl, token, librarySectionKey, identifier, after } = params;
    const url = new URL(
      `hubs/sections/${encodeURIComponent(librarySectionKey)}/manage/${encodeURIComponent(identifier)}/move`,
      normalizeBaseUrl(baseUrl),
    );
    if (after) {
      url.searchParams.set('after', after);
    }

    await this.fetchNoContent(url.toString(), token, 'PUT', 20000);
  }

  private buildMetadataUri(machineIdentifier: string, ratingKey: string) {
    // Match Python plexapi format: server://{machineIdentifier}/com.plexapp.plugins.library/library/metadata/{ratingKey}
    return `server://${machineIdentifier}/com.plexapp.plugins.library/library/metadata/${ratingKey}`;
  }

  private async fetchNoContent(
    url: string,
    token: string,
    method: 'POST' | 'PUT' | 'DELETE',
    timeoutMs: number,
  ) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const safeUrl = sanitizeUrlForLogs(url);
    const startedAt = Date.now();

    try {
      const res = await fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          'X-Plex-Token': token,
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const ms = Date.now() - startedAt;
        this.logger.warn(
          `Plex HTTP ${method} ${safeUrl} -> ${res.status} (${ms}ms) ${truncateForLog(body, LOG_BODY_MAX_LENGTH)}`.trim(),
        );
        throw new BadGatewayException(
          `Plex request failed: ${method} -> HTTP ${res.status}`.trim(),
        );
      }

      const ms = Date.now() - startedAt;
      if (this.logHttp) {
        this.logger.debug(
          `Plex HTTP ${method} ${safeUrl} -> ${res.status} (${ms}ms)`,
        );
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchProbeStatus(
    url: string,
    token: string,
    timeoutMs: number,
  ): Promise<number> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const safeUrl = sanitizeUrlForLogs(url);
    const startedAt = Date.now();

    try {
      const res = await fetchWithTransientRetry(() =>
        fetch(url, {
          method: 'GET',
          headers: {
            Accept: '*/*',
            Range: 'bytes=0-0',
            'X-Plex-Token': token,
          },
          signal: controller.signal,
        }),
      );

      const ms = Date.now() - startedAt;
      if (this.logHttp) {
        this.logger.debug(
          `Plex HTTP GET ${safeUrl} (probe) -> ${res.status} (${ms}ms)`,
        );
      }
      return res.status;
    } catch (err) {
      const ms = Date.now() - startedAt;
      this.logger.warn(
        `Plex HTTP GET ${safeUrl} (probe) -> FAILED (${ms}ms): ${(err as Error)?.message ?? String(err)}`.trim(),
      );
      throw new BadGatewayException(
        `Plex probe failed: ${(err as Error)?.message ?? String(err)}`,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Flat listing of a section's top-level items with the watch/size fields the
   * cutting room engine needs. Movies (type=1) include per-part file sizes; shows
   * (type=2) include leaf counts (sizes for shows come from Sonarr).
   */
  async listSectionItemsForCuttingRoom(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    mediaType: 'movie' | 'show';
  }): Promise<PlexCuttingRoomItem[]> {
    const { baseUrl, token, librarySectionKey, mediaType } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: mediaType === 'movie' ? 1 : 2,
      includeGuids: true,
      timeoutMs: 120000,
    });

    const out: PlexCuttingRoomItem[] = [];
    for (const item of items) {
      const ratingKey = toStringSafe(item.ratingKey).trim();
      if (!ratingKey) continue;
      const media = parsePlexMediaVersions(item.Media);
      let totalSizeBytes = 0;
      let fileCount = 0;
      let firstFilePath: string | null = null;
      for (const version of media) {
        for (const part of version.parts) {
          if (typeof part.size === 'number' && part.size > 0) {
            totalSizeBytes += part.size;
          }
          fileCount += 1;
          if (!firstFilePath && part.file) firstFilePath = part.file;
        }
      }
      const tmdbIds = extractIdsFromGuids(item.Guid, 'tmdb');
      const tvdbIds = extractIdsFromGuids(item.Guid, 'tvdb');
      out.push({
        ratingKey,
        librarySectionKey,
        mediaType,
        title: toStringSafe(item.title).trim() || null,
        year: parseFiniteNumber(item.year),
        addedAt: parseFiniteNumber(item.addedAt),
        viewCount: parseFiniteNumber(item.viewCount) ?? 0,
        lastViewedAt: parseFiniteNumber(item.lastViewedAt),
        viewOffset: parseFiniteNumber(item['viewOffset']),
        durationMs: parseFiniteNumber(item['duration']),
        rating: parsePlexFloat(item['rating']),
        audienceRating: parsePlexFloat(item['audienceRating']),
        userRating: parsePlexFloat(item['userRating']),
        leafCount: parseFiniteNumber(item['leafCount']),
        viewedLeafCount: parseFiniteNumber(item['viewedLeafCount']),
        tmdbId: tmdbIds.length > 0 ? tmdbIds[0] : null,
        tvdbId: tvdbIds.length > 0 ? tvdbIds[0] : null,
        totalSizeBytes,
        fileCount,
        firstFilePath,
      });
    }
    return out;
  }

  /**
   * Movies that Plex reports with more than one version (Media entry) in a
   * section — the raw material for duplicate cleanup.
   */
  async listDuplicateMovies(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
  }): Promise<PlexDuplicateGroup[]> {
    const { baseUrl, token, librarySectionKey } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 1,
      includeGuids: true,
      duplicate: true,
      timeoutMs: 120000,
    });

    const out: PlexDuplicateGroup[] = [];
    for (const item of items) {
      const ratingKey = toStringSafe(item.ratingKey).trim();
      if (!ratingKey) continue;
      const media = parsePlexMediaVersions(item.Media);
      if (media.length <= 1) continue;
      const versions = media.map((version) => {
        const parts = version.parts;
        const size = parts.reduce(
          (sum, part) =>
            sum +
            (typeof part.size === 'number' && part.size > 0 ? part.size : 0),
          0,
        );
        return {
          mediaId: version.id,
          videoResolution: version.videoResolution,
          sizeBytes: size,
          file: parts[0]?.file ?? null,
        };
      });
      const totalBytes = versions.reduce((sum, v) => sum + v.sizeBytes, 0);
      const largest = versions.reduce(
        (max, v) => Math.max(max, v.sizeBytes),
        0,
      );
      out.push({
        ratingKey,
        librarySectionKey,
        title: toStringSafe(item.title).trim() || null,
        year: parseFiniteNumber(item.year),
        versions,
        totalBytes,
        wasteBytes: Math.max(0, totalBytes - largest),
      });
    }
    return out;
  }

  /**
   * Episodes in a show section whose file(s) exceed a size threshold — inputs
   * for the Cutting Room's oversized-file replacement.
   */
  async listLargeEpisodes(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    thresholdBytes: number;
  }): Promise<PlexLargeEpisode[]> {
    const { baseUrl, token, librarySectionKey, thresholdBytes } = params;
    const items = await this.listSectionItems({
      baseUrl,
      token,
      librarySectionKey,
      type: 4,
      timeoutMs: 180000,
    });

    const out: PlexLargeEpisode[] = [];
    for (const item of items) {
      const ratingKey = toStringSafe(item.ratingKey).trim();
      if (!ratingKey) continue;
      const media = parsePlexMediaVersions(item.Media);
      // An episode can carry several versions; the replaceable file is the
      // largest single version, so size it alone rather than summing them.
      let sizeBytes = 0;
      let file: string | null = null;
      for (const version of media) {
        let versionBytes = 0;
        let versionFile: string | null = null;
        for (const part of version.parts) {
          if (typeof part.size === 'number' && part.size > 0) {
            versionBytes += part.size;
          }
          if (!versionFile && part.file) versionFile = part.file;
        }
        if (versionBytes > sizeBytes) {
          sizeBytes = versionBytes;
          file = versionFile;
        }
      }
      if (sizeBytes < thresholdBytes || !file) continue;
      out.push({
        ratingKey,
        librarySectionKey,
        title: toStringSafe(item.title).trim() || null,
        showTitle: toStringSafe(item['grandparentTitle']).trim() || null,
        seasonNumber: parseFiniteNumber(item.parentIndex),
        episodeNumber: parseFiniteNumber(item.index),
        sizeBytes,
        file,
      });
    }
    return out;
  }

  /**
   * Server-lifetime watch history across ALL accounts
   * (`/status/sessions/history/all`, paginated). Used by the Cutting Room to know
   * whether anyone ever played an item, even without Tautulli.
   */
  async getWatchHistory(params: {
    baseUrl: string;
    token: string;
  }): Promise<PlexHistoryEntry[]> {
    const { baseUrl, token } = params;
    const pageSize = 5000;
    const maxPages = 40; // hard stop at 200k entries
    const out: PlexHistoryEntry[] = [];

    for (let page = 0; page < maxPages; page += 1) {
      const url = new URL(
        'status/sessions/history/all',
        normalizeBaseUrl(baseUrl),
      );
      url.searchParams.set('X-Plex-Container-Start', String(page * pageSize));
      url.searchParams.set('X-Plex-Container-Size', String(pageSize));

      const xml = asPlexXml(await this.fetchXml(url.toString(), token, 60000));
      const container = xml.MediaContainer;
      const rows = asPlexMetadataArray(container);
      for (const row of rows) {
        const ratingKey = toStringSafe(row.ratingKey).trim();
        const viewedAt = parseFiniteNumber(row['viewedAt']);
        if (!ratingKey && !row['grandparentKey']) continue;
        const grandparentKeyRaw = toStringSafe(row['grandparentKey']).trim();
        const grandparentRatingKey = grandparentKeyRaw
          ? (grandparentKeyRaw.split('/').pop() ?? null)
          : null;
        out.push({
          ratingKey: ratingKey || null,
          grandparentRatingKey,
          type: toStringSafe(row.type).trim() || null,
          accountId: parseFiniteNumber(row['accountID']),
          viewedAt,
        });
      }

      const total = parseFiniteNumber(container?.['totalSize']);
      const fetched = (page + 1) * pageSize;
      if (rows.length === 0 || (total !== null && fetched >= total)) break;
    }

    return out;
  }

  /**
   * On Deck (continue watching) across the server. Items here are actively
   * mid-watch, so the Cutting Room must never touch them (or their shows).
   */
  async getOnDeck(params: {
    baseUrl: string;
    token: string;
  }): Promise<PlexOnDeckEntry[]> {
    const { baseUrl, token } = params;
    const url = new URL('library/onDeck', normalizeBaseUrl(baseUrl));

    const xml = asPlexXml(await this.fetchXml(url.toString(), token, 30000));
    const rows = asPlexMetadataArray(xml.MediaContainer);
    const out: PlexOnDeckEntry[] = [];
    for (const row of rows) {
      const ratingKey = toStringSafe(row.ratingKey).trim();
      if (!ratingKey) continue;
      const grandparentKeyRaw = toStringSafe(
        row['grandparentRatingKey'],
      ).trim();
      out.push({
        ratingKey,
        grandparentRatingKey: grandparentKeyRaw || null,
        type: toStringSafe(row.type).trim() || null,
      });
    }
    return out;
  }

  private async fetchXml(
    url: string,
    token: string,
    timeoutMs: number,
    options?: { quietStatuses?: number[] },
  ): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const safeUrl = sanitizeUrlForLogs(url);
    const startedAt = Date.now();

    try {
      const res = await fetchWithTransientRetry(() =>
        fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/xml',
            'X-Plex-Token': token,
          },
          signal: controller.signal,
        }),
      );

      const text = await res.text().catch(() => '');
      const ms = Date.now() - startedAt;

      if (!res.ok) {
        // Some section/agent types don't support every endpoint (e.g. not all
        // sections expose /language) and callers already treat that as a
        // best-effort miss, so skip the noisy WARN for statuses they opted
        // to tolerate.
        if (!options?.quietStatuses?.includes(res.status)) {
          this.logger.warn(
            `Plex HTTP GET ${safeUrl} -> ${res.status} (${ms}ms) ${truncateForLog(text, LOG_BODY_MAX_LENGTH)}`.trim(),
          );
        }
        throw new BadGatewayException(
          `Plex request failed: HTTP ${res.status}`.trim(),
        );
      }

      if (this.logHttp) {
        this.logger.debug(
          `Plex HTTP GET ${safeUrl} -> ${res.status} (${ms}ms)`,
        );
      }
      const parsed: unknown = parser.parse(text) as unknown;
      return parsed;
    } catch (err) {
      if (err instanceof BadGatewayException) throw err;
      const ms = Date.now() - startedAt;
      this.logger.warn(
        `Plex HTTP GET ${safeUrl} -> FAILED (${ms}ms): ${(err as Error)?.message ?? String(err)}`.trim(),
      );
      throw new BadGatewayException(
        `Plex request failed: ${(err as Error)?.message ?? String(err)}`,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private async listSectionItems(params: {
    baseUrl: string;
    token: string;
    librarySectionKey: string;
    type?: number;
    includeGuids?: boolean;
    duplicate?: boolean;
    timeoutMs: number;
  }): Promise<PlexMetadata[]> {
    const {
      baseUrl,
      token,
      librarySectionKey,
      type,
      includeGuids,
      duplicate,
      timeoutMs,
    } = params;

    const url = new URL(
      `library/sections/${encodeURIComponent(librarySectionKey)}/all`,
      normalizeBaseUrl(baseUrl),
    );
    if (typeof type === 'number' && Number.isFinite(type)) {
      url.searchParams.set('type', String(Math.trunc(type)));
    }
    if (includeGuids) {
      url.searchParams.set('includeGuids', '1');
    }
    if (duplicate) {
      url.searchParams.set('duplicate', '1');
    }

    const xml = asPlexXml(
      await this.fetchXml(url.toString(), token, timeoutMs),
    );
    const container = xml.MediaContainer;
    return asPlexMetadataArray(container);
  }
}
