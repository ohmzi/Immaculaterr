import {
  Allow,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
} from 'class-validator';
import {
  COLLECTION_VIEW_MODES,
  type CollectionViewMode,
} from '../../plex/plex-collection-view.utils';

export class UpdatePlexLibrariesDto {
  @IsOptional()
  @IsArray()
  selectedSectionKeys?: unknown[];

  @IsOptional()
  @IsBoolean()
  cleanupDeselectedLibraries?: boolean;
}

export class UpdatePlexMonitoringUsersDto {
  @IsOptional()
  @IsArray()
  selectedPlexUserIds?: unknown[];
}

export class UpdatePlexCollectionSettingsDto {
  @IsOptional()
  @IsIn(COLLECTION_VIEW_MODES)
  libraryViewMode?: CollectionViewMode;

  @IsOptional()
  @IsBoolean()
  sharedHomeRows?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  excludedPlexUserIds?: string[];
}

export class TestSavedIntegrationDto {
  @IsOptional()
  @Allow()
  baseUrl?: unknown;

  @IsOptional()
  @Allow()
  token?: unknown;

  @IsOptional()
  @Allow()
  apiKey?: unknown;

  @IsOptional()
  @Allow()
  tokenEnvelope?: unknown;

  @IsOptional()
  @Allow()
  apiKeyEnvelope?: unknown;

  @IsOptional()
  @Allow()
  secretEnvelope?: unknown;

  @IsOptional()
  @Allow()
  secretRef?: unknown;

  @IsOptional()
  @Allow()
  cseId?: unknown;

  @IsOptional()
  @Allow()
  searchEngineId?: unknown;
}
