import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  Globe,
  History,
  Key,
  FileUp,
  Loader2,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  getPlexLibraries,
  getPlexMonitoringUsers,
  savePlexLibrarySelection,
  savePlexMonitoringUsers,
  testSavedIntegration,
} from '@/api/integrations';
import { ApiError } from '@/api/http';
import { getSecretsEnvelopeKey, putSettings, getPublicSettings } from '@/api/settings';
import { createPlexPin, checkPlexPin } from '@/api/plex';
import { createPayloadEnvelope } from '@/lib/security/clientCredentialEnvelope';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { RadarrLogo, SeerrLogo, SonarrLogo } from '@/components/ArrLogos';
import { runJob } from '@/api/jobs';
import { NetflixImportUpload } from '@/components/NetflixImportUpload';
import { GoogleSearchShutdownNotice, KeenablePrivacyNotice } from '@/components/WebSearchNotices';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type WizardStep =
  | 'welcome'
  | 'plex'
  | 'plexLibraries'
  | 'plexUsers'
  | 'plexHistory'
  | 'tmdb'
  | 'radarr'
  | 'sonarr'
  | 'seerr'
  | 'tautulli'
  | 'google'
  | 'openai'
  | 'importHistory'
  | 'complete';

const WEB_SEARCH_PROVIDER_OPTIONS = [
  { value: 'keenable', label: 'Keenable' },
  { value: 'google', label: 'Google' },
] as const;

const STEP_ORDER: WizardStep[] = [
  'welcome',
  'plex',
  'plexLibraries',
  'plexUsers',
  'plexHistory',
  'tmdb',
  'radarr',
  'sonarr',
  'seerr',
  'tautulli',
  'google',
  'openai',
  'importHistory',
  'complete',
];

function isWebCryptoUnavailableError(error: unknown): boolean {
  const message = String((error as Error)?.message ?? '').toLowerCase();
  return message.includes('webcrypto is not available');
}

function buildWebCryptoCompatibilityHint(): string {
  if (typeof window === 'undefined') {
    return 'Use a modern browser that supports WebCrypto.';
  }
  if (!window.isSecureContext) {
    return 'Open Immaculaterr via HTTPS (recommended) or via localhost on the same machine.';
  }
  return 'Use a modern browser (or non-embedded WebView) that supports WebCrypto.';
}

export function MultiStepWizard({ onFinish }: { onFinish?: () => void }) {
  const queryClient = useQueryClient();
  const CORE_STEPS: WizardStep[] = [
    'plex',
    'plexLibraries',
    'plexUsers',
    'plexHistory',
    'tmdb',
    'radarr',
    'sonarr',
    'seerr',
    'tautulli',
    'google',
    'openai',
    'importHistory',
  ];

  // Restore wizard progress from localStorage if available
  const [currentStep, setCurrentStep] = useState<WizardStep>(() => {
    try {
      const saved = localStorage.getItem('wizard_current_step');
      if (saved && STEP_ORDER.includes(saved as WizardStep)) {
        return saved as WizardStep;
      }
    } catch {
      // Ignore localStorage errors
    }
    return 'welcome';
  });

  // Plex state - restore from localStorage if available
  const [plexBaseUrl, setPlexBaseUrl] = useState('http://localhost:32400');
  const [plexToken, setPlexToken] = useState('');
  const [plexTokenFromOAuth, setPlexTokenFromOAuth] = useState(false);
  const [plexOAuthTokenStored, setPlexOAuthTokenStored] = useState(false);
  const [plexOAuthPinId, setPlexOAuthPinId] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem('wizard_plex_pin_id');
      return saved ? Number(saved) : null;
    } catch {
      return null;
    }
  });
  const [isPollingPlex, setIsPollingPlex] = useState(() => {
    try {
      return localStorage.getItem('wizard_plex_polling') === 'true';
    } catch {
      return false;
    }
  });
  const [wizardSelectedLibraryKeys, setWizardSelectedLibraryKeys] = useState<
    string[]
  >([]);
  const [wizardSelectedPlexUserIds, setWizardSelectedPlexUserIds] = useState<
    string[]
  >([]);
  const [libraryMinDialogOpen, setLibraryMinDialogOpen] = useState(false);

  // TMDB state
  const [tmdbApiKey, setTmdbApiKey] = useState('');

  // Radarr state
  const [radarrBaseUrl, setRadarrBaseUrl] = useState('http://localhost:7878');
  const [radarrApiKey, setRadarrApiKey] = useState('');

  // Sonarr state
  const [sonarrBaseUrl, setSonarrBaseUrl] = useState('http://localhost:8989');
  const [sonarrApiKey, setSonarrApiKey] = useState('');

  // Seerr state
  const [seerrBaseUrl, setSeerrBaseUrl] = useState('http://localhost:5055');
  const [seerrApiKey, setSeerrApiKey] = useState('');
  const [tautulliBaseUrl, setTautulliBaseUrl] = useState(
    'http://localhost:8181',
  );
  const [tautulliApiKey, setTautulliApiKey] = useState('');

  // Google state
  const [googleSearchEngineId, setGoogleSearchEngineId] = useState('');
  const [googleApiKey, setGoogleApiKey] = useState('');

  // Keenable state
  const [webSearchProvider, setWebSearchProvider] = useState<'keenable' | 'google'>('keenable');
  const [keenableApiKey, setKeenableApiKey] = useState('');

  // OpenAI state
  const [openAiApiKey, setOpenAiApiKey] = useState('');

  // Plex History state
  const [plexUseHistory, setPlexUseHistory] = useState(false);
  const [plexHistorySettingsLoaded, setPlexHistorySettingsLoaded] = useState(false);

  useEffect(() => {
    if (currentStep !== 'plexHistory' || plexHistorySettingsLoaded) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await getPublicSettings();
        if (cancelled) return;
        const plex = res.settings?.plex as Record<string, unknown> | undefined;
        if (plex?.useHistory === true) setPlexUseHistory(true);
      } catch { /* ignore — toggle defaults to off */ }
      if (!cancelled) setPlexHistorySettingsLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [currentStep, plexHistorySettingsLoaded]);

  const loadSecretsEnvelopeKey = useCallback(
    async () => await getSecretsEnvelopeKey(),
    [],
  );

  const buildSettingsSecretsEnvelope = useCallback(
    async (secretsPatch: Record<string, unknown>) => {
      const key = await loadSecretsEnvelopeKey();
      return await createPayloadEnvelope({
        key,
        purpose: 'settings.secrets',
        payload: {
          secrets: secretsPatch,
        },
      });
    },
    [loadSecretsEnvelopeKey],
  );

  const buildIntegrationSecretEnvelope = useCallback(
    async (params: {
      service: 'tmdb' | 'seerr' | 'tautulli';
      secretField: 'apiKey';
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
    },
    [loadSecretsEnvelopeKey],
  );

  const putSettingsWithSecretsCompatibility = useCallback(
    async (params: {
      settings?: Record<string, unknown>;
      secretsPatch?: Record<string, unknown>;
    }) => {
      const hasSecrets =
        Boolean(params.secretsPatch) &&
        Object.keys(params.secretsPatch ?? {}).length > 0;
      if (!hasSecrets) {
        return await putSettings({
          ...(params.settings ? { settings: params.settings } : {}),
        });
      }

      const webCryptoFallbackError =
        'WebCrypto is not available in this browser.';
      const compatibilityHint = buildWebCryptoCompatibilityHint();

      try {
        const secretsEnvelope = await buildSettingsSecretsEnvelope(
          params.secretsPatch ?? {},
        );
        return await putSettings({
          ...(params.settings ? { settings: params.settings } : {}),
          secretsEnvelope,
        });
      } catch (error) {
        if (!isWebCryptoUnavailableError(error)) throw error;

        try {
          return await putSettings({
            ...(params.settings ? { settings: params.settings } : {}),
            secrets: params.secretsPatch,
          });
        } catch (fallbackError) {
          if (
            fallbackError instanceof ApiError &&
            String(fallbackError.message ?? '')
              .toLowerCase()
              .includes('plaintext secret transport is disabled')
          ) {
            throw new Error(
              `${webCryptoFallbackError} ${compatibilityHint} If needed, set SECRETS_TRANSPORT_ALLOW_PLAINTEXT=true on the API as a compatibility fallback.`,
            );
          }
          throw fallbackError;
        }
      }
    },
    [buildSettingsSecretsEnvelope],
  );

  const testTmdbWithSecretCompatibility = useCallback(
    async (apiKey: string) => {
      const normalizedApiKey = apiKey.trim();
      const webCryptoFallbackError =
        'WebCrypto is not available in this browser.';
      const compatibilityHint = buildWebCryptoCompatibilityHint();

      try {
        const apiKeyEnvelope = await buildIntegrationSecretEnvelope({
          service: 'tmdb',
          secretField: 'apiKey',
          value: normalizedApiKey,
        });
        await testSavedIntegration('tmdb', { apiKeyEnvelope });
        return;
      } catch (error) {
        if (!isWebCryptoUnavailableError(error)) throw error;
      }

      try {
        await testSavedIntegration('tmdb', { apiKey: normalizedApiKey });
      } catch (fallbackError) {
        if (
          fallbackError instanceof ApiError &&
          String(fallbackError.message ?? '')
            .toLowerCase()
            .includes('plaintext secret transport is disabled')
        ) {
          throw new Error(
            `${webCryptoFallbackError} ${compatibilityHint} If needed, set SECRETS_TRANSPORT_ALLOW_PLAINTEXT=true on the API as a compatibility fallback.`,
          );
        }
        throw fallbackError;
      }
    },
    [buildIntegrationSecretEnvelope],
  );

  const testSeerrWithSecretCompatibility = useCallback(
    async (params: { baseUrl: string; apiKey: string }) => {
      const normalizedBaseUrl = params.baseUrl.trim();
      const normalizedApiKey = params.apiKey.trim();
      const webCryptoFallbackError =
        'WebCrypto is not available in this browser.';
      const compatibilityHint = buildWebCryptoCompatibilityHint();

      try {
        const apiKeyEnvelope = await buildIntegrationSecretEnvelope({
          service: 'seerr',
          secretField: 'apiKey',
          value: normalizedApiKey,
        });
        await testSavedIntegration('seerr', {
          baseUrl: normalizedBaseUrl,
          apiKeyEnvelope,
        });
        return;
      } catch (error) {
        if (!isWebCryptoUnavailableError(error)) throw error;
      }

      try {
        await testSavedIntegration('seerr', {
          baseUrl: normalizedBaseUrl,
          apiKey: normalizedApiKey,
        });
      } catch (fallbackError) {
        if (
          fallbackError instanceof ApiError &&
          String(fallbackError.message ?? '')
            .toLowerCase()
            .includes('plaintext secret transport is disabled')
        ) {
          throw new Error(
            `${webCryptoFallbackError} ${compatibilityHint} If needed, set SECRETS_TRANSPORT_ALLOW_PLAINTEXT=true on the API as a compatibility fallback.`,
          );
        }
        throw fallbackError;
      }
    },
    [buildIntegrationSecretEnvelope],
  );

  const getCurrentStepIndex = () => STEP_ORDER.indexOf(currentStep);
  const canGoBack = getCurrentStepIndex() > 0;

  const isCoreStep = CORE_STEPS.includes(currentStep);
  const coreStepNumber = isCoreStep ? CORE_STEPS.indexOf(currentStep) + 1 : 0;
  const coreStepTotal = CORE_STEPS.length;
  const coreProgressPct = isCoreStep ? Math.round((coreStepNumber / coreStepTotal) * 100) : 0;

  const plexLibrariesQuery = useQuery({
    queryKey: ['integrations', 'plex', 'libraries'],
    queryFn: getPlexLibraries,
    enabled: currentStep === 'plexLibraries',
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  useEffect(() => {
    if (currentStep !== 'plexLibraries') return;
    if (!plexLibrariesQuery.data) return;
    const timeoutId = window.setTimeout(() => {
      setWizardSelectedLibraryKeys(plexLibrariesQuery.data.selectedSectionKeys);
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [currentStep, plexLibrariesQuery.data]);

  const plexMonitoringUsersQuery = useQuery({
    queryKey: ['integrations', 'plex', 'monitoring-users'],
    queryFn: getPlexMonitoringUsers,
    enabled: currentStep === 'plexUsers',
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  useEffect(() => {
    if (currentStep !== 'plexUsers') return;
    if (!plexMonitoringUsersQuery.data) return;
    const timeoutId = window.setTimeout(() => {
      setWizardSelectedPlexUserIds(
        plexMonitoringUsersQuery.data.selectedPlexUserIds,
      );
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [currentStep, plexMonitoringUsersQuery.data]);

  // Poll for Plex OAuth token
  useEffect(() => {
    if (!isPollingPlex || !plexOAuthPinId) return;

    // The polling flag is restored from localStorage on mount, so without a cap
    // an abandoned or expired PIN resumes polling on every page load and never
    // stops — the bare catch below hides the repeated failures. 2 minutes
    // matches the Plex login timeout in Vault.
    let attempts = 0;
    const maxAttempts = 60; // 60 attempts * 2 seconds = 2 minutes max

    const pollInterval = setInterval(async () => {
      attempts += 1;
      if (attempts > maxAttempts) {
        clearInterval(pollInterval);
        setIsPollingPlex(false);
        setPlexOAuthPinId(null);
        try {
          localStorage.removeItem('wizard_plex_pin_id');
          localStorage.removeItem('wizard_plex_polling');
        } catch {
          // Ignore localStorage errors
        }
        toast.error('Plex login timed out. Please try again.');
        return;
      }

      try {
        const result = await checkPlexPin(plexOAuthPinId);
        if (result.authToken) {
          setPlexToken(result.authToken);
          setPlexTokenFromOAuth(true);
          setPlexOAuthTokenStored(Boolean(result.authTokenStored));
          const suggestedBaseUrl = String(result.suggestedBaseUrl ?? '').trim();
          if (suggestedBaseUrl) {
            setPlexBaseUrl(suggestedBaseUrl);
          }
          setIsPollingPlex(false);
          setPlexOAuthPinId(null);

          // Clear polling state
          try {
            localStorage.removeItem('wizard_plex_pin_id');
            localStorage.removeItem('wizard_plex_polling');
          } catch {
            // Ignore localStorage errors
          }

          toast.success(
            suggestedBaseUrl
              ? `Connected to Plex. Server URL auto-detected: ${suggestedBaseUrl}`
              : 'Connected to Plex.',
          );
        }
      } catch {
        // Ignore polling errors; a later poll can still succeed.
      }
    }, 2000);

    return () => clearInterval(pollInterval);
  }, [isPollingPlex, plexOAuthPinId]);

  const handleNext = async () => {
    const currentIndex = getCurrentStepIndex();
    if (currentIndex < STEP_ORDER.length - 1) {
      const nextStep = STEP_ORDER[currentIndex + 1];
      setCurrentStep(nextStep);
      try {
        localStorage.setItem('wizard_current_step', nextStep);
      } catch {
        // Ignore localStorage errors
      }
    }
  };

  const handleBack = () => {
    const currentIndex = getCurrentStepIndex();
    if (currentIndex > 0) {
      const prevStep = STEP_ORDER[currentIndex - 1];
      setCurrentStep(prevStep);
      try {
        localStorage.setItem('wizard_current_step', prevStep);
      } catch {
        // Ignore localStorage errors
      }
    }
  };

  const handleSkip = () => {
    handleNext();
  };

  const startPlexOAuth = async () => {
    // Mobile Safari (and some in-app browsers) will block popups if window.open is called
    // after an async boundary. Open a placeholder window synchronously, then navigate it.
    const width = 600;
    const height = 700;
    const left = window.screenX + (window.outerWidth - width) / 2;
    const top = window.screenY + (window.outerHeight - height) / 2;
    const features = `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
    const popup = window.open('about:blank', 'PlexOAuth', features);

    try {
      setPlexOAuthTokenStored(false);
      if (popup) {
        try {
          popup.document.title = 'Plex Login';
          popup.document.body.innerHTML =
            '<div style="font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; padding: 24px;">Loading Plex login…</div>';
        } catch {
          // Cross-origin / sandboxed environments may block access. Safe to ignore.
        }
      }

      const pin = await createPlexPin();
      setPlexOAuthPinId(pin.id);
      setIsPollingPlex(true);

      // Persist OAuth state in case of remount
      try {
        localStorage.setItem('wizard_plex_pin_id', String(pin.id));
        localStorage.setItem('wizard_plex_polling', 'true');
      } catch {
        // Ignore localStorage errors
      }

      // Navigate the pre-opened window/tab to Plex auth.
      if (popup) {
        try {
          popup.location.href = pin.authUrl;
        } catch {
          // Fallback: if we cannot set location for some reason, open a new tab.
          window.open(pin.authUrl, '_blank', 'noopener,noreferrer');
        }
      } else {
        // Popup blocked: fall back to same-window navigation (works in most native WebViews).
        window.location.href = pin.authUrl;
        return;
      }

      toast.info('Please authorize in the Plex window/tab...');
    } catch {
      try {
        popup?.close();
      } catch {
        // ignore
      }
      toast.error('Failed to start Plex OAuth');
    }
  };

  const saveAndValidatePlex = useMutation({
    mutationFn: async () => {
      const plexSettings = {
        plex: { baseUrl: plexBaseUrl.trim() },
      };
      const shouldReuseOAuthTokenStoredByApi =
        plexTokenFromOAuth && plexOAuthTokenStored;

      // Save Plex credentials
      if (shouldReuseOAuthTokenStoredByApi) {
        await putSettingsWithSecretsCompatibility({
          settings: plexSettings,
        });
      } else {
        await putSettingsWithSecretsCompatibility({
          settings: plexSettings,
          secretsPatch: {
            plex: { token: plexToken.trim() },
          },
        });
      }

      // Validate
      toast.info('Validating Plex credentials...');
      await testSavedIntegration('plex');
      toast.success('Connected to Plex.');
    },
    onSuccess: () => {
      // Only invalidate settings after successful validation, not during OAuth
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      handleNext();
    },
    onError: (error: Error) => {
      const message = String(error?.message ?? '').trim();
      if (error instanceof ApiError && error.status === 401) {
        toast.error('Session expired. Please sign in again, then retry Plex setup.');
        return;
      }
      if (plexTokenFromOAuth) {
        toast.error(
          message
            ? `Plex token was created, but authentication failed: ${message}`
            : 'Plex token was created, but authentication failed. Check the Plex Server URL in the wizard and make sure it matches your local Plex server.'
        );
        return;
      }
      toast.error(message || 'Plex credentials are incorrect.');
    },
  });

  const toggleWizardLibrarySelection = useCallback(
    (librarySectionKey: string, checked: boolean) => {
      setWizardSelectedLibraryKeys((prev) => {
        const has = prev.includes(librarySectionKey);
        if (checked) {
          if (has) return prev;
          return [...prev, librarySectionKey];
        }
        if (!has) return prev;
        if (prev.length <= 1) {
          setLibraryMinDialogOpen(true);
          return prev;
        }
        return prev.filter((key) => key !== librarySectionKey);
      });
    },
    [],
  );

  const savePlexLibrarySelectionStep = useMutation({
    mutationFn: async () => {
      if (wizardSelectedLibraryKeys.length < 1) {
        throw new Error('Please keep at least one Plex library selected.');
      }
      return await savePlexLibrarySelection({
        selectedSectionKeys: wizardSelectedLibraryKeys,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      queryClient.invalidateQueries({ queryKey: ['integrations', 'plex', 'libraries'] });
      toast.success('Saved Plex library selection.');
      handleNext();
    },
    onError: (error: Error) => {
      toast.error(error?.message ?? 'Couldn’t save Plex library selection.');
    },
  });

  const toggleWizardPlexUserSelection = useCallback(
    (plexUserId: string, checked: boolean) => {
      setWizardSelectedPlexUserIds((prev) => {
        const has = prev.includes(plexUserId);
        if (checked) {
          if (has) return prev;
          return [...prev, plexUserId];
        }
        if (!has) return prev;
        return prev.filter((id) => id !== plexUserId);
      });
    },
    [],
  );

  const savePlexMonitoringUsersStep = useMutation({
    mutationFn: async () => {
      return await savePlexMonitoringUsers({
        selectedPlexUserIds: wizardSelectedPlexUserIds,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      queryClient.invalidateQueries({
        queryKey: ['integrations', 'plex', 'monitoring-users'],
      });
      toast.success('Saved Plex user monitoring selection.');
      handleNext();
    },
    onError: (error: Error) => {
      toast.error(error?.message ?? 'Couldn’t save Plex user monitoring selection.');
    },
  });

  const saveAndValidateTmdb = useMutation({
    mutationFn: async () => {
      const normalizedApiKey = tmdbApiKey.trim();
      if (!normalizedApiKey) throw new Error('Please enter TMDB API key.');

      // Save TMDB credentials
      await putSettingsWithSecretsCompatibility({
        secretsPatch: {
          tmdb: { apiKey: normalizedApiKey },
        },
      });

      // Validate
      toast.info('Validating TMDB credentials...');
      await testTmdbWithSecretCompatibility(normalizedApiKey);
      toast.success('Connected to TMDB.');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      handleNext();
    },
    onError: (error: Error) => {
      const rawMessage = String(error?.message ?? '').trim();
      const msg = rawMessage.toLowerCase();
      if (msg.includes('http 401') || msg.includes('invalid api key') || msg.includes('unauthorized')) {
        toast.error('TMDB API key is invalid.');
        return;
      }
      if (rawMessage) {
        toast.error(rawMessage);
        return;
      }
      toast.error('Couldn’t connect to TMDB.');
    },
  });

  const saveOptionalService = useMutation({
    mutationFn: async (service: 'radarr' | 'sonarr' | 'google' | 'keenable' | 'openai') => {
      const updates: Parameters<typeof putSettings>[0] = {};
      const secretsPatch: Record<string, unknown> = {};

      if (service === 'radarr' && radarrBaseUrl && radarrApiKey) {
        updates.settings = { radarr: { baseUrl: radarrBaseUrl.trim() } };
        secretsPatch['radarr'] = { apiKey: radarrApiKey.trim() };
      } else if (service === 'sonarr' && sonarrBaseUrl && sonarrApiKey) {
        updates.settings = { sonarr: { baseUrl: sonarrBaseUrl.trim() } };
        secretsPatch['sonarr'] = { apiKey: sonarrApiKey.trim() };
      } else if (service === 'google' && googleSearchEngineId && googleApiKey) {
        updates.settings = {
          google: { enabled: true, searchEngineId: googleSearchEngineId.trim() },
          keenable: { enabled: false },
        };
        secretsPatch['google'] = { apiKey: googleApiKey.trim() };
      } else if (service === 'keenable' && keenableApiKey) {
        updates.settings = { keenable: { enabled: true } };
        secretsPatch['keenable'] = { apiKey: keenableApiKey.trim() };
      } else if (service === 'openai' && openAiApiKey) {
        secretsPatch['openai'] = { apiKey: openAiApiKey.trim() };
      }

      if (updates.settings || Object.keys(secretsPatch).length > 0) {
        await putSettingsWithSecretsCompatibility({
          settings: updates.settings,
          secretsPatch,
        });
        toast.success(`${service} configured successfully!`);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      handleNext();
    },
  });

  const testTautulliWithSecretCompatibility = useCallback(
    async (params: { baseUrl: string; apiKey: string }) => {
      const normalizedBaseUrl = params.baseUrl.trim();
      const normalizedApiKey = params.apiKey.trim();
      const webCryptoFallbackError =
        'WebCrypto is not available in this browser.';
      const compatibilityHint = buildWebCryptoCompatibilityHint();

      try {
        const apiKeyEnvelope = await buildIntegrationSecretEnvelope({
          service: 'tautulli',
          secretField: 'apiKey',
          value: normalizedApiKey,
        });
        await testSavedIntegration('tautulli', {
          baseUrl: normalizedBaseUrl,
          apiKeyEnvelope,
        });
        return;
      } catch (error) {
        if (!isWebCryptoUnavailableError(error)) throw error;
      }

      try {
        await testSavedIntegration('tautulli', {
          baseUrl: normalizedBaseUrl,
          apiKey: normalizedApiKey,
        });
      } catch (fallbackError) {
        if (
          fallbackError instanceof ApiError &&
          String(fallbackError.message ?? '')
            .toLowerCase()
            .includes('plaintext secret transport is disabled')
        ) {
          throw new Error(
            `${webCryptoFallbackError} ${compatibilityHint} If needed, set SECRETS_TRANSPORT_ALLOW_PLAINTEXT=true on the API as a compatibility fallback.`,
          );
        }
        throw fallbackError;
      }
    },
    [buildIntegrationSecretEnvelope],
  );

  const saveAndValidateSeerr = useMutation({
    mutationFn: async () => {
      const baseUrl = seerrBaseUrl.trim();
      const apiKey = seerrApiKey.trim();
      if (!baseUrl) throw new Error('Please enter Seerr URL');
      if (!apiKey) throw new Error('Please enter Seerr API key');

      toast.info('Validating Seerr credentials...');
      try {
        await testSeerrWithSecretCompatibility({ baseUrl, apiKey });
      } catch (error) {
        const rawMessage = String((error as Error)?.message ?? '').trim();
        const msg = rawMessage.toLowerCase();
        if (
          msg.includes('http 401') ||
          msg.includes('http 403') ||
          msg.includes('unauthorized')
        ) {
          throw new Error('Seerr credentials are incorrect.');
        }
        if (rawMessage) {
          throw new Error(rawMessage);
        }
        throw new Error('Couldn’t connect to Seerr.');
      }

      await putSettingsWithSecretsCompatibility({
        settings: {
          seerr: { enabled: true, baseUrl },
        },
        secretsPatch: {
          seerr: { apiKey },
        },
      });
      toast.success('Connected to Seerr.');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      handleNext();
    },
    onError: (error: Error) => {
      toast.error(error?.message ?? 'Couldn’t connect to Seerr.');
    },
  });

  const saveAndValidateTautulli = useMutation({
    mutationFn: async () => {
      const baseUrl = tautulliBaseUrl.trim();
      const apiKey = tautulliApiKey.trim();
      if (!baseUrl) throw new Error('Please enter Tautulli URL');
      if (!apiKey) throw new Error('Please enter Tautulli API key');

      toast.info('Validating Tautulli credentials...');
      try {
        await testTautulliWithSecretCompatibility({ baseUrl, apiKey });
      } catch (error) {
        const rawMessage = String((error as Error)?.message ?? '').trim();
        const msg = rawMessage.toLowerCase();
        if (
          msg.includes('http 401') ||
          msg.includes('http 403') ||
          msg.includes('unauthorized')
        ) {
          throw new Error('Tautulli credentials are incorrect.');
        }
        if (rawMessage) {
          throw new Error(rawMessage);
        }
        throw new Error('Couldn’t connect to Tautulli.');
      }

      await putSettingsWithSecretsCompatibility({
        settings: {
          tautulli: { enabled: true, baseUrl },
        },
        secretsPatch: {
          tautulli: { apiKey },
        },
      });
      toast.success('Connected to Tautulli.');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      handleNext();
    },
    onError: (error: Error) => {
      toast.error(error?.message ?? 'Couldn’t connect to Tautulli.');
    },
  });

  const completeWizard = useMutation({
    mutationFn: async () => {
      await putSettings({
        settings: {
          onboarding: {
            completed: true,
            completedAt: new Date().toISOString(),
          },
        },
      });
    },
    onSuccess: () => {
      // Clear all wizard progress from localStorage
      try {
        localStorage.removeItem('wizard_current_step');
        localStorage.removeItem('wizard_plex_pin_id');
        localStorage.removeItem('wizard_plex_polling');
      } catch {
        // Ignore localStorage errors
      }
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      toast.success('Setup complete! Welcome to Immaculaterr!');
      onFinish?.();
    },
  });
  const submitPlexStep = useCallback(() => {
    saveAndValidatePlex.mutate();
  }, [saveAndValidatePlex]);
  const cancelPlexOAuthPolling = useCallback(() => {
    setIsPollingPlex(false);
    setPlexOAuthPinId(null);
    try {
      localStorage.removeItem('wizard_plex_pin_id');
      localStorage.removeItem('wizard_plex_polling');
    } catch {
      // Ignore localStorage errors
    }
  }, []);
  const handlePlexBaseUrlChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setPlexBaseUrl(event.target.value);
  }, []);
  const handlePlexTokenChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setPlexToken(event.target.value);
    setPlexTokenFromOAuth(false);
    setPlexOAuthTokenStored(false);
  }, []);
  const submitPlexLibrariesStep = useCallback(() => {
    savePlexLibrarySelectionStep.mutate();
  }, [savePlexLibrarySelectionStep]);
  const retryPlexLibraries = useCallback(() => {
    void plexLibrariesQuery.refetch();
  }, [plexLibrariesQuery]);
  const handleWizardLibraryCheckboxChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const librarySectionKey = event.currentTarget.dataset.librarySectionKey;
      if (!librarySectionKey) return;
      toggleWizardLibrarySelection(librarySectionKey, event.currentTarget.checked);
    },
    [toggleWizardLibrarySelection],
  );
  const submitPlexUsersStep = useCallback(() => {
    savePlexMonitoringUsersStep.mutate();
  }, [savePlexMonitoringUsersStep]);
  const retryPlexUsers = useCallback(() => {
    void plexMonitoringUsersQuery.refetch();
  }, [plexMonitoringUsersQuery]);
  const handleWizardPlexUserCheckboxChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const plexUserId = event.currentTarget.dataset.plexUserId;
      if (!plexUserId) return;
      toggleWizardPlexUserSelection(plexUserId, event.currentTarget.checked);
    },
    [toggleWizardPlexUserSelection],
  );
  const submitTmdbStep = useCallback(() => {
    saveAndValidateTmdb.mutate();
  }, [saveAndValidateTmdb]);
  const handleTmdbApiKeyChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setTmdbApiKey(event.target.value);
  }, []);
  const submitRadarrStep = useCallback(() => {
    saveOptionalService.mutate('radarr');
  }, [saveOptionalService]);
  const handleRadarrBaseUrlChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setRadarrBaseUrl(event.target.value);
  }, []);
  const handleRadarrApiKeyChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setRadarrApiKey(event.target.value);
  }, []);
  const submitSonarrStep = useCallback(() => {
    saveOptionalService.mutate('sonarr');
  }, [saveOptionalService]);
  const handleSonarrBaseUrlChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSonarrBaseUrl(event.target.value);
  }, []);
  const handleSonarrApiKeyChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSonarrApiKey(event.target.value);
  }, []);
  const submitSeerrStep = useCallback(() => {
    saveAndValidateSeerr.mutate();
  }, [saveAndValidateSeerr]);
  const handleSeerrBaseUrlChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setSeerrBaseUrl(event.target.value);
    },
    [],
  );
  const handleSeerrApiKeyChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSeerrApiKey(event.target.value);
  }, []);
  const submitTautulliStep = useCallback(() => {
    saveAndValidateTautulli.mutate();
  }, [saveAndValidateTautulli]);
  const handleTautulliBaseUrlChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setTautulliBaseUrl(event.target.value);
    },
    [],
  );
  const handleTautulliApiKeyChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setTautulliApiKey(event.target.value);
    },
    [],
  );
  const submitWebSearchStep = useCallback(() => {
    saveOptionalService.mutate(webSearchProvider);
  }, [saveOptionalService, webSearchProvider]);
  const handleKeenableApiKeyChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setKeenableApiKey(event.target.value);
  }, []);
  const handleGoogleSearchEngineIdChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setGoogleSearchEngineId(event.target.value);
    },
    [],
  );
  const handleGoogleApiKeyChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setGoogleApiKey(event.target.value);
  }, []);
  const submitOpenAiStep = useCallback(() => {
    saveOptionalService.mutate('openai');
  }, [saveOptionalService]);
  const handleOpenAiApiKeyChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setOpenAiApiKey(event.target.value);
  }, []);
  const submitWizardCompletion = useCallback(() => {
    completeWizard.mutate();
  }, [completeWizard]);

  const hasWebSearchCredentials =
    webSearchProvider === 'keenable'
      ? Boolean(keenableApiKey.trim())
      : Boolean(googleSearchEngineId.trim() && googleApiKey.trim());

  const renderStepContent = () => {
    switch (currentStep) {
      case 'welcome':
        return (
          <div className="relative -mx-4 -my-4 overflow-hidden sm:-mx-6 sm:-my-6">
            {/* Decorative background gradients inside the card */}
            <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-emerald-500/20 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -left-24 h-64 w-64 rounded-full bg-yellow-500/10 blur-3xl" />

            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.4, ease: 'easeOut' }}
              className="relative flex flex-col items-center px-8 py-12 text-center sm:px-12"
            >
              {/* Header Icon */}
              <div className="mb-8 flex h-20 w-20 items-center justify-center rounded-full bg-yellow-500/10 ring-1 ring-yellow-500/20 shadow-[0_0_15px_rgba(234,179,8,0.1)]">
                <ShieldCheck className="h-10 w-10 text-yellow-500" />
              </div>

              {/* Title */}
              <h1 className="mb-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Welcome to Immaculaterr!
              </h1>
              <p className="mb-10 max-w-md text-zinc-400">
                This wizard will help you configure the required credentials to access your media server
                and start automation.
              </p>

              {/* Requirements List */}
              <div className="mb-10 w-full rounded-2xl border border-white/5 bg-white/5 p-6 text-left shadow-inner">
                <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-zinc-300">
                  What you&apos;ll need:
                </h3>

                <ul className="space-y-3">
                  <RequirementItem
                    icon={<Server className="h-4 w-4 text-emerald-400" />}
                    text="Plex Media Server URL and Token"
                    required
                  />
                  <RequirementItem
                    icon={<Key className="h-4 w-4 text-emerald-400" />}
                    text="TMDB API Key"
                    required
                  />
                  <RequirementItem icon={<RadarrLogo className="h-4 w-4 opacity-80" />} text="Radarr (optional)" />
                  <RequirementItem icon={<SonarrLogo className="h-4 w-4 opacity-80" />} text="Sonarr (optional)" />
                  <RequirementItem icon={<SeerrLogo className="h-4 w-4 opacity-80" />} text="Seerr (optional)" />
                  <RequirementItem icon={<Globe className="h-4 w-4 text-zinc-500" />} text="Other services (optional)" />
                </ul>
              </div>

              {/* Action Button */}
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={handleNext}
                className="group relative flex w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-white px-8 py-4 text-lg font-semibold text-black shadow-lg shadow-white/10 transition-all hover:bg-zinc-100 hover:shadow-white/20"
              >
                <span>Get Started</span>
                <ArrowRight className="h-5 w-5 transition-transform duration-300 group-hover:translate-x-1" />
              </motion.button>
            </motion.div>
          </div>
        );

      case 'plex':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">Plex</span> Configuration
                <span className="ml-2 inline-flex rounded-full bg-red-500/15 px-2 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wider text-red-300">
                  Required
                </span>
              </>
            }
            subtitle="Plex is required for Immaculaterr to manage your library, build collections, and deliver recommendations. Connect your server to continue."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  disabled={!canGoBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  onClick={submitPlexStep}
                  disabled={!plexBaseUrl.trim() || !plexToken.trim() || saveAndValidatePlex.isPending}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveAndValidatePlex.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Validating...
                    </>
                  ) : (
                    <>
                      Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <div className="space-y-6">

              {/* OAuth Option */}
              <div className="rounded-2xl border border-yellow-500/20 bg-yellow-500/5 p-6">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3">
                      <h3 className="text-base font-semibold text-white">Sign in with Plex</h3>
                      <span className="rounded-full bg-yellow-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-yellow-300">
                        Recommended
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-zinc-400">
                      Authenticate securely via Plex.tv. We&apos;ll automatically fetch your server URL and generate a
                      permanent token.
                    </p>
                    {isPollingPlex && (
                      <div className="mt-4 space-y-1">
                        <p className="text-sm font-medium text-yellow-300">Waiting for authorization...</p>
                        <p className="text-xs text-zinc-400">
                          You have up to 30 minutes to complete authorization. The token will never expire once created.
                        </p>
                        <button
                          onClick={cancelPlexOAuthPolling}
                          className="text-xs underline text-zinc-400 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                  <Button
                    onClick={startPlexOAuth}
                    disabled={isPollingPlex}
                    size="icon"
                    className="h-12 w-12 rounded-full bg-yellow-500 text-black hover:bg-yellow-400"
                    aria-label="Sign in with Plex"
                  >
                    {isPollingPlex ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <ExternalLink className="h-5 w-5" />
                    )}
                  </Button>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-white/10" />
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Or configure manually
                </span>
                <div className="h-px flex-1 bg-white/10" />
              </div>

              {/* Manual Entry */}
              <WizardSection>
                <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="plexBaseUrl"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Server URL
                  </Label>
                  <Input
                    id="plexBaseUrl"
                    value={plexBaseUrl}
                    onChange={handlePlexBaseUrlChange}
                    placeholder="http://localhost:32400"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="plexToken"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Plex Token
                  </Label>
                  <Input
                    id="plexToken"
                    type="password"
                    value={plexToken}
                    onChange={handlePlexTokenChange}
                    placeholder="Enter your Plex token"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
                </div>
              </WizardSection>
            </div>
          </WizardShell>
        );

      case 'plexLibraries':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">Plex</span> Library Selection
              </>
            }
            subtitle="Choose which Plex movie/TV libraries Immaculaterr can use. Excluded libraries are ignored for auto and manual collection runs."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  onClick={submitPlexLibrariesStep}
                  disabled={
                    !plexLibrariesQuery.data?.libraries.length ||
                    wizardSelectedLibraryKeys.length < 1 ||
                    savePlexLibrarySelectionStep.isPending ||
                    plexLibrariesQuery.isLoading
                  }
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {savePlexLibrarySelectionStep.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              {plexLibrariesQuery.isLoading ? (
                <div className="flex items-center gap-3 text-sm text-zinc-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading Plex libraries...
                </div>
              ) : plexLibrariesQuery.isError ? (
                <div className="space-y-4">
                  <p className="text-sm text-red-200">
                    Couldn&apos;t load Plex libraries. Check Plex settings and try
                    again.
                  </p>
                  <Button
                    variant="outline"
                    className="h-10 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                    onClick={retryPlexLibraries}
                  >
                    Retry
                  </Button>
                </div>
              ) : !plexLibrariesQuery.data?.libraries.length ? (
                <div className="space-y-4">
                  <p className="text-sm text-zinc-300">
                    No movie or TV libraries were found in Plex. Immaculaterr
                    requires at least one eligible library.
                  </p>
                  <Button
                    variant="outline"
                    className="h-10 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                    onClick={retryPlexLibraries}
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-xs text-zinc-500">
                    Selected {wizardSelectedLibraryKeys.length} of{' '}
                    {plexLibrariesQuery.data.libraries.length}. At least one
                    library must stay selected.
                  </p>
                  <div className="space-y-2">
                    {plexLibrariesQuery.data.libraries.map((lib) => (
                      <label
                        key={lib.key}
                        className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-zinc-200"
                      >
                        <input
                          type="checkbox"
                          checked={wizardSelectedLibraryKeys.includes(lib.key)}
                          data-library-section-key={lib.key}
                          onChange={handleWizardLibraryCheckboxChange}
                          className="h-4 w-4 rounded border-white/20 bg-white/5 text-[#facc15] focus:ring-[#facc15] focus:ring-offset-0"
                        />
                        <span className="flex-1 truncate">{lib.title}</span>
                        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          {lib.type === 'movie' ? 'Movie' : 'TV'}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </WizardSection>
          </WizardShell>
        );

      case 'plexUsers':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">Plex</span> User Monitoring
              </>
            }
            subtitle="Choose which Plex users can trigger Immaculaterr automation. Users turned off here won’t trigger tasks from Plex activity."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  onClick={submitPlexUsersStep}
                  disabled={
                    savePlexMonitoringUsersStep.isPending ||
                    plexMonitoringUsersQuery.isLoading
                  }
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {savePlexMonitoringUsersStep.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              {plexMonitoringUsersQuery.isLoading ? (
                <div className="flex items-center gap-3 text-sm text-zinc-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading Plex users...
                </div>
              ) : plexMonitoringUsersQuery.isError ? (
                <div className="space-y-4">
                  <p className="text-sm text-red-200">
                    Couldn&apos;t load Plex users. Check Plex settings and try again.
                  </p>
                  <Button
                    variant="outline"
                    className="h-10 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                    onClick={retryPlexUsers}
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {plexMonitoringUsersQuery.data?.warning ? (
                    <p className="text-xs text-yellow-300/90">
                      {plexMonitoringUsersQuery.data.warning}
                    </p>
                  ) : null}
                  <p className="text-xs text-zinc-500">
                    Enabled {wizardSelectedPlexUserIds.length} of{' '}
                    {plexMonitoringUsersQuery.data?.users.length ?? 0}.
                  </p>

                  {!plexMonitoringUsersQuery.data?.users.length ? (
                    <p className="text-sm text-zinc-300">
                      No Plex users are currently available for monitoring.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {plexMonitoringUsersQuery.data.users.map((user) => (
                        <label
                          key={user.id}
                          className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-zinc-200"
                        >
                          <input
                            type="checkbox"
                            checked={wizardSelectedPlexUserIds.includes(user.id)}
                            data-plex-user-id={user.id}
                            onChange={handleWizardPlexUserCheckboxChange}
                            className="h-4 w-4 rounded border-white/20 bg-white/5 text-[#facc15] focus:ring-[#facc15] focus:ring-offset-0"
                          />
                          <span className="flex-1 truncate">
                            {user.plexAccountTitle}
                          </span>
                          {user.isAdmin ? (
                            <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                              Admin
                            </span>
                          ) : null}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </WizardSection>
          </WizardShell>
        );

      case 'plexHistory':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-emerald-400">Use</span> Your Plex History
              </>
            }
            subtitle="Let us analyze what you've already watched on Plex to create better recommendations and smarter collections — or start completely fresh."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  disabled={!canGoBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  onClick={async () => {
                    await putSettings({ settings: { plex: { useHistory: plexUseHistory } } });
                    handleNext();
                  }}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  Continue <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="flex flex-col items-center gap-6 py-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/10 ring-1 ring-emerald-500/20">
                  <History className="h-8 w-8 text-emerald-400" />
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={plexUseHistory}
                  aria-label="Use Plex watch history"
                  tabIndex={0}
                  onClick={() => setPlexUseHistory((v) => !v)}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      setPlexUseHistory((v) => !v);
                    }
                  }}
                  className={`
                    relative flex h-14 w-[10rem] items-center rounded-full px-1.5 transition-colors duration-200
                    focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0b12]
                    ${plexUseHistory ? 'bg-emerald-500/20 ring-1 ring-emerald-500/40' : 'bg-white/10 ring-1 ring-white/10'}
                  `}
                >
                  <span
                    className={`
                      flex h-11 w-11 items-center justify-center rounded-full shadow-md transition-all duration-200
                      ${plexUseHistory ? 'translate-x-[6.25rem] bg-emerald-500' : 'translate-x-0 bg-zinc-500'}
                    `}
                  >
                    <span className="text-xs font-bold text-white">
                      {plexUseHistory ? 'On' : 'Off'}
                    </span>
                  </span>
                </button>

                <p className="max-w-sm text-center text-sm text-zinc-400">
                  {plexUseHistory
                    ? 'Your Plex watch history will be used as seeds for smarter recommendations from day one.'
                    : 'Start fresh — recommendations will be built from scratch as you use the app.'}
                </p>
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'tmdb':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">TMDB</span> Configuration
                <span className="ml-2 inline-flex rounded-full bg-red-500/15 px-2 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wider text-red-300">
                  Required
                </span>
              </>
            }
            subtitle="A TMDB API key is required for Immaculaterr to identify titles, fetch metadata, and generate recommendations. Add your key to continue."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  onClick={submitTmdbStep}
                  disabled={!tmdbApiKey.trim() || saveAndValidateTmdb.isPending}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveAndValidateTmdb.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Validating...
                    </>
                  ) : (
                    <>
                      Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="tmdbApiKey" className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                    TMDB API Key
                  </Label>
                  <Input
                    id="tmdbApiKey"
                    type="password"
                    value={tmdbApiKey}
                    onChange={handleTmdbApiKeyChange}
                    placeholder="Enter your TMDB API key"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                  <p className="text-xs text-zinc-500">
                    Get your API key from{' '}
                    <a
                      href="https://www.themoviedb.org/settings/api"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline decoration-white/20 underline-offset-4 hover:text-white"
                    >
                      themoviedb.org
                    </a>
                    .
                  </p>
                </div>
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'radarr':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">Radarr</span> Configuration
              </>
            }
            subtitle="Optional: connect Radarr to manage and automate your movie collection."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleSkip}
                  className="h-12 flex-1 rounded-xl text-zinc-300 hover:bg-white/5 hover:text-white"
                >
                  Skip
                </Button>
                <Button
                  onClick={submitRadarrStep}
                  disabled={!radarrBaseUrl.trim() || !radarrApiKey.trim() || saveOptionalService.isPending}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveOptionalService.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      Save & Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="radarrBaseUrl"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Radarr URL
                  </Label>
                  <Input
                    id="radarrBaseUrl"
                    value={radarrBaseUrl}
                    onChange={handleRadarrBaseUrlChange}
                    placeholder="http://localhost:7878"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="radarrApiKey"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Radarr API Key
                  </Label>
                  <Input
                    id="radarrApiKey"
                    type="password"
                    value={radarrApiKey}
                    onChange={handleRadarrApiKeyChange}
                    placeholder="Enter Radarr API key"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'sonarr':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">Sonarr</span> Configuration
              </>
            }
            subtitle="Optional: connect Sonarr to manage and automate your TV show collection."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleSkip}
                  className="h-12 flex-1 rounded-xl text-zinc-300 hover:bg-white/5 hover:text-white"
                >
                  Skip
                </Button>
                <Button
                  onClick={submitSonarrStep}
                  disabled={!sonarrBaseUrl.trim() || !sonarrApiKey.trim() || saveOptionalService.isPending}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveOptionalService.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      Save & Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="sonarrBaseUrl"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Sonarr URL
                  </Label>
                  <Input
                    id="sonarrBaseUrl"
                    value={sonarrBaseUrl}
                    onChange={handleSonarrBaseUrlChange}
                    placeholder="http://localhost:8989"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="sonarrApiKey"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Sonarr API Key
                  </Label>
                  <Input
                    id="sonarrApiKey"
                    type="password"
                    value={sonarrApiKey}
                    onChange={handleSonarrApiKeyChange}
                    placeholder="Enter Sonarr API key"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'seerr':
        return (
          <WizardShell
            step={currentStep}
            title={
              <span className="inline-flex items-center gap-2">
                <SeerrLogo className="h-6 w-6" />
                <span>
                  <span className="text-yellow-400">Seerr</span> Configuration
                </span>
              </span>
            }
            subtitle="Optional: connect Seerr for centralized movie/show requests."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleSkip}
                  className="h-12 flex-1 rounded-xl text-zinc-300 hover:bg-white/5 hover:text-white"
                >
                  Skip
                </Button>
                <Button
                  onClick={submitSeerrStep}
                  disabled={
                    !seerrBaseUrl.trim() ||
                    !seerrApiKey.trim() ||
                    saveAndValidateSeerr.isPending
                  }
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveAndValidateSeerr.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Validating...
                    </>
                  ) : (
                    <>
                      Save & Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="seerrBaseUrl"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Seerr URL
                  </Label>
                  <Input
                    id="seerrBaseUrl"
                    value={seerrBaseUrl}
                    onChange={handleSeerrBaseUrlChange}
                    placeholder="http://localhost:5055"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="seerrApiKey"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Seerr API Key
                  </Label>
                  <Input
                    id="seerrApiKey"
                    type="password"
                    value={seerrApiKey}
                    onChange={handleSeerrApiKeyChange}
                    placeholder="Enter Seerr API key"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'tautulli':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">Tautulli</span> Configuration
              </>
            }
            subtitle="Optional: connect Tautulli so Cutting Room knows exactly what every user has watched."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleSkip}
                  className="h-12 flex-1 rounded-xl text-zinc-300 hover:bg-white/5 hover:text-white"
                >
                  Skip
                </Button>
                <Button
                  onClick={submitTautulliStep}
                  disabled={
                    !tautulliBaseUrl.trim() ||
                    !tautulliApiKey.trim() ||
                    saveAndValidateTautulli.isPending
                  }
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveAndValidateTautulli.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Validating...
                    </>
                  ) : (
                    <>
                      Save & Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="tautulliBaseUrl"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Tautulli URL
                  </Label>
                  <Input
                    id="tautulliBaseUrl"
                    value={tautulliBaseUrl}
                    onChange={handleTautulliBaseUrlChange}
                    placeholder="http://localhost:8181"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="tautulliApiKey"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    Tautulli API Key
                  </Label>
                  <Input
                    id="tautulliApiKey"
                    type="password"
                    value={tautulliApiKey}
                    onChange={handleTautulliApiKeyChange}
                    placeholder="Settings → Web Interface → API key"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'google':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">Web Search</span> Configuration
              </>
            }
            subtitle="Optional: let recommendations look for extra titles on the web."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleSkip}
                  className="h-12 flex-1 rounded-xl text-zinc-300 hover:bg-white/5 hover:text-white"
                >
                  Skip
                </Button>
                <Button
                  onClick={submitWebSearchStep}
                  disabled={!hasWebSearchCredentials || saveOptionalService.isPending}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveOptionalService.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      Save & Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="space-y-4">
                <div
                  role="group"
                  aria-label="Web search provider"
                  className="grid grid-cols-2 gap-2"
                >
                  {WEB_SEARCH_PROVIDER_OPTIONS.map((option) => (
                    <Button
                      key={option.value}
                      type="button"
                      aria-pressed={webSearchProvider === option.value}
                      variant="outline"
                      onClick={() => setWebSearchProvider(option.value)}
                      className={`h-12 rounded-xl text-zinc-200 hover:bg-white/10 ${
                        webSearchProvider === option.value
                          ? 'border-yellow-400/60 bg-white/10'
                          : 'border-white/10 bg-white/5'
                      }`}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
                {webSearchProvider === 'keenable' ? (
                  <>
                    <div className="space-y-2">
                      <Label
                        htmlFor="keenableApiKey"
                        className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                      >
                        Keenable API Key
                      </Label>
                      <Input
                        id="keenableApiKey"
                        type="password"
                        value={keenableApiKey}
                        onChange={handleKeenableApiKeyChange}
                        placeholder="Enter Keenable API key"
                        className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                      />
                    </div>
                    <KeenablePrivacyNotice />
                  </>
                ) : (
                  <>
                    <div className="space-y-2">
                      <Label
                        htmlFor="googleSearchEngineId"
                        className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                      >
                        Search Engine ID
                      </Label>
                      <Input
                        id="googleSearchEngineId"
                        value={googleSearchEngineId}
                        onChange={handleGoogleSearchEngineIdChange}
                        placeholder="Enter search engine ID"
                        className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label
                        htmlFor="googleApiKey"
                        className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                      >
                        Google API Key
                      </Label>
                      <Input
                        id="googleApiKey"
                        type="password"
                        value={googleApiKey}
                        onChange={handleGoogleApiKeyChange}
                        placeholder="Enter Google API key"
                        className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                      />
                    </div>
                    <GoogleSearchShutdownNotice />
                  </>
                )}
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'openai':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-yellow-400">OpenAI</span> Configuration
              </>
            }
            subtitle="Optional: enable AI-powered features and recommendations by adding your OpenAI API key."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleSkip}
                  className="h-12 flex-1 rounded-xl text-zinc-300 hover:bg-white/5 hover:text-white"
                >
                  Skip
                </Button>
                <Button
                  onClick={submitOpenAiStep}
                  disabled={!openAiApiKey.trim() || saveOptionalService.isPending}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  {saveOptionalService.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      Save & Continue <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="openAiApiKey"
                    className="text-xs font-semibold uppercase tracking-wider text-zinc-500"
                  >
                    OpenAI API Key
                  </Label>
                  <Input
                    id="openAiApiKey"
                    type="password"
                    value={openAiApiKey}
                    onChange={handleOpenAiApiKeyChange}
                    placeholder="Enter OpenAI API key"
                    className="h-12 rounded-xl border-white/10 bg-black/20 text-zinc-200 placeholder:text-zinc-500 focus-visible:ring-yellow-500/30"
                  />
                </div>
              </div>
            </WizardSection>
          </WizardShell>
        );

      case 'importHistory':
        return (
          <WizardShell
            step={currentStep}
            title={
              <>
                <span className="text-red-400">Import</span> Watch History
              </>
            }
            subtitle="Optional: upload your Netflix viewing history to kickstart recommendations."
            progress={{
              stepNumber: coreStepNumber,
              stepTotal: coreStepTotal,
              percent: coreProgressPct,
            }}
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={handleBack}
                  className="h-12 rounded-xl border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" /> Back
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (plexUseHistory) {
                      runJob('importPlexHistory', false).catch(() => {
                        toast.warning('Plex history import could not be started — you can run it later from Task Manager.');
                      });
                    }
                    handleSkip();
                  }}
                  className="h-12 flex-1 rounded-xl text-zinc-300 hover:bg-white/5 hover:text-white"
                >
                  Skip
                </Button>
                <Button
                  onClick={() => {
                    if (plexUseHistory) {
                      runJob('importPlexHistory', false).catch(() => {
                        toast.warning('Plex history import could not be started — you can run it later from Task Manager.');
                      });
                    }
                    handleNext();
                  }}
                  className="h-12 flex-1 rounded-xl bg-white text-black hover:bg-zinc-100"
                >
                  Continue <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </>
            }
          >
            <WizardSection>
              <div className="mb-4 flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-500/10 ring-1 ring-red-500/20">
                  <FileUp className="h-5 w-5 text-red-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-zinc-200">
                    Netflix CSV Upload
                  </p>
                  <p className="text-xs text-zinc-500">
                    Export from netflix.com/account/getmyinfo
                  </p>
                </div>
              </div>
              <NetflixImportUpload
                onSuccess={() => {
                  if (plexUseHistory) {
                    runJob('importPlexHistory', false).catch(() => {
                      toast.warning('Plex history import could not be started — you can run it later from Task Manager.');
                    });
                  }
                }}
              />
            </WizardSection>
          </WizardShell>
        );

      case 'complete':
        return (
          <div className="relative -mx-4 -my-4 overflow-hidden text-center sm:-mx-6 sm:-my-6">
            <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-emerald-500/18 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -left-24 h-64 w-64 rounded-full bg-yellow-500/10 blur-3xl" />

            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.4, ease: 'easeOut' }}
              className="relative flex flex-col items-center px-8 py-12 sm:px-12"
            >
              <div className="mb-8 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/10 ring-1 ring-emerald-500/20 shadow-[0_0_15px_rgba(16,185,129,0.12)]">
                <CheckCircle2 className="h-10 w-10 text-emerald-400" />
              </div>
              <h1 className="mb-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">Setup Complete!</h1>
              <p className="mb-4 max-w-md text-zinc-400">
                Your Immaculaterr instance is now configured and ready to use.
              </p>
              {plexUseHistory && (
                <p className="mb-6 max-w-md text-sm text-emerald-400/80">
                  Your Plex history import is running in the background.
                </p>
              )}
              <Button
                onClick={submitWizardCompletion}
                size="lg"
                disabled={completeWizard.isPending}
                className="h-12 w-full max-w-xs rounded-xl bg-white text-black hover:bg-zinc-100"
              >
                {completeWizard.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Finishing...
                  </>
                ) : (
                  'Start Using Immaculaterr'
                )}
              </Button>
            </motion.div>
          </div>
        );

      default:
        return null;
    }
  };
  const closeLibraryMinDialog = useCallback(() => {
    setLibraryMinDialogOpen(false);
  }, []);

  return (
    <>
      <div className={currentStep === 'welcome' || currentStep === 'complete' ? 'w-full' : 'mx-auto w-full max-w-4xl'}>
        {renderStepContent()}
      </div>
      <ConfirmDialog
        open={libraryMinDialogOpen}
        onClose={closeLibraryMinDialog}
        onConfirm={closeLibraryMinDialog}
        title="At Least One Library Required"
        description="Immaculaterr requires at least one Plex movie or TV library to stay selected."
        confirmText="Got it"
        cancelText="Close"
        variant="primary"
      />
    </>
  );
}

function RequirementItem({
  icon,
  text,
  required = false,
}: {
  icon: ReactNode;
  text: string;
  required?: boolean;
}) {
  return (
    <li className="flex items-center gap-3 text-zinc-300">
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${
          required ? 'border-emerald-500/20 bg-emerald-500/10' : 'border-white/5 bg-white/5'
        }`}
      >
        {required ? <Check className="h-4 w-4 text-emerald-500" /> : <div className="h-1.5 w-1.5 rounded-full bg-zinc-600" />}
      </div>
      <div className="flex flex-1 items-center gap-3">
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${required ? 'bg-white/5' : 'bg-transparent'}`}>
          {icon}
        </div>
        <span className={required ? 'font-medium text-zinc-200' : 'text-zinc-400'}>{text}</span>
      </div>
    </li>
  );
}

function WizardSection({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-white/10 bg-white/5 p-6">{children}</div>;
}

function WizardShell(params: {
  step: WizardStep;
  title: ReactNode;
  subtitle: string;
  progress: { stepNumber: number; stepTotal: number; percent: number };
  children: ReactNode;
  actions: ReactNode;
}) {
  const { title, subtitle, progress, children, actions } = params;
  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] px-6 py-6 sm:px-10 sm:py-10">
      <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-24 h-64 w-64 rounded-full bg-yellow-500/8 blur-3xl" />

      {/* Progress */}
      <div className="relative mb-8">
        <div className="mb-3 flex items-center justify-between text-sm text-zinc-400">
          <span>
            Step {progress.stepNumber} of {progress.stepTotal}
          </span>
          <span>{progress.percent}%</span>
        </div>
        <div className="h-2 rounded-full bg-white/10">
          <div
            className="h-2 rounded-full bg-yellow-400 transition-all duration-300"
            style={{ width: `${progress.percent}%` }}
          />
        </div>
      </div>

      {/* Title */}
      <div className="relative mb-8">
        <h2 className="text-3xl font-bold tracking-tight text-white">{title}</h2>
        <p className="mt-2 text-sm text-zinc-400">{subtitle}</p>
      </div>

      {/* Body */}
      <div className="relative">{children}</div>

      {/* Actions */}
      <div className="relative mt-8 flex flex-col gap-3 border-t border-white/10 pt-6 sm:flex-row">
        {actions}
      </div>
    </div>
  );
}
