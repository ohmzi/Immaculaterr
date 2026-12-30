import { Injectable } from '@nestjs/common';
import { truncateErrorMessage } from '../log.utils';
import {
  readCollectionViewMode,
  toPlexCollectionMode,
  type CollectionViewMode,
} from '../plex/plex-collection-view.utils';
import { resolveCuratedCollectionPinVisibility } from '../plex/plex-collections.utils';
import { resolvePlexLibrarySelection } from '../plex/plex-library-selection.utils';
import {
  PlexManagedCollectionsService,
  type ManagedPlexCollection,
} from '../plex/plex-managed-collections.service';
import {
  applyPinPolicy,
  defaultPinFlags,
  isDefaultPinPolicy,
  readPinPolicy,
  type PinPolicy,
} from '../plex/plex-pinning.utils';
import { PlexServerService } from '../plex/plex-server.service';
import { SettingsService } from '../settings/settings.service';
import { issue, metricRow, type JobReportV1 } from './job-report-v1';
import type { JobContext, JobRunResult, JsonObject } from './jobs.types';

export type CollectionSettingsScope = 'libraryView' | 'pinning';

type ScopeResult = {
  id: CollectionSettingsScope;
  title: string;
  taskTitle: string;
  settingLabel: string;
  settingValue: string;
  updated: number;
  failed: number;
};

const VIEW_MODE_LABELS: Record<CollectionViewMode, string> = {
  default: 'Default (Plex library setting)',
  hideCollection: 'Hide collection, show items',
  hideItems: 'Hide items, show collection',
  showBoth: 'Show both',
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function pickString(obj: Record<string, unknown>, path: string): string {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (!isPlainObject(cur)) return '';
    cur = cur[part];
  }
  return typeof cur === 'string' ? cur.trim() : '';
}

function readScopes(input: JsonObject | undefined): CollectionSettingsScope[] {
  const raw = input?.['scope'];
  if (!Array.isArray(raw)) return ['libraryView'];
  return (['libraryView', 'pinning'] as const).filter((scope) =>
    raw.includes(scope),
  );
}

function describePinPolicy(policy: PinPolicy): string {
  if (isDefaultPinPolicy(policy)) return 'Everyone';
  const excluded = policy.excludedPlexUserIds.length;
  return [
    policy.sharedHomeRows ? '' : 'shared users off',
    excluded > 0 ? `${excluded} user(s) excluded` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

function resolvePinFlags(collection: ManagedPlexCollection, policy: PinPolicy) {
  const pinTarget = collection.ownerIsAdmin ? 'admin' : 'friends';
  const profile = resolveCuratedCollectionPinVisibility({
    collectionName: collection.title,
    mediaType: collection.mediaType,
    pinTarget,
  });
  return applyPinPolicy({
    flags: defaultPinFlags(profile ?? 'default', pinTarget),
    policy,
    plexUserId: collection.plexUserId,
    pinTarget,
  });
}

/**
 * Applies saved collection settings to the collections that already exist.
 * Only changes preferences; it never creates, deletes or refills a collection.
 */
@Injectable()
export class ApplyCollectionSettingsJob {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly plexServer: PlexServerService,
    private readonly managedCollections: PlexManagedCollectionsService,
  ) {}

  async run(ctx: JobContext): Promise<JobRunResult> {
    const { settings, secrets } =
      await this.settingsService.getInternalSettings(ctx.userId);
    const rawBaseUrl =
      pickString(settings, 'plex.baseUrl') || pickString(settings, 'plex.url');
    const token =
      pickString(secrets, 'plex.token') || pickString(secrets, 'plexToken');
    if (!rawBaseUrl) throw new Error('Plex baseUrl is not set');
    if (!token) throw new Error('Plex token is not set');
    const baseUrl = /^https?:\/\//i.test(rawBaseUrl)
      ? rawBaseUrl
      : `http://${rawBaseUrl}`;

    const viewMode = readCollectionViewMode(settings);
    const mode = toPlexCollectionMode(viewMode);
    const pinPolicy = readPinPolicy(settings);
    const scopes = readScopes(ctx.input);

    const sections = await this.plexServer.getSections({ baseUrl, token });
    const selection = resolvePlexLibrarySelection({ settings, sections });
    const selectedKeys = new Set(selection.selectedSectionKeys);
    const collections = await this.managedCollections.list({
      baseUrl,
      token,
      sectionKeys: selection.eligibleLibraries
        .filter((library) => selectedKeys.has(library.key))
        .map(({ key, type }) => ({ key, type })),
    });

    const results: ScopeResult[] = [];
    if (scopes.includes('libraryView')) {
      results.push({
        id: 'libraryView',
        title: 'Collection library view',
        taskTitle: 'Set how collections appear in the library',
        settingLabel: 'Library view',
        settingValue: VIEW_MODE_LABELS[viewMode],
        ...(await this.applyToEach({
          ctx,
          collections,
          failureMessage:
            'applyCollectionSettings: failed to set library view mode (continuing)',
          apply: (collection) =>
            this.plexServer.setCollectionMode({
              baseUrl,
              token,
              collectionRatingKey: collection.ratingKey,
              mode,
            }),
        })),
      });
    }
    if (scopes.includes('pinning')) {
      results.push({
        id: 'pinning',
        title: 'Pinned rows',
        taskTitle: 'Set which collections are pinned',
        settingLabel: 'Pinned rows',
        settingValue: describePinPolicy(pinPolicy),
        ...(await this.applyToEach({
          ctx,
          collections,
          failureMessage:
            'applyCollectionSettings: failed to set pinned rows (continuing)',
          apply: (collection) =>
            this.plexServer.setCollectionHubVisibility({
              baseUrl,
              token,
              librarySectionKey: collection.librarySectionKey,
              collectionRatingKey: collection.ratingKey,
              ...resolvePinFlags(collection, pinPolicy),
            }),
        })),
      });
    }

    const verb = ctx.dryRun ? 'Would update' : 'Updated';
    const countChanged = (result: ScopeResult) =>
      ctx.dryRun ? collections.length : result.updated;
    const allFailed = (result: ScopeResult) =>
      result.failed > 0 && result.updated === 0;
    const countsByScope = Object.fromEntries(
      results.map(({ id, updated, failed }) => [id, { updated, failed }]),
    );
    const report: JobReportV1 = {
      template: 'jobReportV1',
      version: 1,
      jobId: ctx.jobId,
      dryRun: ctx.dryRun,
      trigger: ctx.trigger,
      headline: results
        .map(
          (result) =>
            `${verb} ${countChanged(result)} collection(s) to: ${result.settingValue}`,
        )
        .join('. '),
      sections: results.map((result) => ({
        id: result.id,
        title: result.title,
        rows: [
          metricRow({
            label: verb,
            end: countChanged(result),
            unit: 'collections',
          }),
          metricRow({
            label: 'Failed',
            end: result.failed,
            unit: 'collections',
          }),
        ],
      })),
      tasks: results.map((result) => ({
        id: result.id,
        title: result.taskTitle,
        status: allFailed(result) ? 'failed' : 'success',
        facts: [
          { label: result.settingLabel, value: result.settingValue },
          { label: verb, value: `${countChanged(result)} collection(s)` },
          { label: 'Failed', value: `${result.failed} collection(s)` },
        ],
      })),
      issues: results
        .filter((result) => result.failed > 0)
        .map((result) =>
          issue(
            allFailed(result) ? 'error' : 'warn',
            `${result.title}: ${result.failed} collection(s) could not be updated. See the logs for details.`,
          ),
        ),
      raw: { libraryViewMode: viewMode, ...countsByScope },
    };
    return { summary: report as unknown as JsonObject };
  }

  private async applyToEach(params: {
    ctx: JobContext;
    collections: ManagedPlexCollection[];
    failureMessage: string;
    apply: (collection: ManagedPlexCollection) => Promise<void>;
  }): Promise<{ updated: number; failed: number }> {
    const { ctx, collections, failureMessage, apply } = params;
    let updated = 0;
    let failed = 0;
    if (ctx.dryRun) return { updated, failed };
    for (const collection of collections) {
      try {
        await apply(collection);
        updated += 1;
      } catch (err) {
        failed += 1;
        await ctx.warn(failureMessage, {
          collectionName: collection.title,
          ratingKey: collection.ratingKey,
          error: truncateErrorMessage(err),
        });
      }
    }
    return { updated, failed };
  }
}
