import { Injectable, Logger } from '@nestjs/common';
import type { PlexUser } from '@prisma/client';
import { PrismaService } from '../db/prisma.service';
import { decodePlexTextEntities } from '../lib/title-normalize';
import { SettingsService } from '../settings/settings.service';
import { PlexService } from './plex.service';

type PlexAccountIdentity = {
  plexAccountId?: number | null;
  plexAccountTitle?: string | null;
};

type PlexUserRow = PlexUser;

const DEFAULT_ADMIN_ID = 'plex-admin';

function coerceAccountId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value))
    return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const n = Number.parseInt(value.trim(), 10);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

// Older versions stored names exactly as Plex's XML encoded them (`&#1605;`).
function normalizeAccountTitle(value: unknown): string | null {
  return normalizeTitle(decodePlexTextEntities(normalizeTitle(value) ?? ''));
}

function titleQuality(value: string | null): number {
  if (!value) return 0;
  const title = value.trim();
  if (!title) return 0;

  const lower = title.toLowerCase();
  if (lower === 'unknown') return 0;
  if (lower.includes('plex server')) return 0.25;
  if (/\bserver\b/.test(lower)) return 0.5;

  if (title.includes(' ')) return 4;
  if (title.includes('@')) return 1;
  if (/[A-Z]/.test(title)) return 3;
  if (/^[a-z0-9._-]+$/.test(title)) return 2;
  return 2.5;
}

function pickPreferredTitle(
  existing: string | null,
  incoming: string | null,
): string | null {
  if (!incoming) return existing;
  if (!existing) return incoming;

  const incomingScore = titleQuality(incoming);
  const existingScore = titleQuality(existing);
  if (incomingScore > existingScore) return incoming;
  return existing;
}

@Injectable()
export class PlexUsersService {
  private readonly logger = new Logger(PlexUsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly plexService: PlexService,
  ) {}

  async resolvePlexUser(params: {
    plexAccountId?: number | null;
    plexAccountTitle?: string | null;
    userId?: string | null;
  }): Promise<PlexUserRow> {
    const { plexAccountId, plexAccountTitle, userId } = params;
    const hasIdentity = Boolean(plexAccountId) || Boolean(plexAccountTitle);
    if (hasIdentity) {
      const resolved = await this.getOrCreateByPlexAccount({
        plexAccountId,
        plexAccountTitle,
      });
      if (resolved) return resolved;
    }

    const admin = await this.ensureAdminPlexUser({ userId });
    return admin;
  }

  async getAdminPlexUser(): Promise<PlexUserRow> {
    const admin = await this.prisma.plexUser.findFirst({
      where: { isAdmin: true },
      orderBy: { createdAt: 'asc' },
    });
    if (admin) return admin;
    return await this.createAdminPlaceholder();
  }

  async getPlexUserById(id: string): Promise<PlexUserRow | null> {
    const plexUserId = id.trim();
    if (!plexUserId) return null;
    return await this.prisma.plexUser.findUnique({
      where: { id: plexUserId },
    });
  }

  async getOrCreateByPlexAccount(
    params: PlexAccountIdentity,
  ): Promise<PlexUserRow | null> {
    const accountId = coerceAccountId(params.plexAccountId);
    const title = normalizeAccountTitle(params.plexAccountTitle);
    if (!accountId && !title) return null;

    const byAccount = accountId
      ? await this.prisma.plexUser.findUnique({
          where: { plexAccountId: accountId },
        })
      : null;

    const byTitle = title
      ? ((await this.prisma.plexUser.findFirst({
          where: { plexAccountTitle: title },
        })) ?? (await this.findByEncodedTitle({ title, accountId })))
      : null;

    if (byAccount && byTitle && byAccount.id !== byTitle.id) {
      await this.mergePlexUserData({ fromId: byTitle.id, toId: byAccount.id });
    }

    const target = byAccount ?? byTitle;
    if (target) {
      const preferredTitle = pickPreferredTitle(
        normalizeAccountTitle(target.plexAccountTitle),
        title,
      );
      return await this.prisma.plexUser.update({
        where: { id: target.id },
        data: {
          plexAccountId: accountId ?? target.plexAccountId,
          plexAccountTitle: preferredTitle ?? target.plexAccountTitle,
          lastSeenAt: new Date(),
        },
      });
    }

    return await this.prisma.plexUser.create({
      data: {
        plexAccountId: accountId ?? null,
        plexAccountTitle: title ?? 'Unknown',
        isAdmin: false,
        lastSeenAt: new Date(),
      },
    });
  }

  async ensureAdminPlexUser(params: { userId?: string | null }) {
    const adminUserId = params.userId ?? (await this.getFirstAdminUserId());
    const identity = await this.getAdminIdentity(adminUserId);

    const accountId = coerceAccountId(identity?.plexAccountId);
    const title = normalizeTitle(identity?.plexAccountTitle);

    let admin = await this.prisma.plexUser.findFirst({
      where: { isAdmin: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!admin) {
      if (accountId) {
        const existing = await this.prisma.plexUser.findUnique({
          where: { plexAccountId: accountId },
        });
        if (existing) {
          admin = await this.prisma.plexUser.update({
            where: { id: existing.id },
            data: {
              plexAccountTitle: title ?? existing.plexAccountTitle,
              isAdmin: true,
              lastSeenAt: new Date(),
            },
          });
        }
      }
    }

    if (!admin) {
      admin = await this.createAdminPlaceholder();
    }

    if (accountId) {
      const duplicate = await this.prisma.plexUser.findUnique({
        where: { plexAccountId: accountId },
      });
      if (duplicate && duplicate.id !== admin.id) {
        await this.mergePlexUserData({ fromId: duplicate.id, toId: admin.id });
      }
    }

    await this.prisma.plexUser.updateMany({
      where: { id: { not: admin.id }, isAdmin: true },
      data: { isAdmin: false },
    });

    return await this.prisma.plexUser.update({
      where: { id: admin.id },
      data: {
        plexAccountId: accountId ?? admin.plexAccountId,
        plexAccountTitle: title ?? admin.plexAccountTitle,
        isAdmin: true,
        lastSeenAt: new Date(),
      },
    });
  }

  async backfillAdminOnMissing(): Promise<void> {
    const admin = await this.getAdminPlexUser();
    const adminId = admin.id;

    await this.prisma.$executeRaw`
      UPDATE "ImmaculateTasteMovieLibrary" SET "plexUserId" = ${adminId} WHERE "plexUserId" IS NULL
    `;
    await this.prisma.$executeRaw`
      UPDATE "ImmaculateTasteShowLibrary" SET "plexUserId" = ${adminId} WHERE "plexUserId" IS NULL
    `;
    await this.prisma.$executeRaw`
      UPDATE "WatchedMovieRecommendationLibrary" SET "plexUserId" = ${adminId} WHERE "plexUserId" IS NULL
    `;
    await this.prisma.$executeRaw`
      UPDATE "WatchedShowRecommendationLibrary" SET "plexUserId" = ${adminId} WHERE "plexUserId" IS NULL
    `;
  }

  private async findByEncodedTitle(params: {
    title: string;
    accountId: number | null;
  }): Promise<PlexUserRow | null> {
    const { title, accountId } = params;
    const encoded = await this.prisma.plexUser.findMany({
      where: {
        plexAccountTitle: { contains: '&' },
        // A row that already has an account id belongs to that account only.
        ...(accountId ? { plexAccountId: null } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
    return (
      encoded.find(
        (user) => normalizeAccountTitle(user.plexAccountTitle) === title,
      ) ?? null
    );
  }

  private async createAdminPlaceholder(): Promise<PlexUserRow> {
    try {
      return await this.prisma.plexUser.create({
        data: {
          id: DEFAULT_ADMIN_ID,
          plexAccountTitle: 'Admin',
          isAdmin: true,
          lastSeenAt: new Date(),
        },
      });
    } catch {
      const existing = await this.prisma.plexUser.findFirst({
        where: { id: DEFAULT_ADMIN_ID },
      });
      if (existing) return existing;
      return await this.prisma.plexUser.create({
        data: {
          plexAccountTitle: 'Admin',
          isAdmin: true,
          lastSeenAt: new Date(),
        },
      });
    }
  }

  private async getFirstAdminUserId(): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  private async getAdminIdentity(
    userId: string | null,
  ): Promise<PlexAccountIdentity | null> {
    if (!userId) return null;

    const { secrets } = await this.settingsService
      .getInternalSettings(userId)
      .catch(() => ({ secrets: {} as Record<string, unknown> }));

    const tokenRaw = secrets['plex'];
    const token =
      typeof tokenRaw === 'object' && tokenRaw
        ? normalizeTitle((tokenRaw as Record<string, unknown>)['token'])
        : normalizeTitle(secrets['plex.token']);
    if (!token) return null;

    try {
      const who = await this.plexService.whoami(token);
      return {
        plexAccountId: coerceAccountId(who.id),
        plexAccountTitle:
          normalizeTitle(who.title) ?? normalizeTitle(who.username),
      };
    } catch (err) {
      this.logger.warn(
        `Plex whoami failed while ensuring admin user: ${(err as Error)?.message ?? String(err)}`,
      );
      return null;
    }
  }

  private async mergePlexUserData(params: { fromId: string; toId: string }) {
    const { fromId, toId } = params;
    if (fromId === toId) return;

    await this.prisma.$transaction(async (tx) => {
      // Delete source duplicates first so reassignment cannot violate composite IDs.
      await tx.$executeRaw`
        DELETE FROM "ImmaculateTasteMovieLibrary"
        WHERE "plexUserId" = ${fromId}
          AND EXISTS (
            SELECT 1
            FROM "ImmaculateTasteMovieLibrary" AS target
            WHERE target."plexUserId" = ${toId}
              AND target."librarySectionKey" = "ImmaculateTasteMovieLibrary"."librarySectionKey"
              AND target."tmdbId" = "ImmaculateTasteMovieLibrary"."tmdbId"
          )
      `;
      await tx.$executeRaw`
        DELETE FROM "ImmaculateTasteShowLibrary"
        WHERE "plexUserId" = ${fromId}
          AND EXISTS (
            SELECT 1
            FROM "ImmaculateTasteShowLibrary" AS target
            WHERE target."plexUserId" = ${toId}
              AND target."librarySectionKey" = "ImmaculateTasteShowLibrary"."librarySectionKey"
              AND target."tvdbId" = "ImmaculateTasteShowLibrary"."tvdbId"
          )
      `;
      await tx.$executeRaw`
        DELETE FROM "WatchedMovieRecommendationLibrary"
        WHERE "plexUserId" = ${fromId}
          AND EXISTS (
            SELECT 1
            FROM "WatchedMovieRecommendationLibrary" AS target
            WHERE target."plexUserId" = ${toId}
              AND target."collectionName" = "WatchedMovieRecommendationLibrary"."collectionName"
              AND target."librarySectionKey" = "WatchedMovieRecommendationLibrary"."librarySectionKey"
              AND target."tmdbId" = "WatchedMovieRecommendationLibrary"."tmdbId"
          )
      `;
      await tx.$executeRaw`
        DELETE FROM "WatchedShowRecommendationLibrary"
        WHERE "plexUserId" = ${fromId}
          AND EXISTS (
            SELECT 1
            FROM "WatchedShowRecommendationLibrary" AS target
            WHERE target."plexUserId" = ${toId}
              AND target."collectionName" = "WatchedShowRecommendationLibrary"."collectionName"
              AND target."librarySectionKey" = "WatchedShowRecommendationLibrary"."librarySectionKey"
              AND target."tvdbId" = "WatchedShowRecommendationLibrary"."tvdbId"
          )
      `;

      await tx.immaculateTasteMovieLibrary.updateMany({
        where: { plexUserId: fromId },
        data: { plexUserId: toId },
      });
      await tx.immaculateTasteShowLibrary.updateMany({
        where: { plexUserId: fromId },
        data: { plexUserId: toId },
      });
      await tx.watchedMovieRecommendationLibrary.updateMany({
        where: { plexUserId: fromId },
        data: { plexUserId: toId },
      });
      await tx.watchedShowRecommendationLibrary.updateMany({
        where: { plexUserId: fromId },
        data: { plexUserId: toId },
      });

      await tx.plexUser.delete({ where: { id: fromId } });
    });
  }
}
