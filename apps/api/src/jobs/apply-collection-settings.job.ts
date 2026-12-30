import { Injectable } from '@nestjs/common';
import { truncateErrorMessage } from '../log.utils';
import {
  readCollectionViewMode,
  toPlexCollectionMode,
  type CollectionViewMode,
} from '../plex/plex-collection-view.utils';
import { resolvePlexLibrarySelection } from '../plex/plex-library-selection.utils';
import { PlexManagedCollectionsService } from '../plex/plex-managed-collections.service';
import { PlexServerService } from '../plex/plex-server.service';
import { SettingsService } from '../settings/settings.service';
import { issue, metricRow, type JobReportV1 } from './job-report-v1';
import type { JobContext, JobRunResult, JsonObject } from './jobs.types';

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

    let updated = 0;
    let failed = 0;
    if (!ctx.dryRun) {
      for (const collection of collections) {
        try {
          await this.plexServer.setCollectionMode({
            baseUrl,
            token,
            collectionRatingKey: collection.ratingKey,
            mode,
          });
          updated += 1;
        } catch (err) {
          failed += 1;
          await ctx.warn(
            'applyCollectionSettings: failed to set library view mode (continuing)',
            {
              collectionName: collection.title,
              ratingKey: collection.ratingKey,
              error: truncateErrorMessage(err),
            },
          );
        }
      }
    }

    const verb = ctx.dryRun ? 'Would update' : 'Updated';
    const changed = ctx.dryRun ? collections.length : updated;
    const allFailed = failed > 0 && updated === 0;
    const report: JobReportV1 = {
      template: 'jobReportV1',
      version: 1,
      jobId: ctx.jobId,
      dryRun: ctx.dryRun,
      trigger: ctx.trigger,
      headline: `${verb} ${changed} collection(s) to: ${VIEW_MODE_LABELS[viewMode]}`,
      sections: [
        {
          id: 'result',
          title: 'Collection library view',
          rows: [
            metricRow({ label: verb, end: changed, unit: 'collections' }),
            metricRow({ label: 'Failed', end: failed, unit: 'collections' }),
          ],
        },
      ],
      tasks: [
        {
          id: 'library_view',
          title: 'Set how collections appear in the library',
          status: allFailed ? 'failed' : 'success',
          facts: [
            { label: 'Library view', value: VIEW_MODE_LABELS[viewMode] },
            { label: verb, value: `${changed} collection(s)` },
            { label: 'Failed', value: `${failed} collection(s)` },
          ],
        },
      ],
      issues:
        failed > 0
          ? [
              issue(
                allFailed ? 'error' : 'warn',
                `${failed} collection(s) could not be updated. See the logs for details.`,
              ),
            ]
          : [],
      raw: { libraryViewMode: viewMode, updated, failed },
    };
    return { summary: report as unknown as JsonObject };
  }
}
