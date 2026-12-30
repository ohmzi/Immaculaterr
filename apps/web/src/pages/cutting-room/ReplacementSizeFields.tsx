import { useState, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  getCuttingRoomRules,
  putCuttingRoomRules,
  type CuttingRoomRules,
} from '@/api/cutting-room';
import { APP_PRESSABLE_CLASS } from '@/lib/ui-classes';

const RULES_QUERY_KEY = ['cuttingRoom', 'rules'];
const EPISODE_PREFERENCE_MAX_GB = 2;

type ReplacementSizes = Pick<
  CuttingRoomRules,
  | 'replacementMinMovieGb'
  | 'replacementMaxMovieGb'
  | 'replacementMinEpisodeGb'
  | 'replacementMaxEpisodeGb'
>;
type SizeKey = keyof ReplacementSizes;

const DEFAULT_SIZES: ReplacementSizes = {
  replacementMinMovieGb: 0,
  replacementMaxMovieGb: 10,
  replacementMinEpisodeGb: 0,
  replacementMaxEpisodeGb: 3,
};

const SIZE_ROWS: Array<{ label: string; min: SizeKey; max: SizeKey }> = [
  {
    label: 'Movies',
    min: 'replacementMinMovieGb',
    max: 'replacementMaxMovieGb',
  },
  {
    label: 'Episodes',
    min: 'replacementMinEpisodeGb',
    max: 'replacementMaxEpisodeGb',
  },
];

function useSavedSizes() {
  const query = useQuery({
    queryKey: RULES_QUERY_KEY,
    queryFn: getCuttingRoomRules,
  });
  const rules = query.data?.rules;
  const sizes: ReplacementSizes = {
    replacementMinMovieGb:
      rules?.replacementMinMovieGb ?? DEFAULT_SIZES.replacementMinMovieGb,
    replacementMaxMovieGb:
      rules?.replacementMaxMovieGb ?? DEFAULT_SIZES.replacementMaxMovieGb,
    replacementMinEpisodeGb:
      rules?.replacementMinEpisodeGb ?? DEFAULT_SIZES.replacementMinEpisodeGb,
    replacementMaxEpisodeGb:
      rules?.replacementMaxEpisodeGb ?? DEFAULT_SIZES.replacementMaxEpisodeGb,
  };
  return { sizes, isLoaded: Boolean(rules) };
}

function describeWindow(minGb: number, maxGb: number): string {
  return minGb > 0 ? `${minGb}–${maxGb} GB` : `${maxGb} GB max`;
}

/** The saved limits as running text, e.g. "movies 10 GB max, episodes 3 GB max". */
export function ReplacementSizeSummary() {
  const { sizes } = useSavedSizes();
  const prefersSmallEpisodes =
    sizes.replacementMinEpisodeGb === 0 &&
    sizes.replacementMaxEpisodeGb >= EPISODE_PREFERENCE_MAX_GB;
  return (
    <>
      movies{' '}
      {describeWindow(sizes.replacementMinMovieGb, sizes.replacementMaxMovieGb)}
      , episodes{' '}
      {describeWindow(
        sizes.replacementMinEpisodeGb,
        sizes.replacementMaxEpisodeGb,
      )}
      {prefersSmallEpisodes ? ' preferring 1–2 GB' : ''}
    </>
  );
}

function findSizeError(sizes: ReplacementSizes): string | null {
  for (const { label, min, max } of SIZE_ROWS) {
    if (!Number.isFinite(sizes[max]) || sizes[max] < 1) {
      return `${label}: the maximum must be at least 1 GB.`;
    }
    if (!Number.isFinite(sizes[min]) || sizes[min] < 0) {
      return `${label}: the minimum must be 0 GB or more.`;
    }
    if (sizes[min] >= sizes[max]) {
      return `${label}: the minimum must be smaller than the maximum.`;
    }
  }
  return null;
}

export function ReplacementSizeFields({ thresholdGb }: { thresholdGb: number }) {
  const queryClient = useQueryClient();
  const { sizes: saved, isLoaded } = useSavedSizes();
  const [draft, setDraft] = useState<Partial<Record<SizeKey, string>>>({});

  const toNumber = (key: SizeKey): number => {
    const text = draft[key];
    if (text === undefined) return saved[key];
    return text.trim() === '' ? Number.NaN : Number(text);
  };
  const sizes: ReplacementSizes = {
    replacementMinMovieGb: toNumber('replacementMinMovieGb'),
    replacementMaxMovieGb: toNumber('replacementMaxMovieGb'),
    replacementMinEpisodeGb: toNumber('replacementMinEpisodeGb'),
    replacementMaxEpisodeGb: toNumber('replacementMaxEpisodeGb'),
  };
  const error = findSizeError(sizes);
  const isChanged = SIZE_ROWS.some(
    ({ min, max }) => sizes[min] !== saved[min] || sizes[max] !== saved[max],
  );
  const hasMinimum = SIZE_ROWS.some(({ min }) => sizes[min] > 0);
  const canReappear = SIZE_ROWS.some(({ max }) => thresholdGb < sizes[max]);

  const save = useMutation({
    mutationFn: () => putCuttingRoomRules(sizes),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: RULES_QUERY_KEY });
      setDraft({});
      toast.success('Replacement sizes saved');
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const renderInput = (key: SizeKey, ariaLabel: string) => (
    <input
      type="number"
      min={0}
      step="any"
      aria-label={ariaLabel}
      disabled={!isLoaded || save.isPending}
      value={draft[key] ?? String(saved[key])}
      onChange={(e: ChangeEvent<HTMLInputElement>) => {
        const { value } = e.target;
        setDraft((prev) => ({ ...prev, [key]: value }));
      }}
      className="w-20 rounded-xl bg-black/30 border border-white/15 px-2 py-1.5 text-sm text-white focus:outline-none focus:border-[#facc15]/50 disabled:opacity-50"
    />
  );

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4 space-y-3">
      <div className="text-sm font-bold text-white">Replacement size</div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {SIZE_ROWS.map(({ label, min, max }) => (
          <div
            key={label}
            className="flex flex-wrap items-center gap-2 text-sm text-white/80"
          >
            <span className="w-16">{label}</span>
            {renderInput(min, `${label} minimum in GB`)}
            to
            {renderInput(max, `${label} maximum in GB`)}
            GB
          </div>
        ))}
        <button
          type="button"
          disabled={!isLoaded || !isChanged || Boolean(error) || save.isPending}
          onClick={() => save.mutate()}
          className={`${APP_PRESSABLE_CLASS} px-3 py-1.5 rounded-full text-xs font-semibold border bg-[#facc15]/15 text-[#fde68a] border-[#facc15]/25 disabled:opacity-40 flex items-center gap-2`}
        >
          {save.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : null}
          Save sizes
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-200">
          {error}
        </p>
      ) : (
        <div className="space-y-1 text-xs text-white/50">
          {isChanged ? (
            <p className="text-amber-200">
              Not saved yet. Runs use the saved sizes.
            </p>
          ) : null}
          {hasMinimum ? (
            <p>
              Items with no matching release are kept. Checking makes runs
              slower.
            </p>
          ) : (
            <p>A minimum of 0 means any size up to the maximum.</p>
          )}
          {canReappear ? (
            <p>Replacements can show up as oversized again.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
