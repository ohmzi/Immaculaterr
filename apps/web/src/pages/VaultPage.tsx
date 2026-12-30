import {
  useCallback,
  useState,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type SyntheticEvent,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion, useAnimation } from 'motion/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, CircleAlert, Info, Loader2, LockKeyhole, LogIn, Save } from 'lucide-react';
import { toast } from 'sonner';
import {
  getPublicSettings,
  getSecretsEnvelopeKey,
  putSettings,
} from '@/api/settings';
import {
  createArrInstance,
  deleteArrInstance,
  listArrInstances,
  testArrInstance,
  type ArrInstance,
  updateArrInstance,
} from '@/api/arr-instances';
import { ApiError } from '@/api/http';
import { testSavedIntegration } from '@/api/integrations';
import { checkPlexPin, createPlexPin } from '@/api/plex';
import { useLocation } from 'react-router-dom';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  APP_HEADER_STATUS_PILL_BASE_CLASS,
} from '@/lib/ui-classes';
import {
  GoogleLogo,
  OpenAiLogo,
  SeerrLogo,
  PlexLogo,
  RadarrLogo,
  SonarrLogo,
  TmdbLogo,
} from '@/components/ArrLogos';
import { GoogleSearchShutdownNotice } from '@/components/WebSearchNotices';
import { describeKeenableTestError } from '@/lib/keenable';
import { KeenableSearchCard } from '@/pages/vault/KeenableSearchCard';
import { createPayloadEnvelope } from '@/lib/security/clientCredentialEnvelope';
import { useUnsavedChangesGuard } from '@/lib/useUnsavedChangesGuard';

const MASKED_SECRET = '*******';

function isWebCryptoUnavailableError(error: unknown): boolean {
  const message = String((error as Error)?.message ?? '').toLowerCase();
  return message.includes('webcrypto is not available');
}
type IntegrationId =
  | 'plex'
  | 'radarr'
  | 'sonarr'
  | 'tmdb'
  | 'seerr'
  | 'tautulli'
  | 'google'
  | 'keenable'
  | 'openai';

function readString(obj: unknown, path: string): string {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return '';
    cur = (cur as Record<string, unknown>)[p];
  }
  return typeof cur === 'string' ? cur : '';
}

function readBool(obj: unknown, path: string): boolean | null {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return null;
    cur = (cur as Record<string, unknown>)[p];
  }
  return typeof cur === 'boolean' ? cur : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readNonEmptyStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is string =>
      typeof entry === 'string' && entry.trim().length > 0,
  );
}

function readErrorMessage(data: unknown, fallback: string): string {
  if (!isPlainObject(data)) return fallback;
  const message = data.message;
  if (typeof message === 'string') {
    const trimmed = message.trim();
    return trimmed || fallback;
  }
  const parts = readNonEmptyStrings(message);
  return parts.length ? parts.join(', ') : fallback;
}

function runAsyncTask(promise: Promise<unknown>): void {
  promise.catch(() => undefined);
}

function MaskedSecretInput(props: {
  value: string;
  setValue: React.Dispatch<React.SetStateAction<string>>;
  hasSavedValue: boolean;
  placeholder: string;
  className: string;
  onEditStart: () => void;
  onBlur?: () => void;
}) {
  const { value, setValue, hasSavedValue, placeholder, className, onEditStart, onBlur } =
    props;

  const maskedDisplayValue = value
    ? '*'.repeat(value.length)
    : hasSavedValue
      ? MASKED_SECRET
      : '';

  const handleValueChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onEditStart();
      setValue(event.target.value);
    },
    [onEditStart, setValue],
  );

  const collapseSelectionToEnd = useCallback(
    (input: HTMLInputElement) => {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    },
    [],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        collapseSelectionToEnd(event.currentTarget);
      }
    },
    [collapseSelectionToEnd],
  );

  const handleSelect = useCallback(
    (event: SyntheticEvent<HTMLInputElement>) => {
      collapseSelectionToEnd(event.currentTarget);
    },
    [collapseSelectionToEnd],
  );

  const handleSecretClipboard = useCallback(
    (event: ClipboardEvent<HTMLInputElement>) => {
      event.preventDefault();
    },
    [],
  );

  const showMaskedOverlay = maskedDisplayValue.length > 0;
  const inputClassName = className;
  const inputStyle = showMaskedOverlay
    ? {
        color: 'transparent',
        WebkitTextFillColor: 'transparent',
        caretColor: '#ffffff',
      }
    : undefined;
  const metricClass = 'font-mono';

  return (
    <div className="relative flex-1 min-w-0">
      <input
        type="text"
        value={value}
        onChange={handleValueChange}
        onKeyDown={handleKeyDown}
        onSelect={handleSelect}
        onCopy={handleSecretClipboard}
        onCut={handleSecretClipboard}
        onBlur={onBlur}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        inputMode="text"
        placeholder={showMaskedOverlay ? '' : placeholder}
        className={`${inputClassName} ${metricClass} selection:text-transparent`}
        style={inputStyle}
      />
      {showMaskedOverlay ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-4 right-4 flex items-center overflow-hidden whitespace-nowrap text-white ${metricClass}`}
        >
          {maskedDisplayValue}
        </span>
      ) : null}
    </div>
  );
}

// skipcq: JS-R1005 - This page coordinates many independent integration flows by design.
export const SettingsPage = ({
  pageTitle,
  headerIcon,
  subtitle,
  subtitleDetails,
  extraContent,
  showCards = true,
}: {
  pageTitle: string;
  headerIcon: ReactNode;
  subtitle: ReactNode;
  subtitleDetails?: ReactNode;
  extraContent?: ReactNode;
  showCards?: boolean;
}) => {
  const location = useLocation();
  const queryClient = useQueryClient();
  const titleIconControls = useAnimation();
  const titleIconGlowControls = useAnimation();
  const didInitServiceStatus = useRef(false);
  const [settingsHydrated, setSettingsHydrated] = useState(false);
  const [vaultDirty, setVaultDirty] = useState(false);
  useUnsavedChangesGuard(vaultDirty);
  const didRunLandingHealthCheck = useRef(false);
  const didRunAdditionalArrLandingCheck = useRef(false);
  const tmdbLandingRetryTimeoutRef = useRef<number | null>(null);
  const allowCardExpandAnimations = useRef(false);
  const [flashCard, setFlashCard] = useState<{ id: string; nonce: number } | null>(
    null,
  );
  const hashScrollReady = showCards ? settingsHydrated : true;

  // Load settings to check which services are already configured
  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: getPublicSettings,
    staleTime: 5_000,
    enabled: showCards,
  });

  const arrInstancesQuery = useQuery({
    queryKey: ['arr-instances'],
    queryFn: () => listArrInstances(),
    staleTime: 5_000,
    enabled: showCards,
  });

  const secretsPresent = useMemo(
    () => settingsQuery.data?.secretsPresent ?? {},
    [settingsQuery.data],
  );
  const secretRefs = useMemo(
    () => settingsQuery.data?.secretRefs ?? {},
    [settingsQuery.data],
  );
  const additionalRadarrInstances = useMemo(
    () =>
      (arrInstancesQuery.data?.instances ?? []).filter(
        (instance) => instance.type === 'radarr' && !instance.isPrimary,
      ),
    [arrInstancesQuery.data?.instances],
  );
  const additionalRadarrHeadingLabel =
    additionalRadarrInstances.length === 1
      ? 'Additional Radarr server:'
      : 'Additional Radarr servers:';
  const additionalSonarrInstances = useMemo(
    () =>
      (arrInstancesQuery.data?.instances ?? []).filter(
        (instance) => instance.type === 'sonarr' && !instance.isPrimary,
      ),
    [arrInstancesQuery.data?.instances],
  );
  const additionalSonarrHeadingLabel =
    additionalSonarrInstances.length === 1
      ? 'Additional Sonarr server:'
      : 'Additional Sonarr servers:';

  // Service setup state
  const [plexBaseUrl, setPlexBaseUrl] = useState('http://localhost:32400');
  const [plexToken, setPlexToken] = useState('');

  // Load existing settings when data is available
  useEffect(() => {
    const settings = settingsQuery.data?.settings;
    if (!settings) return;

    const secrets: Record<string, boolean> = settingsQuery.data?.secretsPresent ?? {};

    const plexBaseUrlSaved = readString(settings, 'plex.baseUrl');
    const radarrBaseUrlSaved = readString(settings, 'radarr.baseUrl');
    const sonarrBaseUrlSaved = readString(settings, 'sonarr.baseUrl');
    const seerrBaseUrlSaved = readString(settings, 'seerr.baseUrl');
    const tautulliBaseUrlSaved = readString(settings, 'tautulli.baseUrl');
    const googleSearchEngineIdSaved = readString(settings, 'google.searchEngineId');

    if (plexBaseUrlSaved) setPlexBaseUrl(plexBaseUrlSaved);
    if (radarrBaseUrlSaved) setRadarrBaseUrl(radarrBaseUrlSaved);
    if (sonarrBaseUrlSaved) setSonarrBaseUrl(sonarrBaseUrlSaved);
    if (seerrBaseUrlSaved) setSeerrBaseUrl(seerrBaseUrlSaved);
    if (tautulliBaseUrlSaved) setTautulliBaseUrl(tautulliBaseUrlSaved);
    if (googleSearchEngineIdSaved) setGoogleSearchEngineId(googleSearchEngineIdSaved);

    // Prefer explicit enabled flags from settings. Fallback to secrets-present for legacy configs.
    const radarrEnabledSaved = readBool(settings, 'radarr.enabled');
    const sonarrEnabledSaved = readBool(settings, 'sonarr.enabled');
    const seerrEnabledSaved = readBool(settings, 'seerr.enabled');
    const tautulliEnabledSaved = readBool(settings, 'tautulli.enabled');
    const googleEnabledSaved = readBool(settings, 'google.enabled');
    const nextKeenableEnabled = readBool(settings, 'keenable.enabled') ?? false;
    const openAiEnabledSaved = readBool(settings, 'openai.enabled');

    const nextRadarrEnabled = radarrEnabledSaved ?? Boolean(secrets.radarr);
    const nextSonarrEnabled = sonarrEnabledSaved ?? Boolean(secrets.sonarr);
    const nextSeerrEnabled = seerrEnabledSaved ?? Boolean(secrets.seerr);
    const nextTautulliEnabled =
      tautulliEnabledSaved ?? Boolean(secrets.tautulli);
    const nextGoogleEnabled = googleEnabledSaved ?? Boolean(secrets.google);
    const nextOpenAiEnabled = openAiEnabledSaved ?? Boolean(secrets.openai);

    setRadarrEnabled(nextRadarrEnabled);
    setSonarrEnabled(nextSonarrEnabled);
    setSeerrEnabled(nextSeerrEnabled);
    setTautulliEnabled(nextTautulliEnabled);
    setGoogleEnabled(nextGoogleEnabled);
    setKeenableEnabled(nextKeenableEnabled);
    setOpenAiEnabled(nextOpenAiEnabled);

    // Initialize UI status (only once per mount): enabled+saved creds => Active.
    if (!didInitServiceStatus.current) {
      didInitServiceStatus.current = true;
      setPlexTouched(false);
      setTmdbTouched(false);
      setRadarrTouched(false);
      setSonarrTouched(false);
      setSeerrTouched(false);
      setGoogleTouched(false);
      setKeenableTouched(false);
      setOpenAiTouched(false);

      setPlexTestOk(secrets.plex ? true : null);
      setTmdbTestOk(secrets.tmdb ? true : null);
      setRadarrTestOk(nextRadarrEnabled && Boolean(secrets.radarr) ? true : null);
      setSonarrTestOk(nextSonarrEnabled && Boolean(secrets.sonarr) ? true : null);
      setSeerrTestOk(
        nextSeerrEnabled && Boolean(secrets.seerr) ? true : null,
      );
      setTautulliTouched(false);
      setTautulliTestOk(
        nextTautulliEnabled && Boolean(secrets.tautulli) ? true : null,
      );
      setGoogleTestOk(
        nextGoogleEnabled && Boolean(secrets.google) && Boolean(googleSearchEngineIdSaved) ? true : null,
      );
      setKeenableTestOk(nextKeenableEnabled && Boolean(secrets.keenable) ? true : null);
      setOpenAiTestOk(nextOpenAiEnabled && Boolean(secrets.openai) ? true : null);
    }

    // Signal that we've applied the persisted settings to local state.
    setSettingsHydrated(true);
    setVaultDirty(false);
  }, [settingsQuery.data?.settings, settingsQuery.data?.secretsPresent]);

  // If a service is already enabled, we want its card to render expanded immediately (no "pop open"
  // after hydration). We still keep animations for user toggles after the first hydrated paint.
  useEffect(() => {
    if (!showCards) return;
    if (!settingsHydrated) return;
    allowCardExpandAnimations.current = true;
  }, [settingsHydrated, showCards]);

  useEffect(() => {
    if (!flashCard) return;
    // Keep the highlight mounted long enough for the full pulse sequence.
    const t = setTimeout(() => setFlashCard(null), 4200);
    return () => clearTimeout(t);
  }, [flashCard]);
  const renderVaultCardFlash = (id: string) => (
    <AnimatePresence initial={false}>
      {flashCard?.id === id ? (
        <motion.div
          key={`${flashCard.nonce}-${id}-glow`}
          className="pointer-events-none absolute inset-0 rounded-3xl"
          initial={{ boxShadow: '0 0 0px rgba(250, 204, 21, 0)' }}
          animate={{
            boxShadow: [
              '0 0 0px rgba(250, 204, 21, 0)',
              '0 0 30px rgba(250, 204, 21, 0.5)',
              '0 0 0px rgba(250, 204, 21, 0)',
              '0 0 30px rgba(250, 204, 21, 0.5)',
              '0 0 0px rgba(250, 204, 21, 0)',
              '0 0 30px rgba(250, 204, 21, 0.5)',
              '0 0 0px rgba(250, 204, 21, 0)',
            ],
          }}
          exit={{ boxShadow: '0 0 0px rgba(250, 204, 21, 0)' }}
          transition={{ duration: 3.8, ease: 'easeInOut' }}
        />
      ) : null}
    </AnimatePresence>
  );

  // Support deep-linking to a specific feature card via hash
  // (for example /vault#vault-radarr or /command-center#command-center-plex-user-monitoring).
  // In Vault mode we wait for hydration so integration cards exist.
  useEffect(() => {
    if (!hashScrollReady) return;
    const hash = location.hash || '';
    const id = hash.startsWith('#') ? hash.slice(1) : hash;
    if (!id) return;
    const el = document.getElementById(id);
    if (!el) return;

    const centerFeatureCard = (behavior: ScrollBehavior) => {
      const rect = el.getBoundingClientRect();
      // Center around the feature heading area instead of the full card height.
      const headingAnchorOffset = Math.min(56, Math.max(0, rect.height / 3));
      const anchorY = rect.top + headingAnchorOffset;
      const targetTop = window.scrollY + anchorY - window.innerHeight / 2;
      window.scrollTo({ top: Math.max(0, targetTop), behavior });
    };

    const rafId = window.requestAnimationFrame(() => {
      centerFeatureCard('smooth');
    });
    // Recenter after async card content expands/collapses.
    const settleId = window.setTimeout(() => centerFeatureCard('smooth'), 320);
    const finalId = window.setTimeout(() => centerFeatureCard('auto'), 900);

    setFlashCard({ id, nonce: Date.now() });

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleId);
      window.clearTimeout(finalId);
    };
  }, [hashScrollReady, location.hash]);

  const [radarrBaseUrl, setRadarrBaseUrl] = useState('http://localhost:7878');
  const [radarrApiKey, setRadarrApiKey] = useState('');
  const [showAddRadarrInstance, setShowAddRadarrInstance] = useState(false);
  const [newRadarrInstanceName, setNewRadarrInstanceName] = useState('');
  const [newRadarrInstanceBaseUrl, setNewRadarrInstanceBaseUrl] =
    useState('http://localhost:7878');
  const [newRadarrInstanceApiKey, setNewRadarrInstanceApiKey] = useState('');

  const [sonarrBaseUrl, setSonarrBaseUrl] = useState('http://localhost:8989');
  const [sonarrApiKey, setSonarrApiKey] = useState('');
  const [showAddSonarrInstance, setShowAddSonarrInstance] = useState(false);
  const [newSonarrInstanceName, setNewSonarrInstanceName] = useState('');
  const [newSonarrInstanceBaseUrl, setNewSonarrInstanceBaseUrl] =
    useState('http://localhost:8989');
  const [newSonarrInstanceApiKey, setNewSonarrInstanceApiKey] = useState('');
  const [editingArrInstanceId, setEditingArrInstanceId] = useState<string | null>(
    null,
  );
  const [editingArrInstanceType, setEditingArrInstanceType] = useState<
    'radarr' | 'sonarr' | null
  >(null);
  const [editingArrInstanceName, setEditingArrInstanceName] = useState('');
  const [editingArrInstanceBaseUrl, setEditingArrInstanceBaseUrl] = useState('');
  const [editingArrInstanceApiKey, setEditingArrInstanceApiKey] = useState('');
  const [editingArrInstanceEnabled, setEditingArrInstanceEnabled] = useState(true);
  const [arrInstanceDeleteDialogOpen, setArrInstanceDeleteDialogOpen] =
    useState(false);
  const [arrInstanceDeleteTarget, setArrInstanceDeleteTarget] = useState<{
    id: string;
    type: 'radarr' | 'sonarr';
    name: string;
  } | null>(null);
  const editingArrInstanceCardRef = useRef<HTMLDivElement | null>(null);

  const [seerrBaseUrl, setSeerrBaseUrl] = useState('http://localhost:5055');
  const [seerrApiKey, setSeerrApiKey] = useState('');

  const [tautulliBaseUrl, setTautulliBaseUrl] = useState(
    'http://localhost:8181',
  );
  const [tautulliApiKey, setTautulliApiKey] = useState('');

  const [tmdbApiKey, setTmdbApiKey] = useState('');

  const [googleSearchEngineId, setGoogleSearchEngineId] = useState('');
  const [googleApiKey, setGoogleApiKey] = useState('');
  const [keenableApiKey, setKeenableApiKey] = useState('');

  const [openAiApiKey, setOpenAiApiKey] = useState('');

  const loadSecretsEnvelopeKey = useCallback(
    async () => await getSecretsEnvelopeKey(),
    [],
  );

  const buildSecretEnvelope = useCallback(async (params: {
    service:
      | 'plex'
      | 'radarr'
      | 'sonarr'
      | 'tmdb'
      | 'seerr'
      | 'tautulli'
      | 'google'
      | 'keenable'
      | 'openai';
    secretField: 'token' | 'apiKey';
    value: string;
  }) => {
    const key = await loadSecretsEnvelopeKey();
    return await createPayloadEnvelope({
      key,
      purpose: `integration.${params.service}.test`,
      service: params.service,
      payload: {
        [params.secretField]: params.value,
      },
    });
  }, [loadSecretsEnvelopeKey]);

  const buildSettingsSecretsEnvelope = async (
    secretsPatch: Record<string, unknown>,
  ) => {
    const key = await loadSecretsEnvelopeKey();
    return await createPayloadEnvelope({
      key,
      purpose: 'settings.secrets',
      payload: {
        secrets: secretsPatch,
      },
    });
  };

  const buildArrInstanceApiKeyEnvelope = useCallback(async (params: {
    service: 'radarr' | 'sonarr';
    operation?: 'create' | 'update';
    value: string;
  }) => {
    const key = await loadSecretsEnvelopeKey();
    return await createPayloadEnvelope({
      key,
      purpose: `arrInstances.${params.service}.${params.operation ?? 'create'}`,
      service: params.service,
      payload: {
        apiKey: params.value,
      },
    });
  }, [loadSecretsEnvelopeKey]);

  const callIntegrationTest = useCallback(async (
    integrationId: IntegrationId,
    body?: Record<string, unknown>,
  ) => {
    try {
      return await testSavedIntegration(integrationId, body ?? {});
    } catch (error) {
      if (error instanceof ApiError) {
        throw new Error(
          readErrorMessage(error.body, error.message || `${integrationId} test failed`),
        );
      }
      throw new Error(`${integrationId} test failed`);
    }
  }, []);

  const buildIntegrationSecretPayload = useCallback(async (params: {
    service:
      | 'plex'
      | 'radarr'
      | 'sonarr'
      | 'tmdb'
      | 'seerr'
      | 'tautulli'
      | 'google'
      | 'keenable'
      | 'openai';
    secretField: 'token' | 'apiKey';
    rawSecret: string;
    secretRef: string;
  }) => {
    const trimmedSecret = params.rawSecret.trim();
    if (trimmedSecret) {
      try {
        return {
          [`${params.secretField}Envelope`]: await buildSecretEnvelope({
            service: params.service,
            secretField: params.secretField,
            value: trimmedSecret,
          }),
        };
      } catch (error) {
        if (!isWebCryptoUnavailableError(error)) throw error;
        return { [params.secretField]: trimmedSecret };
      }
    }
    if (params.secretRef) {
      return { secretRef: params.secretRef };
    }
    return {};
  }, [buildSecretEnvelope]);

  // Service toggle states
  const [radarrEnabled, setRadarrEnabled] = useState(false);
  const [sonarrEnabled, setSonarrEnabled] = useState(false);
  const [seerrEnabled, setSeerrEnabled] = useState(false);
  const [tautulliEnabled, setTautulliEnabled] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [keenableEnabled, setKeenableEnabled] = useState(false);
  const [openAiEnabled, setOpenAiEnabled] = useState(false);

  // Note: enabled toggles are driven by settings (with a legacy fallback above),
  // not by re-auto-enabling whenever secrets exist.

  type TestMode = 'manual' | 'auto' | 'background';
  type StatusPillVariant = 'inactive' | 'test' | 'testing' | 'active';

  // UI state for service connectivity status pills
  const [plexTouched, setPlexTouched] = useState(false);
  const [tmdbTouched, setTmdbTouched] = useState(false);
  const [radarrTouched, setRadarrTouched] = useState(false);
  const [sonarrTouched, setSonarrTouched] = useState(false);
  const [seerrTouched, setSeerrTouched] = useState(false);
  const [tautulliTouched, setTautulliTouched] = useState(false);
  const [googleTouched, setGoogleTouched] = useState(false);
  const [keenableTouched, setKeenableTouched] = useState(false);
  const [openAiTouched, setOpenAiTouched] = useState(false);

  const [plexTestOk, setPlexTestOk] = useState<boolean | null>(null);
  const [tmdbTestOk, setTmdbTestOk] = useState<boolean | null>(null);
  const [radarrTestOk, setRadarrTestOk] = useState<boolean | null>(null);
  const [sonarrTestOk, setSonarrTestOk] = useState<boolean | null>(null);
  const [seerrTestOk, setSeerrTestOk] = useState<boolean | null>(null);
  const [tautulliTestOk, setTautulliTestOk] = useState<boolean | null>(null);
  const [googleTestOk, setGoogleTestOk] = useState<boolean | null>(null);
  const [keenableTestOk, setKeenableTestOk] = useState<boolean | null>(null);
  const [openAiTestOk, setOpenAiTestOk] = useState<boolean | null>(null);

  const [plexIsTesting, setPlexIsTesting] = useState(false);
  const [tmdbIsTesting, setTmdbIsTesting] = useState(false);
  const [radarrIsTesting, setRadarrIsTesting] = useState(false);
  const [sonarrIsTesting, setSonarrIsTesting] = useState(false);
  const [seerrIsTesting, setSeerrIsTesting] = useState(false);
  const [tautulliIsTesting, setTautulliIsTesting] = useState(false);
  const [googleIsTesting, setGoogleIsTesting] = useState(false);
  const [keenableIsTesting, setKeenableIsTesting] = useState(false);
  const [openAiIsTesting, setOpenAiIsTesting] = useState(false);
  const [arrInstanceIsTestingById, setArrInstanceIsTestingById] = useState<
    Record<string, boolean>
  >({});
  const [arrInstanceTestOkById, setArrInstanceTestOkById] = useState<
    Record<string, boolean | null>
  >({});

  // Holds the Plex OAuth poll so leaving the page stops it — the interval is
  // started from a click handler, so there is no effect cleanup to rely on.
  const plexOAuthPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const plexTestRunId = useRef(0);
  const tmdbTestRunId = useRef(0);
  const radarrTestRunId = useRef(0);
  const sonarrTestRunId = useRef(0);
  const seerrTestRunId = useRef(0);
  const tautulliTestRunId = useRef(0);
  const googleTestRunId = useRef(0);
  const keenableTestRunId = useRef(0);
  const openAiTestRunId = useRef(0);

  // Plex OAuth state
  const [isPlexOAuthLoading, setIsPlexOAuthLoading] = useState(false);

  // skipcq: JS-R1005 - OAuth popup flow has multiple guarded states and fallbacks.
  const handlePlexOAuth = useCallback(async () => {
    // Mobile Safari (and some browsers) will block popups if window.open is called
    // after an async boundary. Open a placeholder window synchronously, then
    // navigate it once we have the Plex authUrl.
    const width = 600;
    const height = 700;
    const left = window.screenX + (window.outerWidth - width) / 2;
    const top = window.screenY + (window.outerHeight - height) / 2;
    const features = `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
    const popup = window.open('about:blank', 'PlexAuth', features);

    if (!popup) {
      toast.error('Popup blocked. Please allow popups to sign in with Plex.');
      return;
    }

    try {
      popup.document.title = 'Plex Login';
      popup.document.body.innerHTML =
        '<div style="font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; padding: 24px;">Loading Plex login…</div>';
    } catch {
      // Cross-origin / sandboxed environments may block access. Safe to ignore.
    }

    setIsPlexOAuthLoading(true);
    const toastId = toast.loading('Opening Plex login...');

    try {
      // Step 1: Create a PIN
      let pinData: Awaited<ReturnType<typeof createPlexPin>>;
      try {
        pinData = await createPlexPin();
      } catch {
        throw new Error('Failed to create Plex PIN');
      }

      const { id: pinId, authUrl } = pinData;

      // Step 2: Navigate the pre-opened window/tab to Plex auth.
      try {
        popup.location.href = authUrl;
      } catch {
        // Fallback: if we cannot set location for some reason, open a new tab.
        window.open(authUrl, '_blank', 'noopener,noreferrer');
      }

      toast.info('Login with Plex in the opened window/tab', { id: toastId });

      // Step 3: Poll for the auth token
      let attempts = 0;
      const maxAttempts = 60; // 60 attempts * 2 seconds = 2 minutes max

      const closePopupSafely = () => {
        try {
          popup.close();
        } catch {
          // ignore
        }
      };

      const completePolling = (
        pollIntervalId: ReturnType<typeof setInterval>,
        message: string,
        options?: { closePopup?: boolean; success?: boolean },
      ) => {
        clearInterval(pollIntervalId);
        plexOAuthPollRef.current = null;
        if (options?.closePopup) {
          closePopupSafely();
        }
        setIsPlexOAuthLoading(false);
        if (options?.success) {
          toast.success(message, { id: toastId });
          return;
        }
        toast.error(message, { id: toastId });
      };

      const pollForAuthToken = async (pollIntervalId: ReturnType<typeof setInterval>) => {
        attempts += 1;

        if (popup.closed) {
          completePolling(pollIntervalId, 'Login cancelled');
          return;
        }

        if (attempts >= maxAttempts) {
          completePolling(pollIntervalId, 'Login timed out. Please try again.', {
            closePopup: true,
          });
          return;
        }

        try {
          const checkData = await checkPlexPin(pinId);
          if (!checkData.authToken) return;
          setPlexTouched(true);
          setPlexTestOk(null);
          setPlexToken(checkData.authToken);
          const suggestedBaseUrl = String(checkData.suggestedBaseUrl ?? '').trim();
          if (suggestedBaseUrl) {
            setPlexBaseUrl(suggestedBaseUrl);
          }
          completePolling(
            pollIntervalId,
            suggestedBaseUrl
              ? `Connected to Plex. Server URL auto-detected: ${suggestedBaseUrl}`
              : 'Connected to Plex.',
            {
            closePopup: true,
            success: true,
            },
          );
        } catch {
          // Continue polling on transient errors.
        }
      };

      const pollInterval = setInterval(() => {
        runAsyncTask(pollForAuthToken(pollInterval));
      }, 2000); // Poll every 2 seconds
      plexOAuthPollRef.current = pollInterval;

    } catch {
      try {
        popup.close();
      } catch {
        // ignore
      }
      setIsPlexOAuthLoading(false);
      toast.error('Couldn’t start Plex login. Please try again.', { id: toastId });
    }
  }, []);

  // Leaving Vault mid-login otherwise leaves the 2s poll running for the rest
  // of its attempt budget, still hitting the API and still toasting about a
  // page the user is no longer on.
  useEffect(() => {
    return () => {
      if (plexOAuthPollRef.current === null) return;
      clearInterval(plexOAuthPollRef.current);
      plexOAuthPollRef.current = null;
    };
  }, []);

  // skipcq: JS-R1005 - Save mutation performs diffing and conditional secret envelope writes.
  const saveMutation = useMutation({
    // skipcq: JS-R1005 - Intentional branch-heavy settings merge logic.
    mutationFn: async () => {
      const currentSettings = settingsQuery.data?.settings ?? {};
      const settingsPatch: Record<string, unknown> = {};
      const secretsPatch: Record<string, unknown> = {};

      const nextPlexBaseUrl = plexBaseUrl.trim();

      const curPlexBaseUrl = readString(currentSettings, 'plex.baseUrl');

      const plexBaseUrlChanged = Boolean(nextPlexBaseUrl) && nextPlexBaseUrl !== curPlexBaseUrl;

      const plexSettings: Record<string, unknown> = {};
      if (plexBaseUrlChanged) plexSettings.baseUrl = nextPlexBaseUrl;
      if (Object.keys(plexSettings).length) settingsPatch.plex = plexSettings;

      const plexTokenTrimmed = plexToken.trim();
      const plexTokenChanged = Boolean(plexTokenTrimmed);

      // Optional services (diff-based patches; only when toggled on)
      const curRadarrBaseUrl = readString(currentSettings, 'radarr.baseUrl');
      const curSonarrBaseUrl = readString(currentSettings, 'sonarr.baseUrl');
      const curSeerrBaseUrl = readString(currentSettings, 'seerr.baseUrl');
      const curTautulliBaseUrl = readString(
        currentSettings,
        'tautulli.baseUrl',
      );
      const curGoogleSearchEngineId = readString(currentSettings, 'google.searchEngineId');

      const curRadarrEnabled =
        readBool(currentSettings, 'radarr.enabled') ?? Boolean(secretsPresent.radarr);
      const curSonarrEnabled =
        readBool(currentSettings, 'sonarr.enabled') ?? Boolean(secretsPresent.sonarr);
      const curSeerrEnabled =
        readBool(currentSettings, 'seerr.enabled') ?? Boolean(secretsPresent.seerr);
      const curTautulliEnabled =
        readBool(currentSettings, 'tautulli.enabled') ??
        Boolean(secretsPresent.tautulli);
      const curGoogleEnabled =
        readBool(currentSettings, 'google.enabled') ?? Boolean(secretsPresent.google);
      const curKeenableEnabled = readBool(currentSettings, 'keenable.enabled') ?? false;
      const curOpenAiEnabled =
        readBool(currentSettings, 'openai.enabled') ?? Boolean(secretsPresent.openai);

      const nextRadarrBaseUrl = radarrBaseUrl.trim();
      const nextSonarrBaseUrl = sonarrBaseUrl.trim();
      const nextSeerrBaseUrl = seerrBaseUrl.trim();
      const nextTautulliBaseUrl = tautulliBaseUrl.trim();
      const nextGoogleSearchEngineId = googleSearchEngineId.trim();

      const radarrEnabledChanged = radarrEnabled !== curRadarrEnabled;
      const sonarrEnabledChanged = sonarrEnabled !== curSonarrEnabled;
      const seerrEnabledChanged = seerrEnabled !== curSeerrEnabled;
      const tautulliEnabledChanged = tautulliEnabled !== curTautulliEnabled;
      const googleEnabledChanged = googleEnabled !== curGoogleEnabled;
      const openAiEnabledChanged = openAiEnabled !== curOpenAiEnabled;

      const radarrBaseChanged =
        radarrEnabled && Boolean(nextRadarrBaseUrl) && nextRadarrBaseUrl !== curRadarrBaseUrl;
      const sonarrBaseChanged =
        sonarrEnabled && Boolean(nextSonarrBaseUrl) && nextSonarrBaseUrl !== curSonarrBaseUrl;
      const seerrBaseChanged =
        seerrEnabled &&
        Boolean(nextSeerrBaseUrl) &&
        nextSeerrBaseUrl !== curSeerrBaseUrl;
      const tautulliBaseChanged =
        tautulliEnabled &&
        Boolean(nextTautulliBaseUrl) &&
        nextTautulliBaseUrl !== curTautulliBaseUrl;
      const googleIdChanged =
        googleEnabled &&
        Boolean(nextGoogleSearchEngineId) &&
        nextGoogleSearchEngineId !== curGoogleSearchEngineId;

      const radarrSettings: Record<string, unknown> = {};
      if (radarrEnabledChanged) radarrSettings.enabled = radarrEnabled;
      if (radarrBaseChanged) radarrSettings.baseUrl = nextRadarrBaseUrl;
      if (Object.keys(radarrSettings).length) settingsPatch.radarr = radarrSettings;

      const sonarrSettings: Record<string, unknown> = {};
      if (sonarrEnabledChanged) sonarrSettings.enabled = sonarrEnabled;
      if (sonarrBaseChanged) sonarrSettings.baseUrl = nextSonarrBaseUrl;
      if (Object.keys(sonarrSettings).length) settingsPatch.sonarr = sonarrSettings;

      const seerrSettings: Record<string, unknown> = {};
      if (seerrEnabledChanged) seerrSettings.enabled = seerrEnabled;
      if (seerrBaseChanged) seerrSettings.baseUrl = nextSeerrBaseUrl;
      if (Object.keys(seerrSettings).length) settingsPatch.seerr = seerrSettings;

      const tautulliSettings: Record<string, unknown> = {};
      if (tautulliEnabledChanged) tautulliSettings.enabled = tautulliEnabled;
      if (tautulliBaseChanged) tautulliSettings.baseUrl = nextTautulliBaseUrl;
      if (Object.keys(tautulliSettings).length) {
        settingsPatch.tautulli = tautulliSettings;
      }

      const googleSettings: Record<string, unknown> = {};
      if (googleEnabledChanged) googleSettings.enabled = googleEnabled;
      if (googleIdChanged) googleSettings.searchEngineId = nextGoogleSearchEngineId;
      if (Object.keys(googleSettings).length) settingsPatch.google = googleSettings;

      if (keenableEnabled !== curKeenableEnabled) {
        settingsPatch.keenable = { enabled: keenableEnabled };
      }

      const openAiSettings: Record<string, unknown> = {};
      if (openAiEnabledChanged) openAiSettings.enabled = openAiEnabled;
      if (Object.keys(openAiSettings).length) settingsPatch.openai = openAiSettings;

      if (plexTokenChanged) {
        secretsPatch.plex = { token: plexTokenTrimmed };
      }

      const tmdbKeyTrimmed = tmdbApiKey.trim();
      const tmdbKeyChanged = Boolean(tmdbKeyTrimmed);
      if (tmdbKeyChanged) {
        secretsPatch.tmdb = { apiKey: tmdbKeyTrimmed };
      }

      const radarrKeyTrimmed = radarrApiKey.trim();
      const radarrKeyChanged = radarrEnabled && Boolean(radarrKeyTrimmed);
      if (radarrKeyChanged) {
        secretsPatch.radarr = { apiKey: radarrKeyTrimmed };
      }

      const sonarrKeyTrimmed = sonarrApiKey.trim();
      const sonarrKeyChanged = sonarrEnabled && Boolean(sonarrKeyTrimmed);
      if (sonarrKeyChanged) {
        secretsPatch.sonarr = { apiKey: sonarrKeyTrimmed };
      }

      const seerrKeyTrimmed = seerrApiKey.trim();
      const seerrKeyChanged =
        seerrEnabled && Boolean(seerrKeyTrimmed);
      if (seerrKeyChanged) {
        secretsPatch.seerr = { apiKey: seerrKeyTrimmed };
      }

      const tautulliKeyTrimmed = tautulliApiKey.trim();
      const tautulliKeyChanged =
        tautulliEnabled && Boolean(tautulliKeyTrimmed);
      if (tautulliKeyChanged) {
        secretsPatch.tautulli = { apiKey: tautulliKeyTrimmed };
      }

      const googleKeyTrimmed = googleApiKey.trim();
      const googleKeyChanged = googleEnabled && Boolean(googleKeyTrimmed);
      if (googleKeyChanged) {
        secretsPatch.google = { apiKey: googleKeyTrimmed };
      }

      const keenableKeyTrimmed = keenableApiKey.trim();
      const keenableKeyChanged = keenableEnabled && Boolean(keenableKeyTrimmed);
      if (keenableKeyChanged) {
        secretsPatch.keenable = { apiKey: keenableKeyTrimmed };
      }

      const openAiKeyTrimmed = openAiApiKey.trim();
      const openAiKeyChanged = openAiEnabled && Boolean(openAiKeyTrimmed);
      if (openAiKeyChanged) {
        secretsPatch.openai = { apiKey: openAiKeyTrimmed };
      }

      // --- Pre-save validation (only for changed items) ---
      // Plex: validate if any Plex field changed (settings or token)
      const plexChanged = plexBaseUrlChanged || plexTokenChanged;
      if (plexChanged) {
        const payload = {
          baseUrl: nextPlexBaseUrl || curPlexBaseUrl,
        };
        if (!payload.baseUrl) throw new Error('Please enter Plex Base URL');
        if (!plexTokenChanged && !secretsPresent.plex) {
          throw new Error('Please enter Plex Token');
        }
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'plex',
          secretField: 'token',
          rawSecret: plexTokenTrimmed,
          secretRef: secretRefs.plex ?? '',
        });
        await callIntegrationTest('plex', { ...payload, ...secretPayload });
      }

      // Radarr: validate if baseUrl/apiKey changed (and enabled)
      const radarrBecameEnabled = radarrEnabled && !curRadarrEnabled;
      if (radarrEnabled && (radarrBecameEnabled || radarrBaseChanged || radarrKeyChanged)) {
        if (!nextRadarrBaseUrl) throw new Error('Please enter Radarr Base URL');
        if (!radarrKeyChanged && !secretsPresent.radarr)
          throw new Error('Please enter Radarr API Key');
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'radarr',
          secretField: 'apiKey',
          rawSecret: radarrKeyTrimmed,
          secretRef: secretRefs.radarr ?? '',
        });
        await callIntegrationTest('radarr', {
          baseUrl: nextRadarrBaseUrl,
          ...secretPayload,
        }).catch(() => {
          throw new Error('Radarr credentials are incorrect.');
        });
      }

      // Sonarr: validate if baseUrl/apiKey changed (and enabled)
      const sonarrBecameEnabled = sonarrEnabled && !curSonarrEnabled;
      if (sonarrEnabled && (sonarrBecameEnabled || sonarrBaseChanged || sonarrKeyChanged)) {
        if (!nextSonarrBaseUrl) throw new Error('Please enter Sonarr Base URL');
        if (!sonarrKeyChanged && !secretsPresent.sonarr)
          throw new Error('Please enter Sonarr API Key');
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'sonarr',
          secretField: 'apiKey',
          rawSecret: sonarrKeyTrimmed,
          secretRef: secretRefs.sonarr ?? '',
        });
        await callIntegrationTest('sonarr', {
          baseUrl: nextSonarrBaseUrl,
          ...secretPayload,
        }).catch(() => {
          throw new Error('Sonarr credentials are incorrect.');
        });
      }

      // Seerr: validate if baseUrl/apiKey changed (and enabled)
      const seerrBecameEnabled = seerrEnabled && !curSeerrEnabled;
      if (
        seerrEnabled &&
        (seerrBecameEnabled || seerrBaseChanged || seerrKeyChanged)
      ) {
        if (!nextSeerrBaseUrl) throw new Error('Please enter Seerr Base URL');
        if (!seerrKeyChanged && !secretsPresent.seerr) {
          throw new Error('Please enter Seerr API Key');
        }
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'seerr',
          secretField: 'apiKey',
          rawSecret: seerrKeyTrimmed,
          secretRef: secretRefs.seerr ?? '',
        });
        await callIntegrationTest('seerr', {
          baseUrl: nextSeerrBaseUrl,
          ...secretPayload,
        }).catch(() => {
          throw new Error('Seerr credentials are incorrect.');
        });
      }

      // Tautulli: validate if baseUrl/apiKey changed (and enabled)
      const tautulliBecameEnabled = tautulliEnabled && !curTautulliEnabled;
      if (
        tautulliEnabled &&
        (tautulliBecameEnabled || tautulliBaseChanged || tautulliKeyChanged)
      ) {
        if (!nextTautulliBaseUrl) {
          throw new Error('Please enter Tautulli Base URL');
        }
        if (!tautulliKeyChanged && !secretsPresent.tautulli) {
          throw new Error('Please enter Tautulli API Key');
        }
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'tautulli',
          secretField: 'apiKey',
          rawSecret: tautulliKeyTrimmed,
          secretRef: secretRefs.tautulli ?? '',
        });
        await callIntegrationTest('tautulli', {
          baseUrl: nextTautulliBaseUrl,
          ...secretPayload,
        }).catch(() => {
          throw new Error('Tautulli credentials are incorrect.');
        });
      }

      // Google: validate if searchEngineId/apiKey changed (and enabled)
      const googleBecameEnabled = googleEnabled && !curGoogleEnabled;
      if (googleEnabled && (googleBecameEnabled || googleIdChanged || googleKeyChanged)) {
        if (!nextGoogleSearchEngineId) throw new Error('Please enter Google Search Engine ID');
        if (!googleKeyChanged && !secretsPresent.google) throw new Error('Please enter Google API Key');
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'google',
          secretField: 'apiKey',
          rawSecret: googleKeyTrimmed,
          secretRef: secretRefs.google ?? '',
        });
        await callIntegrationTest('google', {
          cseId: nextGoogleSearchEngineId,
          ...secretPayload,
        }).catch(() => {
          throw new Error('Google credentials are incorrect.');
        });
      }

      // Keenable: validate if apiKey changed (and enabled)
      const keenableBecameEnabled = keenableEnabled && !curKeenableEnabled;
      if (keenableEnabled && (keenableBecameEnabled || keenableKeyChanged)) {
        if (!keenableKeyChanged && !secretsPresent.keenable) throw new Error('Please enter Keenable API Key');
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'keenable',
          secretField: 'apiKey',
          rawSecret: keenableKeyTrimmed,
          secretRef: secretRefs.keenable ?? '',
        });
        await callIntegrationTest('keenable', {
          ...secretPayload,
        }).catch((error: unknown) => {
          throw new Error(describeKeenableTestError(error));
        });
      }

      // OpenAI: validate if apiKey changed (and enabled)
      const openAiBecameEnabled = openAiEnabled && !curOpenAiEnabled;
      if (openAiEnabled && (openAiBecameEnabled || openAiKeyChanged)) {
        if (!openAiKeyChanged && !secretsPresent.openai) throw new Error('Please enter OpenAI API Key');
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'openai',
          secretField: 'apiKey',
          rawSecret: openAiKeyTrimmed,
          secretRef: secretRefs.openai ?? '',
        });
        await callIntegrationTest('openai', {
          ...secretPayload,
        }).catch(() => {
          throw new Error('OpenAI API key is invalid.');
        });
      }

      // TMDB: validate if apiKey changed
      if (tmdbKeyChanged) {
        const secretPayload = await buildIntegrationSecretPayload({
          service: 'tmdb',
          secretField: 'apiKey',
          rawSecret: tmdbKeyTrimmed,
          secretRef: secretRefs.tmdb ?? '',
        });
        await callIntegrationTest('tmdb', {
          ...secretPayload,
        }).catch(() => {
          throw new Error('TMDB API key is invalid.');
        });
      }

      const hasSecrets = Object.keys(secretsPatch).length > 0;
      let secretsEnvelope: Awaited<ReturnType<typeof buildSettingsSecretsEnvelope>> | undefined;
      let plaintextSecretsFallback: Record<string, unknown> | undefined;
      if (hasSecrets) {
        try {
          secretsEnvelope = await buildSettingsSecretsEnvelope(secretsPatch);
        } catch (envelopeError) {
          if (!isWebCryptoUnavailableError(envelopeError)) throw envelopeError;
          plaintextSecretsFallback = secretsPatch;
        }
      }

      return await putSettings({
        settings: Object.keys(settingsPatch).length ? settingsPatch : undefined,
        ...(secretsEnvelope ? { secretsEnvelope } : {}),
        ...(plaintextSecretsFallback ? { secrets: plaintextSecretsFallback } : {}),
      });
    },
    onSuccess: async () => {
      setVaultDirty(false);
      // Clear secret inputs after save (they are never shown again).
      setPlexToken('');
      setRadarrApiKey('');
      setSonarrApiKey('');
      setSeerrApiKey('');
      setTautulliApiKey('');
      setTmdbApiKey('');
      setGoogleApiKey('');
      setKeenableApiKey('');
      setOpenAiApiKey('');

      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      toast.success(`${pageTitle} updated.`);
    },
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : `Failed to save ${pageTitle} changes`,
      );
    },
  });

  const validateArrInstanceApiKey = useCallback(
    async (params: {
      type: 'radarr' | 'sonarr';
      baseUrl: string;
      apiKey?: string;
    }) => {
      const apiKey = (params.apiKey ?? '').trim();
      if (!apiKey) return;

      const secretPayload = await buildIntegrationSecretPayload({
        service: params.type,
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: '',
      });

      try {
        await callIntegrationTest(params.type, {
          baseUrl: params.baseUrl.trim(),
          ...secretPayload,
        });
      } catch (error) {
        const serviceLabel = params.type === 'radarr' ? 'Radarr' : 'Sonarr';
        const message = error instanceof Error ? error.message : String(error);
        const lower = message.toLowerCase();
        const looksLikeAuthError =
          lower.includes('401') ||
          lower.includes('403') ||
          lower.includes('unauthorized') ||
          lower.includes('api key') ||
          lower.includes('apikey');
        if (looksLikeAuthError) {
          throw new Error(`Invalid API key for ${serviceLabel}.`);
        }
        throw new Error(message || `Failed to validate ${serviceLabel} API key.`);
      }
    },
    [buildIntegrationSecretPayload, callIntegrationTest],
  );

  const createArrInstanceMutation = useMutation({
    mutationFn: async (
      params: Parameters<typeof createArrInstance>[0] & {
        apiKeyForValidation?: string;
      },
    ) => {
      await validateArrInstanceApiKey({
        type: params.type,
        baseUrl: params.baseUrl,
        apiKey: params.apiKeyForValidation,
      });
      const payload = { ...params };
      delete payload.apiKeyForValidation;
      return await createArrInstance(payload);
    },
    onSuccess: async (data, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['arr-instances'] });
      setArrInstanceTestOkById((current) => ({
        ...current,
        [data.instance.id]: true,
      }));
      const label = variables.type === 'radarr' ? 'Radarr' : 'Sonarr';
      toast.success(`${label} instance "${data.instance.name}" added.`);
      if (variables.type === 'radarr') {
        setShowAddRadarrInstance(false);
        setNewRadarrInstanceName('');
        setNewRadarrInstanceBaseUrl('http://localhost:7878');
        setNewRadarrInstanceApiKey('');
      } else {
        setShowAddSonarrInstance(false);
        setNewSonarrInstanceName('');
        setNewSonarrInstanceBaseUrl('http://localhost:8989');
        setNewSonarrInstanceApiKey('');
      }
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        toast.error(readErrorMessage(error.body, error.message || 'Failed to add ARR instance'));
        return;
      }
      toast.error(error instanceof Error ? error.message : 'Failed to add ARR instance');
    },
  });

  const updateArrInstanceMutation = useMutation({
    mutationFn: async (params: {
      id: string;
      type: 'radarr' | 'sonarr';
      name: string;
      baseUrl: string;
      enabled: boolean;
      apiKey?: string;
    }) => {
      const patch: Parameters<typeof updateArrInstance>[1] = {
        name: params.name,
        baseUrl: params.baseUrl,
        enabled: params.enabled,
      };
      const apiKey = (params.apiKey ?? '').trim();
      if (apiKey) {
        await validateArrInstanceApiKey({
          type: params.type,
          baseUrl: params.baseUrl,
          apiKey,
        });
        patch.apiKeyEnvelope = await buildArrInstanceApiKeyEnvelope({
          service: params.type,
          operation: 'update',
          value: apiKey,
        });
      }
      return await updateArrInstance(params.id, patch);
    },
    onSuccess: async (data, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['arr-instances'] });
      if ((variables.apiKey ?? '').trim()) {
        setArrInstanceTestOkById((current) => ({
          ...current,
          [data.instance.id]: true,
        }));
      }
      const label = variables.type === 'radarr' ? 'Radarr' : 'Sonarr';
      toast.success(`${label} instance "${data.instance.name}" updated.`);
      setEditingArrInstanceApiKey('');
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        toast.error(
          readErrorMessage(error.body, error.message || 'Failed to update ARR instance'),
        );
        return;
      }
      toast.error(error instanceof Error ? error.message : 'Failed to update ARR instance');
    },
  });

  const deleteArrInstanceMutation = useMutation({
    mutationFn: async (params: {
      id: string;
      type: 'radarr' | 'sonarr';
      name: string;
    }) => {
      await deleteArrInstance(params.id);
      return params;
    },
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: ['arr-instances'] });
      const label = data.type === 'radarr' ? 'Radarr' : 'Sonarr';
      toast.success(`${label} instance "${data.name}" deleted.`);
      if (editingArrInstanceId === data.id) {
        setEditingArrInstanceId(null);
        setEditingArrInstanceType(null);
        setEditingArrInstanceName('');
        setEditingArrInstanceBaseUrl('');
        setEditingArrInstanceApiKey('');
      }
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        toast.error(
          readErrorMessage(error.body, error.message || 'Failed to delete ARR instance'),
        );
        return;
      }
      toast.error(error instanceof Error ? error.message : 'Failed to delete ARR instance');
    },
  });

  const isCreatingRadarrInstance =
    createArrInstanceMutation.isPending &&
    createArrInstanceMutation.variables?.type === 'radarr';
  const isCreatingSonarrInstance =
    createArrInstanceMutation.isPending &&
    createArrInstanceMutation.variables?.type === 'sonarr';
  const isUpdatingEditingArrInstance =
    updateArrInstanceMutation.isPending &&
    updateArrInstanceMutation.variables?.id === editingArrInstanceId;
  const isDeletingEditingArrInstance =
    deleteArrInstanceMutation.isPending &&
    deleteArrInstanceMutation.variables?.id === editingArrInstanceId;

  const integrationEnabledMutation = useMutation({
    mutationFn: async (params: {
      integration: 'radarr' | 'sonarr' | 'seerr' | 'tautulli' | 'google' | 'keenable' | 'openai';
      enabled: boolean;
    }) =>
      putSettings({
        settings: {
          [params.integration]: { enabled: params.enabled },
        },
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(['settings'], data);
    },
  });

  const handleSave = useCallback(() => {
    saveMutation.mutate();
  }, [saveMutation]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testPlexConnection = useCallback(async (mode: TestMode = 'manual'): Promise<boolean | null> => {
    const toastId = mode === 'manual' ? toast.loading('Testing Plex connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const baseUrl = plexBaseUrl.trim();
      const token = plexToken.trim();

      if (!baseUrl) {
        showError('Please enter Plex Base URL', { immediate: true });
        return null;
      }
      if (!secretsPresent.plex && !token) {
        showError('Please enter Plex Token', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'plex',
        secretField: 'token',
        rawSecret: token,
        secretRef: secretRefs.plex ?? '',
      });
      await callIntegrationTest('plex', { baseUrl, ...secretPayload });
      showSuccess('Connected to Plex.');
      return true;
    } catch {
      showError('Plex credentials are incorrect.');
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    plexBaseUrl,
    plexToken,
    secretRefs.plex,
    secretsPresent.plex,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testRadarrConnection = useCallback(async (mode: TestMode = 'manual'): Promise<boolean | null> => {
    const toastId = mode === 'manual' ? toast.loading('Testing Radarr connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const baseUrl = radarrBaseUrl.trim();
      const apiKey = radarrApiKey.trim();

      if (!baseUrl) {
        showError('Please enter Radarr Base URL', { immediate: true });
        return null;
      }
      if (!secretsPresent.radarr && !apiKey) {
        showError('Please enter Radarr API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'radarr',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.radarr ?? '',
      });
      await callIntegrationTest('radarr', { baseUrl, ...secretPayload });
      if (mode === 'manual') showSuccess('Connected to Radarr.');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const lower = msg.toLowerCase();
      if (
        lower.includes('http 401') ||
        lower.includes('http 403') ||
        lower.includes('unauthorized')
      ) {
        showError('Radarr API key is incorrect.');
      } else if (
        lower.includes('timeout') ||
        lower.includes('econnrefused') ||
        lower.includes('enotfound') ||
        lower.includes('failed to fetch') ||
        lower.includes('fetch failed')
      ) {
        showError('Couldn’t reach Radarr. Check the URL.');
      } else {
        showError('Couldn’t connect to Radarr. Check the URL and API key.');
      }
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    radarrApiKey,
    radarrBaseUrl,
    secretRefs.radarr,
    secretsPresent.radarr,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testSonarrConnection = useCallback(async (mode: TestMode = 'manual'): Promise<boolean | null> => {
    const toastId = mode === 'manual' ? toast.loading('Testing Sonarr connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const baseUrl = sonarrBaseUrl.trim();
      const apiKey = sonarrApiKey.trim();

      if (!baseUrl) {
        showError('Please enter Sonarr Base URL', { immediate: true });
        return null;
      }
      if (!secretsPresent.sonarr && !apiKey) {
        showError('Please enter Sonarr API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'sonarr',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.sonarr ?? '',
      });
      await callIntegrationTest('sonarr', { baseUrl, ...secretPayload });
      if (mode === 'manual') showSuccess('Connected to Sonarr.');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const lower = msg.toLowerCase();
      if (
        lower.includes('http 401') ||
        lower.includes('http 403') ||
        lower.includes('unauthorized')
      ) {
        showError('Sonarr API key is incorrect.');
      } else if (
        lower.includes('timeout') ||
        lower.includes('econnrefused') ||
        lower.includes('enotfound') ||
        lower.includes('failed to fetch') ||
        lower.includes('fetch failed')
      ) {
        showError('Couldn’t reach Sonarr. Check the URL.');
      } else {
        showError('Couldn’t connect to Sonarr. Check the URL and API key.');
      }
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    secretRefs.sonarr,
    secretsPresent.sonarr,
    sonarrApiKey,
    sonarrBaseUrl,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testSeerrConnection = useCallback(async (
    mode: TestMode = 'manual',
  ): Promise<boolean | null> => {
    const toastId =
      mode === 'manual' ? toast.loading('Testing Seerr connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const baseUrl = seerrBaseUrl.trim();
      const apiKey = seerrApiKey.trim();

      if (!baseUrl) {
        showError('Please enter Seerr Base URL', { immediate: true });
        return null;
      }
      if (!secretsPresent.seerr && !apiKey) {
        showError('Please enter Seerr API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'seerr',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.seerr ?? '',
      });
      await callIntegrationTest('seerr', { baseUrl, ...secretPayload });
      if (mode === 'manual') showSuccess('Connected to Seerr.');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const lower = msg.toLowerCase();
      if (
        lower.includes('http 401') ||
        lower.includes('http 403') ||
        lower.includes('unauthorized')
      ) {
        showError('Seerr API key is incorrect.');
      } else if (
        lower.includes('timeout') ||
        lower.includes('econnrefused') ||
        lower.includes('enotfound') ||
        lower.includes('failed to fetch') ||
        lower.includes('fetch failed')
      ) {
        showError('Couldn’t reach Seerr. Check the URL.');
      } else {
        showError('Couldn’t connect to Seerr. Check the URL and API key.');
      }
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    seerrApiKey,
    seerrBaseUrl,
    secretRefs.seerr,
    secretsPresent.seerr,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testTautulliConnection = useCallback(async (
    mode: TestMode = 'manual',
  ): Promise<boolean | null> => {
    const toastId =
      mode === 'manual'
        ? toast.loading('Testing Tautulli connection...')
        : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const baseUrl = tautulliBaseUrl.trim();
      const apiKey = tautulliApiKey.trim();

      if (!baseUrl) {
        showError('Please enter Tautulli Base URL', { immediate: true });
        return null;
      }
      if (!secretsPresent.tautulli && !apiKey) {
        showError('Please enter Tautulli API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'tautulli',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.tautulli ?? '',
      });
      await callIntegrationTest('tautulli', { baseUrl, ...secretPayload });
      if (mode === 'manual') showSuccess('Connected to Tautulli.');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const lower = msg.toLowerCase();
      if (
        lower.includes('http 401') ||
        lower.includes('http 403') ||
        lower.includes('unauthorized') ||
        lower.includes('invalid apikey')
      ) {
        showError('Tautulli API key is incorrect.');
      } else if (
        lower.includes('timeout') ||
        lower.includes('econnrefused') ||
        lower.includes('enotfound') ||
        lower.includes('failed to fetch') ||
        lower.includes('fetch failed')
      ) {
        showError('Couldn’t reach Tautulli. Check the URL.');
      } else {
        showError('Couldn’t connect to Tautulli. Check the URL and API key.');
      }
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    secretRefs.tautulli,
    secretsPresent.tautulli,
    tautulliApiKey,
    tautulliBaseUrl,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testTmdbConnection = useCallback(async (mode: TestMode = 'manual'): Promise<boolean | null> => {
    const toastId = mode === 'manual' ? toast.loading('Testing TMDB connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const apiKey = tmdbApiKey.trim();
      if (!secretsPresent.tmdb && !apiKey) {
        showError('Please enter TMDB API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'tmdb',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.tmdb ?? '',
      });
      await callIntegrationTest('tmdb', secretPayload);
      showSuccess('Connected to TMDB.');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const lower = msg.toLowerCase();
      if (lower.includes('http 401') || lower.includes('invalid api key') || lower.includes('unauthorized')) {
        showError('TMDB API key is invalid.');
      } else {
        showError('Couldn’t connect to TMDB.');
      }
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    secretRefs.tmdb,
    secretsPresent.tmdb,
    tmdbApiKey,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testGoogleConnection = useCallback(async (mode: TestMode = 'manual'): Promise<boolean | null> => {
    const toastId = mode === 'manual' ? toast.loading('Testing Google Search connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const cseId = googleSearchEngineId.trim();
      const apiKey = googleApiKey.trim();

      if (!cseId) {
        showError('Please enter Google Search Engine ID', { immediate: true });
        return null;
      }
      if (!secretsPresent.google && !apiKey) {
        showError('Please enter Google API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'google',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.google ?? '',
      });
      await callIntegrationTest('google', { cseId, ...secretPayload });
      if (mode === 'manual') showSuccess('Connected to Google Search.');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const lower = msg.toLowerCase();
      if (lower.includes('http 401') || lower.includes('http 403') || lower.includes('unauthorized')) {
        showError('Google Search credentials are incorrect.');
      } else {
        showError('Couldn’t connect to Google Search. Check your API key and Search Engine ID.');
      }
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    googleApiKey,
    googleSearchEngineId,
    secretRefs.google,
    secretsPresent.google,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testKeenableConnection = useCallback(async (mode: TestMode = 'manual'): Promise<boolean | null> => {
    const toastId = mode === 'manual' ? toast.loading('Testing Keenable Search connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const apiKey = keenableApiKey.trim();

      if (!secretsPresent.keenable && !apiKey) {
        showError('Please enter Keenable API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'keenable',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.keenable ?? '',
      });
      await callIntegrationTest('keenable', { ...secretPayload });
      if (mode === 'manual') showSuccess('Connected to Keenable Search.');
      return true;
    } catch (error) {
      showError(describeKeenableTestError(error));
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    keenableApiKey,
    secretRefs.keenable,
    secretsPresent.keenable,
  ]);

  // skipcq: JS-R1005 - Connection test handles transport, retries, and UX states.
  const testOpenAiConnection = useCallback(async (mode: TestMode = 'manual'): Promise<boolean | null> => {
    const toastId = mode === 'manual' ? toast.loading('Testing OpenAI connection...') : undefined;
    const startedAt = Date.now();
    const showError = (message: string, opts?: { immediate?: boolean }) => {
      if (mode === 'background') return;
      const doToast = () => {
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };
      if (opts?.immediate) {
        doToast();
        return;
      }
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };
    const showSuccess = (message: string) => {
      if (!toastId) return;
      const doToast = () => toast.success(message, { id: toastId });
      const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
      if (remaining) setTimeout(doToast, remaining);
      else doToast();
    };

    try {
      const apiKey = openAiApiKey.trim();
      if (!secretsPresent.openai && !apiKey) {
        showError('Please enter OpenAI API Key', { immediate: true });
        return null;
      }

      const secretPayload = await buildIntegrationSecretPayload({
        service: 'openai',
        secretField: 'apiKey',
        rawSecret: apiKey,
        secretRef: secretRefs.openai ?? '',
      });
      await callIntegrationTest('openai', secretPayload);
      if (mode === 'manual') showSuccess('Connected to OpenAI.');
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const lower = msg.toLowerCase();
      if (lower.includes('http 401') || lower.includes('incorrect api key') || lower.includes('unauthorized')) {
        showError('OpenAI API key is invalid.');
      } else if (lower.includes('http 429') || lower.includes('rate')) {
        showError('OpenAI is rate-limiting requests. Please try again.');
      } else {
        showError('Couldn’t connect to OpenAI.');
      }
      return false;
    }
  }, [
    buildIntegrationSecretPayload,
    callIntegrationTest,
    openAiApiKey,
    secretRefs.openai,
    secretsPresent.openai,
  ]);

  const runPlexTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++plexTestRunId.current;
    const startedAt = Date.now();
    setPlexIsTesting(true);
    const result = await testPlexConnection(mode);
    if (plexTestRunId.current !== runId) return null;

    // UX: keep "Testing" visible for at least 1s (so it never flashes instantly).
    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (plexTestRunId.current !== runId) return null;
      }
    }

    setPlexIsTesting(false);
    if (typeof result === 'boolean') setPlexTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testPlexConnection]);

  const runTmdbTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++tmdbTestRunId.current;
    const startedAt = Date.now();
    setTmdbIsTesting(true);
    const result = await testTmdbConnection(mode);
    if (tmdbTestRunId.current !== runId) return null;

    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (tmdbTestRunId.current !== runId) return null;
      }
    }

    setTmdbIsTesting(false);
    if (typeof result === 'boolean') setTmdbTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testTmdbConnection]);

  const runRadarrTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++radarrTestRunId.current;
    const startedAt = Date.now();
    setRadarrIsTesting(true);
    const result = await testRadarrConnection(mode);
    if (radarrTestRunId.current !== runId) return null;

    // UX: keep "Testing" visible for at least 1s (so it never flashes instantly).
    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (radarrTestRunId.current !== runId) return null;
      }
    }

    setRadarrIsTesting(false);
    if (typeof result === 'boolean') setRadarrTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testRadarrConnection]);

  const runSonarrTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++sonarrTestRunId.current;
    const startedAt = Date.now();
    setSonarrIsTesting(true);
    const result = await testSonarrConnection(mode);
    if (sonarrTestRunId.current !== runId) return null;

    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (sonarrTestRunId.current !== runId) return null;
      }
    }

    setSonarrIsTesting(false);
    if (typeof result === 'boolean') setSonarrTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testSonarrConnection]);

  const runSeerrTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++seerrTestRunId.current;
    const startedAt = Date.now();
    setSeerrIsTesting(true);
    const result = await testSeerrConnection(mode);
    if (seerrTestRunId.current !== runId) return null;

    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (seerrTestRunId.current !== runId) return null;
      }
    }

    setSeerrIsTesting(false);
    if (typeof result === 'boolean') setSeerrTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testSeerrConnection]);

  const runTautulliTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++tautulliTestRunId.current;
    const startedAt = Date.now();
    setTautulliIsTesting(true);
    const result = await testTautulliConnection(mode);
    if (tautulliTestRunId.current !== runId) return null;

    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (tautulliTestRunId.current !== runId) return null;
      }
    }

    setTautulliIsTesting(false);
    if (typeof result === 'boolean') setTautulliTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testTautulliConnection]);

  const runGoogleTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++googleTestRunId.current;
    const startedAt = Date.now();
    setGoogleIsTesting(true);
    const result = await testGoogleConnection(mode);
    if (googleTestRunId.current !== runId) return null;

    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (googleTestRunId.current !== runId) return null;
      }
    }

    setGoogleIsTesting(false);
    if (typeof result === 'boolean') setGoogleTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testGoogleConnection]);

  const runKeenableTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++keenableTestRunId.current;
    const startedAt = Date.now();
    setKeenableIsTesting(true);
    const result = await testKeenableConnection(mode);
    if (keenableTestRunId.current !== runId) return null;

    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (keenableTestRunId.current !== runId) return null;
      }
    }

    setKeenableIsTesting(false);
    if (typeof result === 'boolean') setKeenableTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testKeenableConnection]);

  const runOpenAiTest = useCallback(async (mode: TestMode): Promise<boolean | null> => {
    const runId = ++openAiTestRunId.current;
    const startedAt = Date.now();
    setOpenAiIsTesting(true);
    const result = await testOpenAiConnection(mode);
    if (openAiTestRunId.current !== runId) return null;

    if (typeof result === 'boolean') {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 1000 - elapsed);
      if (remaining) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (openAiTestRunId.current !== runId) return null;
      }
    }

    setOpenAiIsTesting(false);
    if (typeof result === 'boolean') setOpenAiTestOk(result);
    return typeof result === 'boolean' ? result : null;
  }, [testOpenAiConnection]);

  const additionalArrInstanceStatus = useCallback(
    (instanceId: string, enabled: boolean): StatusPillVariant => {
      if (!enabled) return 'inactive';
      if (arrInstanceIsTestingById[instanceId]) return 'testing';
      const ok = arrInstanceTestOkById[instanceId];
      if (ok === true) return 'active';
      if (ok === false) return 'inactive';
      return 'test';
    },
    [arrInstanceIsTestingById, arrInstanceTestOkById],
  );

  const runAdditionalArrInstanceTest = useCallback(
    async (
      instance: ArrInstance,
      mode: TestMode = 'manual',
      enabledOverride?: boolean,
    ): Promise<boolean | null> => {
      const enabled = enabledOverride ?? instance.enabled;
      if (!enabled) return null;

      const serviceLabel = instance.type === 'radarr' ? 'Radarr' : 'Sonarr';
      const toastId =
        mode === 'manual' ? toast.loading(`Testing ${serviceLabel} server…`) : undefined;
      const startedAt = Date.now();
      const showToastSuccess = (message: string) => {
        if (mode !== 'manual') return;
        if (toastId) toast.success(message, { id: toastId });
        else toast.success(message);
      };
      const showToastError = (message: string) => {
        if (mode !== 'manual') return;
        if (toastId) toast.error(message, { id: toastId });
        else toast.error(message);
      };

      setArrInstanceIsTestingById((current) => ({
        ...current,
        [instance.id]: true,
      }));

      try {
        await testArrInstance(instance.id, instance.type);

        const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
        if (remaining) {
          await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        }

        setArrInstanceTestOkById((current) => ({
          ...current,
          [instance.id]: true,
        }));

        const successMessage =
          mode === 'manual'
            ? `${serviceLabel} server "${instance.name}" is reachable.`
            : `${serviceLabel} server "${instance.name}" is active.`;
        showToastSuccess(successMessage);
        return true;
      } catch (error) {
        const fallback = `Failed to test ${serviceLabel} server.`;
        const message =
          error instanceof ApiError
            ? readErrorMessage(error.body, error.message || fallback)
            : error instanceof Error
              ? error.message
              : fallback;
        const lower = message.toLowerCase();
        const invalidApiKey =
          lower.includes('401') ||
          lower.includes('403') ||
          lower.includes('unauthorized') ||
          lower.includes('api key') ||
          lower.includes('apikey');
        const userMessage = invalidApiKey
          ? `Invalid API key for ${serviceLabel} server "${instance.name}".`
          : mode === 'manual'
            ? message || fallback
            : `${serviceLabel} server "${instance.name}" is inactive.`;

        const remaining = Math.max(0, 1000 - (Date.now() - startedAt));
        if (remaining) {
          await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        }

        setArrInstanceTestOkById((current) => ({
          ...current,
          [instance.id]: false,
        }));
        showToastError(userMessage);
        return false;
      } finally {
        setArrInstanceIsTestingById((current) => ({
          ...current,
          [instance.id]: false,
        }));
      }
    },
    [],
  );

  const handleAdditionalArrInstanceManualTest = useCallback(
    (instance: ArrInstance, enabledOverride?: boolean) => {
      runAsyncTask(runAdditionalArrInstanceTest(instance, 'manual', enabledOverride));
    },
    [runAdditionalArrInstanceTest],
  );

  // On landing, verify any "active" integrations in the persisted app data and
  // update UI + persisted enabled flags if something is no longer reachable.
  useEffect(() => {
    if (!settingsHydrated) return;
    if (!settingsQuery.data?.settings) return;
    if (didRunLandingHealthCheck.current) return;
    didRunLandingHealthCheck.current = true;

    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    // skipcq: JS-R1005 - Startup health check fan-outs by integration and persisted state.
    const runLandingHealthChecks = async () => {
      // --- TMDB: avoid false \"Active -> Inactive\" flips on transient failures ---
      // Policy: if TMDB fails once, wait a cooldown and retry; only then mark inactive + toast.
      // skipcq: SCT-A000 - Internal health-state key, not a secret.
      const TMDB_HEALTH_KEY = 'tcp_health_tmdb';
      const TMDB_COOLDOWN_MS = 5 * 60_000;
      const TMDB_FAILS_TO_ALERT = 2;

      type TmdbHealthState = {
        failCount: number;
        nextRetryAt: number | null;
        lastAlertAt: number | null;
      };

      const readTmdbHealth = (): TmdbHealthState => {
        try {
          const raw = localStorage.getItem(TMDB_HEALTH_KEY);
          if (!raw) return { failCount: 0, nextRetryAt: null, lastAlertAt: null };
          const parsed = JSON.parse(raw) as unknown;
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { failCount: 0, nextRetryAt: null, lastAlertAt: null };
          }
          const rec = parsed as Record<string, unknown>;
          const failCount =
            typeof rec.failCount === 'number' && Number.isFinite(rec.failCount)
              ? Math.max(0, Math.trunc(rec.failCount))
              : 0;
          const nextRetryAt =
            typeof rec.nextRetryAt === 'number' && Number.isFinite(rec.nextRetryAt)
              ? Math.trunc(rec.nextRetryAt)
              : null;
          const lastAlertAt =
            typeof rec.lastAlertAt === 'number' && Number.isFinite(rec.lastAlertAt)
              ? Math.trunc(rec.lastAlertAt)
              : null;
          return { failCount, nextRetryAt, lastAlertAt };
        } catch {
          return { failCount: 0, nextRetryAt: null, lastAlertAt: null };
        }
      };

      const writeTmdbHealth = (next: TmdbHealthState) => {
        try {
          localStorage.setItem(TMDB_HEALTH_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
      };

      const clearTmdbHealth = () => {
        try {
          localStorage.removeItem(TMDB_HEALTH_KEY);
        } catch {
          // ignore
        }
      };

      function scheduleTmdbRetry(delayMs: number): void {
        if (tmdbLandingRetryTimeoutRef.current) {
          window.clearTimeout(tmdbLandingRetryTimeoutRef.current);
          tmdbLandingRetryTimeoutRef.current = null;
        }
        const delay = Math.max(5000, Math.min(delayMs, TMDB_COOLDOWN_MS));
        tmdbLandingRetryTimeoutRef.current = window.setTimeout(() => {
          runAsyncTask(runTmdbLandingCheck());
        }, delay);
      }

      // skipcq: JS-R1005 - TMDB fallback policy requires explicit cooldown and retry branches.
      async function runTmdbLandingCheck(): Promise<void> {
        if (!secretsPresent.tmdb) return;
        const now = Date.now();
        const state = readTmdbHealth();

        // If we recently failed, wait for cooldown before re-testing (reduces false alerts + rate spikes).
        if (state.nextRetryAt && now < state.nextRetryAt) {
          scheduleTmdbRetry(state.nextRetryAt - now);
          return;
        }

        const result = await testTmdbConnection('background');
        if (result === true) {
          clearTmdbHealth();
          setTmdbTestOk(true);
          return;
        }

        // Failure: enter cooldown and retry later. Only mark inactive once it stays failing.
        const nextFailCount = (state.failCount ?? 0) + 1;
        const nextRetryAt = now + TMDB_COOLDOWN_MS;
        const shouldAlert =
          nextFailCount >= TMDB_FAILS_TO_ALERT &&
          (!state.lastAlertAt || now - state.lastAlertAt > TMDB_COOLDOWN_MS);

        writeTmdbHealth({
          failCount: nextFailCount,
          nextRetryAt,
          lastAlertAt: shouldAlert ? now : state.lastAlertAt ?? null,
        });

        scheduleTmdbRetry(TMDB_COOLDOWN_MS);

        if (shouldAlert) {
          setTmdbTestOk(false);
          toast.error('TMDB is still unreachable (retrying didn’t help). Marking it inactive.');
        }
      }

      // Kick off TMDB check (best-effort). Other integrations run below.
      runAsyncTask(runTmdbLandingCheck());

      const tasks: Array<{
        key:
          | 'plex'
          | 'tmdb'
          | 'radarr'
          | 'sonarr'
          | 'seerr'
          | 'tautulli'
          | 'google'
          | 'keenable'
          | 'openai';
        label: string;
        run: () => Promise<boolean | null>;
        disableOnFail: boolean;
      }> = [];

      // Always-configured integrations (active if secrets exist)
      if (secretsPresent.plex) tasks.push({ key: 'plex', label: 'Plex', run: () => runPlexTest('background'), disableOnFail: false });

      // Optional integrations (active if enabled in persisted settings)
      if (radarrEnabled) tasks.push({ key: 'radarr', label: 'Radarr', run: () => runRadarrTest('background'), disableOnFail: true });
      if (sonarrEnabled) tasks.push({ key: 'sonarr', label: 'Sonarr', run: () => runSonarrTest('background'), disableOnFail: true });
      if (seerrEnabled) tasks.push({ key: 'seerr', label: 'Seerr', run: () => runSeerrTest('background'), disableOnFail: true });
      if (tautulliEnabled) tasks.push({ key: 'tautulli', label: 'Tautulli', run: () => runTautulliTest('background'), disableOnFail: true });
      if (googleEnabled) tasks.push({ key: 'google', label: 'Google', run: () => runGoogleTest('background'), disableOnFail: true });
      if (keenableEnabled) tasks.push({ key: 'keenable', label: 'Keenable', run: () => runKeenableTest('background'), disableOnFail: true });
      if (openAiEnabled) tasks.push({ key: 'openai', label: 'OpenAI', run: () => runOpenAiTest('background'), disableOnFail: true });

      const results = await Promise.all(
        tasks.map(async (t, idx) => {
          // Slight stagger so the UI doesn't feel like everything "snaps" at once.
          await sleep(idx * 120);
          const result = await t.run();
          return { ...t, result };
        }),
      );

      const disablePatch: Record<string, unknown> = {};
      for (const r of results) {
        const ok = r.result === true;
        if (ok) continue;

        // If it was "active" from persisted settings, but the test failed, notify the user.
        toast.error(`${r.label} status changed: Active → Inactive`);

        // For non-toggle services, ensure the status pill reflects the failure even if the test
        // couldn't run due to missing fields (null result).
        if (r.key === 'plex') setPlexTestOk(false);

        // For toggleable services, disable them in local state AND persist it (app data) so jobs
        // don't keep trying to use a broken integration.
        if (r.disableOnFail) {
          if (r.key === 'radarr') {
            setRadarrEnabled(false);
            disablePatch.radarr = { enabled: false };
          } else if (r.key === 'sonarr') {
            setSonarrEnabled(false);
            disablePatch.sonarr = { enabled: false };
          } else if (r.key === 'seerr') {
            setSeerrEnabled(false);
            disablePatch.seerr = { enabled: false };
          } else if (r.key === 'tautulli') {
            setTautulliEnabled(false);
            disablePatch.tautulli = { enabled: false };
          } else if (r.key === 'google') {
            setGoogleEnabled(false);
            disablePatch.google = { enabled: false };
          } else if (r.key === 'keenable') {
            setKeenableEnabled(false);
            disablePatch.keenable = { enabled: false };
          } else if (r.key === 'openai') {
            setOpenAiEnabled(false);
            disablePatch.openai = { enabled: false };
          }
        }
      }

      if (Object.keys(disablePatch).length) {
        try {
          const updated = await putSettings({ settings: disablePatch });
          queryClient.setQueryData(['settings'], updated);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          toast.error(`Failed to update settings after health check: ${msg}`);
        }
      }
    };
    runAsyncTask(runLandingHealthChecks());
    return () => {
      if (tmdbLandingRetryTimeoutRef.current) {
        window.clearTimeout(tmdbLandingRetryTimeoutRef.current);
        tmdbLandingRetryTimeoutRef.current = null;
      }
    };
  }, [
    settingsHydrated,
    settingsQuery.data?.settings,
    secretsPresent.plex,
    secretsPresent.tmdb,
    radarrEnabled,
    sonarrEnabled,
    seerrEnabled,
    tautulliEnabled,
    googleEnabled,
    keenableEnabled,
    openAiEnabled,
    queryClient,
    runGoogleTest,
    runKeenableTest,
    runOpenAiTest,
    runPlexTest,
    runRadarrTest,
    runSeerrTest,
    runTautulliTest,
    runSonarrTest,
    testTmdbConnection,
  ]);

  useEffect(() => {
    if (!settingsHydrated) return;
    if (arrInstancesQuery.isLoading) return;
    if (!arrInstancesQuery.data?.instances) return;
    if (didRunAdditionalArrLandingCheck.current) return;
    didRunAdditionalArrLandingCheck.current = true;

    const enabledAdditionalInstances = arrInstancesQuery.data.instances.filter(
      (instance) => !instance.isPrimary && instance.enabled,
    );
    if (!enabledAdditionalInstances.length) return;

    runAsyncTask(
      (async () => {
        for (const [index, instance] of enabledAdditionalInstances.entries()) {
          if (index > 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, 120));
          }
          await runAdditionalArrInstanceTest(instance, 'background');
        }
      })(),
    );
  }, [
    arrInstancesQuery.data?.instances,
    arrInstancesQuery.isLoading,
    runAdditionalArrInstanceTest,
    settingsHydrated,
  ]);

  const cardClass =
    "group relative overflow-hidden rounded-3xl border border-white/10 bg-[#0b0c0f]/60 backdrop-blur-2xl p-6 lg:p-8 shadow-2xl transition-all duration-300 hover:bg-[#0b0c0f]/75 hover:border-white/15 hover:shadow-2xl hover:shadow-purple-500/10 focus-within:border-white/15 focus-within:shadow-purple-500/10 active:bg-[#0b0c0f]/75 active:border-white/15 active:shadow-2xl active:shadow-purple-500/15 before:content-[''] before:absolute before:top-0 before:right-0 before:w-[26rem] before:h-[26rem] before:bg-gradient-to-br before:from-white/5 before:to-transparent before:opacity-0 hover:before:opacity-100 focus-within:before:opacity-100 active:before:opacity-100 before:transition-opacity before:duration-500 before:blur-3xl before:rounded-full before:pointer-events-none before:-z-10";
  const cardHeaderClass =
    'flex items-start sm:items-center justify-between gap-4 mb-6 min-h-[44px]';
  const cardTitleClass = 'text-2xl font-semibold text-white min-w-0 leading-tight';
  const labelClass = 'block text-sm font-medium text-white/70 mb-2';
  const inputBaseClass =
    'px-4 py-3 rounded-xl border border-white/15 bg-white/10 text-white placeholder-white/40 focus:ring-2 focus:ring-yellow-400/70 focus:border-transparent outline-none transition';
  const inputClass = `w-full ${inputBaseClass}`;
  const inputFlexClass = `w-full ${inputBaseClass}`;
  const toggleTrackClass = (enabled: boolean) =>
    `relative inline-flex h-7 w-12 shrink-0 items-center overflow-hidden rounded-full transition-colors active:scale-95 ${
      enabled ? 'bg-yellow-400' : 'bg-white/15'
    }`;
  const toggleThumbClass = (enabled: boolean) =>
    `inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
      enabled ? 'translate-x-6' : 'translate-x-1'
    }`;

  const statusPillBaseClass = `${APP_HEADER_STATUS_PILL_BASE_CLASS} justify-center transition-all duration-200 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed`;
  const statusPillClass = (variant: StatusPillVariant) => {
    switch (variant) {
      case 'active':
        return `${statusPillBaseClass} bg-emerald-500/90 text-white border-emerald-200/20 shadow-[0_16px_40px_-18px_rgba(16,185,129,0.75)]`;
      case 'test':
        return `${statusPillBaseClass} bg-yellow-400/90 text-gray-900 border-yellow-200/25 shadow-[0_16px_40px_-18px_rgba(250,204,21,0.9)] hover:bg-yellow-300`;
      case 'testing':
        return `${statusPillBaseClass} bg-yellow-400/60 text-gray-900 border-yellow-200/25`;
      case 'inactive':
      default:
        return `${statusPillBaseClass} bg-white/10 text-white/70 border-white/15`;
    }
  };
  const statusLabel = (variant: StatusPillVariant) => {
    switch (variant) {
      case 'active':
        return 'Active';
      case 'test':
        return 'Test';
      case 'testing':
        return 'Testing';
      case 'inactive':
      default:
        return 'Inactive';
    }
  };
  const statusDotClass = (variant: StatusPillVariant) => {
    switch (variant) {
      case 'active':
        return 'bg-white/90';
      case 'test':
        return 'bg-gray-900/70';
      case 'testing':
        return 'bg-gray-900/70';
      case 'inactive':
      default:
        return 'bg-white/35';
    }
  };

  const plexNeedsTest =
    plexTouched || Boolean(plexToken.trim());
  const tmdbNeedsTest =
    tmdbTouched || Boolean(tmdbApiKey.trim());
  const radarrNeedsTest =
    radarrTouched || Boolean(radarrApiKey.trim());
  const sonarrNeedsTest =
    sonarrTouched || Boolean(sonarrApiKey.trim());
  const seerrNeedsTest =
    seerrTouched || Boolean(seerrApiKey.trim());
  const tautulliNeedsTest =
    tautulliTouched || Boolean(tautulliApiKey.trim());
  const googleNeedsTest =
    googleTouched || Boolean(googleApiKey.trim());
  const keenableNeedsTest =
    keenableTouched || Boolean(keenableApiKey.trim());
  const openAiNeedsTest =
    openAiTouched || Boolean(openAiApiKey.trim());

  const plexStatus: StatusPillVariant = plexIsTesting
    ? 'testing'
    : plexTestOk === true
      ? 'active'
      : plexTestOk === false
        ? 'inactive'
        : plexNeedsTest
          ? 'test'
          : 'inactive';
  const tmdbStatus: StatusPillVariant = tmdbIsTesting
    ? 'testing'
    : tmdbTestOk === true
      ? 'active'
      : tmdbTestOk === false
        ? 'inactive'
        : tmdbNeedsTest
          ? 'test'
          : 'inactive';
  const radarrStatus: StatusPillVariant = !radarrEnabled
    ? 'inactive'
    : radarrIsTesting
      ? 'testing'
      : radarrTestOk === true
        ? 'active'
        : radarrTestOk === false
          ? 'inactive'
          : radarrNeedsTest
            ? 'test'
            : 'inactive';
  const sonarrStatus: StatusPillVariant = !sonarrEnabled
    ? 'inactive'
    : sonarrIsTesting
      ? 'testing'
      : sonarrTestOk === true
        ? 'active'
        : sonarrTestOk === false
          ? 'inactive'
          : sonarrNeedsTest
            ? 'test'
            : 'inactive';
  const seerrStatus: StatusPillVariant = !seerrEnabled
    ? 'inactive'
    : seerrIsTesting
      ? 'testing'
      : seerrTestOk === true
        ? 'active'
        : seerrTestOk === false
          ? 'inactive'
          : seerrNeedsTest
            ? 'test'
            : 'inactive';
  const tautulliStatus: StatusPillVariant = !tautulliEnabled
    ? 'inactive'
    : tautulliIsTesting
      ? 'testing'
      : tautulliTestOk === true
        ? 'active'
        : tautulliTestOk === false
          ? 'inactive'
          : tautulliNeedsTest
            ? 'test'
            : 'inactive';
  const googleStatus: StatusPillVariant = !googleEnabled
    ? 'inactive'
    : googleIsTesting
      ? 'testing'
      : googleTestOk === true
        ? 'active'
        : googleTestOk === false
          ? 'inactive'
          : googleNeedsTest
            ? 'test'
            : 'inactive';
  const keenableStatus: StatusPillVariant = !keenableEnabled
    ? 'inactive'
    : keenableIsTesting
      ? 'testing'
      : keenableTestOk === true
        ? 'active'
        : keenableTestOk === false
          ? 'inactive'
          : keenableNeedsTest
            ? 'test'
            : 'inactive';
  const openAiStatus: StatusPillVariant = !openAiEnabled
    ? 'inactive'
    : openAiIsTesting
      ? 'testing'
      : openAiTestOk === true
        ? 'active'
        : openAiTestOk === false
          ? 'inactive'
          : openAiNeedsTest
            ? 'test'
            : 'inactive';

  const handleTitleIconClick = useCallback(() => {
    titleIconControls.stop();
    titleIconGlowControls.stop();
    runAsyncTask(titleIconControls.start({
      scale: [1, 1.06, 1],
      transition: { duration: 0.55, ease: 'easeOut' },
    }));
    runAsyncTask(titleIconGlowControls.start({
      opacity: [0, 0.7, 0, 0.55, 0, 0.4, 0],
      transition: { duration: 1.4, ease: 'easeInOut' },
    }));
  }, [titleIconControls, titleIconGlowControls]);

  const markPlexEdited = useCallback(() => {
    setPlexTouched(true);
    setPlexTestOk(null);
  }, []);

  const markTmdbEdited = useCallback(() => {
    setTmdbTouched(true);
    setTmdbTestOk(null);
  }, []);

  const markRadarrEdited = useCallback(() => {
    setRadarrTouched(true);
    setRadarrTestOk(null);
  }, []);

  const markSonarrEdited = useCallback(() => {
    setSonarrTouched(true);
    setSonarrTestOk(null);
  }, []);

  const markSeerrEdited = useCallback(() => {
    setSeerrTouched(true);
    setSeerrTestOk(null);
  }, []);

  const markTautulliEdited = useCallback(() => {
    setTautulliTouched(true);
    setTautulliTestOk(null);
  }, []);

  const markGoogleEdited = useCallback(() => {
    setGoogleTouched(true);
    setGoogleTestOk(null);
  }, []);
  const markKeenableEdited = useCallback(() => {
    setKeenableTouched(true);
    setKeenableTestOk(null);
  }, []);

  const markOpenAiEdited = useCallback(() => {
    setOpenAiTouched(true);
    setOpenAiTestOk(null);
  }, []);

  const handlePlexBaseUrlChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      markPlexEdited();
      setPlexBaseUrl(event.target.value);
    },
    [markPlexEdited],
  );

  const handleRadarrBaseUrlChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      markRadarrEdited();
      setRadarrBaseUrl(event.target.value);
    },
    [markRadarrEdited],
  );

  const handleSonarrBaseUrlChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      markSonarrEdited();
      setSonarrBaseUrl(event.target.value);
    },
    [markSonarrEdited],
  );

  const cancelEditingArrInstance = useCallback(() => {
    setEditingArrInstanceId(null);
    setEditingArrInstanceType(null);
    setEditingArrInstanceName('');
    setEditingArrInstanceBaseUrl('');
    setEditingArrInstanceApiKey('');
    setEditingArrInstanceEnabled(true);
  }, []);

  useEffect(() => {
    if (!editingArrInstanceId) {
      editingArrInstanceCardRef.current = null;
      return;
    }
    if (arrInstanceDeleteDialogOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const card = editingArrInstanceCardRef.current;
      const target = event.target;
      if (!card || !(target instanceof Node)) return;
      if (card.contains(target)) return;
      cancelEditingArrInstance();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [arrInstanceDeleteDialogOpen, cancelEditingArrInstance, editingArrInstanceId]);

  const startEditingArrInstance = useCallback(
    (instance: ArrInstance) => {
      if (editingArrInstanceId === instance.id) {
        cancelEditingArrInstance();
        return;
      }
      setShowAddRadarrInstance(false);
      setShowAddSonarrInstance(false);
      setEditingArrInstanceId(instance.id);
      setEditingArrInstanceType(instance.type);
      setEditingArrInstanceName(instance.name);
      setEditingArrInstanceBaseUrl(instance.baseUrl);
      setEditingArrInstanceApiKey('');
      setEditingArrInstanceEnabled(instance.enabled);
    },
    [cancelEditingArrInstance, editingArrInstanceId],
  );

  const handleSaveEditingArrInstance = useCallback(() => {
    if (!editingArrInstanceId || !editingArrInstanceType) return;
    const name = editingArrInstanceName.trim();
    const baseUrl = editingArrInstanceBaseUrl.trim();
    if (!name) {
      toast.error('Please enter a name for this server.');
      return;
    }
    if (!baseUrl) {
      toast.error('Please enter a base URL for this server.');
      return;
    }
    updateArrInstanceMutation.mutate({
      id: editingArrInstanceId,
      type: editingArrInstanceType,
      name,
      baseUrl,
      enabled: editingArrInstanceEnabled,
      apiKey: editingArrInstanceApiKey,
    });
  }, [
    editingArrInstanceApiKey,
    editingArrInstanceBaseUrl,
    editingArrInstanceEnabled,
    editingArrInstanceId,
    editingArrInstanceName,
    editingArrInstanceType,
    updateArrInstanceMutation,
  ]);

  const handleDeleteEditingArrInstance = useCallback(() => {
    if (!editingArrInstanceId || !editingArrInstanceType) return;
    setArrInstanceDeleteTarget({
      id: editingArrInstanceId,
      type: editingArrInstanceType,
      name: editingArrInstanceName || 'server',
    });
    setArrInstanceDeleteDialogOpen(true);
  }, [editingArrInstanceId, editingArrInstanceName, editingArrInstanceType]);

  const closeArrInstanceDeleteDialog = useCallback(() => {
    if (deleteArrInstanceMutation.isPending) return;
    setArrInstanceDeleteDialogOpen(false);
    setArrInstanceDeleteTarget(null);
  }, [deleteArrInstanceMutation.isPending]);

  const confirmArrInstanceDeleteDialog = useCallback(() => {
    if (!arrInstanceDeleteTarget) return;
    deleteArrInstanceMutation.mutate(arrInstanceDeleteTarget, {
      onSuccess: () => {
        setArrInstanceDeleteDialogOpen(false);
        setArrInstanceDeleteTarget(null);
      },
    });
  }, [arrInstanceDeleteTarget, deleteArrInstanceMutation]);

  const isDeletingArrInstanceDialogTarget =
    deleteArrInstanceMutation.isPending &&
    deleteArrInstanceMutation.variables?.id === arrInstanceDeleteTarget?.id;
  const arrInstanceDeleteDialogError =
    deleteArrInstanceMutation.isError &&
    deleteArrInstanceMutation.variables?.id === arrInstanceDeleteTarget?.id
      ? (deleteArrInstanceMutation.error as Error).message
      : null;

  const handleCreateRadarrInstance = useCallback(() => {
    const baseUrl = newRadarrInstanceBaseUrl.trim();
    const apiKey = newRadarrInstanceApiKey.trim();
    if (!baseUrl) {
      toast.error('Please enter a base URL for the new Radarr server.');
      return;
    }
    if (!apiKey) {
      toast.error('Please enter an API key for the new Radarr server.');
      return;
    }
    runAsyncTask(
      (async () => {
        const apiKeyEnvelope = await buildArrInstanceApiKeyEnvelope({
          service: 'radarr',
          value: apiKey,
        });
        createArrInstanceMutation.mutate({
          type: 'radarr',
          name: newRadarrInstanceName.trim() || undefined,
          baseUrl,
          apiKeyForValidation: apiKey,
          apiKeyEnvelope,
          enabled: true,
        });
      })(),
    );
  }, [
    buildArrInstanceApiKeyEnvelope,
    createArrInstanceMutation,
    newRadarrInstanceApiKey,
    newRadarrInstanceBaseUrl,
    newRadarrInstanceName,
  ]);

  const handleCreateSonarrInstance = useCallback(() => {
    const baseUrl = newSonarrInstanceBaseUrl.trim();
    const apiKey = newSonarrInstanceApiKey.trim();
    if (!baseUrl) {
      toast.error('Please enter a base URL for the new Sonarr server.');
      return;
    }
    if (!apiKey) {
      toast.error('Please enter an API key for the new Sonarr server.');
      return;
    }
    runAsyncTask(
      (async () => {
        const apiKeyEnvelope = await buildArrInstanceApiKeyEnvelope({
          service: 'sonarr',
          value: apiKey,
        });
        createArrInstanceMutation.mutate({
          type: 'sonarr',
          name: newSonarrInstanceName.trim() || undefined,
          baseUrl,
          apiKeyForValidation: apiKey,
          apiKeyEnvelope,
          enabled: true,
        });
      })(),
    );
  }, [
    buildArrInstanceApiKeyEnvelope,
    createArrInstanceMutation,
    newSonarrInstanceApiKey,
    newSonarrInstanceBaseUrl,
    newSonarrInstanceName,
  ]);

  const handleSeerrBaseUrlChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      markSeerrEdited();
      setSeerrBaseUrl(event.target.value);
    },
    [markSeerrEdited],
  );

  const handleTautulliBaseUrlChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      markTautulliEdited();
      setTautulliBaseUrl(event.target.value);
    },
    [markTautulliEdited],
  );

  const handleGoogleSearchEngineIdChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      markGoogleEdited();
      setGoogleSearchEngineId(event.target.value);
    },
    [markGoogleEdited],
  );

  const handlePlexManualTest = useCallback(() => {
    runAsyncTask(runPlexTest('manual'));
  }, [runPlexTest]);

  const handleTmdbManualTest = useCallback(() => {
    runAsyncTask(runTmdbTest('manual'));
  }, [runTmdbTest]);

  const handleRadarrManualTest = useCallback(() => {
    runAsyncTask(runRadarrTest('manual'));
  }, [runRadarrTest]);

  const handleSonarrManualTest = useCallback(() => {
    runAsyncTask(runSonarrTest('manual'));
  }, [runSonarrTest]);

  const handleSeerrManualTest = useCallback(() => {
    runAsyncTask(runSeerrTest('manual'));
  }, [runSeerrTest]);

  const handleTautulliManualTest = useCallback(() => {
    runAsyncTask(runTautulliTest('manual'));
  }, [runTautulliTest]);

  const handleGoogleManualTest = useCallback(() => {
    runAsyncTask(runGoogleTest('manual'));
  }, [runGoogleTest]);

  const handleKeenableManualTest = useCallback(() => {
    runAsyncTask(runKeenableTest('manual'));
  }, [runKeenableTest]);

  const handleOpenAiManualTest = useCallback(() => {
    runAsyncTask(runOpenAiTest('manual'));
  }, [runOpenAiTest]);

  const persistIntegrationEnabledState = useCallback((params: {
    integration: 'radarr' | 'sonarr' | 'seerr' | 'tautulli' | 'google' | 'keenable' | 'openai';
    enabled: boolean;
    restoreEnabledState: () => void;
    serviceName: string;
  }) => {
    integrationEnabledMutation.mutate(
      { integration: params.integration, enabled: params.enabled },
      {
        onError: (error) => {
          params.restoreEnabledState();
          toast.error(
            (error as Error)?.message ??
              `Failed to save ${params.serviceName} enabled state`,
          );
        },
      },
    );
  }, [integrationEnabledMutation]);

  const handleRadarrToggle = useCallback(() => {
    const previousEnabled = radarrEnabled;
    const nextEnabled = !radarrEnabled;
    setRadarrEnabled(nextEnabled);
    setRadarrTestOk(null);
    radarrTestRunId.current += 1;
    setRadarrIsTesting(false);

    persistIntegrationEnabledState({
      integration: 'radarr',
      enabled: nextEnabled,
      restoreEnabledState: () => {
        setRadarrEnabled(previousEnabled);
      },
      serviceName: 'Radarr',
    });

    const usesSavedCreds = Boolean(secretsPresent.radarr) && !radarrApiKey.trim();
    if (nextEnabled && usesSavedCreds && !radarrTouched) {
      runAsyncTask(runRadarrTest('auto'));
    }
  }, [
    persistIntegrationEnabledState,
    radarrApiKey,
    radarrEnabled,
    radarrTouched,
    runRadarrTest,
    secretsPresent.radarr,
  ]);

  const handleSonarrToggle = useCallback(() => {
    const previousEnabled = sonarrEnabled;
    const nextEnabled = !sonarrEnabled;
    setSonarrEnabled(nextEnabled);
    setSonarrTestOk(null);
    sonarrTestRunId.current += 1;
    setSonarrIsTesting(false);

    persistIntegrationEnabledState({
      integration: 'sonarr',
      enabled: nextEnabled,
      restoreEnabledState: () => {
        setSonarrEnabled(previousEnabled);
      },
      serviceName: 'Sonarr',
    });

    const usesSavedCreds = Boolean(secretsPresent.sonarr) && !sonarrApiKey.trim();
    if (nextEnabled && usesSavedCreds && !sonarrTouched) {
      runAsyncTask(runSonarrTest('auto'));
    }
  }, [
    persistIntegrationEnabledState,
    secretsPresent.sonarr,
    sonarrApiKey,
    sonarrEnabled,
    sonarrTouched,
    runSonarrTest,
  ]);

  const handleSeerrToggle = useCallback(() => {
    const previousEnabled = seerrEnabled;
    const nextEnabled = !seerrEnabled;
    setSeerrEnabled(nextEnabled);
    setSeerrTestOk(null);
    seerrTestRunId.current += 1;
    setSeerrIsTesting(false);

    persistIntegrationEnabledState({
      integration: 'seerr',
      enabled: nextEnabled,
      restoreEnabledState: () => {
        setSeerrEnabled(previousEnabled);
      },
      serviceName: 'Seerr',
    });

    const usesSavedCreds =
      Boolean(secretsPresent.seerr) && !seerrApiKey.trim();
    if (nextEnabled && usesSavedCreds && !seerrTouched) {
      runAsyncTask(runSeerrTest('auto'));
    }
  }, [
    seerrApiKey,
    seerrEnabled,
    seerrTouched,
    persistIntegrationEnabledState,
    runSeerrTest,
    secretsPresent.seerr,
  ]);

  const handleTautulliToggle = useCallback(() => {
    const previousEnabled = tautulliEnabled;
    const nextEnabled = !tautulliEnabled;
    setTautulliEnabled(nextEnabled);
    setTautulliTestOk(null);
    tautulliTestRunId.current += 1;
    setTautulliIsTesting(false);

    persistIntegrationEnabledState({
      integration: 'tautulli',
      enabled: nextEnabled,
      restoreEnabledState: () => {
        setTautulliEnabled(previousEnabled);
      },
      serviceName: 'Tautulli',
    });

    const usesSavedCreds =
      Boolean(secretsPresent.tautulli) && !tautulliApiKey.trim();
    if (nextEnabled && usesSavedCreds && !tautulliTouched) {
      runAsyncTask(runTautulliTest('auto'));
    }
  }, [
    tautulliApiKey,
    tautulliEnabled,
    tautulliTouched,
    persistIntegrationEnabledState,
    runTautulliTest,
    secretsPresent.tautulli,
  ]);

  const shouldAutoTestGoogle = useCallback(() => {
    const usesSavedCreds = Boolean(secretsPresent.google) && !googleApiKey.trim();
    if (!usesSavedCreds || googleTouched) return false;
    return Boolean(googleSearchEngineId.trim());
  }, [googleApiKey, googleSearchEngineId, googleTouched, secretsPresent.google]);

  const handleGoogleToggle = useCallback(() => {
    const previousEnabled = googleEnabled;
    const nextEnabled = !googleEnabled;
    setGoogleEnabled(nextEnabled);
    setGoogleTestOk(null);
    googleTestRunId.current += 1;
    setGoogleIsTesting(false);

    persistIntegrationEnabledState({
      integration: 'google',
      enabled: nextEnabled,
      restoreEnabledState: () => {
        setGoogleEnabled(previousEnabled);
      },
      serviceName: 'Google',
    });

    if (nextEnabled && shouldAutoTestGoogle()) {
      runAsyncTask(runGoogleTest('auto'));
    }
  }, [
    googleEnabled,
    persistIntegrationEnabledState,
    runGoogleTest,
    shouldAutoTestGoogle,
  ]);

  const handleKeenableToggle = useCallback(() => {
    const previousEnabled = keenableEnabled;
    const nextEnabled = !keenableEnabled;
    setKeenableEnabled(nextEnabled);
    setKeenableTestOk(null);
    keenableTestRunId.current += 1;
    setKeenableIsTesting(false);

    persistIntegrationEnabledState({
      integration: 'keenable',
      enabled: nextEnabled,
      restoreEnabledState: () => {
        setKeenableEnabled(previousEnabled);
      },
      serviceName: 'Keenable',
    });

    const usesSavedCreds = Boolean(secretsPresent.keenable) && !keenableApiKey.trim();
    if (nextEnabled && usesSavedCreds && !keenableTouched) {
      runAsyncTask(runKeenableTest('auto'));
    }
  }, [
    keenableApiKey,
    keenableEnabled,
    keenableTouched,
    persistIntegrationEnabledState,
    runKeenableTest,
    secretsPresent.keenable,
  ]);

  const handleOpenAiToggle = useCallback(() => {
    const previousEnabled = openAiEnabled;
    const nextEnabled = !openAiEnabled;
    setOpenAiEnabled(nextEnabled);
    setOpenAiTestOk(null);
    openAiTestRunId.current += 1;
    setOpenAiIsTesting(false);

    persistIntegrationEnabledState({
      integration: 'openai',
      enabled: nextEnabled,
      restoreEnabledState: () => {
        setOpenAiEnabled(previousEnabled);
      },
      serviceName: 'OpenAI',
    });

    const usesSavedCreds = Boolean(secretsPresent.openai) && !openAiApiKey.trim();
    if (nextEnabled && usesSavedCreds && !openAiTouched) {
      runAsyncTask(runOpenAiTest('auto'));
    }
  }, [
    openAiApiKey,
    openAiEnabled,
    openAiTouched,
    persistIntegrationEnabledState,
    runOpenAiTest,
    secretsPresent.openai,
  ]);

  const handleSeerrApiKeyBlur = useCallback(() => {
    const apiKey = seerrApiKey.trim();
    if (!seerrEnabled || !apiKey) return;
    runAsyncTask(runSeerrTest('auto'));
  }, [seerrApiKey, seerrEnabled, runSeerrTest]);

  const handleTautulliApiKeyBlur = useCallback(() => {
    const apiKey = tautulliApiKey.trim();
    if (!tautulliEnabled || !apiKey) return;
    runAsyncTask(runTautulliTest('auto'));
  }, [tautulliApiKey, tautulliEnabled, runTautulliTest]);

  return (
    <div className="relative min-h-screen overflow-hidden select-none [-webkit-touch-callout:none] [&_input]:select-text [&_textarea]:select-text [&_select]:select-text">
      {/* Settings Content */}
      <section className="relative z-10 min-h-screen overflow-hidden pt-10 lg:pt-16">
        <div className="container mx-auto px-4 pb-20 max-w-5xl">
          <div className="mb-12">
            <motion.div
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              className="space-y-6"
            >
              <div className="flex items-center gap-5">
                <motion.button
                  type="button"
                  onClick={handleTitleIconClick}
                  animate={titleIconControls}
                  className="relative group focus:outline-none touch-manipulation"
                  aria-label={`Animate ${pageTitle} icon`}
                  title="Animate"
                >
                  <motion.div
                    aria-hidden="true"
                    animate={titleIconGlowControls}
                    className="pointer-events-none absolute inset-0 bg-[#facc15] blur-xl opacity-0"
                  />
                  <div className="absolute inset-0 bg-[#facc15] blur-xl opacity-20 group-hover:opacity-40 transition-opacity duration-500" />
                  <motion.div
                    initial={{ rotate: -10, scale: 0.94, y: 2 }}
                    animate={{ rotate: -6, scale: 1, y: 0 }}
                    whileHover={{ rotate: 0, scale: 1.04 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                    style={{ backfaceVisibility: 'hidden' }}
                    className="relative will-change-transform transform-gpu p-3 md:p-4 bg-[#facc15] rounded-2xl shadow-[0_0_30px_rgba(250,204,21,0.3)] border border-white/20"
                  >
                    {headerIcon}
                  </motion.div>
                </motion.button>
                <h1 className="text-5xl md:text-6xl font-black text-white tracking-tighter drop-shadow-2xl">
                  {pageTitle}
                </h1>
              </div>

              <p className="text-purple-200/70 text-lg font-medium max-w-lg leading-relaxed ml-1">
                {subtitle}
                {subtitleDetails ? (
                  <>
                    <br />
                    <span className="text-sm opacity-60 font-normal">
                      {subtitleDetails}
                    </span>
                  </>
                ) : null}
              </p>
            </motion.div>
          </div>

          {extraContent ? <div className="mb-8 space-y-6">{extraContent}</div> : null}

          {showCards ? (
            settingsQuery.error && !settingsHydrated ? (
              <div className="space-y-6">
                <div className={`${cardClass} border-red-500/25`}>
                  <div className="flex items-start gap-3">
                    <CircleAlert className="mt-0.5 h-5 w-5 text-red-300" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-white">
                        Couldn&apos;t load your integrations
                      </div>
                      <div className="mt-1 text-sm text-white/70">
                        {(settingsQuery.error as Error).message}
                      </div>
                      <button
                        type="button"
                        onClick={() => void settingsQuery.refetch()}
                        disabled={settingsQuery.isFetching}
                        className="mt-3 inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white/85 transition hover:bg-white/10 disabled:opacity-50"
                      >
                        {settingsQuery.isFetching ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : null}
                        Retry
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : !settingsHydrated ? (
              <div className="space-y-6">
                <div className={cardClass}>
                  <div className="flex items-center gap-3 text-white/80">
                    <Loader2 className="h-5 w-5 animate-spin" />
                    <span className="font-medium">Loading your integrations…</span>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* Settings Form */}
                {/* Heuristic dirty tracking: any typed or changed field marks
                    the vault as having unsaved edits until Save succeeds. */}
                <div
                  className="space-y-6"
                  onInput={() => setVaultDirty(true)}
                  onChange={() => setVaultDirty(true)}
                >
              {/* Plex Settings */}
              <div id="vault-plex" className="relative scroll-mt-24">
                {renderVaultCardFlash('vault-plex')}
                <div className={`${cardClass} group`}>
                <div className={cardHeaderClass}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-[#fbbf24]">
                      <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                        <PlexLogo className="w-7 h-7" />
                      </span>
                    </div>
                    <h2 className={cardTitleClass}>Plex Media Server</h2>
                  </div>
                  <button
                    type="button"
                    disabled={plexStatus === 'testing' || (plexStatus === 'inactive' && plexTestOk !== false)}
                    onClick={handlePlexManualTest}
                    className={statusPillClass(plexStatus)}
                    aria-label={`Plex status: ${statusLabel(plexStatus)}`}
                  >
                    {plexStatus === 'testing' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <span className={`h-2 w-2 rounded-full ${statusDotClass(plexStatus)}`} />
                    )}
                    {statusLabel(plexStatus)}
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <div className={labelClass}>Base URL</div>
                    <input
                      type="text"
                      value={plexBaseUrl}
                      onChange={handlePlexBaseUrlChange}
                      placeholder="http://localhost:32400"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <div className={labelClass}>Token</div>
                    <div className="flex min-w-0 gap-2">
                      <MaskedSecretInput
                        value={plexToken}
                        setValue={setPlexToken}
                        hasSavedValue={Boolean(secretsPresent.plex)}
                        onEditStart={markPlexEdited}
                        placeholder={secretsPresent.plex ? "Saved (enter new to replace)" : "Enter Plex token"}
                        className={inputFlexClass}
                      />
                      <button
                        onClick={handlePlexOAuth}
                        disabled={isPlexOAuthLoading}
                        className="shrink-0 px-4 py-3 bg-yellow-400 hover:bg-yellow-500 text-gray-900 rounded-xl active:scale-95 transition-all duration-300 flex items-center gap-2 min-h-[44px] font-medium disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                        title="Login with Plex"
                      >
                        <LogIn size={18} />
                        {isPlexOAuthLoading ? 'Logging in...' : 'OAuth'}
                      </button>
                    </div>
                  </div>
                </div>
                </div>
              </div>

              {/* TMDB Settings */}
              <div id="vault-tmdb" className="relative scroll-mt-24">
                {renderVaultCardFlash('vault-tmdb')}
                <div className={`${cardClass} group`}>
                <div className={cardHeaderClass}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-[#22c55e]">
                      <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                        <TmdbLogo className="w-8 h-8" />
                      </span>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className={cardTitleClass}>The Movie Database (TMDB)</h2>
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label="TMDB API key help"
                            className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                          >
                            <Info className="w-4 h-4" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                        >
                          <div className="space-y-2 text-sm text-white/80">
                            <div>Get your TMDB API key here:</div>
                            <a
                              href="https://developer.themoviedb.org/docs/getting-started"
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#facc15] hover:text-[#fde68a] underline underline-offset-4"
                            >
                              TMDB Getting Started
                            </a>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={tmdbStatus === 'testing' || (tmdbStatus === 'inactive' && tmdbTestOk !== false)}
                    onClick={handleTmdbManualTest}
                    className={statusPillClass(tmdbStatus)}
                    aria-label={`TMDB status: ${statusLabel(tmdbStatus)}`}
                  >
                    {tmdbStatus === 'testing' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <span className={`h-2 w-2 rounded-full ${statusDotClass(tmdbStatus)}`} />
                    )}
                    {statusLabel(tmdbStatus)}
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-6">
                  <div>
                    <div className={labelClass}>API Key</div>
                    <MaskedSecretInput
                      value={tmdbApiKey}
                      setValue={setTmdbApiKey}
                      hasSavedValue={Boolean(secretsPresent.tmdb)}
                      onEditStart={markTmdbEdited}
                      placeholder={secretsPresent.tmdb ? "Saved (enter new to replace)" : "Enter TMDB API key"}
                      className={inputClass}
                    />
                  </div>
                </div>
                </div>
              </div>

              {/* Radarr Settings */}
              <div id="vault-radarr" className="relative scroll-mt-24">
                <AnimatePresence initial={false}>
                  {flashCard?.id === 'vault-radarr' && (
                    <motion.div
                      key={`${flashCard.nonce}-glow`}
                      className="pointer-events-none absolute inset-0 rounded-3xl"
                      initial={{ boxShadow: '0 0 0px rgba(250, 204, 21, 0)' }}
                      animate={{
                        boxShadow: [
                          '0 0 0px rgba(250, 204, 21, 0)',
                          '0 0 30px rgba(250, 204, 21, 0.5)',
                          '0 0 0px rgba(250, 204, 21, 0)',
                          '0 0 30px rgba(250, 204, 21, 0.5)',
                          '0 0 0px rgba(250, 204, 21, 0)',
                          '0 0 30px rgba(250, 204, 21, 0.5)',
                          '0 0 0px rgba(250, 204, 21, 0)',
                        ],
                      }}
                      exit={{ boxShadow: '0 0 0px rgba(250, 204, 21, 0)' }}
                      transition={{ duration: 3.8, ease: 'easeInOut' }}
                    />
                  )}
                </AnimatePresence>

                <div className={`${cardClass} group`}>
                <div className={cardHeaderClass}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-[#facc15]">
                      <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                        <RadarrLogo className="w-7 h-7" />
                      </span>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className={cardTitleClass}>Radarr</h2>
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label="Radarr API key help"
                            className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                          >
                            <Info className="w-4 h-4" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                        >
                          <div className="space-y-2 text-sm text-white/80">
                            <div>Find your Radarr API key here:</div>
                            <a
                              href="http://localhost:7878/settings/general"
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#facc15] hover:text-[#fde68a] underline underline-offset-4"
                            >
                              Radarr → Settings → General
                            </a>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0 self-start">
                    <button
                      type="button"
                      disabled={
                        !radarrEnabled ||
                        radarrStatus === 'testing' ||
                        (radarrStatus === 'inactive' && radarrTestOk !== false)
                      }
                      onClick={handleRadarrManualTest}
                      className={statusPillClass(radarrStatus)}
                      aria-label={`Radarr status: ${statusLabel(radarrStatus)}`}
                    >
                      {radarrStatus === 'testing' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <span className={`h-2 w-2 rounded-full ${statusDotClass(radarrStatus)}`} />
                      )}
                      {statusLabel(radarrStatus)}
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={radarrEnabled}
                      onClick={handleRadarrToggle}
                      disabled={
                        integrationEnabledMutation.isPending &&
                        integrationEnabledMutation.variables?.integration === 'radarr'
                      }
                      className={toggleTrackClass(radarrEnabled)}
                      aria-label="Toggle Radarr"
                    >
                      <span
                        className={toggleThumbClass(radarrEnabled)}
                      />
                    </button>
                  </div>
                </div>
                <AnimatePresence initial={false}>
                  {radarrEnabled && (
                    <motion.div
                      initial={
                        allowCardExpandAnimations.current
                          ? { height: 0, opacity: 0 }
                          : false
                      }
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <div className={labelClass}>Base URL</div>
                          <input
                            type="text"
                            value={radarrBaseUrl}
                            onChange={handleRadarrBaseUrlChange}
                            placeholder="http://localhost:7878"
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <div className={labelClass}>API Key</div>
                          <MaskedSecretInput
                            value={radarrApiKey}
                            setValue={setRadarrApiKey}
                            hasSavedValue={Boolean(secretsPresent.radarr)}
                            onEditStart={markRadarrEdited}
                            placeholder={
                              secretsPresent.radarr ? 'Saved (enter new to replace)' : 'Enter Radarr API key'
                            }
                            className={inputClass}
                          />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                <div className="mt-6 pt-4 space-y-3">
                  {additionalRadarrInstances.length ? (
                    <div className="text-sm text-white/70">{additionalRadarrHeadingLabel}</div>
                  ) : null}

                  {arrInstancesQuery.isLoading ? (
                    <div className="text-xs text-white/50">Loading additional Radarr servers…</div>
                  ) : null}

                  {arrInstancesQuery.isError ? (
                    <div className="text-xs text-rose-300">
                      Couldn’t load additional ARR instances right now.
                    </div>
                  ) : null}

                  {additionalRadarrInstances.length ? (
                    <div className="space-y-2">
                      {additionalRadarrInstances.map((instance) => {
                        const isEditing =
                          editingArrInstanceId === instance.id &&
                          editingArrInstanceType === 'radarr';
                        const displayEnabled = isEditing
                          ? editingArrInstanceEnabled
                          : instance.enabled;
                        const instanceStatus = additionalArrInstanceStatus(
                          instance.id,
                          displayEnabled,
                        );
                        return (
                          <div
                            key={instance.id}
                            ref={isEditing ? editingArrInstanceCardRef : null}
                            className={`w-full rounded-xl border px-3 py-2 transition ${
                              isEditing
                                ? 'border-white/20 bg-white/10'
                                : 'border-white/10 bg-white/5 hover:bg-white/10'
                            }`}
                          >
                            <div className="w-full flex items-center justify-between gap-3">
                              <button
                                type="button"
                                onClick={() => startEditingArrInstance(instance)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="text-sm text-white truncate">{instance.name}</div>
                              </button>
                              <button
                                type="button"
                                disabled={!displayEnabled || instanceStatus === 'testing'}
                                onClick={() =>
                                  handleAdditionalArrInstanceManualTest(instance, displayEnabled)
                                }
                                className={statusPillClass(instanceStatus)}
                                aria-label={`${instance.name} status: ${statusLabel(instanceStatus)}`}
                              >
                                {instanceStatus === 'testing' ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <span
                                    className={`h-2 w-2 rounded-full ${statusDotClass(instanceStatus)}`}
                                  />
                                )}
                                {statusLabel(instanceStatus)}
                              </button>
                            </div>
                            <AnimatePresence initial={false}>
                              {isEditing ? (
                                <motion.div
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                                  className="overflow-hidden w-full"
                                >
                                  <div className="mt-3 pt-3 space-y-3">
                                    <div className="flex justify-end">
                                      <button
                                        type="button"
                                        role="switch"
                                        aria-checked={editingArrInstanceEnabled}
                                        onClick={() =>
                                          setEditingArrInstanceEnabled((current) => !current)
                                        }
                                        className={toggleTrackClass(editingArrInstanceEnabled)}
                                        aria-label="Toggle ARR instance enabled"
                                      >
                                        <span
                                          className={toggleThumbClass(editingArrInstanceEnabled)}
                                        />
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                      <input
                                        type="text"
                                        value={editingArrInstanceName}
                                        onChange={(event) =>
                                          setEditingArrInstanceName(event.target.value)
                                        }
                                        placeholder="Server name"
                                        className={inputClass}
                                      />
                                      <input
                                        type="text"
                                        value={editingArrInstanceBaseUrl}
                                        onChange={(event) =>
                                          setEditingArrInstanceBaseUrl(event.target.value)
                                        }
                                        placeholder="http://localhost:7878"
                                        className={inputClass}
                                      />
                                      <input
                                        type="password"
                                        value={editingArrInstanceApiKey}
                                        onChange={(event) =>
                                          setEditingArrInstanceApiKey(event.target.value)
                                        }
                                        placeholder="New API key (optional)"
                                        className={inputClass}
                                      />
                                    </div>
                                    {updateArrInstanceMutation.isError &&
                                    updateArrInstanceMutation.variables?.id ===
                                      editingArrInstanceId ? (
                                      <div className="text-xs text-rose-300">
                                        {(updateArrInstanceMutation.error as Error).message}
                                      </div>
                                    ) : null}
                                    {deleteArrInstanceMutation.isError &&
                                    deleteArrInstanceMutation.variables?.id ===
                                      editingArrInstanceId ? (
                                      <div className="text-xs text-rose-300">
                                        {(deleteArrInstanceMutation.error as Error).message}
                                      </div>
                                    ) : null}
                                    <div className="flex flex-wrap justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={cancelEditingArrInstance}
                                        disabled={
                                          isUpdatingEditingArrInstance ||
                                          isDeletingEditingArrInstance
                                        }
                                        className="rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/15 transition-colors disabled:opacity-60"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleDeleteEditingArrInstance}
                                        disabled={
                                          isUpdatingEditingArrInstance ||
                                          isDeletingEditingArrInstance
                                        }
                                        className="rounded-lg border border-rose-500/40 bg-rose-500/20 px-3 py-2 text-xs font-medium text-rose-100 hover:bg-rose-500/30 transition-colors disabled:opacity-60"
                                      >
                                        {isDeletingEditingArrInstance ? 'Deleting…' : 'Delete'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleSaveEditingArrInstance}
                                        disabled={
                                          isUpdatingEditingArrInstance ||
                                          isDeletingEditingArrInstance
                                        }
                                        className="rounded-lg bg-yellow-400 text-black font-medium px-4 py-2 text-xs hover:bg-yellow-300 disabled:opacity-60"
                                      >
                                        {isUpdatingEditingArrInstance
                                          ? 'Saving…'
                                          : 'Save changes'}
                                      </button>
                                    </div>
                                  </div>
                                </motion.div>
                              ) : null}
                            </AnimatePresence>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  <AnimatePresence initial={false}>
                    {showAddRadarrInstance ? (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="rounded-xl border border-white/10 bg-white/5 p-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <input
                              type="text"
                              value={newRadarrInstanceName}
                              onChange={(event) => setNewRadarrInstanceName(event.target.value)}
                              placeholder="Name (optional)"
                              className={inputClass}
                            />
                            <input
                              type="text"
                              value={newRadarrInstanceBaseUrl}
                              onChange={(event) =>
                                setNewRadarrInstanceBaseUrl(event.target.value)
                              }
                              placeholder="http://localhost:7878"
                              className={inputClass}
                            />
                            <input
                              type="password"
                              value={newRadarrInstanceApiKey}
                              onChange={(event) =>
                                setNewRadarrInstanceApiKey(event.target.value)
                              }
                              placeholder="API key"
                              className={inputClass}
                            />
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={handleCreateRadarrInstance}
                              disabled={isCreatingRadarrInstance}
                              className="rounded-lg bg-yellow-400 text-black font-medium px-4 py-2 text-sm hover:bg-yellow-300 disabled:opacity-60"
                            >
                              {isCreatingRadarrInstance ? 'Adding…' : 'Add Radarr Server'}
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        cancelEditingArrInstance();
                        setShowAddRadarrInstance((value) => !value);
                      }}
                      className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 transition-colors"
                    >
                      {showAddRadarrInstance ? 'Cancel' : 'Add additional server'}
                    </button>
                  </div>
                </div>
                </div>
              </div>

              {/* Sonarr Settings */}
              <div id="vault-sonarr" className="relative scroll-mt-24">
                <AnimatePresence initial={false}>
                  {flashCard?.id === 'vault-sonarr' && (
                    <motion.div
                      key={`${flashCard.nonce}-glow-sonarr`}
                      className="pointer-events-none absolute inset-0 rounded-3xl"
                      initial={{ boxShadow: '0 0 0px rgba(250, 204, 21, 0)' }}
                      animate={{
                        boxShadow: [
                          '0 0 0px rgba(250, 204, 21, 0)',
                          '0 0 30px rgba(250, 204, 21, 0.5)',
                          '0 0 0px rgba(250, 204, 21, 0)',
                          '0 0 30px rgba(250, 204, 21, 0.5)',
                          '0 0 0px rgba(250, 204, 21, 0)',
                          '0 0 30px rgba(250, 204, 21, 0.5)',
                          '0 0 0px rgba(250, 204, 21, 0)',
                        ],
                      }}
                      exit={{ boxShadow: '0 0 0px rgba(250, 204, 21, 0)' }}
                      transition={{ duration: 3.8, ease: 'easeInOut' }}
                    />
                  )}
                </AnimatePresence>

                <div className={`${cardClass} group`}>
                <div className={cardHeaderClass}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-sky-400">
                      <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                        <SonarrLogo className="w-7 h-7" />
                      </span>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className={cardTitleClass}>Sonarr</h2>
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label="Sonarr API key help"
                            className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                          >
                            <Info className="w-4 h-4" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                        >
                          <div className="space-y-2 text-sm text-white/80">
                            <div>Find your Sonarr API key here:</div>
                            <a
                              href="http://localhost:8989/settings/general"
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#facc15] hover:text-[#fde68a] underline underline-offset-4"
                            >
                              Sonarr → Settings → General
                            </a>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0 self-start">
                    <button
                      type="button"
                      disabled={
                        !sonarrEnabled ||
                        sonarrStatus === 'testing' ||
                        (sonarrStatus === 'inactive' && sonarrTestOk !== false)
                      }
                      onClick={handleSonarrManualTest}
                      className={statusPillClass(sonarrStatus)}
                      aria-label={`Sonarr status: ${statusLabel(sonarrStatus)}`}
                    >
                      {sonarrStatus === 'testing' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <span className={`h-2 w-2 rounded-full ${statusDotClass(sonarrStatus)}`} />
                      )}
                      {statusLabel(sonarrStatus)}
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={sonarrEnabled}
                      onClick={handleSonarrToggle}
                      disabled={
                        integrationEnabledMutation.isPending &&
                        integrationEnabledMutation.variables?.integration === 'sonarr'
                      }
                      className={toggleTrackClass(sonarrEnabled)}
                      aria-label="Toggle Sonarr"
                    >
                      <span
                        className={toggleThumbClass(sonarrEnabled)}
                      />
                    </button>
                  </div>
                </div>
                <AnimatePresence initial={false}>
                  {sonarrEnabled && (
                    <motion.div
                      initial={
                        allowCardExpandAnimations.current
                          ? { height: 0, opacity: 0 }
                          : false
                      }
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <div className={labelClass}>Base URL</div>
                          <input
                            type="text"
                            value={sonarrBaseUrl}
                            onChange={handleSonarrBaseUrlChange}
                            placeholder="http://localhost:8989"
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <div className={labelClass}>API Key</div>
                          <MaskedSecretInput
                            value={sonarrApiKey}
                            setValue={setSonarrApiKey}
                            hasSavedValue={Boolean(secretsPresent.sonarr)}
                            onEditStart={markSonarrEdited}
                            placeholder={
                              secretsPresent.sonarr ? 'Saved (enter new to replace)' : 'Enter Sonarr API key'
                            }
                            className={inputClass}
                          />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                <div className="mt-6 pt-4 space-y-3">
                  {additionalSonarrInstances.length ? (
                    <div className="text-sm text-white/70">{additionalSonarrHeadingLabel}</div>
                  ) : null}

                  {arrInstancesQuery.isLoading ? (
                    <div className="text-xs text-white/50">Loading additional Sonarr servers…</div>
                  ) : null}

                  {arrInstancesQuery.isError ? (
                    <div className="text-xs text-rose-300">
                      Couldn’t load additional ARR instances right now.
                    </div>
                  ) : null}

                  {additionalSonarrInstances.length ? (
                    <div className="space-y-2">
                      {additionalSonarrInstances.map((instance) => {
                        const isEditing =
                          editingArrInstanceId === instance.id &&
                          editingArrInstanceType === 'sonarr';
                        const displayEnabled = isEditing
                          ? editingArrInstanceEnabled
                          : instance.enabled;
                        const instanceStatus = additionalArrInstanceStatus(
                          instance.id,
                          displayEnabled,
                        );
                        return (
                          <div
                            key={instance.id}
                            ref={isEditing ? editingArrInstanceCardRef : null}
                            className={`w-full rounded-xl border px-3 py-2 transition ${
                              isEditing
                                ? 'border-white/20 bg-white/10'
                                : 'border-white/10 bg-white/5 hover:bg-white/10'
                            }`}
                          >
                            <div className="w-full flex items-center justify-between gap-3">
                              <button
                                type="button"
                                onClick={() => startEditingArrInstance(instance)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="text-sm text-white truncate">{instance.name}</div>
                              </button>
                              <button
                                type="button"
                                disabled={!displayEnabled || instanceStatus === 'testing'}
                                onClick={() =>
                                  handleAdditionalArrInstanceManualTest(instance, displayEnabled)
                                }
                                className={statusPillClass(instanceStatus)}
                                aria-label={`${instance.name} status: ${statusLabel(instanceStatus)}`}
                              >
                                {instanceStatus === 'testing' ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <span
                                    className={`h-2 w-2 rounded-full ${statusDotClass(instanceStatus)}`}
                                  />
                                )}
                                {statusLabel(instanceStatus)}
                              </button>
                            </div>
                            <AnimatePresence initial={false}>
                              {isEditing ? (
                                <motion.div
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                                  className="overflow-hidden w-full"
                                >
                                  <div className="mt-3 pt-3 space-y-3">
                                    <div className="flex justify-end">
                                      <button
                                        type="button"
                                        role="switch"
                                        aria-checked={editingArrInstanceEnabled}
                                        onClick={() =>
                                          setEditingArrInstanceEnabled((current) => !current)
                                        }
                                        className={toggleTrackClass(editingArrInstanceEnabled)}
                                        aria-label="Toggle ARR instance enabled"
                                      >
                                        <span
                                          className={toggleThumbClass(editingArrInstanceEnabled)}
                                        />
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                      <input
                                        type="text"
                                        value={editingArrInstanceName}
                                        onChange={(event) =>
                                          setEditingArrInstanceName(event.target.value)
                                        }
                                        placeholder="Server name"
                                        className={inputClass}
                                      />
                                      <input
                                        type="text"
                                        value={editingArrInstanceBaseUrl}
                                        onChange={(event) =>
                                          setEditingArrInstanceBaseUrl(event.target.value)
                                        }
                                        placeholder="http://localhost:8989"
                                        className={inputClass}
                                      />
                                      <input
                                        type="password"
                                        value={editingArrInstanceApiKey}
                                        onChange={(event) =>
                                          setEditingArrInstanceApiKey(event.target.value)
                                        }
                                        placeholder="New API key (optional)"
                                        className={inputClass}
                                      />
                                    </div>
                                    {updateArrInstanceMutation.isError &&
                                    updateArrInstanceMutation.variables?.id ===
                                      editingArrInstanceId ? (
                                      <div className="text-xs text-rose-300">
                                        {(updateArrInstanceMutation.error as Error).message}
                                      </div>
                                    ) : null}
                                    {deleteArrInstanceMutation.isError &&
                                    deleteArrInstanceMutation.variables?.id ===
                                      editingArrInstanceId ? (
                                      <div className="text-xs text-rose-300">
                                        {(deleteArrInstanceMutation.error as Error).message}
                                      </div>
                                    ) : null}
                                    <div className="flex flex-wrap justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={cancelEditingArrInstance}
                                        disabled={
                                          isUpdatingEditingArrInstance ||
                                          isDeletingEditingArrInstance
                                        }
                                        className="rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/15 transition-colors disabled:opacity-60"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleDeleteEditingArrInstance}
                                        disabled={
                                          isUpdatingEditingArrInstance ||
                                          isDeletingEditingArrInstance
                                        }
                                        className="rounded-lg border border-rose-500/40 bg-rose-500/20 px-3 py-2 text-xs font-medium text-rose-100 hover:bg-rose-500/30 transition-colors disabled:opacity-60"
                                      >
                                        {isDeletingEditingArrInstance ? 'Deleting…' : 'Delete'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleSaveEditingArrInstance}
                                        disabled={
                                          isUpdatingEditingArrInstance ||
                                          isDeletingEditingArrInstance
                                        }
                                        className="rounded-lg bg-yellow-400 text-black font-medium px-4 py-2 text-xs hover:bg-yellow-300 disabled:opacity-60"
                                      >
                                        {isUpdatingEditingArrInstance
                                          ? 'Saving…'
                                          : 'Save changes'}
                                      </button>
                                    </div>
                                  </div>
                                </motion.div>
                              ) : null}
                            </AnimatePresence>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  <AnimatePresence initial={false}>
                    {showAddSonarrInstance ? (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="rounded-xl border border-white/10 bg-white/5 p-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <input
                              type="text"
                              value={newSonarrInstanceName}
                              onChange={(event) => setNewSonarrInstanceName(event.target.value)}
                              placeholder="Name (optional)"
                              className={inputClass}
                            />
                            <input
                              type="text"
                              value={newSonarrInstanceBaseUrl}
                              onChange={(event) =>
                                setNewSonarrInstanceBaseUrl(event.target.value)
                              }
                              placeholder="http://localhost:8989"
                              className={inputClass}
                            />
                            <input
                              type="password"
                              value={newSonarrInstanceApiKey}
                              onChange={(event) =>
                                setNewSonarrInstanceApiKey(event.target.value)
                              }
                              placeholder="API key"
                              className={inputClass}
                            />
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={handleCreateSonarrInstance}
                              disabled={isCreatingSonarrInstance}
                              className="rounded-lg bg-yellow-400 text-black font-medium px-4 py-2 text-sm hover:bg-yellow-300 disabled:opacity-60"
                            >
                              {isCreatingSonarrInstance ? 'Adding…' : 'Add Sonarr Server'}
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        cancelEditingArrInstance();
                        setShowAddSonarrInstance((value) => !value);
                      }}
                      className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 transition-colors"
                    >
                      {showAddSonarrInstance ? 'Cancel' : 'Add additional server'}
                    </button>
                  </div>
                </div>
                </div>
              </div>

              {/* Seerr Settings */}
              <div id="vault-seerr" className="relative scroll-mt-24">
                <AnimatePresence initial={false}>
                  {flashCard?.id === 'vault-seerr' && (
                    <motion.div
                      key={`${flashCard.nonce}-glow-seerr`}
                      className="pointer-events-none absolute inset-0 rounded-3xl"
                      initial={{ boxShadow: '0 0 0px rgba(167, 139, 250, 0)' }}
                      animate={{
                        boxShadow: [
                          '0 0 0px rgba(167, 139, 250, 0)',
                          '0 0 30px rgba(167, 139, 250, 0.45)',
                          '0 0 0px rgba(167, 139, 250, 0)',
                          '0 0 30px rgba(167, 139, 250, 0.45)',
                          '0 0 0px rgba(167, 139, 250, 0)',
                          '0 0 30px rgba(167, 139, 250, 0.45)',
                          '0 0 0px rgba(167, 139, 250, 0)',
                        ],
                      }}
                      exit={{ boxShadow: '0 0 0px rgba(167, 139, 250, 0)' }}
                      transition={{ duration: 3.8, ease: 'easeInOut' }}
                    />
                  )}
                </AnimatePresence>

                <div className={`${cardClass} group`}>
                  <div className={cardHeaderClass}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-violet-300">
                        <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                          <SeerrLogo className="w-7 h-7" />
                        </span>
                      </div>
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className={cardTitleClass}>Seerr</h2>
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              aria-label="Seerr API key help"
                              className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                            >
                              <Info className="w-4 h-4" />
                            </button>
                          </PopoverTrigger>
                          <PopoverContent
                            align="start"
                            className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                          >
                            <div className="space-y-2 text-sm text-white/80">
                              <div>Find your Seerr API key in Settings.</div>
                              <a
                                href="http://localhost:5055/settings"
                                target="_blank"
                                rel="noreferrer"
                                className="text-[#c4b5fd] hover:text-[#ddd6fe] underline underline-offset-4"
                              >
                                Seerr → Settings
                              </a>
                            </div>
                          </PopoverContent>
                        </Popover>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0 self-start">
                      <button
                        type="button"
                        disabled={
                          !seerrEnabled ||
                          seerrStatus === 'testing' ||
                          (seerrStatus === 'inactive' && seerrTestOk !== false)
                        }
                        onClick={handleSeerrManualTest}
                        className={statusPillClass(seerrStatus)}
                        aria-label={`Seerr status: ${statusLabel(seerrStatus)}`}
                      >
                        {seerrStatus === 'testing' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <span
                            className={`h-2 w-2 rounded-full ${statusDotClass(seerrStatus)}`}
                          />
                        )}
                        {statusLabel(seerrStatus)}
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={seerrEnabled}
                        onClick={handleSeerrToggle}
                        disabled={
                          integrationEnabledMutation.isPending &&
                          integrationEnabledMutation.variables?.integration ===
                            'seerr'
                        }
                        className={toggleTrackClass(seerrEnabled)}
                        aria-label="Toggle Seerr"
                      >
                        <span className={toggleThumbClass(seerrEnabled)} />
                      </button>
                    </div>
                  </div>
                  <AnimatePresence initial={false}>
                    {seerrEnabled && (
                      <motion.div
                        initial={
                          allowCardExpandAnimations.current
                            ? { height: 0, opacity: 0 }
                            : false
                        }
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          <div>
                            <div className={labelClass}>Base URL</div>
                            <input
                              type="text"
                              value={seerrBaseUrl}
                              onChange={handleSeerrBaseUrlChange}
                              placeholder="http://localhost:5055"
                              className={inputClass}
                            />
                          </div>
                          <div>
                            <div className={labelClass}>API Key</div>
                            <MaskedSecretInput
                              value={seerrApiKey}
                              setValue={setSeerrApiKey}
                              hasSavedValue={Boolean(secretsPresent.seerr)}
                              onEditStart={markSeerrEdited}
                              onBlur={handleSeerrApiKeyBlur}
                              placeholder={
                                secretsPresent.seerr
                                  ? 'Saved (enter new to replace)'
                                  : 'Enter Seerr API key'
                              }
                              className={inputClass}
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Tautulli Settings */}
              <div id="vault-tautulli" className="relative scroll-mt-24">
                {renderVaultCardFlash('vault-tautulli')}
                <div className={`${cardClass} group`}>
                  <div className={cardHeaderClass}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-amber-400">
                        <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                          <BarChart3 className="w-7 h-7" />
                        </span>
                      </div>
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className={cardTitleClass}>Tautulli</h2>
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              aria-label="Tautulli API key help"
                              className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                            >
                              <Info className="w-4 h-4" />
                            </button>
                          </PopoverTrigger>
                          <PopoverContent
                            align="start"
                            className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                          >
                            <div className="space-y-2 text-sm text-white/80">
                              <div>
                                Tautulli records every play by every user —
                                Cutting Room uses it to know what&rsquo;s
                                truly never been watched.
                              </div>
                              <div>
                                Find the API key in Tautulli → Settings → Web
                                Interface → API.
                              </div>
                            </div>
                          </PopoverContent>
                        </Popover>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0 self-start">
                      <button
                        type="button"
                        disabled={
                          !tautulliEnabled ||
                          tautulliStatus === 'testing' ||
                          (tautulliStatus === 'inactive' &&
                            tautulliTestOk !== false)
                        }
                        onClick={handleTautulliManualTest}
                        className={statusPillClass(tautulliStatus)}
                        aria-label={`Tautulli status: ${statusLabel(tautulliStatus)}`}
                      >
                        {tautulliStatus === 'testing' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <span
                            className={`h-2 w-2 rounded-full ${statusDotClass(tautulliStatus)}`}
                          />
                        )}
                        {statusLabel(tautulliStatus)}
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={tautulliEnabled}
                        onClick={handleTautulliToggle}
                        disabled={
                          integrationEnabledMutation.isPending &&
                          integrationEnabledMutation.variables?.integration ===
                            'tautulli'
                        }
                        className={toggleTrackClass(tautulliEnabled)}
                        aria-label="Toggle Tautulli"
                      >
                        <span className={toggleThumbClass(tautulliEnabled)} />
                      </button>
                    </div>
                  </div>
                  <AnimatePresence initial={false}>
                    {tautulliEnabled && (
                      <motion.div
                        initial={
                          allowCardExpandAnimations.current
                            ? { height: 0, opacity: 0 }
                            : false
                        }
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          <div>
                            <div className={labelClass}>Base URL</div>
                            <input
                              type="text"
                              value={tautulliBaseUrl}
                              onChange={handleTautulliBaseUrlChange}
                              placeholder="http://localhost:8181"
                              className={inputClass}
                            />
                          </div>
                          <div>
                            <div className={labelClass}>API Key</div>
                            <MaskedSecretInput
                              value={tautulliApiKey}
                              setValue={setTautulliApiKey}
                              hasSavedValue={Boolean(secretsPresent.tautulli)}
                              onEditStart={markTautulliEdited}
                              onBlur={handleTautulliApiKeyBlur}
                              placeholder={
                                secretsPresent.tautulli
                                  ? 'Saved (enter new to replace)'
                                  : 'Enter Tautulli API key'
                              }
                              className={inputClass}
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Google Settings */}
              <div id="vault-google" className="relative scroll-mt-24">
                {renderVaultCardFlash('vault-google')}
                <div className={`${cardClass} group`}>
                <div className={cardHeaderClass}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-[#60a5fa]">
                      <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                        <GoogleLogo className="w-7 h-7" />
                      </span>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className={cardTitleClass}>Google Search</h2>
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label="Google Search Engine ID help"
                            className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                          >
                            <Info className="w-4 h-4" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                        >
                          <div className="space-y-2 text-sm text-white/80">
                            <div>Find your Search Engine ID (cx) here:</div>
                            <a
                              href="https://support.google.com/programmable-search/answer/12499034"
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#facc15] hover:text-[#fde68a] underline underline-offset-4"
                            >
                              Programmable Search Engine ID
                            </a>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0 self-start">
                    <button
                      type="button"
                      disabled={
                        !googleEnabled ||
                        googleStatus === 'testing' ||
                        (googleStatus === 'inactive' && googleTestOk !== false)
                      }
                      onClick={handleGoogleManualTest}
                      className={statusPillClass(googleStatus)}
                      aria-label={`Google Search status: ${statusLabel(googleStatus)}`}
                    >
                      {googleStatus === 'testing' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <span className={`h-2 w-2 rounded-full ${statusDotClass(googleStatus)}`} />
                      )}
                      {statusLabel(googleStatus)}
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={googleEnabled}
                      onClick={handleGoogleToggle}
                      disabled={
                        integrationEnabledMutation.isPending &&
                        integrationEnabledMutation.variables?.integration === 'google'
                      }
                      className={toggleTrackClass(googleEnabled)}
                      aria-label="Toggle Google Search"
                    >
                      <span
                        className={toggleThumbClass(googleEnabled)}
                      />
                    </button>
                  </div>
                </div>
                <AnimatePresence initial={false}>
                  {googleEnabled && (
                    <motion.div
                      initial={
                        allowCardExpandAnimations.current
                          ? { height: 0, opacity: 0 }
                          : false
                      }
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <div className={labelClass}>Search Engine ID</div>
                          <input
                            type="text"
                            value={googleSearchEngineId}
                            onChange={handleGoogleSearchEngineIdChange}
                            placeholder="Enter Google Search Engine ID"
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <div className={labelClass}>API Key</div>
                          <MaskedSecretInput
                            value={googleApiKey}
                            setValue={setGoogleApiKey}
                            hasSavedValue={Boolean(secretsPresent.google)}
                            onEditStart={markGoogleEdited}
                            placeholder={
                              secretsPresent.google ? 'Saved (enter new to replace)' : 'Enter Google API key'
                            }
                            className={inputClass}
                          />
                        </div>
                      </div>
                      <div className="mt-3">
                        <GoogleSearchShutdownNotice />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                </div>
              </div>

              {/* Keenable Settings */}
              <KeenableSearchCard
                flash={renderVaultCardFlash('vault-keenable')}
                enabled={keenableEnabled}
                isTesting={keenableStatus === 'testing'}
                canTest={
                  keenableEnabled &&
                  keenableStatus !== 'testing' &&
                  (keenableStatus !== 'inactive' || keenableTestOk === false)
                }
                isTogglePending={
                  integrationEnabledMutation.isPending &&
                  integrationEnabledMutation.variables?.integration === 'keenable'
                }
                animateExpand={allowCardExpandAnimations.current}
                statusText={statusLabel(keenableStatus)}
                classes={{
                  card: cardClass,
                  header: cardHeaderClass,
                  title: cardTitleClass,
                  label: labelClass,
                  statusPill: statusPillClass(keenableStatus),
                  statusDot: statusDotClass(keenableStatus),
                  toggleTrack: toggleTrackClass(keenableEnabled),
                  toggleThumb: toggleThumbClass(keenableEnabled),
                }}
                onTest={handleKeenableManualTest}
                onToggle={handleKeenableToggle}
                keyInput={
                  <MaskedSecretInput
                    value={keenableApiKey}
                    setValue={setKeenableApiKey}
                    hasSavedValue={Boolean(secretsPresent.keenable)}
                    onEditStart={markKeenableEdited}
                    placeholder={
                      secretsPresent.keenable ? 'Saved (enter new to replace)' : 'Enter Keenable API key'
                    }
                    className={inputClass}
                  />
                }
              />

              {/* OpenAI Settings */}
              <div id="vault-openai" className="relative scroll-mt-24">
                {renderVaultCardFlash('vault-openai')}
                <div className={`${cardClass} group`}>
                <div className={cardHeaderClass}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-sky-300">
                      <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                        <OpenAiLogo className="w-7 h-7" />
                      </span>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className={cardTitleClass}>OpenAI</h2>
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label="OpenAI API key help"
                            className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                          >
                            <Info className="w-4 h-4" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                        >
                          <div className="space-y-2 text-sm text-white/80">
                            <div>Create or copy your OpenAI API key here:</div>
                            <a
                              href="https://platform.openai.com/api-keys"
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#facc15] hover:text-[#fde68a] underline underline-offset-4"
                            >
                              OpenAI API keys
                            </a>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0 self-start">
                    <button
                      type="button"
                      disabled={
                        !openAiEnabled ||
                        openAiStatus === 'testing' ||
                        (openAiStatus === 'inactive' && openAiTestOk !== false)
                      }
                      onClick={handleOpenAiManualTest}
                      className={statusPillClass(openAiStatus)}
                      aria-label={`OpenAI status: ${statusLabel(openAiStatus)}`}
                    >
                      {openAiStatus === 'testing' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <span className={`h-2 w-2 rounded-full ${statusDotClass(openAiStatus)}`} />
                      )}
                      {statusLabel(openAiStatus)}
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={openAiEnabled}
                      onClick={handleOpenAiToggle}
                      disabled={
                        integrationEnabledMutation.isPending &&
                        integrationEnabledMutation.variables?.integration === 'openai'
                      }
                      className={toggleTrackClass(openAiEnabled)}
                      aria-label="Toggle OpenAI"
                    >
                      <span
                        className={toggleThumbClass(openAiEnabled)}
                      />
                    </button>
                  </div>
                </div>
                <AnimatePresence initial={false}>
                  {openAiEnabled && (
                    <motion.div
                      initial={
                        allowCardExpandAnimations.current
                          ? { height: 0, opacity: 0 }
                          : false
                      }
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="grid grid-cols-1 gap-6">
                        <div>
                          <div className={labelClass}>API Key</div>
                          <MaskedSecretInput
                            value={openAiApiKey}
                            setValue={setOpenAiApiKey}
                            hasSavedValue={Boolean(secretsPresent.openai)}
                            onEditStart={markOpenAiEdited}
                            placeholder={
                              secretsPresent.openai ? 'Saved (enter new to replace)' : 'Enter OpenAI API key'
                            }
                            className={inputClass}
                          />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                </div>
              </div>

              {/* Save Button */}
              <div className="flex items-center justify-end gap-3">
                {vaultDirty && !saveMutation.isPending ? (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-xs font-semibold text-amber-200">
                    Unsaved changes
                  </span>
                ) : null}
                <motion.button
                  onClick={handleSave}
                  disabled={saveMutation.isPending}
                  whileTap={{ scale: 0.96 }}
                  className="px-8 py-4 bg-gray-900 dark:bg-gray-800 text-white rounded-full hover:bg-gray-800 dark:hover:bg-gray-700 transition-all duration-300 shadow-lg hover:shadow-xl flex items-center gap-2 min-h-[44px] disabled:opacity-60 disabled:pointer-events-none"
                >
                  <Save size={20} />
                  {/* Reserve space so label swap doesn't cause a width/position jitter */}
                  <span className="grid">
                    <span className="col-start-1 row-start-1 opacity-0">
                      Save Changes
                    </span>
                    <span className="col-start-1 row-start-1">
                      {saveMutation.isPending ? 'Saving…' : 'Save Changes'}
                    </span>
                  </span>
                </motion.button>
              </div>
                </div>
              </>
            )
          ) : null}
        </div>
      </section>
      <ConfirmDialog
        open={arrInstanceDeleteDialogOpen}
        onClose={closeArrInstanceDeleteDialog}
        onConfirm={confirmArrInstanceDeleteDialog}
        title={`Delete "${arrInstanceDeleteTarget?.name ?? 'server'}"?`}
        description="This removes the additional server from Vault. This cannot be undone."
        confirmText="Delete server"
        cancelText="Keep server"
        variant="danger"
        confirming={isDeletingArrInstanceDialogTarget}
        error={arrInstanceDeleteDialogError}
      />
    </div>
  );
};

export function VaultPage() {
  return (
    <SettingsPage
      pageTitle="Vault"
      headerIcon={
        <LockKeyhole
          className="w-8 h-8 md:w-10 md:h-10 text-black"
          strokeWidth={2.5}
        />
      }
      subtitle={
        <>
          Safely manage your{' '}
          <span className="text-[#facc15] font-bold">secrets</span> and integrations.
        </>
      }
      subtitleDetails={
        <>Saved keys stay masked — enter a new value to rotate.</>
      }
    />
  );
}
