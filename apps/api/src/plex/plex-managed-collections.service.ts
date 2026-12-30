import { Injectable } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';
import {
  FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_HUB_ORDER,
  FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_HUB_ORDER,
  IMPORT_COLLECTION_BASE_NAMES,
  buildImmaculateCollectionName,
  buildUserCollectionName,
  normalizeCollectionTitle,
} from './plex-collections.utils';
import { PlexServerService } from './plex-server.service';

const COLLECTION_LOOKUP_TAKE = 5_000;

type ManagedMediaType = 'movie' | 'tv';

type ProfileBaseNames = {
  movieCollectionBaseName: string | null;
  showCollectionBaseName: string | null;
};

export type ManagedPlexCollection = {
  ratingKey: string;
  title: string;
  librarySectionKey: string;
  mediaType: ManagedMediaType;
  plexUserId: string;
  ownerIsAdmin: boolean;
};

type CollectionOwner = { id: string; isAdmin: boolean };

function pickProfileBaseName(
  names: ProfileBaseNames,
  mediaType: ManagedMediaType,
): string {
  const raw =
    mediaType === 'movie'
      ? names.movieCollectionBaseName
      : names.showCollectionBaseName;
  return raw?.trim() ?? '';
}

/** Finds the Plex collections Immaculaterr created, by the names it gives them. */
@Injectable()
export class PlexManagedCollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plexServer: PlexServerService,
  ) {}

  async list(params: {
    baseUrl: string;
    token: string;
    sectionKeys: Array<{ key: string; type: 'movie' | 'show' }>;
  }): Promise<ManagedPlexCollection[]> {
    const { baseUrl, token, sectionKeys } = params;
    const ownerByTitle = await this.buildOwnerByTitle();

    const managed: ManagedPlexCollection[] = [];
    for (const section of sectionKeys) {
      const mediaType = section.type === 'show' ? 'tv' : 'movie';
      const collections = await this.plexServer.listCollectionsForSectionKey({
        baseUrl,
        token,
        librarySectionKey: section.key,
        take: COLLECTION_LOOKUP_TAKE,
      });
      for (const collection of collections) {
        const owner = ownerByTitle[mediaType].get(
          normalizeCollectionTitle(collection.title),
        );
        if (!owner) continue;
        managed.push({
          ratingKey: collection.ratingKey,
          title: collection.title,
          librarySectionKey: section.key,
          mediaType,
          plexUserId: owner.id,
          ownerIsAdmin: owner.isAdmin,
        });
      }
    }
    return managed;
  }

  private async buildOwnerByTitle(): Promise<
    Record<ManagedMediaType, Map<string, CollectionOwner>>
  > {
    const distinctCollectionNames = {
      distinct: ['collectionName' as const],
      select: { collectionName: true },
    };
    const profileBaseNames = {
      movieCollectionBaseName: true,
      showCollectionBaseName: true,
    };
    const [
      users,
      profiles,
      movieRows,
      movieLibraryRows,
      showRows,
      showLibraryRows,
    ] = await Promise.all([
      this.prisma.plexUser.findMany({
        select: { id: true, plexAccountTitle: true, isAdmin: true },
        orderBy: [{ isAdmin: 'desc' }, { createdAt: 'asc' }],
      }),
      this.prisma.immaculateTasteProfile.findMany({
        select: {
          ...profileBaseNames,
          userOverrides: { select: { ...profileBaseNames, plexUserId: true } },
        },
      }),
      this.prisma.watchedMovieRecommendation.findMany(distinctCollectionNames),
      this.prisma.watchedMovieRecommendationLibrary.findMany(
        distinctCollectionNames,
      ),
      this.prisma.watchedShowRecommendation.findMany(distinctCollectionNames),
      this.prisma.watchedShowRecommendationLibrary.findMany(
        distinctCollectionNames,
      ),
    ]);
    const adminId = users.find((user) => user.isAdmin)?.id ?? '';

    const build = (
      mediaType: ManagedMediaType,
      knownBaseNames: readonly string[],
    ): Map<string, CollectionOwner> => {
      const ownerByTitle = new Map<string, CollectionOwner>();
      const addOwner = (title: string, { id, isAdmin }: CollectionOwner) => {
        const key = normalizeCollectionTitle(title);
        if (key && !ownerByTitle.has(key)) {
          ownerByTitle.set(key, { id, isAdmin });
        }
      };

      const baseNames = new Set(
        knownBaseNames.map((name) => name.trim()).filter(Boolean),
      );
      // Custom names are used without a user suffix, so ownership comes from the profile.
      const addProfileName = (names: ProfileBaseNames, plexUserId: string) => {
        const baseName = pickProfileBaseName(names, mediaType);
        if (!baseName) return;
        baseNames.add(baseName);
        const owner = users.find((user) => user.id === plexUserId);
        if (!owner) return;
        addOwner(
          buildImmaculateCollectionName(baseName, owner.plexAccountTitle),
          owner,
        );
      };
      for (const profile of profiles) {
        addProfileName(profile, adminId);
        for (const override of profile.userOverrides) {
          addProfileName(override, override.plexUserId);
        }
      }

      for (const user of users) {
        // Without a name the title would be a bare base name anyone could have used.
        if (!user.plexAccountTitle.trim()) continue;
        for (const baseName of baseNames) {
          addOwner(
            buildUserCollectionName(baseName, user.plexAccountTitle),
            user,
          );
        }
      }
      return ownerByTitle;
    };

    return {
      movie: build('movie', [
        ...FRESH_OUT_OF_THE_OVEN_MOVIE_COLLECTION_HUB_ORDER,
        ...IMPORT_COLLECTION_BASE_NAMES,
        ...[...movieRows, ...movieLibraryRows].map((row) => row.collectionName),
      ]),
      tv: build('tv', [
        ...FRESH_OUT_OF_THE_OVEN_SHOW_COLLECTION_HUB_ORDER,
        ...IMPORT_COLLECTION_BASE_NAMES,
        ...[...showRows, ...showLibraryRows].map((row) => row.collectionName),
      ]),
    };
  }
}
