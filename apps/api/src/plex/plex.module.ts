import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { SettingsModule } from '../settings/settings.module';
import { CollectionArtworkController } from './collection-artwork.controller';
import { CollectionArtworkService } from './collection-artwork.service';
import { PlexController } from './plex.controller';
import { PlexAnalyticsService } from './plex-analytics.service';
import { PlexCuratedCollectionsService } from './plex-curated-collections.service';
import { PlexService } from './plex.service';
import { PlexServerService } from './plex-server.service';
import { PlexWatchlistService } from './plex-watchlist.service';
import { PlexDuplicatesService } from './plex-duplicates.service';
import { PlexConnectivityMonitorService } from './plex-connectivity-monitor.service';
import { PlexActivitiesMonitorService } from './plex-activities-monitor.service';
import { PlexManagedCollectionsService } from './plex-managed-collections.service';
import { PlexUsersService } from './plex-users.service';

@Module({
  imports: [DbModule, SettingsModule],
  controllers: [PlexController, CollectionArtworkController],
  providers: [
    PlexService,
    PlexServerService,
    PlexAnalyticsService,
    PlexCuratedCollectionsService,
    PlexManagedCollectionsService,
    CollectionArtworkService,
    PlexUsersService,
    PlexWatchlistService,
    PlexDuplicatesService,
    PlexConnectivityMonitorService,
    PlexActivitiesMonitorService,
  ],
  exports: [
    PlexService,
    PlexServerService,
    PlexAnalyticsService,
    PlexCuratedCollectionsService,
    PlexManagedCollectionsService,
    CollectionArtworkService,
    PlexUsersService,
    PlexWatchlistService,
    PlexDuplicatesService,
  ],
})
export class PlexModule {}
