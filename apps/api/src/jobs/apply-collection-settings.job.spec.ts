import type { PlexManagedCollectionsService } from '../plex/plex-managed-collections.service';
import { ApplyCollectionSettingsJob } from './apply-collection-settings.job';
import type { JobReportV1 } from './job-report-v1';
import type { JobContext } from './jobs.types';

type Managed = Awaited<
  ReturnType<PlexManagedCollectionsService['list']>
>[number];
type Deps = ConstructorParameters<typeof ApplyCollectionSettingsJob>;

const managed = (ratingKey: string, overrides: Partial<Managed> = {}) => ({
  ratingKey,
  title: `Collection ${ratingKey}`,
  librarySectionKey: '1',
  mediaType: 'movie' as const,
  plexUserId: 'admin-1',
  ownerIsAdmin: true,
  ...overrides,
});

function createCtx(dryRun = false, scope?: string[]): JobContext {
  const log = jest.fn(() => Promise.resolve());
  return {
    jobId: 'applyCollectionSettings',
    runId: 'run-1',
    userId: 'user-1',
    dryRun,
    ...(scope ? { input: { scope } } : {}),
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
  pinning?: { sharedHomeRows?: boolean; excludedPlexUserIds?: string[] };
  collections?: Managed[];
}) {
  const settingsService = {
    getInternalSettings: jest.fn(() =>
      Promise.resolve({
        settings: {
          plex: {
            baseUrl: 'http://plex.local:32400',
            collections: { libraryViewMode: params.libraryViewMode },
            pinning: params.pinning,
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
    setCollectionHubVisibility: jest.fn(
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
      Promise.resolve(
        params.collections ??
          (params.ratingKeys ?? ['10', '11']).map((key) => managed(key)),
      ),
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
    expect(report.raw).toMatchObject({
      libraryView: { updated: 2, failed: 1 },
    });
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

describe('ApplyCollectionSettingsJob pinning', () => {
  const NONE = [0, 0, 0];
  const ADMIN = [1, 1, 0];
  const FRIENDS = [1, 0, 1];
  const FRIENDS_HOME_ONLY = [0, 0, 1];
  const collections = [
    managed('admin'),
    managed('alice', { plexUserId: 'alice-1', ownerIsAdmin: false }),
    managed('bob', { plexUserId: 'bob-1', ownerIsAdmin: false }),
    managed('bob-fresh', {
      title: 'Fresh Out Of The Oven (Bob)',
      plexUserId: 'bob-1',
      ownerIsAdmin: false,
    }),
  ];

  function flagsByCollection(
    plexServer: ReturnType<typeof createJob>['plexServer'],
  ) {
    return Object.fromEntries(
      (
        plexServer.setCollectionHubVisibility.mock.calls as unknown as Array<
          [Record<string, string | number>]
        >
      ).map(([call]) => [
        call.collectionRatingKey,
        [
          call.promotedToRecommended,
          call.promotedToOwnHome,
          call.promotedToSharedHome,
        ],
      ]),
    );
  }

  it('unpins shared users only when their rows are turned off', async () => {
    const { job, plexServer } = createJob({
      collections,
      pinning: { sharedHomeRows: false },
    });

    await job.run(createCtx(false, ['pinning']));

    expect(flagsByCollection(plexServer)).toEqual({
      admin: ADMIN,
      alice: NONE,
      bob: NONE,
      'bob-fresh': NONE,
    });
    expect(plexServer.setCollectionMode).not.toHaveBeenCalled();
    expect(plexServer.createCollection).not.toHaveBeenCalled();
    expect(plexServer.deleteCollection).not.toHaveBeenCalled();
  });

  it('restores the normal pins when the rows are turned back on', async () => {
    const { job, plexServer } = createJob({
      collections,
      pinning: { sharedHomeRows: true, excludedPlexUserIds: [] },
    });

    await job.run(createCtx(false, ['pinning']));

    expect(flagsByCollection(plexServer)).toEqual({
      admin: ADMIN,
      alice: FRIENDS,
      bob: FRIENDS,
      'bob-fresh': FRIENDS_HOME_ONLY,
    });
  });

  it('unpins only the excluded user', async () => {
    const { job, plexServer } = createJob({
      collections,
      pinning: { excludedPlexUserIds: ['alice-1'] },
    });

    await job.run(createCtx(false, ['pinning']));

    expect(flagsByCollection(plexServer)).toMatchObject({
      admin: ADMIN,
      alice: NONE,
      bob: FRIENDS,
    });
  });

  it('continues after one row fails and counts it', async () => {
    const { job, plexServer } = createJob({
      collections,
      pinning: { sharedHomeRows: false },
      failingRatingKeys: ['alice'],
    });

    const { summary } = await job.run(createCtx(false, ['pinning']));
    const report = summary as unknown as JobReportV1;

    expect(plexServer.setCollectionHubVisibility).toHaveBeenCalledTimes(4);
    expect(report.tasks).toHaveLength(1);
    expect(report.raw).toMatchObject({ pinning: { updated: 3, failed: 1 } });
    expect(report.issues).toEqual([expect.objectContaining({ level: 'warn' })]);
  });

  it('changes nothing in a dry run', async () => {
    const { job, plexServer } = createJob({ collections });

    await job.run(createCtx(true, ['pinning']));

    expect(plexServer.setCollectionHubVisibility).not.toHaveBeenCalled();
  });

  it('applies both settings when both changed', async () => {
    const { job, plexServer } = createJob({
      collections,
      libraryViewMode: 'showBoth',
    });

    const { summary } = await job.run(
      createCtx(false, ['libraryView', 'pinning']),
    );

    expect(plexServer.setCollectionMode).toHaveBeenCalledTimes(4);
    expect(plexServer.setCollectionHubVisibility).toHaveBeenCalledTimes(4);
    expect((summary as unknown as JobReportV1).tasks).toHaveLength(2);
  });

  it('leaves pins alone when no scope is given', async () => {
    const { job, plexServer } = createJob({ collections });

    await job.run(createCtx());

    expect(plexServer.setCollectionMode).toHaveBeenCalledTimes(4);
    expect(plexServer.setCollectionHubVisibility).not.toHaveBeenCalled();
  });
});
