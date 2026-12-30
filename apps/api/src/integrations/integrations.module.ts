import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { GoogleModule } from '../google/google.module';
import { JobsModule } from '../jobs/jobs.module';
import { OpenAiModule } from '../openai/openai.module';
import { SeerrModule } from '../seerr/seerr.module';
import { PlexModule } from '../plex/plex.module';
import { RadarrModule } from '../radarr/radarr.module';
import { SettingsModule } from '../settings/settings.module';
import { SonarrModule } from '../sonarr/sonarr.module';
import { TautulliModule } from '../tautulli/tautulli.module';
import { TmdbModule } from '../tmdb/tmdb.module';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsConnectivityMonitorService } from './integrations-connectivity-monitor.service';
import { ArrInstanceModule } from '../arr-instances/arr-instance.module';
import { WebSearchModule } from '../web-search/web-search.module';

@Module({
  imports: [
    DbModule,
    SettingsModule,
    PlexModule,
    RadarrModule,
    SonarrModule,
    TmdbModule,
    GoogleModule,
    OpenAiModule,
    SeerrModule,
    TautulliModule,
    ArrInstanceModule,
    JobsModule,
    WebSearchModule,
  ],
  controllers: [IntegrationsController],
  providers: [IntegrationsConnectivityMonitorService],
})
export class IntegrationsModule {}
