import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  getPlexCollectionSettings,
  savePlexCollectionSettings,
  type SavePlexCollectionSettingsResponse,
} from '@/api/integrations';

const COLLECTION_SETTINGS_QUERY_KEY = ['integrations', 'plex', 'collection-settings'];

export function useCollectionSettings(
  onSaved: (response: SavePlexCollectionSettingsResponse) => void,
) {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: COLLECTION_SETTINGS_QUERY_KEY,
    queryFn: getPlexCollectionSettings,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const saveMutation = useMutation({
    mutationFn: savePlexCollectionSettings,
    onSuccess: (response) => {
      const { ok, libraryViewMode, sharedHomeRows, excludedPlexUserIds } = response;
      queryClient.setQueryData(COLLECTION_SETTINGS_QUERY_KEY, {
        ok,
        libraryViewMode,
        sharedHomeRows,
        excludedPlexUserIds,
      });
      onSaved(response);
    },
  });
  return { settingsQuery, saveMutation };
}
