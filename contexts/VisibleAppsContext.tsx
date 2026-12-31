import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { STORAGE_KEYS } from '../constants/Config';
import { useAuth } from '../app/context/auth';
import { apiClient } from '../services/api';
import { scopedStorageKey } from '../services/userScopedCache';
import { normalizePlanFeatures, type PlanFeatures } from '../utils/planFeatures';
import type { AppPlanLockContext } from '../utils/planLock';
import {
  buildMobileAppChoices,
  extractAppPreferencesPayload,
  extractRegistryFromPayload,
  FALLBACK_REGISTRY,
  hiddenPatchForToggle,
  isMobileHomeAppVisible,
  normalizeAppRegistry,
  normalizePreferenceMap,
  hideAllHiddenPatch,
  showAllHiddenPatch,
  systemWebKeysFromRegistry,
  visibleAppsSummary,
  webKeyForMobileApp,
  type AppFeatureFromApi,
  type AppPreferencesPayload,
  type VisibleAppChoice,
} from '../utils/visibleApps';

type VisibleAppsContextValue = {
  hiddenApps: Record<string, boolean>;
  disabledApps: Record<string, boolean>;
  registry: AppFeatureFromApi[];
  appChoices: VisibleAppChoice[];
  loading: boolean;
  /** True after the server preference payload (including Assist flag) has been applied. */
  loaded: boolean;
  saving: boolean;
  summaryLabel: string;
  planFeatures: PlanFeatures | null;
  planLockCtx: AppPlanLockContext;
  isHomeAppVisible: (mobileKey: string) => boolean;
  refresh: () => Promise<void>;
  toggleApp: (mobileKey: string, visible: boolean) => Promise<void>;
  showAllApps: () => Promise<void>;
  hideAllApps: () => Promise<void>;
};

const VisibleAppsContext = createContext<VisibleAppsContextValue | undefined>(undefined);

type CachedPrefs = {
  hiddenApps: Record<string, boolean>;
  disabledApps: Record<string, boolean>;
  registry?: AppFeatureFromApi[];
  grabdocsAssistEnabled?: boolean;
  grabdocsOfficeAssistantEnabled?: boolean;
  tasksEnabled?: boolean;
  trendAnalysisEnabled?: boolean;
  planFeatures?: PlanFeatures | null;
};

function parseCachedPrefs(raw: string | null): CachedPrefs | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedPrefs>;
    return {
      hiddenApps: normalizePreferenceMap(parsed.hiddenApps),
      disabledApps: normalizePreferenceMap(parsed.disabledApps),
      registry: normalizeAppRegistry(parsed.registry),
      grabdocsAssistEnabled:
        typeof parsed.grabdocsAssistEnabled === 'boolean'
          ? parsed.grabdocsAssistEnabled
          : undefined,
      grabdocsOfficeAssistantEnabled:
        typeof parsed.grabdocsOfficeAssistantEnabled === 'boolean'
          ? parsed.grabdocsOfficeAssistantEnabled
          : undefined,
      tasksEnabled:
        typeof parsed.tasksEnabled === 'boolean'
          ? parsed.tasksEnabled
          : undefined,
      trendAnalysisEnabled:
        typeof parsed.trendAnalysisEnabled === 'boolean'
          ? parsed.trendAnalysisEnabled
          : undefined,
      planFeatures: normalizePlanFeatures(parsed.planFeatures),
    };
  } catch {
    return null;
  }
}

function extractDisabledApps(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object') return {};
  const policy = raw as { disabledApps?: unknown; disabled_apps?: unknown };
  return normalizePreferenceMap(policy.disabledApps ?? policy.disabled_apps);
}

export function VisibleAppsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [hiddenApps, setHiddenApps] = useState<Record<string, boolean>>({});
  const [disabledApps, setDisabledApps] = useState<Record<string, boolean>>({});
  const [registry, setRegistry] = useState<AppFeatureFromApi[]>(FALLBACK_REGISTRY);
  const [grabdocsAssistEnabled, setGrabdocsAssistEnabled] = useState<boolean | undefined>(undefined);
  const [grabdocsOfficeAssistantEnabled, setGrabdocsOfficeAssistantEnabled] = useState<boolean | undefined>(undefined);
  const [tasksEnabled, setTasksEnabled] = useState<boolean | undefined>(undefined);
  const [trendAnalysisEnabled, setTrendAnalysisEnabled] = useState<boolean | undefined>(undefined);
  const [planFeatures, setPlanFeatures] = useState<PlanFeatures | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const registryRef = React.useRef(registry);
  registryRef.current = registry;
  const assistEnabledRef = React.useRef(grabdocsAssistEnabled);
  assistEnabledRef.current = grabdocsAssistEnabled;
  const officeEnabledRef = React.useRef(grabdocsOfficeAssistantEnabled);
  officeEnabledRef.current = grabdocsOfficeAssistantEnabled;
  const tasksEnabledRef = React.useRef(tasksEnabled);
  tasksEnabledRef.current = tasksEnabled;
  const trendEnabledRef = React.useRef(trendAnalysisEnabled);
  trendEnabledRef.current = trendAnalysisEnabled;
  const planFeaturesRef = React.useRef(planFeatures);
  planFeaturesRef.current = planFeatures;

  const systemWebKeys = useMemo(() => systemWebKeysFromRegistry(registry), [registry]);
  const appChoices = useMemo(() => buildMobileAppChoices(registry), [registry]);
  const planLockCtx = useMemo<AppPlanLockContext>(
    () => ({
      grabdocsAssistEnabled,
      grabdocsOfficeAssistantEnabled,
      tasksEnabled,
      trendAnalysisEnabled,
      planFeatures,
    }),
    [grabdocsAssistEnabled, grabdocsOfficeAssistantEnabled, tasksEnabled, trendAnalysisEnabled, planFeatures],
  );

  const persistCache = useCallback(
    async (
      nextHidden: Record<string, boolean>,
      nextDisabled: Record<string, boolean>,
      nextRegistry: AppFeatureFromApi[],
      nextAssistEnabled: boolean | undefined,
      nextOfficeEnabled: boolean | undefined,
      nextTasksEnabled: boolean | undefined,
      nextTrendEnabled: boolean | undefined,
      nextPlanFeatures: PlanFeatures | null,
    ) => {
      const key = scopedStorageKey(user?.id, STORAGE_KEYS.HIDDEN_APPS);
      if (!key) return;
      try {
        await AsyncStorage.setItem(
          key,
          JSON.stringify({
            hiddenApps: nextHidden,
            disabledApps: nextDisabled,
            registry: nextRegistry,
            grabdocsAssistEnabled: nextAssistEnabled,
            grabdocsOfficeAssistantEnabled: nextOfficeEnabled,
            tasksEnabled: nextTasksEnabled,
            trendAnalysisEnabled: nextTrendEnabled,
            planFeatures: nextPlanFeatures,
          }),
        );
      } catch {
        /* ignore */
      }
    },
    [user?.id],
  );

  const applyServerPayload = useCallback(
    async (
      payload: AppPreferencesPayload,
      prevAssistEnabled?: boolean,
      prevTasksEnabled?: boolean,
    ): Promise<boolean> => {
      const nextHidden = normalizePreferenceMap(payload.hiddenApps ?? payload.hidden_apps);
      const nextDisabled = extractDisabledApps(payload.companyPolicy);
      const fromPayload = extractRegistryFromPayload(payload);
      const nextRegistry = fromPayload.length
        ? fromPayload
        : registryRef.current.length
          ? registryRef.current
          : FALLBACK_REGISTRY;
      const hasAssistFlag = typeof payload.grabdocsAssistEnabled === 'boolean';
      const hasOfficeFlag = typeof payload.grabdocsOfficeAssistantEnabled === 'boolean';
      const hasTasksFlag = typeof payload.tasksEnabled === 'boolean';
      const hasTrendFlag = typeof payload.trendAnalysisEnabled === 'boolean';
      const nextPlanFeatures = normalizePlanFeatures(payload.planFeatures);
      const nextAssist = hasAssistFlag
        ? Boolean(payload.grabdocsAssistEnabled)
        : prevAssistEnabled ?? assistEnabledRef.current;
      const nextOffice = hasOfficeFlag
        ? Boolean(payload.grabdocsOfficeAssistantEnabled)
        : officeEnabledRef.current;
      const nextTasks = hasTasksFlag
        ? Boolean(payload.tasksEnabled)
        : prevTasksEnabled ?? tasksEnabledRef.current;
      const nextTrend = hasTrendFlag
        ? Boolean(payload.trendAnalysisEnabled)
        : trendEnabledRef.current;
      const storedPlan = nextPlanFeatures ?? planFeaturesRef.current;

      setHiddenApps(nextHidden);
      setDisabledApps(nextDisabled);
      if (hasAssistFlag) {
        setGrabdocsAssistEnabled(nextAssist);
        assistEnabledRef.current = nextAssist;
      }
      if (hasOfficeFlag) {
        setGrabdocsOfficeAssistantEnabled(nextOffice);
        officeEnabledRef.current = nextOffice;
      }
      if (hasTasksFlag) {
        setTasksEnabled(nextTasks);
        tasksEnabledRef.current = nextTasks;
      }
      if (hasTrendFlag) {
        setTrendAnalysisEnabled(nextTrend);
        trendEnabledRef.current = nextTrend;
      }
      if (nextPlanFeatures) {
        setPlanFeatures(nextPlanFeatures);
        planFeaturesRef.current = nextPlanFeatures;
      }
      if (fromPayload.length) setRegistry(fromPayload);
      await persistCache(
        nextHidden,
        nextDisabled,
        nextRegistry,
        nextAssist,
        nextOffice,
        nextTasks,
        nextTrend,
        storedPlan,
      );
      return hasAssistFlag && hasTasksFlag && Boolean(nextPlanFeatures);
    },
    [persistCache],
  );

  const loadFromAuthCheck = useCallback(async (): Promise<boolean> => {
    try {
      const raw = await apiClient.checkAuth();
      const payload = extractAppPreferencesPayload(raw);
      if (!payload) return false;
      await applyServerPayload(payload);
      return typeof payload.grabdocsAssistEnabled === 'boolean'
        && typeof payload.tasksEnabled === 'boolean'
        && payload.planFeatures != null;
    } catch {
      return false;
    }
  }, [applyServerPayload]);

  const loadFromUserProfile = useCallback(async (): Promise<boolean> => {
    try {
      const raw = await apiClient.getUserProfile();
      const payload =
        extractAppPreferencesPayload(raw) ||
        extractAppPreferencesPayload((raw as { data?: unknown })?.data);
      if (!payload) return false;
      await applyServerPayload(payload);
      return typeof payload.grabdocsAssistEnabled === 'boolean'
        && typeof payload.tasksEnabled === 'boolean'
        && payload.planFeatures != null;
    } catch {
      return false;
    }
  }, [applyServerPayload]);

  const refresh = useCallback(async () => {
    if (!user?.id) {
      setHiddenApps({});
      setDisabledApps({});
      setRegistry(FALLBACK_REGISTRY);
      setGrabdocsAssistEnabled(undefined);
      setGrabdocsOfficeAssistantEnabled(undefined);
      setTasksEnabled(undefined);
      setTrendAnalysisEnabled(undefined);
      setPlanFeatures(null);
      return;
    }
    let gotFlags = false;
    try {
      const res = await apiClient.getAppPreferences();
      const payload = extractAppPreferencesPayload(res);
      if (payload) {
        gotFlags = await applyServerPayload(payload);
      }
    } catch {
      /* fall through */
    }
    // Preferences can succeed without rollout flags; auth-check carries them.
    if (!gotFlags) {
      if (await loadFromAuthCheck()) return;
      await loadFromUserProfile();
    }
  }, [user?.id, applyServerPayload, loadFromAuthCheck, loadFromUserProfile]);

  useEffect(() => {
    let cancelled = false;
    if (!user?.id) {
      setHiddenApps({});
      setDisabledApps({});
      setRegistry(FALLBACK_REGISTRY);
      setGrabdocsAssistEnabled(undefined);
      setGrabdocsOfficeAssistantEnabled(undefined);
      setTasksEnabled(undefined);
      setTrendAnalysisEnabled(undefined);
      setPlanFeatures(null);
      setLoading(false);
      setLoaded(true);
      return;
    }
    setLoaded(false);

    (async () => {
      setLoading(true);
      let cachedAssist: boolean | undefined;
      let cachedTasks: boolean | undefined;
      const key = scopedStorageKey(user.id, STORAGE_KEYS.HIDDEN_APPS);
      if (key) {
        try {
          const cached = parseCachedPrefs(await AsyncStorage.getItem(key));
          if (!cancelled && cached) {
            setHiddenApps(cached.hiddenApps);
            setDisabledApps(cached.disabledApps);
            if (cached.registry?.length) setRegistry(cached.registry);
            if (typeof cached.grabdocsAssistEnabled === 'boolean') {
              cachedAssist = cached.grabdocsAssistEnabled;
              setGrabdocsAssistEnabled(cachedAssist);
            }
            if (typeof cached.grabdocsOfficeAssistantEnabled === 'boolean') {
              setGrabdocsOfficeAssistantEnabled(cached.grabdocsOfficeAssistantEnabled);
              officeEnabledRef.current = cached.grabdocsOfficeAssistantEnabled;
            }
            if (typeof cached.tasksEnabled === 'boolean') {
              cachedTasks = cached.tasksEnabled;
              setTasksEnabled(cachedTasks);
            }
            if (typeof cached.trendAnalysisEnabled === 'boolean') {
              setTrendAnalysisEnabled(cached.trendAnalysisEnabled);
              trendEnabledRef.current = cached.trendAnalysisEnabled;
            }
            if (cached.planFeatures) {
              setPlanFeatures(cached.planFeatures);
              planFeaturesRef.current = cached.planFeatures;
            }
          }
        } catch {
          /* ignore */
        }
      }
      let gotFlags = false;
      try {
        const res = await apiClient.getAppPreferences();
        const payload = extractAppPreferencesPayload(res);
        if (!cancelled && payload) {
          gotFlags = await applyServerPayload(payload, cachedAssist, cachedTasks);
        }
      } catch {
        /* fall through */
      }
      if (cancelled) return;
      if (!gotFlags) {
        if (await loadFromAuthCheck()) return;
        if (!cancelled) await loadFromUserProfile();
      }
    })()
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, applyServerPayload, loadFromAuthCheck, loadFromUserProfile]);

  useEffect(() => {
    if (!user?.id) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => sub.remove();
  }, [user?.id, refresh]);

  const isHomeAppVisible = useCallback(
    (mobileKey: string) => {
      return isMobileHomeAppVisible(mobileKey, hiddenApps, disabledApps, systemWebKeys);
    },
    [hiddenApps, disabledApps, systemWebKeys],
  );

  const toggleApp = useCallback(
    async (mobileKey: string, visible: boolean) => {
      if (mobileKey === 'upload' || mobileKey === 'bookmarks') return;
      const webKey = webKeyForMobileApp(mobileKey) ?? mobileKey;
      if (webKey === 'upload' || systemWebKeys.has(webKey)) return;
      const patch = hiddenPatchForToggle(webKey, visible);
      const prevHidden = hiddenApps;
      const optimistic = { ...hiddenApps };
      if (visible) delete optimistic[webKey];
      else optimistic[webKey] = true;
      setHiddenApps(optimistic);
      setSaving(true);
      try {
        const res = await apiClient.updateAppPreferences(patch);
        const payload = extractAppPreferencesPayload(res);
        if (payload) await applyServerPayload(payload);
        else await applyServerPayload({
          hiddenApps: optimistic,
          companyPolicy: { disabledApps },
          appFeatures: registry,
        });
      } catch (err) {
        setHiddenApps(prevHidden);
        throw err;
      } finally {
        setSaving(false);
      }
    },
    [hiddenApps, disabledApps, registry, systemWebKeys, applyServerPayload],
  );

  const showAllApps = useCallback(async () => {
    const patch = showAllHiddenPatch(hiddenApps, disabledApps, appChoices);
    if (Object.keys(patch).length === 0) return;
    const prevHidden = hiddenApps;
    const optimistic = { ...hiddenApps };
    for (const key of Object.keys(patch)) delete optimistic[key];
    setHiddenApps(optimistic);
    setSaving(true);
    try {
      const res = await apiClient.updateAppPreferences(patch);
      const payload = extractAppPreferencesPayload(res);
      if (payload) await applyServerPayload(payload);
      else await applyServerPayload({
        hiddenApps: optimistic,
        companyPolicy: { disabledApps },
        appFeatures: registry,
      });
    } catch (err) {
      setHiddenApps(prevHidden);
      throw err;
    } finally {
      setSaving(false);
    }
  }, [hiddenApps, disabledApps, appChoices, registry, applyServerPayload]);

  const hideAllApps = useCallback(async () => {
    const patch = hideAllHiddenPatch(hiddenApps, disabledApps, appChoices);
    if (Object.keys(patch).length === 0) return;
    const prevHidden = hiddenApps;
    const optimistic = { ...hiddenApps };
    for (const key of Object.keys(patch)) optimistic[key] = true;
    setHiddenApps(optimistic);
    setSaving(true);
    try {
      const res = await apiClient.updateAppPreferences(patch);
      const payload = extractAppPreferencesPayload(res);
      if (payload) await applyServerPayload(payload);
      else await applyServerPayload({
        hiddenApps: optimistic,
        companyPolicy: { disabledApps },
        appFeatures: registry,
      });
    } catch (err) {
      setHiddenApps(prevHidden);
      throw err;
    } finally {
      setSaving(false);
    }
  }, [hiddenApps, disabledApps, appChoices, registry, applyServerPayload]);

  const summaryLabel = useMemo(
    () => visibleAppsSummary(hiddenApps, disabledApps, appChoices, systemWebKeys).label,
    [hiddenApps, disabledApps, appChoices, systemWebKeys],
  );

  const value = useMemo(
    () => ({
      hiddenApps,
      disabledApps,
      registry,
      appChoices,
      loading,
      loaded,
      saving,
      summaryLabel,
      planFeatures,
      planLockCtx,
      isHomeAppVisible,
      refresh,
      toggleApp,
      showAllApps,
      hideAllApps,
    }),
    [
      hiddenApps,
      disabledApps,
      registry,
      appChoices,
      loading,
      loaded,
      saving,
      summaryLabel,
      planFeatures,
      planLockCtx,
      isHomeAppVisible,
      refresh,
      toggleApp,
      showAllApps,
      hideAllApps,
    ],
  );

  return <VisibleAppsContext.Provider value={value}>{children}</VisibleAppsContext.Provider>;
}

export function useVisibleApps() {
  const context = useContext(VisibleAppsContext);
  if (context === undefined) {
    throw new Error('useVisibleApps must be used within a VisibleAppsProvider');
  }
  return context;
}
