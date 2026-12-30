import { ApplyCollectionSettingsJob } from './apply-collection-settings.job';
import type { JobReportV1 } from './job-report-v1';
import type { JobContext } from './jobs.types';

type Deps = ConstructorParameters<typeof ApplyCollectionSettingsJob>;

const managed = (ratingKey: string) => ({
  ratingKey,
  title: `Collection ${ratingKey}`,
  librarySectionKey: '1',
  mediaType: 'movie' as const,
  plexUserId: 'admin-1',
});

function createCtx(dryRun = false): JobContext {
  const log = jest.fn(() => Promise.resolve());
  return {
    jobId: 'applyCollectionSettings',
    runId: 'run-1',
    userId: 'user-1',
    dryRun,
    trigger: 'manual',
    getSummary: () => null,
    setSummary: jest.fn(() => Promise.resolve()),
    patchSummary: jest.fn(() => Promise.resolve()),
    log,
    debug: log,
    info: log,
    warn: log,
    error: log,
  };
}

function createJob(params: {
  libraryViewMode?: string;
  excludedSectionKeys?: string[];
  ratingKeys?: string[];
  failingRatingKeys?: string[];
}) {
  const settingsService = {
    getInternalSettings: jest.fn(() =>
      Promise.resolve({
        settings: {
          plex: {
            baseUrl: 'http://plex.local:32400',
            collections: { libraryViewMode: params.libraryViewMode },
            librarySelection: {
              excludedSectionKeys: params.excludedSectionKeys ?? [],
            },
          },
        },
        secrets: { plex: { token: 'token' } },
      }),
    ),
  };
  const plexServer = {
    getSections: jest.fn(() =>
      Promise.resolve([
        { key: '1', title: 'Movies', type: 'movie' },
        { key: '2', title: 'Shows', type: 'show' },
      ]),
    ),
    setCollectionMode: jest.fn(
      ({ collectionRatingKey }: { collectionRatingKey: string }) =>
        params.failingRatingKeys?.includes(collectionRatingKey)
          ? Promise.reject(new Error('HTTP 500'))
          : Promise.resolve(),
    ),
    createCollection: jest.fn(),
    deleteCollection: jest.fn(),
  };
  const managedCollections = {
    list: jest.fn(() =>
      Promise.resolve((params.ratingKeys ?? ['10', '11']).map(managed)),
    ),
  };
  const job = new ApplyCollectionSettingsJob(
    settingsService as unknown as Deps[0],
    plexServer as unknown as Deps[1],
    managedCollections as unknown as Deps[2],
  );
  return { job, plexServer, managedCollections };
}

function modesByCollection(
  plexServer: ReturnType<typeof createJob>['plexServer'],
) {
  return (
    plexServer.setCollectionMode.mock.calls as unknown as Array<
      [{ collectionRatingKey: string; mode: number }]
    >
  ).map(([call]) => [call.collectionRatingKey, call.mode]);
}

describe('ApplyCollectionSettingsJob', () => {
  it('sets the saved mode on every managed collection without recreating any', async () => {
    const { job, plexServer } = createJob({
      libraryViewMode: 'hideCollection',
    });

    await job.run(createCtx());

    expect(modesByCollection(plexServer)).toEqual([
      ['10', 0],
      ['11', 0],
    ]);
    expect(plexServer.createCollection).not.toHaveBeenCalled();
    expect(plexServer.deleteCollection).not.toHaveBeenCalled();
  });

  it('returns collections to the library default', async () => {
    const { job, plexServer } = createJob({ libraryViewMode: 'default' });

    await job.run(createCtx());

    expect(modesByCollection(plexServer)).toEqual([
      ['10', -1],
      ['11', -1],
    ]);
  });

  it('looks only in the selected libraries', async () => {
    const { job, managedCollections } = createJob({
      excludedSectionKeys: ['2'],
    });

    await job.run(createCtx());

    expect(managedCollections.list).toHaveBeenCalledWith(
      expect.objectContaining({ sectionKeys: [{ key: '1', type: 'movie' }] }),
    );
  });

  it('continues after one collection fails and counts it', async () => {
    const { job, plexServer } = createJob({
      libraryViewMode: 'showBoth',
      ratingKeys: ['10', '11', '12'],
      failingRatingKeys: ['11'],
    });

    const { summary } = await job.run(createCtx());
    const report = summary as unknown as JobReportV1;

    expect(plexServer.setCollectionMode).toHaveBeenCalledTimes(3);
    expect(report.raw).toMatchObject({ updated: 2, failed: 1 });
    expect(report.tasks[0]?.status).toBe('success');
    expect(report.issues).toEqual([expect.objectContaining({ level: 'warn' })]);
  });

  it('fails the run when no collection could be updated', async () => {
    const { job } = createJob({
      libraryViewMode: 'showBoth',
      failingRatingKeys: ['10', '11'],
    });

    const { summary } = await job.run(createCtx());

    expect((summary as unknown as JobReportV1).tasks[0]?.status).toBe('failed');
  });

  it('only reports what it would do in a dry run', async () => {
    const { job, plexServer } = createJob({ libraryViewMode: 'hideItems' });

    const { summary } = await job.run(createCtx(true));

    expect(plexServer.setCollectionMode).not.toHaveBeenCalled();
    expect((summary as unknown as JobReportV1).headline).toBe(
      'Would update 2 collection(s) to: Hide items, show collection',
    );
  });
});
