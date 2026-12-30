import type { ChangeEvent } from 'react';
import { CircleAlert } from 'lucide-react';
import { toast } from 'sonner';

import type { PlexMonitoringUserItem } from '@/api/integrations';
import { SavingPill } from '@/components/SavingPill';
import { useCollectionSettings } from '@/pages/command-center/use-collection-settings';

export function FriendsHomePinningControls({ users }: { users: PlexMonitoringUserItem[] }) {
  const { settingsQuery, saveMutation } = useCollectionSettings(({ runId }) => {
    toast.success(
      runId
        ? 'Pinned rows saved. Plex will update shortly.'
        : 'Pinned rows saved. Existing rows change the next time they refresh.',
    );
  });
  const settings = settingsQuery.data;
  const pending = saveMutation.isPending ? saveMutation.variables : undefined;
  const sharedHomeRows = pending?.sharedHomeRows ?? settings?.sharedHomeRows ?? true;
  const excludedPlexUserIds =
    pending?.excludedPlexUserIds ?? settings?.excludedPlexUserIds ?? [];
  const isDisabled = !settings || saveMutation.isPending;
  const error = settingsQuery.error ?? saveMutation.error;

  const handleExcludedUserChange = (event: ChangeEvent<HTMLInputElement>) => {
    const { checked, value } = event.target;
    saveMutation.mutate({
      excludedPlexUserIds: checked
        ? [...excludedPlexUserIds, value]
        : excludedPlexUserIds.filter((id) => id !== value),
    });
  };

  return (
    <div className="mt-6 space-y-4 border-t border-white/10 pt-5">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-base font-semibold text-white">Pinned rows</h3>
        <SavingPill active={saveMutation.isPending} className="static" />
      </div>

      <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
        <span id="shared-home-rows-label" className="text-sm font-semibold text-white/85">
          Show shared users&apos; rows on Friends Home
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={sharedHomeRows}
          aria-labelledby="shared-home-rows-label"
          disabled={isDisabled}
          onClick={() => saveMutation.mutate({ sharedHomeRows: !sharedHomeRows })}
          className={[
            'relative inline-flex h-7 w-12 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-60',
            sharedHomeRows
              ? 'border-emerald-400/40 bg-emerald-400/20'
              : 'border-white/20 bg-white/10',
          ].join(' ')}
        >
          <span
            className={[
              'absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform',
              sharedHomeRows ? 'translate-x-6' : 'translate-x-0.5',
            ].join(' ')}
          />
        </button>
      </div>

      {users.length > 0 ? (
        <fieldset disabled={isDisabled} className="space-y-2 disabled:opacity-60">
          <legend className="mb-2 text-sm font-semibold text-white/85">
            Don&apos;t pin rows for these users
          </legend>
          {users.map((user) => (
            <label
              key={user.id}
              className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/85"
            >
              <input
                type="checkbox"
                value={user.id}
                checked={excludedPlexUserIds.includes(user.id)}
                onChange={handleExcludedUserChange}
                className="w-4 h-4 rounded border-white/20 bg-white/5 text-[#facc15] focus:ring-[#facc15] focus:ring-offset-0"
              />
              <span className="min-w-0 flex-1 truncate font-semibold">{user.plexAccountTitle}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      <p className="text-xs text-white/55 leading-relaxed">
        Plex shows one Friends Home to all friends; it can&apos;t be scoped per viewer. Unpinned
        collections stay visible in the library to anyone with library access.
      </p>

      {error ? (
        <div className="flex items-start gap-2 text-sm text-red-200/90">
          <CircleAlert className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error.message}</span>
        </div>
      ) : null}
    </div>
  );
}
