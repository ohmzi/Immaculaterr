import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Layers } from 'lucide-react';
import { toast } from 'sonner';

import {
  getPlexCollectionSettings,
  savePlexCollectionSettings,
  type CollectionViewMode,
} from '@/api/integrations';
import { SavingPill } from '@/components/SavingPill';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { APP_HEADER_STATUS_PILL_BASE_CLASS } from '@/lib/ui-classes';

const COLLECTION_SETTINGS_QUERY_KEY = ['integrations', 'plex', 'collection-settings'];

const VIEW_MODE_OPTIONS: Array<{ value: CollectionViewMode; label: string }> = [
  { value: 'default', label: 'Default (Plex library setting)' },
  { value: 'hideCollection', label: 'Hide collection, show items' },
  { value: 'hideItems', label: 'Hide items, show collection' },
  { value: 'showBoth', label: 'Show both' },
];

export function CollectionLibraryViewCard(props: {
  cardId: string;
  flash: ReactNode;
  faqButton: ReactNode;
}) {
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
    onSuccess: ({ ok, libraryViewMode, runId }) => {
      queryClient.setQueryData(COLLECTION_SETTINGS_QUERY_KEY, { ok, libraryViewMode });
      toast.success(
        runId
          ? 'Collection view saved. Your existing collections will update shortly.'
          : 'Collection view saved. Existing collections change the next time they refresh.',
      );
    },
  });
  const error = settingsQuery.error ?? saveMutation.error;
  const selectedMode = saveMutation.isPending
    ? saveMutation.variables.libraryViewMode
    : settingsQuery.data?.libraryViewMode;

  const handleViewModeChange = (value: string) => {
    const option = VIEW_MODE_OPTIONS.find((item) => item.value === value);
    if (!option || option.value === settingsQuery.data?.libraryViewMode) return;
    saveMutation.mutate({ libraryViewMode: option.value });
  };

  return (
    <div id={props.cardId} className="relative scroll-mt-24">
      {props.flash}
      <div className="group relative overflow-hidden rounded-3xl border border-white/10 bg-[#0b0c0f]/60 backdrop-blur-2xl p-6 lg:p-8 shadow-2xl transition-all duration-300 hover:bg-[#0b0c0f]/75 hover:border-white/15 hover:shadow-2xl hover:shadow-indigo-400/10 focus-within:border-white/15 focus-within:shadow-indigo-400/10 active:bg-[#0b0c0f]/75 active:border-white/15 active:shadow-2xl active:shadow-indigo-400/15 before:content-[''] before:absolute before:top-0 before:right-0 before:w-[26rem] before:h-[26rem] before:bg-gradient-to-br before:from-white/5 before:to-transparent before:opacity-0 hover:before:opacity-100 focus-within:before:opacity-100 active:before:opacity-100 before:transition-opacity before:duration-500 before:blur-3xl before:rounded-full before:pointer-events-none before:-z-10">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-indigo-200">
              <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                <Layers className="w-7 h-7" />
              </span>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="text-2xl font-semibold text-white min-w-0 leading-tight">
                Collection Library View
              </h2>
              {props.faqButton}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {settingsQuery.isLoading ? (
              <span
                className={`${APP_HEADER_STATUS_PILL_BASE_CLASS} bg-white/10 text-white/70 border-white/10`}
              >
                Checking…
              </span>
            ) : settingsQuery.isError ? (
              <span
                className={`${APP_HEADER_STATUS_PILL_BASE_CLASS} bg-red-500/15 text-red-200 border-red-500/20`}
              >
                Error
              </span>
            ) : null}
            <SavingPill active={saveMutation.isPending} className="static" />
          </div>
        </div>

        <p className="mt-3 text-sm text-white/70 leading-relaxed">
          Choose how Immaculaterr&apos;s collections and the titles inside them appear in your Plex
          libraries.
        </p>

        <div className="mt-5 space-y-3">
          <Select
            value={selectedMode ?? ''}
            onValueChange={handleViewModeChange}
            disabled={!settingsQuery.data || saveMutation.isPending}
          >
            <SelectTrigger className="w-full sm:max-w-md" aria-label="Collection library view">
              <SelectValue placeholder="Select a view" />
            </SelectTrigger>
            <SelectContent>
              {VIEW_MODE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <p className="text-xs text-white/55 leading-relaxed">
            Applies to everyone using this library. Hiding items works best when the library is
            sorted by Title.
          </p>

          {error ? (
            <div className="flex items-start gap-2 text-sm text-red-200/90">
              <CircleAlert className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error.message}</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
