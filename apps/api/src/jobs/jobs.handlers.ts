import { Injectable } from '@nestjs/common';
import type { JobContext, JobRunResult } from './jobs.types';
import { MonitorConfirmJob } from './monitor-confirm.job';
import { UnmonitorConfirmJob } from './unmonitor-confirm.job';
import { RepairMonitoredJob } from './repair-monitored.job';
import { ArrMonitoredSearchJob } from './arr-monitored-search.job';
import { CleanupAfterAddingNewContentJob } from './cleanup-after-adding-new-content.job';
import { ImmaculateTasteCollectionJob } from './immaculate-taste-collection.job';
import { ImmaculateTasteRefresherJob } from './immaculate-taste-refresher.job';
import { BasedonLatestWatchedRefresherJob } from './basedon-latest-watched-refresher.job';
import { BasedonLatestWatchedCollectionJob } from './basedon-latest-watched-collection.job';
import { CollectionResyncUpgradeJob } from './collection-resync-upgrade.job';
import { FreshOutOfTheOvenJob } from './fresh-out-of-the-oven.job';
import { TmdbUpcomingMoviesJob } from './tmdb-upcoming-movies.job';
import { RottenTomatoesUpcomingMoviesJob } from './rotten-tomatoes-upcoming-movies.job';
import { ImportNetflixHistoryJob } from './import-netflix-history.job';
import { ImportPlexHistoryJob } from './import-plex-history.job';
import { CuttingRoomAnalyzeJob } from './cutting-room-analyze.job';
import { CuttingRoomPruneJob } from './cutting-room-prune.job';
import { CuttingRoomWantedPruneJob } from './cutting-room-wanted-prune.job';
import { CuttingRoomDuplicatesJob } from './cutting-room-duplicates.job';
import { CuttingRoomLargeFilesJob } from './cutting-room-large-files.job';
import { ApplyCollectionSettingsJob } from './apply-collection-settings.job';

@Injectable()
export class JobsHandlers {
  constructor(
    private readonly monitorConfirmJob: MonitorConfirmJob,
    private readonly unmonitorConfirmJob: UnmonitorConfirmJob,
    private readonly repairMonitoredJob: RepairMonitoredJob,
    private readonly arrMonitoredSearchJob: ArrMonitoredSearchJob,
    private readonly cleanupAfterAddingNewContentJob: CleanupAfterAddingNewContentJob,
    private readonly immaculateTasteCollectionJob: ImmaculateTasteCollectionJob,
    private readonly immaculateTasteRefresherJob: ImmaculateTasteRefresherJob,
    private readonly basedonLatestWatchedRefresherJob: BasedonLatestWatchedRefresherJob,
    private readonly basedonLatestWatchedCollectionJob: BasedonLatestWatchedCollectionJob,
    private readonly collectionResyncUpgradeJob: CollectionResyncUpgradeJob,
    private readonly freshOutOfTheOvenJob: FreshOutOfTheOvenJob,
    private readonly tmdbUpcomingMoviesJob: TmdbUpcomingMoviesJob,
    private readonly rottenTomatoesUpcomingMoviesJob: RottenTomatoesUpcomingMoviesJob,
    private readonly importNetflixHistoryJob: ImportNetflixHistoryJob,
    private readonly importPlexHistoryJob: ImportPlexHistoryJob,
    private readonly cuttingRoomAnalyzeJob: CuttingRoomAnalyzeJob,
    private readonly cuttingRoomPruneJob: CuttingRoomPruneJob,
    private readonly cuttingRoomWantedPruneJob: CuttingRoomWantedPruneJob,
    private readonly cuttingRoomDuplicatesJob: CuttingRoomDuplicatesJob,
    private readonly cuttingRoomLargeFilesJob: CuttingRoomLargeFilesJob,
    private readonly applyCollectionSettingsJob: ApplyCollectionSettingsJob,
  ) {}

  async run(jobId: string, ctx: JobContext): Promise<JobRunResult> {
    switch (jobId) {
      case 'monitorConfirm':
        return await this.monitorConfirmJob.run(ctx);
      case 'unmonitorConfirm':
        return await this.unmonitorConfirmJob.run(ctx);
      case 'repairMonitored':
        return await this.repairMonitoredJob.run(ctx);
      case 'arrMonitoredSearch':
        return await this.arrMonitoredSearchJob.run(ctx);
      case 'tmdbUpcomingMovies':
        return await this.tmdbUpcomingMoviesJob.run(ctx);
      case 'rottenTomatoesUpcomingMovies':
        return await this.rottenTomatoesUpcomingMoviesJob.run(ctx);
      case 'mediaAddedCleanup':
        return await this.cleanupAfterAddingNewContentJob.run(ctx);
      case 'immaculateTastePoints':
        return await this.immaculateTasteCollectionJob.run(ctx);
      case 'immaculateTasteRefresher':
        return await this.immaculateTasteRefresherJob.run(ctx);
      case 'watchedMovieRecommendations':
        return await this.basedonLatestWatchedCollectionJob.run(ctx);
      case 'recentlyWatchedRefresher':
        return await this.basedonLatestWatchedRefresherJob.run(ctx);
      case 'freshOutOfTheOven':
        return await this.freshOutOfTheOvenJob.run(ctx);
      case 'collectionResyncUpgrade':
        return await this.collectionResyncUpgradeJob.run(ctx);
      case 'importNetflixHistory':
        return await this.importNetflixHistoryJob.run(ctx);
      case 'importPlexHistory':
        return await this.importPlexHistoryJob.run(ctx);
      case 'cuttingRoomAnalyze':
        return await this.cuttingRoomAnalyzeJob.run(ctx);
      case 'cuttingRoomPrune':
        return await this.cuttingRoomPruneJob.run(ctx);
      case 'cuttingRoomWantedPrune':
        return await this.cuttingRoomWantedPruneJob.run(ctx);
      case 'cuttingRoomDuplicates':
        return await this.cuttingRoomDuplicatesJob.run(ctx);
      case 'cuttingRoomLargeFiles':
        return await this.cuttingRoomLargeFilesJob.run(ctx);
      case 'applyCollectionSettings':
        return await this.applyCollectionSettingsJob.run(ctx);
      default:
        throw new Error(`No handler registered for jobId=${jobId}`);
    }
  }
}
