import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AdaptiveListPickerModal from '../../components/AdaptiveListPickerModal';
import { FeedbackTouchable } from '../../components/FeedbackTouchable';
import { useAppLock } from '../../contexts/AppLockContext';
import { MAX_SCALE, MIN_SCALE, useDisplayScale } from '../../contexts/DisplayScaleContext';
import { useEnhanced2FAAuth } from '../../contexts/Enhanced2FAAuthContext';
import { useScrollRestoresHeaderProps } from '../../contexts/HeaderVisibilityContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService as api } from '../../services/api';
import { NAME_NOT_A_WEB_ADDRESS_MESSAGE, nameLooksLikeWebAddress } from '../../utils/personName';
import { getMyPlan, getSettingsUsageStats } from '../../services/subscriptionApi';
import { userProfileScreenKey } from '../../services/userScopedCache';
import deviceSecurityService from '../../services/deviceSecurity';
import { isValidEmail } from '../../utils/emailValidation';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';
import type { UserPreferences } from '../../utils/userPreferences';
import {
  DEFAULT_HOME_SCREEN_OPTIONS,
  defaultHomeScreenOptionsForVisibility,
  extractDefaultHomeFromAuthPayload,
  loadPersistedDefaultHomeWebPath,
  MOBILE_MAIN_HOME_WEB_ALIAS,
  normalizeWebDefaultHomePath,
  persistDefaultHomeWebPath,
  reconcilePersistenceWithServerNoDefault,
  WebDefaultHomePath,
} from '../../utils/defaultHomePath';
import { screenCache } from '../../utils/screenCache';
import { extractEmailChangeToken } from '../../utils/emailChangeToken';
import { parseAsUTC } from '../../utils/timeFormatting';
import { secureStorage } from '../../utils/storage';
import {
  isMobileAppToggleLocked,
  isRegistryAppVisible,
} from '../../utils/visibleApps';
import {
  dialogSurfaceBorder,
  dialogSurfaceShadow,
  floatingDialogSurfaceStyle,
  modalScrimOverlayStyle,
} from '../../utils/dialogSurfaceStyles';
import { AnimatedHeaderContainer } from '../components/AnimatedHeaderContainer';
import { TapToToggleHeaderView } from '../components/TapToToggleHeaderView';
import { useAuth } from '../context/auth';

import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import PhoneVerificationSheet from '../../components/PhoneVerificationSheet';
import MfaVerificationSheet, {
  type MfaPurpose,
} from '../../components/MfaVerificationSheet';

interface UserProfile {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  is_admin: boolean;
  created_at: string;
  google_linked?: boolean;
  apple_linked?: boolean;
  supports_password_biometric?: boolean;
  phone_number?: string | null;
  masked_phone_number?: string | null;
  has_phone?: boolean;
  phone_verified_at?: string | null;
  is_verified?: boolean;
  pendingEmailChange?: { newEmail: string; requestedAt?: string } | null;
}

interface DeviceFingerprint {
  deviceId: string;
  deviceName: string;
  platform: string;
  osVersion: string;
  appVersion: string;
  installationId: string;
  createdAt: string;
}

export default function SettingsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    section?: string;
    openPhone?: string;
    refresh?: string;
    chooseApps?: string;
  }>();
  const { signOut, user: authUser, setUserFromExternal, forceReset } = useAuth();
  const { user, logout } = useEnhanced2FAAuth();
  const { theme, setTheme } = useTheme();
  const colors = useThemeColors();
  const { scale, setScale } = useDisplayScale();
  const {
    preferences,
    setPreferences,
    togglePreference: toggleStoredPreference,
  } = useUserPreferences();
  const {
    hiddenApps,
    disabledApps,
    appChoices,
    saving: visibleAppsSaving,
    summaryLabel: visibleAppsSummaryLabel,
    refresh: refreshVisibleApps,
    toggleApp: toggleVisibleApp,
    showAllApps,
    hideAllApps,
    isHomeAppVisible,
  } = useVisibleApps();
  const defaultHomeOptions = defaultHomeScreenOptionsForVisibility(isHomeAppVisible);
  const {
    appLockEnabled,
    setAppLockEnabled,
    checkHasPinSet, // still used in loadSettings; returns false (PIN hidden)
    // hasPinSet, setPin - GrabDocs PIN hidden; app lock uses biometric + device passcode only
    lockAfterMinutes,
  } = useAppLock();
  const scrollRestoresHeaderProps = useScrollRestoresHeaderProps();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [deviceTrustEnabled, setDeviceTrustEnabled] = useState(true);
  const [remember2FA, setRemember2FA] = useState(true);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  /** False for SSO accounts — biometric quick-login needs username/password enrollment. */
  const [passwordBiometricSupported, setPasswordBiometricSupported] = useState(true);
  const [deviceInfo, setDeviceInfo] = useState<DeviceFingerprint | null>(null);
  const [defaultHomeWebPath, setDefaultHomeWebPath] = useState<WebDefaultHomePath>(
    normalizeWebDefaultHomePath(MOBILE_MAIN_HOME_WEB_ALIAS),
  );
  const [defaultHomePickerOpen, setDefaultHomePickerOpen] = useState(false);
  const [chooseAppsPickerOpen, setChooseAppsPickerOpen] = useState(false);
  const [defaultHomeSaving, setDefaultHomeSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [clearingDeviceTrust, setClearingDeviceTrust] = useState(false);
  const [planDisplayName, setPlanDisplayName] = useState<string | null>(null);
  const [showDriveConnect, setShowDriveConnect] = useState(false);
  const [phoneVerifyOpen, setPhoneVerifyOpen] = useState(false);
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [showEmailChangeForm, setShowEmailChangeForm] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [emailChangeLoading, setEmailChangeLoading] = useState(false);
  const [emailConfirmToken, setEmailConfirmToken] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [mfaOpen, setMfaOpen] = useState(false);
  const [mfaPurpose, setMfaPurpose] = useState<MfaPurpose>('email_change');
  const [mfaPreferredMethod, setMfaPreferredMethod] = useState<'email' | 'phone' | null>(null);
  const [mfaAuthPolicy, setMfaAuthPolicy] = useState<'phone_preferred' | 'user_choice'>('phone_preferred');
  const mfaOnSuccessRef = React.useRef<(() => void) | null>(null);
  const [phoneSheetMode, setPhoneSheetMode] = useState<'add' | 'change' | 'verify'>('add');
  const pendingOpenPhoneRef = React.useRef(false);
  const phoneSaveRetryRef = React.useRef<(() => Promise<void>) | null>(null);
  const skipAboutResetRef = React.useRef(false);
  const [openPhoneTick, setOpenPhoneTick] = useState(0);
  // const [showSetPinModal, setShowSetPinModal] = useState(false);
  // const [pinValue, setPinValue] = useState('');
  // const [pinConfirm, setPinConfirm] = useState('');
  // const [pinError, setPinError] = useState('');

  // Collapsible sections state - only About expanded by default
  const [expandedSections, setExpandedSections] = useState({
    notifications: false,
    profile: false,
    security: false,
    fileManagement: false,
    uploadSettings: false,
    display: false,
    privacy: false,
    about: true,
    account: false,
  });

  const toggleSection = (section: keyof typeof expandedSections) => {
    setExpandedSections(prev => {
      const isCurrentlyExpanded = prev[section];
      
      // If clicking an already expanded section, collapse it
      if (isCurrentlyExpanded) {
        return {
          ...prev,
          [section]: false
        };
      }
      
      // If clicking a collapsed section, expand it and collapse all others
      const newState: typeof expandedSections = {
        notifications: false,
        profile: false,
        security: false,
        fileManagement: false,
        uploadSettings: false,
        display: false,
        privacy: false,
        about: false,
        account: false,
      };
      newState[section] = true;
      return newState;
    });
  };

  useEffect(() => {
    loadSettings();
  }, []);

  // Deep-link from secure-message invite / email confirm: open Profile Settings.
  // Otherwise expand About on focus.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          const status = await api.client.get('/api/v1/web/grabdocs-connect/status');
          if (cancelled) return;
          if (status.data?.enabled) {
            setShowDriveConnect(true);
            return;
          }
          const conns = await api.client.get('/api/v1/web/grabdocs-connect/connections');
          if (!cancelled) {
            setShowDriveConnect((conns.data?.connections || []).length > 0);
          }
        } catch {
          if (!cancelled) setShowDriveConnect(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      const section = typeof params.section === 'string' ? params.section : '';
      const openPhone = params.openPhone === '1' || params.openPhone === 'true';
      const refresh = params.refresh === '1' || params.refresh === 'true';
      const chooseApps = params.chooseApps === '1' || params.chooseApps === 'true';

      if (chooseApps) {
        setExpandedSections({
          notifications: false,
          profile: false,
          security: false,
          fileManagement: false,
          uploadSettings: false,
          display: true,
          privacy: false,
          about: false,
          account: false,
        });
        setChooseAppsPickerOpen(true);
        skipAboutResetRef.current = true;
        router.setParams({ chooseApps: undefined } as any);
        return undefined;
      }

      if (section === 'profile' || openPhone || refresh) {
        setExpandedSections({
          notifications: false,
          profile: true,
          security: false,
          fileManagement: false,
          uploadSettings: false,
          display: false,
          privacy: false,
          about: false,
          account: false,
        });
        // Force-refresh after email confirm or a one-shot Profile deep-link.
        if (refresh || (section === 'profile' && !openPhone)) {
          void loadSettings(true);
        }
        // Clear sticky params so later Settings visits fall back to About.
        // openPhone keeps section until the sheet closes (cleared there).
        if (refresh) {
          skipAboutResetRef.current = true;
          router.setParams({ refresh: undefined, section: undefined } as any);
        } else if (section === 'profile' && !openPhone) {
          skipAboutResetRef.current = true;
          router.setParams({ section: undefined } as any);
        }
        if (openPhone) {
          // Wait for profile so we know whether MFA/change is required.
          pendingOpenPhoneRef.current = true;
          setOpenPhoneTick((n) => n + 1);
        }
        return undefined;
      }

      if (section === 'security') {
        setExpandedSections({
          notifications: false,
          profile: false,
          security: true,
          fileManagement: false,
          uploadSettings: false,
          display: false,
          privacy: false,
          about: false,
          account: false,
        });
        return undefined;
      }

      // Clearing deep-link params should not collapse Profile back to About.
      if (skipAboutResetRef.current) {
        skipAboutResetRef.current = false;
        return undefined;
      }

      setExpandedSections({
        notifications: false,
        profile: false,
        security: false,
        fileManagement: false,
        uploadSettings: false,
        display: false,
        privacy: false,
        about: true,
        account: false,
      });
      return undefined;
    }, [params.section, params.openPhone, params.refresh, params.chooseApps, router])
  );

  const scopedUserId = authUser?.id ?? user?.id;
  const SETTINGS_CACHE_MS = 5 * 60_000; // 5-minute TTL — profile rarely changes
  const settingsCacheKey = userProfileScreenKey(scopedUserId);

  const loadSettings = async (forceRefresh = false) => {
    if (!forceRefresh && settingsCacheKey) {
      const cached = screenCache.get<UserProfile>(settingsCacheKey, SETTINGS_CACHE_MS);
      if (cached) {
        setProfile(cached);
        setEditFirstName(cached.first_name || '');
        setEditLastName(cached.last_name || '');
        if (typeof cached.supports_password_biometric === 'boolean') {
          setPasswordBiometricSupported(cached.supports_password_biometric);
        }
      }
    }

    try {
      setLoading(false);

      const [profileResponse, fromPersist, chk] = await Promise.all([
        api.getUserProfile(),
        loadPersistedDefaultHomeWebPath(),
        api.checkAuth().catch(() => null),
        refreshVisibleApps().catch(() => undefined),
      ]);

      if (profileResponse.success && profileResponse.data) {
        const userData = profileResponse.data;
        const supportsPasswordBiometric =
          userData.supports_password_biometric !== false &&
          !userData.google_linked &&
          !userData.apple_linked;
        const profileData: UserProfile = {
          id: userData.id || 0,
          username: userData.username || '',
          email: userData.email || '',
          first_name: userData.first_name || userData.name?.split(' ')[0] || '',
          last_name: userData.last_name || userData.name?.split(' ').slice(1).join(' ') || '',
          is_admin: userData.is_admin || false,
          created_at: userData.created_at || new Date().toISOString(),
          google_linked: !!userData.google_linked,
          apple_linked: !!userData.apple_linked,
          supports_password_biometric: supportsPasswordBiometric,
          phone_number: userData.phone_number || null,
          masked_phone_number: userData.masked_phone_number || null,
          has_phone: !!(userData.has_phone || userData.phone_number),
          phone_verified_at: userData.phone_verified_at || null,
          is_verified: !!userData.is_verified,
          pendingEmailChange: userData.pendingEmailChange || null,
        };
        setProfile(profileData);
        setEditFirstName(profileData.first_name || '');
        setEditLastName(profileData.last_name || '');
        setPasswordBiometricSupported(supportsPasswordBiometric);
        if (settingsCacheKey) screenCache.set(settingsCacheKey, profileData);
      }

      let resolvedForServer: WebDefaultHomePath = MOBILE_MAIN_HOME_WEB_ALIAS;
      let serverSpecified = false;

      try {
        if (chk && typeof chk === 'object') {
          const p = extractDefaultHomeFromAuthPayload(chk);
          if (!p || p.kind === 'absent') {
            /* no server default-home field */
          } else if (p.kind === 'none') {
            // DB NULL / empty / invalid → Home
            serverSpecified = true;
            await reconcilePersistenceWithServerNoDefault();
            resolvedForServer = MOBILE_MAIN_HOME_WEB_ALIAS;
          } else if (p.kind === 'path') {
            serverSpecified = true;
            await persistDefaultHomeWebPath(p.path);
            resolvedForServer = p.path;
          }
        }
      } catch {
        /* keep persisted / fallback */
      }

      let displaySelection: WebDefaultHomePath;
      if (!serverSpecified) {
        displaySelection =
          fromPersist && fromPersist !== MOBILE_MAIN_HOME_WEB_ALIAS
            ? (fromPersist as WebDefaultHomePath)
            : MOBILE_MAIN_HOME_WEB_ALIAS;
      } else {
        displaySelection = resolvedForServer;
      }

      setDefaultHomeWebPath(displaySelection);

      // Real plan label for Account (not hardcoded Free/Enterprise)
      try {
        const usage = await getSettingsUsageStats('month');
        const fromUsage = usage?.plan_display_name || usage?.subscription?.plan?.display_name;
        if (fromUsage) {
          setPlanDisplayName(fromUsage);
        } else {
          const myPlan = await getMyPlan().catch(() => null);
          const name =
            myPlan?.subscription?.plan?.display_name ||
            myPlan?.subscription?.plan_display_name ||
            myPlan?.plan_display_name;
          if (name) setPlanDisplayName(name);
        }
      } catch {
        /* keep previous / fallback label */
      }

      const [biometricConfig, info, userPrefs] = await Promise.all([
        deviceSecurityService.initializeBiometrics(),
        deviceSecurityService.getDeviceFingerprint(),
        deviceSecurityService.getUserPreferences(),
      ]);
      setBiometricAvailable(biometricConfig.enabled);
      setDeviceInfo(info);

      // SSO accounts cannot enroll biometric quick-login (requires username/password).
      const ssoBlocksBiometric =
        profileResponse.success &&
        profileResponse.data &&
        (profileResponse.data.supports_password_biometric === false ||
          profileResponse.data.google_linked ||
          profileResponse.data.apple_linked);
      if (ssoBlocksBiometric) {
        setPasswordBiometricSupported(false);
        setBiometricEnabled(false);
        if (userPrefs.biometricEnabled) {
          await deviceSecurityService.disableBiometricLoginPreference();
        }
      } else {
        setPasswordBiometricSupported(true);
        setBiometricEnabled(userPrefs.biometricEnabled);
      }
      setDeviceTrustEnabled(userPrefs.rememberDevice);
      setRemember2FA(userPrefs.rememberDevice);

      await checkHasPinSet();
    } catch (error) {
      console.error('Failed to load settings:', error);
      Alert.alert('Error', 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  };

  const updatePreferences = async (updatedPreferences: UserPreferences) => {
    try {
      setUpdating(true);
      await setPreferences(updatedPreferences);
    } catch (error) {
      console.error('Failed to update preferences:', error);
      Alert.alert('Error', 'Failed to update preferences');
    } finally {
      setUpdating(false);
    }
  };

  const togglePreference = (key: string, value: boolean) => {
    void (async () => {
      try {
        setUpdating(true);
        await toggleStoredPreference(key, value);
      } catch (error) {
        console.error('Failed to update preferences:', error);
        Alert.alert('Error', 'Failed to update preferences');
      } finally {
        setUpdating(false);
      }
    })();
  };

  const formatJoinDate = (dateString: string) => {
    const date = parseAsUTC(dateString);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
    });
  };

  // Check if user can access feature (admin-only features)
  const canAccessFeature = (feature: string): boolean => {
    const adminOnlyFeatures = [
      'analytics.dashboard',
      'analytics.export',
      'file_management.auto_backup',
      'privacy.usage_statistics',
      'upload_settings.max_file_size',
      'display.items_per_page'
    ];
    
    if (adminOnlyFeatures.includes(feature)) {
      return profile?.is_admin || false;
    }
    
    return true;
  };

  const defaultHomeLabel = useMemo(() => {
    const path = defaultHomeWebPath || MOBILE_MAIN_HOME_WEB_ALIAS;
    return defaultHomeOptions.find((o) => o.webPath === path)?.label
      ?? DEFAULT_HOME_SCREEN_OPTIONS.find((o) => o.webPath === path)?.label
      ?? 'Home';
  }, [defaultHomeWebPath, defaultHomeOptions]);

  const applyDefaultHomeSelection = async (selection: WebDefaultHomePath) => {
    try {
      setDefaultHomeSaving(true);
      let next = selection;
      if (selection === MOBILE_MAIN_HOME_WEB_ALIAS) {
        // Home → DB NULL; login opens main dashboard
        await api.updateWebDefaultHomePath(null);
        next = MOBILE_MAIN_HOME_WEB_ALIAS;
      } else {
        const res = await api.updateWebDefaultHomePath(selection);
        const returned =
          (res as { defaultHomePath?: string | null }).defaultHomePath ??
          (res as { default_home_path?: string | null }).default_home_path;
        next =
          typeof returned === 'string' && returned.trim()
            ? normalizeWebDefaultHomePath(returned)
            : selection;
      }
      await persistDefaultHomeWebPath(next);
      setDefaultHomeWebPath(next);
      setDefaultHomePickerOpen(false);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Could not update default screen');
    } finally {
      setDefaultHomeSaving(false);
    }
  };

  const applyVisibleAppToggle = async (mobileKey: string, visible: boolean) => {
    try {
      await toggleVisibleApp(mobileKey, visible);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Could not update apps');
    }
  };

  const applyShowAllApps = async () => {
    try {
      await showAllApps();
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Could not update apps');
    }
  };

  const applyHideAllApps = async () => {
    try {
      await hideAllApps();
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Could not update apps');
    }
  };

  const InfoItem = ({
    icon,
    title,
    value,
    onPress,
    adminOnly = false,
  }: {
    icon: string;
    title: string;
    value: string;
    onPress?: () => void;
    adminOnly?: boolean;
  }) => {
    // Hide admin-only features for non-admin users
    if (adminOnly && !profile?.is_admin) {
      return null;
    }

    return (
      <TouchableOpacity style={dynamicStyles.infoItem} onPress={onPress} disabled={!onPress}>
        <View style={dynamicStyles.settingIcon}>
          <Ionicons name={icon as any} size={20} color={colors.textSecondary} />
        </View>
        <View style={dynamicStyles.settingContent}>
          <Text style={dynamicStyles.settingTitle}>{title}</Text>
          <Text style={dynamicStyles.settingValue}>{value}</Text>
        </View>
        {onPress && <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />}
      </TouchableOpacity>
    );
  };

  const handleSignOut = () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            setSigningOut(true);
            try {
              await signOut();
              router.replace('/(auth)');
            } catch (error) {
              console.error('Sign out error:', error);
              Alert.alert('Error', 'Failed to sign out');
              setSigningOut(false);
            }
          },
        },
      ]
    );
  };

  const handleSaveName = async () => {
    const firstName = editFirstName.trim();
    const lastName = editLastName.trim();
    if (!firstName || !lastName) {
      Alert.alert('Name required', 'First and last name are required.');
      return;
    }
    if (nameLooksLikeWebAddress(firstName) || nameLooksLikeWebAddress(lastName)) {
      Alert.alert('Invalid name', NAME_NOT_A_WEB_ADDRESS_MESSAGE);
      return;
    }
    try {
      setSavingName(true);
      const res = await api.updateUserProfile({ firstName, lastName });
      if (!res.success) {
        throw new Error(res.message || 'Failed to update name');
      }
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              first_name: firstName,
              last_name: lastName,
            }
          : prev,
      );
      if (settingsCacheKey) {
        screenCache.invalidate(settingsCacheKey);
      }
      Alert.alert('Saved', 'Your name was updated.');
      void loadSettings(true);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to update name');
    } finally {
      setSavingName(false);
    }
  };

  const openMfa = (
    purpose: MfaPurpose,
    onSuccess: () => void,
    opts?: {
      preferredMethod?: 'email' | 'phone' | null;
      authPolicy?: 'phone_preferred' | 'user_choice';
    },
  ) => {
    mfaOnSuccessRef.current = onSuccess;
    setMfaPurpose(purpose);
    setMfaPreferredMethod(opts?.preferredMethod ?? null);
    setMfaAuthPolicy(opts?.authPolicy ?? (purpose === 'phone_change' || purpose === 'phone_removal' ? 'user_choice' : 'phone_preferred'));
    setMfaOpen(true);
  };

  const submitEmailChangeRequest = async (passwordOverride?: string) => {
    const email = newEmail.trim();
    if (!email) {
      Alert.alert('Email required', 'Enter a new email address.');
      return;
    }
    if (!isValidEmail(email)) {
      Alert.alert('Invalid email', 'Enter a valid email address (e.g. name@example.com)');
      return;
    }
    const password =
      passwordOverride !== undefined ? passwordOverride : emailChangePassword.trim();
    try {
      setEmailChangeLoading(true);
      const res = await api.requestEmailChange({
        newEmail: email,
        ...(password ? { currentPassword: password } : {}),
      });
      if (!res.success) {
        throw Object.assign(new Error(res.message || 'Failed to request email change'), {
          data: res,
        });
      }
      setShowEmailChangeForm(false);
      setNewEmail('');
      setEmailChangePassword('');
      Alert.alert(
        'Check your inbox',
        res.message ||
          `Verification link sent to ${email}. Your email will not change until verified.`,
      );
      void loadSettings(true);
    } catch (e: any) {
      const data = e?.data || e?.response?.data;
      if (data?.requires_reauth || data?.requires_mfa) {
        openMfa(
          'email_change',
          () => {
            void submitEmailChangeRequest('');
          },
          {
            preferredMethod: data?.mfa_method === 'phone' ? 'phone' : data?.mfa_method === 'email' ? 'email' : null,
            authPolicy: 'phone_preferred',
          },
        );
        return;
      }
      Alert.alert('Error', data?.message || e?.message || 'Failed to request email change');
    } finally {
      setEmailChangeLoading(false);
    }
  };

  const handleRequestEmailChange = async () => {
    const email = newEmail.trim();
    if (!email) {
      Alert.alert('Email required', 'Enter a new email address.');
      return;
    }
    if (!isValidEmail(email)) {
      Alert.alert('Invalid email', 'Enter a valid email address (e.g. name@example.com)');
      return;
    }
    if (emailChangePassword.trim()) {
      await submitEmailChangeRequest();
      return;
    }
    const canMfa =
      !!(profile?.has_phone || profile?.phone_number || profile?.masked_phone_number) ||
      !!(profile?.email && profile.email !== 'no-2fa@disabled.local');
    if (canMfa) {
      openMfa('email_change', () => {
        void submitEmailChangeRequest('');
      });
      return;
    }
    if (profile?.google_linked || profile?.apple_linked) {
      Alert.alert(
        'Verify identity',
        'Add and verify a phone number first, or use a real email on this account, so we can send a verification code.',
      );
      return;
    }
    Alert.alert('Password required', 'Enter your current password to change email.');
  };

  const hasPhoneOnFile = () =>
    !!(profile?.has_phone || profile?.masked_phone_number || profile?.phone_number);

  /** Phone is verified only when phone_verified_at is set — never infer from account is_verified. */
  const hasVerifiedPhone = () => hasPhoneOnFile() && !!profile?.phone_verified_at;

  const startPhoneChangeAfterMfa = () => {
    openMfa(
      'phone_change',
      () => {
        setPhoneSheetMode('change');
        setPhoneVerifyOpen(true);
      },
      { authPolicy: 'user_choice' },
    );
  };

  const openPhoneFlow = (opts?: { preferChange?: boolean }) => {
    if (!hasVerifiedPhone()) {
      setPhoneSheetMode(hasPhoneOnFile() ? 'verify' : 'add');
      setPhoneVerifyOpen(true);
      return;
    }

    // Invite deep-link: go straight to change-after-MFA so user can switch numbers.
    if (opts?.preferChange) {
      startPhoneChangeAfterMfa();
      return;
    }

    Alert.alert('Phone number', 'What would you like to do?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Change number',
        onPress: () => startPhoneChangeAfterMfa(),
      },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          openMfa(
            'phone_removal',
            async () => {
              try {
                const res = await api.updateUserProfile({ phone_number: '' });
                if (!res.success) {
                  throw Object.assign(new Error(res.message || 'Failed to remove phone'), {
                    data: res,
                  });
                }
                Alert.alert('Removed', 'Phone number removed from your account.');
                void loadSettings(true);
              } catch (e: any) {
                const data = e?.data || e?.response?.data;
                if (data?.requires_mfa) {
                  openMfa('phone_removal', async () => {
                    try {
                      await api.updateUserProfile({ phone_number: '' });
                      Alert.alert('Removed', 'Phone number removed from your account.');
                      void loadSettings(true);
                    } catch (err: any) {
                      Alert.alert('Error', err?.data?.message || err?.message || 'Failed to remove phone');
                    }
                  }, { authPolicy: 'user_choice' });
                  return;
                }
                Alert.alert('Error', data?.message || e?.message || 'Failed to remove phone');
              }
            },
            { authPolicy: 'user_choice' },
          );
        },
      },
    ]);
  };

  const handlePhonePress = () => openPhoneFlow();

  // Consume deep-link openPhone once profile is available.
  // Keep pending=true until the timeout fires so a cache→network profile refresh
  // does not cancel the flow.
  useEffect(() => {
    if (!pendingOpenPhoneRef.current || !profile) return undefined;
    const t = setTimeout(() => {
      if (!pendingOpenPhoneRef.current) return;
      pendingOpenPhoneRef.current = false;
      openPhoneFlow({ preferChange: true });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, profile?.phone_verified_at, profile?.has_phone, params.openPhone, openPhoneTick]);


  const handleCancelPendingEmailChange = async () => {
    try {
      setEmailChangeLoading(true);
      await api.cancelEmailChange();
      Alert.alert('Cancelled', 'Pending email change was cancelled.');
      void loadSettings(true);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to cancel email change');
    } finally {
      setEmailChangeLoading(false);
    }
  };

  const handleConfirmEmailChangeToken = async () => {
    const token = extractEmailChangeToken(emailConfirmToken);
    if (!token) {
      Alert.alert('Token required', 'Paste the verification link or token from your email.');
      return;
    }
    try {
      setEmailChangeLoading(true);
      const res = await api.verifyEmailChange(token);
      if (!res.success) {
        throw new Error(res.message || 'Verification failed');
      }
      const email = (res.email || res.data?.email || '') as string;
      const hasTokens = !!(res.token || res.access_token || res.refresh_token);
      const matched = hasTokens;
      const accountMatched =
        res.account_matched === true ||
        res.accountMatched === true ||
        matched;
      // Only rewrite this session when tokens were re-issued.
      if (email && authUser && matched) {
        try {
          await setUserFromExternal(
            {
              id: String(authUser.id),
              email,
              name: (authUser as any).name || `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim(),
              first_name: profile?.first_name,
              last_name: profile?.last_name,
              username: profile?.username,
            },
            (res.token || res.access_token) as string | undefined,
            res.refresh_token as string | undefined,
          );
        } catch {
          // non-fatal — profile refresh still updates Settings
        }
      }
      setEmailConfirmToken('');
      if (matched) {
        Alert.alert('Email updated', res.message || 'Your email address has been updated.');
        void loadSettings(true);
      } else if (accountMatched) {
        // Account matched but JWT re-issue failed — same as deep-link: drop the
        // revoked session and send them to sign-in with the new email.
        try {
          if (email) {
            await deviceSecurityService.updateLastLoginEmail(email);
            const remembered = await secureStorage.getItem('remembered_email');
            if (remembered) await secureStorage.setItem('remembered_email', email);
          }
          if (settingsCacheKey) screenCache.invalidate(settingsCacheKey);
          await forceReset();
        } catch {
          // still leave Settings so they are not stuck on a dead JWT
        }
        Alert.alert(
          'Email updated',
          email
            ? `Your email is now ${email}. Please sign in again to continue.`
            : 'Email updated. Please sign in again to continue.',
        );
        router.replace({
          pathname: '/(auth)/sign-in',
          params: email ? { email } : undefined,
        } as any);
      } else {
        Alert.alert(
          'Email updated for another account',
          email
            ? `That link confirmed ${email}. Sign in with that address to continue — this session was not changed.`
            : 'That link belonged to another account. This session was not changed.',
        );
      }
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to verify email change');
    } finally {
      setEmailChangeLoading(false);
    }
  };

  const submitPasswordChange = async () => {
    if (!currentPassword.trim() || !newPassword.trim()) {
      Alert.alert('Password required', 'Enter your current and new passwords.');
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert('Too short', 'New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('Mismatch', 'New password and confirmation do not match.');
      return;
    }
    try {
      setPasswordSaving(true);
      const res = await api.changePassword({
        currentPassword: currentPassword.trim(),
        newPassword: newPassword.trim(),
      });
      if (!res.success) {
        throw Object.assign(new Error(res.message || 'Failed to change password'), { data: res });
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      Alert.alert('Saved', 'Your password was updated.');
    } catch (e: any) {
      const data = e?.data || e?.response?.data;
      if (data?.requires_mfa) {
        openMfa(
          'password_change',
          () => {
            void submitPasswordChange();
          },
          {
            preferredMethod:
              data?.mfa_method === 'phone'
                ? 'phone'
                : data?.mfa_method === 'email'
                  ? 'email'
                  : null,
            authPolicy: 'phone_preferred',
          },
        );
        return;
      }
      Alert.alert('Error', data?.message || e?.message || 'Failed to change password');
    } finally {
      setPasswordSaving(false);
    }
  };

  const CollapsibleSection = ({
    title,
    isExpanded,
    onToggle,
    children,
    isDanger = false,
    adminOnly = false,
  }: {
    title: string;
    isExpanded: boolean;
    onToggle: () => void;
    children: React.ReactNode;
    isDanger?: boolean;
    adminOnly?: boolean;
  }) => {
    // Hide admin-only sections for non-admin users
    if (adminOnly && !profile?.is_admin) {
      return null;
    }

    return (
      <View style={dynamicStyles.section}>
        <TouchableOpacity style={dynamicStyles.sectionHeader} onPress={onToggle}>
          <Text style={[dynamicStyles.sectionTitle, isDanger && dynamicStyles.dangerText]}>{title}</Text>
          <Ionicons 
            name={isExpanded ? "chevron-up" : "chevron-down"} 
            size={20} 
            color={isDanger ? "#FF3B30" : colors.textSecondary} 
          />
        </TouchableOpacity>
        {isExpanded && <View style={dynamicStyles.sectionContent}>{children}</View>}
      </View>
    );
  };

  const getImplementationStatus = (feature: string): 'implemented' | 'partial' | 'placeholder' => {
    const implementedFeatures = [
      'notifications.push_enabled',
      'notifications.email_enabled',
      'file_management.auto_categorization',
      'file_management.auto_receipt_processing',
      'file_management.file_preview',
      'file_management.compress_images',
      'display.show_file_sizes',
      'display.show_upload_dates',
      'display.grid_view_default',
      'privacy.analytics_tracking',
      'privacy.crash_reporting',
      'privacy.usage_statistics',
      'security.biometric',
      'security.remember_device',
      'security.remember_2fa',
      'security.app_lock',
      'upload_settings.wifi_only_upload',
    ];

    const partialFeatures = [
      'notifications.file_upload',
      'notifications.file_processing',
      'notifications.form_responses',
      'notifications.upload_link_activity',
      'notifications.workspace_updates',
    ];

    if (implementedFeatures.includes(feature)) {
      return 'implemented';
    } else if (partialFeatures.includes(feature)) {
      return 'partial';
    } else {
      return 'placeholder';
    }
  };

  const StatusIndicator = ({ status }: { status: 'implemented' | 'partial' | 'placeholder' }) => {
    const colors = {
      implemented: '#34C759',
      partial: '#FF9500', 
      placeholder: '#8E8E93'
    };
    
    const symbols = {
      implemented: '✓',
      partial: '◐',
      placeholder: '○'
    };

    return (
      <View style={[dynamicStyles.statusIndicator, { backgroundColor: colors[status] }]}>
        <Text style={dynamicStyles.statusText}>{symbols[status]}</Text>
      </View>
    );
  };

  const EnhancedSettingItem = ({
    icon,
    title,
    subtitle,
    value,
    onToggle,
    disabled = false,
    feature,
    adminOnly = false,
  }: {
    icon: string;
    title: string;
    subtitle?: string;
    value: boolean;
    onToggle: (value: boolean) => void;
    disabled?: boolean;
    feature: string;
    adminOnly?: boolean;
  }) => {
    // Hide admin-only features for non-admin users
    if (adminOnly && !profile?.is_admin) {
      return null;
    }

    const status = getImplementationStatus(feature);
    const isDisabled = disabled || status === 'placeholder';
    
    return (
      <View style={[dynamicStyles.settingItem, isDisabled && dynamicStyles.disabledItem]} key={feature}>
      <View style={dynamicStyles.settingIcon}>
          <Ionicons name={icon as any} size={20} color={isDisabled ? colors.textLight : colors.textSecondary} />
      </View>
      <View style={dynamicStyles.settingContent}>
          <View style={dynamicStyles.settingTitleRow}>
            <Text style={[dynamicStyles.settingTitle, isDisabled && dynamicStyles.disabledText]}>{title}</Text>
            <StatusIndicator status={status} />
          </View>
          {subtitle && (
            <Text style={[dynamicStyles.settingSubtitle, isDisabled && dynamicStyles.disabledText]}>{subtitle}</Text>
          )}
      </View>
      <Switch
        value={value}
        onValueChange={onToggle}
          disabled={isDisabled}
          trackColor={{ false: colors.switchTrackOff, true: colors.success }}
          thumbColor={colors.switchThumbAndroid(value)}
          ios_backgroundColor={colors.switchTrackOff}
      />
    </View>
  );
  };

  const { scaledFontSize } = useThemeColors();
  
  const dynamicStyles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: colors.headerBackground,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerTitle: {
      fontSize: scaledFontSize(24),
      fontWeight: 'bold',
      color: colors.text,
    },
    scrollView: {
      flex: 1,
    },
    section: {
      backgroundColor: colors.sectionBackground,
      marginTop: 12,
    },
    sectionTitle: {
      fontSize: scaledFontSize(16),
      fontWeight: '600',
      color: colors.text,
      flex: 1,
    },
    dangerTitle: {
      color: '#FF3B30',
    },
    profileCard: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 16,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    profileIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: '#007AFF',
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 16,
    },
    profileInitials: {
      fontSize: 22,
      fontWeight: '700',
      color: '#fff',
    },
    profileInfo: {
      flex: 1,
    },
    profileName: {
      fontSize: scaledFontSize(18),
      fontWeight: '600',
      color: colors.text,
      marginBottom: 4,
    },
    profileEmail: {
      fontSize: scaledFontSize(14),
      color: colors.textSecondary,
      marginBottom: 8,
    },
    adminBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#FF6B35',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      alignSelf: 'flex-start',
    },
    adminText: {
      fontSize: 12,
      color: '#fff',
      fontWeight: '600',
      marginLeft: 4,
    },
    settingItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    disabledSetting: {
      opacity: 0.5,
    },
    infoItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    dangerItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    settingIcon: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.surface,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 12,
    },
    settingContent: {
      flex: 1,
    },
    settingTitle: {
      fontSize: scaledFontSize(16),
      fontWeight: '500',
      color: colors.text,
      marginBottom: 2,
    },
    settingSubtitle: {
      fontSize: scaledFontSize(12),
      color: colors.textSecondary,
      lineHeight: scaledFontSize(16),
    },
    profileFormBlock: {
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    profileFieldRow: {
      flexDirection: 'row',
      gap: 10,
    },
    profileFieldHalf: {
      flex: 1,
      minWidth: 0,
    },
    profileFieldLabel: {
      fontSize: scaledFontSize(13),
      fontWeight: '500',
      color: colors.textSecondary,
      marginBottom: 6,
      marginTop: 4,
    },
    profileInput: {
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      color: colors.text,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: Platform.OS === 'ios' ? 12 : 10,
      fontSize: scaledFontSize(16),
      marginBottom: 8,
    },
    profileStaticValue: {
      fontSize: scaledFontSize(16),
      color: colors.text,
      marginBottom: 4,
    },
    verifiedHint: {
      fontSize: scaledFontSize(12),
      color: '#34C759',
      marginBottom: 8,
    },
    linkAction: {
      fontSize: scaledFontSize(14),
      color: '#007AFF',
      fontWeight: '500',
      marginTop: 4,
    },
    linkActionMuted: {
      fontSize: scaledFontSize(14),
      color: colors.textSecondary,
      fontWeight: '500',
      paddingVertical: 10,
      paddingRight: 12,
    },
    profilePrimaryButton: {
      marginTop: 8,
      backgroundColor: '#007AFF',
      borderRadius: 10,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    profilePrimaryButtonInline: {
      flex: 1,
      marginTop: 0,
    },
    profilePrimaryButtonText: {
      color: '#fff',
      fontSize: scaledFontSize(15),
      fontWeight: '600',
    },
    profileActionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 8,
      gap: 8,
    },
    pendingEmailBox: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: '#F0C36A',
      borderRadius: 10,
      padding: 12,
      marginTop: 4,
    },
    pendingEmailTitle: {
      fontSize: scaledFontSize(14),
      fontWeight: '600',
      color: colors.text,
      marginBottom: 4,
    },
    pendingEmailBody: {
      fontSize: scaledFontSize(13),
      color: colors.textSecondary,
      lineHeight: scaledFontSize(18),
      marginBottom: 8,
    },
    pendingEmailCancel: {
      fontSize: scaledFontSize(13),
      color: '#007AFF',
      fontWeight: '500',
      textDecorationLine: 'underline',
    },
    settingValue: {
      fontSize: 14,
      color: '#007AFF',
      fontWeight: '500',
    },
    dangerText: {
      color: '#FF3B30',
      fontWeight: '600',
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: colors.background,
    },
    loadingText: {
      marginTop: 12,
      fontSize: 16,
      color: colors.textSecondary,
    },
    collapsibleHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    testButton: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 12,
      marginVertical: 8,
      backgroundColor: colors.surface,
      borderRadius: 8,
      marginHorizontal: 20,
    },
    testButtonText: {
      fontSize: 14,
      color: '#007AFF',
      fontWeight: '500',
      marginLeft: 12,
    },
    actionButton: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 12,
      marginVertical: 4,
      backgroundColor: colors.surface,
      borderRadius: 8,
      marginHorizontal: 20,
    },
    actionButtonText: {
      fontSize: 14,
      color: '#007AFF',
      fontWeight: '500',
      marginLeft: 12,
    },
    dangerButton: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 12,
      marginVertical: 4,
      backgroundColor: '#fff5f5',
      borderRadius: 8,
      marginHorizontal: 20,
    },
    dangerButtonText: {
      fontSize: 14,
      color: '#FF3B30',
      fontWeight: '500',
      marginLeft: 12,
    },
    deviceInfoSection: {
      marginTop: 16,
      marginHorizontal: 20,
      padding: 16,
      backgroundColor: colors.surface,
      borderRadius: 8,
    },
    deviceInfoTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.text,
      marginBottom: 8,
    },
    deviceInfoText: {
      fontSize: 12,
      color: colors.textSecondary,
      fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
      marginBottom: 4,
    },
    settingTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    statusIndicator: {
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: '#64748b',
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 8,
    },
    statusText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#fff',
    },
    implementationNote: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 4,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    sectionContent: {
      paddingTop: 0,
      paddingHorizontal: 0,
    },
    disabledItem: {
      opacity: 0.5,
    },
    disabledText: {
      color: colors.textLight,
    },
    themeOptions: {
      flexDirection: 'row',
      paddingHorizontal: 12,
      paddingBottom: 12,
      gap: 8,
    },
    themeOption: {
      flex: 1,
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 6,
      borderRadius: 8,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      minHeight: 76,
    },
    themeOptionActive: {
      backgroundColor: '#e3f2fd',
      borderColor: '#007AFF',
      borderWidth: 2,
    },
    themeIcon: {
      width: 26,
      height: 26,
      borderRadius: 5,
      borderWidth: 1,
      marginBottom: 6,
      overflow: 'hidden',
    },
    themeIconInner: {
      width: '100%',
      height: '100%',
    },
    themeOptionText: {
      fontSize: scaledFontSize(12),
      fontWeight: '600',
      color: colors.text,
      textAlign: 'center',
    },
    themeOptionTextActive: {
      color: '#007AFF',
      fontWeight: '600',
    },
    modalOverlay: modalScrimOverlayStyle(colors.isDark, {
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    }),
    modalCard: {
      ...floatingDialogSurfaceStyle(colors, colors.isDark, { borderRadius: 16 }),
      width: '100%',
      maxWidth: 340,
      padding: 24,
    },
    pinInput: {
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 10,
      borderWidth: 1,
      fontSize: 18,
    },
    primaryButton: {
      paddingVertical: 12,
      borderRadius: 10,
      backgroundColor: colors.tint,
      alignItems: 'center',
    },
    primaryButtonText: {
      fontSize: 16,
      fontWeight: '600',
      color: '#fff',
    },
    secondaryButton: {
      paddingVertical: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
    },
    secondaryButtonText: {
      fontSize: 16,
      fontWeight: '500',
      color: colors.text,
    },
    scaleSliderContainer: {
      paddingHorizontal: 16,
      paddingBottom: 16,
    },
    scaleLabels: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    scaleLabel: {
      fontSize: 12,
      color: colors.textSecondary,
    },
    scaleButtons: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 4,
    },
    scaleButton: {
      flex: 1,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 6,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    scaleButtonActive: {
      backgroundColor: '#e3f2fd',
      borderColor: '#007AFF',
    },
    scaleButtonDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    defaultHomeModalCard: {
      maxHeight: '72%',
      width: '100%',
      maxWidth: 400,
      padding: 16,
      borderRadius: 16,
      backgroundColor: colors.sectionBackground,
      ...dialogSurfaceBorder(colors.isDark, colors.border),
      ...dialogSurfaceShadow(colors.isDark),
    },
    defaultHomeModalTitle: {
      fontSize: scaledFontSize(18),
      fontWeight: '700',
      color: colors.text,
      marginBottom: 4,
    },
    defaultHomeModalSubtitle: {
      fontSize: scaledFontSize(13),
      color: colors.textSecondary,
      marginBottom: 12,
    },
    defaultHomeOptionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 12,
      paddingHorizontal: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    defaultHomeOptionLabel: {
      fontSize: scaledFontSize(15),
      color: colors.text,
      flex: 1,
      paddingRight: 8,
    },
    chooseAppsHint: {
      fontSize: scaledFontSize(13),
      color: colors.textSecondary,
      paddingHorizontal: 4,
      paddingBottom: 8,
    },
    chooseAppsGroupLabel: {
      fontSize: scaledFontSize(12),
      fontWeight: '700' as const,
      color: colors.textSecondary,
      textTransform: 'uppercase' as const,
      letterSpacing: 0.4,
      marginTop: 8,
      marginBottom: 4,
      paddingHorizontal: 4,
    },
    chooseAppsRow: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      justifyContent: 'space-between' as const,
      paddingVertical: 10,
      paddingHorizontal: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    chooseAppsRowText: {
      flex: 1,
      paddingRight: 12,
    },
    chooseAppsRowLabel: {
      fontSize: scaledFontSize(15),
      color: colors.text,
    },
    chooseAppsRowHint: {
      fontSize: scaledFontSize(12),
      color: colors.textSecondary,
      marginTop: 2,
    },
    chooseAppsFooter: {
      flexDirection: 'row' as const,
      alignItems: 'stretch' as const,
    },
    chooseAppsShowAll: {
      flex: 1,
      paddingVertical: 14,
      alignItems: 'center' as const,
    },
    chooseAppsShowAllText: {
      fontSize: scaledFontSize(15),
      color: '#007AFF',
      fontWeight: '600' as const,
      textAlign: 'center' as const,
    },
    chooseAppsHideAllText: {
      fontSize: scaledFontSize(15),
      color: colors.textSecondary,
      fontWeight: '600' as const,
      textAlign: 'center' as const,
    },
  }), [colors, scaledFontSize]);

  if (loading) {
    return (
      <SafeAreaView style={dynamicStyles.container}>
        <View style={dynamicStyles.loadingContainer}>
          <ActivityIndicator size="large" color="#007AFF" />
          <Text style={dynamicStyles.loadingText}>Loading settings...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={dynamicStyles.container}>
      <TapToToggleHeaderView style={dynamicStyles.container}>
      <AnimatedHeaderContainer>
        <View style={dynamicStyles.header}>
          <AppBackButton />
          <AppHeaderTitle>Settings</AppHeaderTitle>
        </View>
      </AnimatedHeaderContainer>

      <ScrollView
        style={dynamicStyles.scrollView}
        contentContainerStyle={{ paddingBottom: 96 }}
        showsVerticalScrollIndicator={false}
        {...scrollRestoresHeaderProps}
      >

        {/* Notifications Section - HIDDEN */}
        {/* {preferences && (
          <CollapsibleSection
            title="Notifications"
            isExpanded={expandedSections.notifications}
            onToggle={() => toggleSection('notifications')}
          >
            ...
          </CollapsibleSection>
        )} */}

        {/* Billing & Usage — top-level (not nested under Account) */}
        <InfoItem
          icon="card-outline"
          title="Billing & Usage"
          value={planDisplayName || 'View plan, usage, and invoices'}
          onPress={() => router.push('/billing' as any)}
        />

        {showDriveConnect ? (
          <InfoItem
            icon="cloud-outline"
            title="Drive Connect"
            value="Google Drive, Dropbox, OneDrive, Box, SharePoint"
            onPress={() => router.push('/grabdocs-connect' as any)}
          />
        ) : null}

        <InfoItem
          icon="apps-outline"
          title="Integrations"
          value="Accounting, CRM, and practice apps"
          onPress={() => router.push('/integrations' as any)}
        />

        {/* Profile — name, email, phone verify */}
        <CollapsibleSection
          title="Profile Settings"
          isExpanded={expandedSections.profile}
          onToggle={() => toggleSection('profile')}
        >
          <View style={dynamicStyles.profileFormBlock}>
            <View style={dynamicStyles.profileFieldRow}>
              <View style={dynamicStyles.profileFieldHalf}>
                <Text style={dynamicStyles.profileFieldLabel}>First name</Text>
                <TextInput
                  style={dynamicStyles.profileInput}
                  value={editFirstName}
                  onChangeText={setEditFirstName}
                  autoCapitalize="words"
                  autoComplete="given-name"
                  placeholder="First name"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>
              <View style={dynamicStyles.profileFieldHalf}>
                <Text style={dynamicStyles.profileFieldLabel}>Last name</Text>
                <TextInput
                  style={dynamicStyles.profileInput}
                  value={editLastName}
                  onChangeText={setEditLastName}
                  autoCapitalize="words"
                  autoComplete="family-name"
                  placeholder="Last name"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>
            </View>
            <TouchableOpacity
              style={[dynamicStyles.profilePrimaryButton, savingName && { opacity: 0.6 }]}
              disabled={savingName}
              onPress={() => void handleSaveName()}
            >
              {savingName ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={dynamicStyles.profilePrimaryButtonText}>Save name</Text>
              )}
            </TouchableOpacity>
          </View>

          <View style={dynamicStyles.profileFormBlock}>
            <Text style={dynamicStyles.profileFieldLabel}>Email</Text>
            {profile?.pendingEmailChange ? (
              <View style={dynamicStyles.pendingEmailBox}>
                <Text style={dynamicStyles.pendingEmailTitle}>Email change pending</Text>
                <Text style={dynamicStyles.pendingEmailBody}>
                  Verification link sent to {profile.pendingEmailChange.newEmail}. Open the link on
                  this device, or paste the link or token below to confirm in-app.
                </Text>
                <Text style={[dynamicStyles.profileFieldLabel, { marginTop: 8 }]}>
                  Confirmation link or token
                </Text>
                <TextInput
                  style={dynamicStyles.profileInput}
                  value={emailConfirmToken}
                  onChangeText={setEmailConfirmToken}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Paste link or token from email"
                  placeholderTextColor={colors.textSecondary}
                />
                <View style={dynamicStyles.profileActionRow}>
                  <TouchableOpacity
                    disabled={emailChangeLoading}
                    onPress={() => void handleCancelPendingEmailChange()}
                  >
                    <Text style={dynamicStyles.pendingEmailCancel}>Cancel request</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      dynamicStyles.profilePrimaryButton,
                      dynamicStyles.profilePrimaryButtonInline,
                      (emailChangeLoading || !emailConfirmToken.trim()) && { opacity: 0.6 },
                    ]}
                    disabled={emailChangeLoading || !emailConfirmToken.trim()}
                    onPress={() => void handleConfirmEmailChangeToken()}
                  >
                    {emailChangeLoading ? (
                      <ActivityIndicator color="#fff" />
                    ) : (
                      <Text style={dynamicStyles.profilePrimaryButtonText}>Confirm email</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <>
                <Text style={dynamicStyles.profileStaticValue}>{profile?.email || '—'}</Text>
                {!showEmailChangeForm ? (
                  <TouchableOpacity onPress={() => setShowEmailChangeForm(true)}>
                    <Text style={dynamicStyles.linkAction}>Change email</Text>
                  </TouchableOpacity>
                ) : (
                  <View style={{ marginTop: 8 }}>
                    <Text style={dynamicStyles.profileFieldLabel}>New email address</Text>
                    <TextInput
                      style={dynamicStyles.profileInput}
                      value={newEmail}
                      onChangeText={setNewEmail}
                      autoCapitalize="none"
                      autoComplete="email"
                      keyboardType="email-address"
                      placeholder="name@example.com"
                      placeholderTextColor={colors.textSecondary}
                    />
                    <Text style={dynamicStyles.profileFieldLabel}>Current password</Text>
                    <TextInput
                      style={dynamicStyles.profileInput}
                      value={emailChangePassword}
                      onChangeText={setEmailChangePassword}
                      secureTextEntry
                      autoComplete="current-password"
                      placeholder="Current password"
                      placeholderTextColor={colors.textSecondary}
                    />
                    <Text style={dynamicStyles.settingSubtitle}>
                      Enter your password, or leave it blank to verify with a code sent to your
                      phone or email. A verification link goes to the new address — email does not
                      change until you confirm it.
                    </Text>
                    <View style={dynamicStyles.profileActionRow}>
                      <TouchableOpacity
                        onPress={() => {
                          setShowEmailChangeForm(false);
                          setNewEmail('');
                          setEmailChangePassword('');
                        }}
                      >
                        <Text style={dynamicStyles.linkActionMuted}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          dynamicStyles.profilePrimaryButton,
                          dynamicStyles.profilePrimaryButtonInline,
                          (emailChangeLoading || !newEmail.trim()) && { opacity: 0.6 },
                        ]}
                        disabled={emailChangeLoading || !newEmail.trim()}
                        onPress={() => void handleRequestEmailChange()}
                      >
                        {emailChangeLoading ? (
                          <ActivityIndicator color="#fff" />
                        ) : (
                          <Text style={dynamicStyles.profilePrimaryButtonText}>
                            Request email change
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </>
            )}
          </View>

          <TouchableOpacity
            style={dynamicStyles.settingItem}
            onPress={handlePhonePress}
          >
            <View style={dynamicStyles.settingIcon}>
              <Ionicons name="call-outline" size={20} color={colors.textSecondary} />
            </View>
            <View style={dynamicStyles.settingContent}>
              <Text style={dynamicStyles.settingTitle}>
                {hasPhoneOnFile() && profile?.phone_verified_at
                  ? 'Phone number'
                  : hasPhoneOnFile()
                    ? 'Verify phone'
                    : 'Add phone'}
              </Text>
              <Text style={dynamicStyles.settingSubtitle}>
                {hasPhoneOnFile()
                  ? `${profile?.masked_phone_number || profile?.phone_number}${
                      profile?.phone_verified_at
                        ? ' · Verified · Tap to change or remove'
                        : ' · Unverified · Tap to finish'
                    }`
                  : 'Used for login and account verification'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
          </TouchableOpacity>

          {!profile?.google_linked && !profile?.apple_linked ? (
            <View style={dynamicStyles.profileFormBlock}>
              <Text style={dynamicStyles.profileFieldLabel}>Change password</Text>
              <Text style={dynamicStyles.settingSubtitle}>
                Requires verification via phone (if on file) or email.
              </Text>
              <Text style={dynamicStyles.profileFieldLabel}>Current password</Text>
              <TextInput
                style={dynamicStyles.profileInput}
                value={currentPassword}
                onChangeText={setCurrentPassword}
                secureTextEntry
                autoComplete="current-password"
                placeholder="Current password"
                placeholderTextColor={colors.textSecondary}
              />
              <View style={dynamicStyles.profileFieldRow}>
                <View style={dynamicStyles.profileFieldHalf}>
                  <Text style={dynamicStyles.profileFieldLabel}>New password</Text>
                  <TextInput
                    style={dynamicStyles.profileInput}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    secureTextEntry
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    placeholderTextColor={colors.textSecondary}
                  />
                </View>
                <View style={dynamicStyles.profileFieldHalf}>
                  <Text style={dynamicStyles.profileFieldLabel}>Confirm</Text>
                  <TextInput
                    style={dynamicStyles.profileInput}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    secureTextEntry
                    autoComplete="new-password"
                    placeholder="Confirm new password"
                    placeholderTextColor={colors.textSecondary}
                  />
                </View>
              </View>
              <TouchableOpacity
                style={[
                  dynamicStyles.profilePrimaryButton,
                  (passwordSaving ||
                    !currentPassword.trim() ||
                    !newPassword.trim() ||
                    !confirmPassword.trim()) && { opacity: 0.6 },
                ]}
                disabled={
                  passwordSaving ||
                  !currentPassword.trim() ||
                  !newPassword.trim() ||
                  !confirmPassword.trim()
                }
                onPress={() => void submitPasswordChange()}
              >
                {passwordSaving ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={dynamicStyles.profilePrimaryButtonText}>Update password</Text>
                )}
              </TouchableOpacity>
            </View>
          ) : null}
        </CollapsibleSection>

        {/* Enhanced 2FA Security Section */}
        <CollapsibleSection
          title="Security & 2FA"
          isExpanded={expandedSections.security}
          onToggle={() => toggleSection('security')}
        >
          <EnhancedSettingItem
            icon="finger-print"
            title="Biometric Authentication"
            subtitle={
              !passwordBiometricSupported
                ? "Unavailable for Google/Apple sign-in accounts. Sign in with username and password to use biometric login."
                : biometricAvailable
                  ? "Use Face ID, Touch ID/fingerprint, or your device PIN/passcode for quick login"
                  : "Set up Face ID, fingerprint, or a device PIN/passcode in your phone Settings first"
            }
            value={passwordBiometricSupported && biometricEnabled}
            onToggle={async (value) => {
              if (!passwordBiometricSupported) {
                Alert.alert(
                  'Biometric Unavailable',
                  'Accounts signed in with Google or Apple cannot use biometric quick login because it requires a username and password. Use Google/Apple sign-in, or App Lock for on-device unlock.',
                  [{ text: 'OK' }]
                );
                return;
              }
              if (!biometricAvailable) {
                Alert.alert(
                  'Device Lock Not Available',
                  'Set up Face ID, Touch ID/fingerprint, or a device PIN/passcode in your phone Settings, then try again.',
                  [{ text: 'OK' }]
                );
                return;
              }
              
              if (value) {
                try {
                  const result = await deviceSecurityService.authenticateWithBiometrics('Enable biometric authentication');
                  if (result.success) {
                    setBiometricEnabled(true);
                    const userPrefs = await deviceSecurityService.getUserPreferences();
                    await deviceSecurityService.setUserPreferences({
                      ...userPrefs,
                      biometricEnabled: true,
                    });
                    Alert.alert('Success', 'Biometric authentication enabled!');
                  }
                } catch (error) {
                  Alert.alert('Error', 'Failed to enable biometric authentication');
                }
              } else {
                setBiometricEnabled(false);
                const userPrefs = await deviceSecurityService.getUserPreferences();
                await deviceSecurityService.setUserPreferences({
                  ...userPrefs,
                  biometricEnabled: false,
                });
              }
            }}
            disabled={!biometricAvailable || !passwordBiometricSupported}
            feature="security.biometric"
          />

          <EnhancedSettingItem
            icon="lock-closed"
            title="App lock"
            subtitle={`Lock app ${lockAfterMinutes} min after background. Unlock with Face ID, Touch ID, or your device passcode.`}
            value={appLockEnabled}
            onToggle={async (value) => {
              try {
                await setAppLockEnabled(value);
              } catch (e: any) {
                Alert.alert('Error', e?.message || 'Failed to update app lock');
              }
            }}
            feature="security.app_lock"
          />
          
          <EnhancedSettingItem
            icon="shield-checkmark"
            title="Device Trust"
            subtitle="Remember this device to reduce 2FA prompts"
            value={deviceTrustEnabled}
            onToggle={async (value) => {
              setDeviceTrustEnabled(value);
              const userPrefs = await deviceSecurityService.getUserPreferences();
              await deviceSecurityService.setUserPreferences({
                ...userPrefs,
                rememberDevice: value,
              });

              if (!value) {
                await deviceSecurityService.revokeDeviceTrust();
                Alert.alert(
                  'Device Trust Disabled',
                  'This device will no longer be remembered. You may need to go through 2FA verification on your next login.',
                  [{ text: 'OK' }]
                );
                return;
              }

              try {
                const fingerprint = await deviceSecurityService.getDeviceFingerprint();
                const trustRes = await api.trustCurrentDevice({
                  fingerprint: fingerprint as unknown as Record<string, unknown>,
                  deviceName: fingerprint.deviceName,
                  platform: fingerprint.platform,
                  installationId: fingerprint.installationId,
                  deviceId: fingerprint.deviceId,
                });
                if (trustRes?.success) {
                  await deviceSecurityService.setDeviceTrust(
                    'trusted',
                    userPrefs.trustedDevicesDuration || 30
                  );
                }
              } catch (trustErr) {
                console.warn('Failed to register trusted device on backend:', trustErr);
                Alert.alert(
                  'Device Trust',
                  'Saved on this phone, but could not sync with the server. Try again while online.',
                  [{ text: 'OK' }]
                );
              }
            }}
            feature="security.remember_device"
          />
          
          <EnhancedSettingItem
            icon="time"
            title="Remember 2FA"
            subtitle="Skip 2FA on trusted devices for 30 days"
            value={remember2FA}
            onToggle={async (value) => {
              setRemember2FA(value);
              const userPrefs = await deviceSecurityService.getUserPreferences();
              await deviceSecurityService.setUserPreferences({
                ...userPrefs,
                rememberDevice: value,
              });
            }}
            feature="security.remember_2fa"
          />

          {/* Test Biometric Authentication - HIDDEN */}
          {/* {biometricAvailable && (
            <TouchableOpacity 
              style={dynamicStyles.testButton} 
              onPress={async () => {
                try {
                  const result = await deviceSecurityService.authenticateWithBiometrics('Test biometric authentication');
                  if (result.success) {
                    Alert.alert('Success', 'Biometric authentication successful!');
                  }
                } catch (error) {
                  Alert.alert('Error', error.message || 'Biometric authentication failed');
                }
              }}
            >
              <View style={dynamicStyles.settingIcon}>
                <Ionicons name="finger-print" size={20} color="#007AFF" />
              </View>
              <Text style={dynamicStyles.testButtonText}>Test Biometric Authentication</Text>
            </TouchableOpacity>
          )} */}

          <FeedbackTouchable 
            style={dynamicStyles.actionButton} 
            onPress={async () => {
              try {
                const score = await deviceSecurityService.calculateRiskScore();
                Alert.alert(
                  'Current Risk Score',
                  `Your current risk score is ${score}/100\n\n` +
                  `0-30: Low Risk (Trusted)\n` +
                  `31-60: Medium Risk (2FA Required)\n` +
                  `61-100: High Risk (Full Verification)`
                );
              } catch (error) {
                Alert.alert('Error', 'Failed to calculate risk score');
              }
            }}
            replaceWithSpinner={false}
            spinnerColor="#007AFF"
          >
            <View style={dynamicStyles.settingIcon}>
              <Ionicons name="analytics" size={20} color="#007AFF" />
            </View>
            <Text style={dynamicStyles.actionButtonText}>Check Security Risk Score</Text>
          </FeedbackTouchable>

          <FeedbackTouchable 
            style={dynamicStyles.actionButton} 
            onPress={async () => {
              try {
                // Ensure this device is registered when Device Trust is enabled so it appears in the list
                if (deviceTrustEnabled) {
                  try {
                    const fingerprint = await deviceSecurityService.getDeviceFingerprint();
                    await api.trustCurrentDevice({
                      fingerprint: fingerprint as unknown as Record<string, unknown>,
                      deviceName: fingerprint.deviceName,
                      platform: fingerprint.platform,
                      installationId: fingerprint.installationId,
                      deviceId: fingerprint.deviceId,
                    });
                  } catch (ensureErr) {
                    console.warn('Could not ensure current device is trusted before listing:', ensureErr);
                  }
                }

                const response = await api.getRegisteredDevices();
                // Handle both response structures: direct data or wrapped in success response
                const devices = (response as any).devices || (response as any).data?.devices || (Array.isArray(response) ? response : []);
                
                if (devices.length === 0) {
                  Alert.alert(
                    'Registered Devices',
                    'No registered devices found',
                    [{ text: 'OK' }]
                  );
                  return;
                }
                
                const deviceList = devices.map((device: any) => {
                  const deviceId = String(device.deviceId || device.id || 'Unknown');
                  const deviceName = device.deviceName || device.name || device.device_name || 'Unknown Device';
                  const lastUsed = device.lastUsed || device.last_used || device.last_used_at || device.updated_at;
                  const isActive = device.isActive !== undefined ? device.isActive : (device.is_active !== undefined ? device.is_active : true);
                  const isCurrent = !!(device.isCurrent || device.is_current);
                  
                  return `• ${deviceName}${isCurrent ? ' (This device)' : ''}\n  ID: ${deviceId.length > 12 ? deviceId.substring(0, 12) + '...' : deviceId}\n  Last used: ${lastUsed ? new Date(lastUsed).toLocaleDateString() : 'Never'}\n  ${isActive ? '✅ Active' : '❌ Inactive'}`;
                }).join('\n\n');
                
                Alert.alert(
                  'Registered Devices',
                  deviceList,
                  [{ text: 'OK' }]
                );
              } catch (error: any) {
                console.error('Device retrieval error:', error);
                const statusCode = error?.response?.status;
                const errorMessage = error?.response?.data?.message || error?.message || 'Failed to retrieve registered devices';
                
                // Handle 404 specifically - endpoint not implemented
                if (statusCode === 404) {
                  Alert.alert(
                    'Feature Not Available',
                    'The device management feature is not yet available on this server. Please contact support if you need this functionality.',
                    [{ text: 'OK' }]
                  );
                } else {
                  Alert.alert('Error', errorMessage);
                }
              }
            }}
            replaceWithSpinner={false}
            spinnerColor="#007AFF"
          >
            <View style={dynamicStyles.settingIcon}>
              <Ionicons name="phone-portrait" size={20} color="#007AFF" />
            </View>
            <Text style={dynamicStyles.actionButtonText}>View Registered Devices</Text>
          </FeedbackTouchable>

          <FeedbackTouchable 
            style={dynamicStyles.dangerButton} 
            onPress={() => {
              Alert.alert(
                'Clear All Device Trust',
                'This will remove trust from all devices and you will need to verify with 2FA on all devices. Continue?',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Clear All',
                    style: 'destructive',
                    onPress: async () => {
                      setClearingDeviceTrust(true);
                      try {
                        await deviceSecurityService.revokeDeviceTrust();
                        await deviceSecurityService.clearAllDeviceData();
                        
                        // Also clear from backend
                        try {
                          const response = await api.revokeAllDevices() as any;
                          if (response.success) {
                            const count = response.count || response.revokedCount || response.data?.count || 0;
                            Alert.alert('Success', `Device trust cleared for ${count} device${count !== 1 ? 's' : ''}`);
                          } else {
                            Alert.alert('Success', 'Local device trust cleared');
                          }
                        } catch (apiError: any) {
                          console.error('Failed to revoke devices on backend:', apiError);
                          // Still show success for local clearing
                          Alert.alert('Success', 'Local device trust cleared. Backend sync may have failed.');
                        }
                      } catch (error) {
                        console.error('Failed to clear device trust:', error);
                        Alert.alert('Error', error instanceof Error ? error.message : 'Failed to clear all device trust');
                      } finally {
                        setClearingDeviceTrust(false);
                      }
                    },
                  },
                ]
              );
            }}
            loading={clearingDeviceTrust}
            replaceWithSpinner={false}
            spinnerColor="#FF3B30"
          >
            <View style={dynamicStyles.settingIcon}>
              <Ionicons name="trash" size={20} color="#FF3B30" />
            </View>
            <Text style={dynamicStyles.dangerButtonText}>Clear All Device Trust</Text>
          </FeedbackTouchable>

          {deviceInfo && (
            <View style={dynamicStyles.deviceInfoSection}>
              <Text style={dynamicStyles.deviceInfoTitle}>Device Information</Text>
              <Text style={dynamicStyles.deviceInfoText}>Device ID: {deviceInfo.deviceId.substring(0, 12)}...</Text>
              <Text style={dynamicStyles.deviceInfoText}>Platform: {deviceInfo.platform}</Text>
              <Text style={dynamicStyles.deviceInfoText}>OS Version: {deviceInfo.osVersion}</Text>
              <Text style={dynamicStyles.deviceInfoText}>App Version: {deviceInfo.appVersion}</Text>
            </View>
          )}
        </CollapsibleSection>

        {/* File Management Section - HIDDEN */}
        {/* {preferences && (
          <CollapsibleSection
            title="File Management"
            isExpanded={expandedSections.fileManagement}
            onToggle={() => toggleSection('fileManagement')}
          >
            ...
          </CollapsibleSection>
        )} */}

        {/* Upload Settings Section */}
        {preferences && (
          <CollapsibleSection
            title="Upload Settings"
            isExpanded={expandedSections.uploadSettings}
            onToggle={() => toggleSection('uploadSettings')}
          >
            <EnhancedSettingItem
              icon="wifi-outline"
              title="WiFi Only Upload"
              subtitle="Only upload files when connected to WiFi"
              value={preferences.upload_settings.wifi_only_upload}
              onToggle={(value) => togglePreference('upload_settings.wifi_only_upload', value)}
              feature="upload_settings.wifi_only_upload"
            />
            <InfoItem
              icon="archive-outline"
              title="Max File Size"
              value={`${preferences.upload_settings.max_file_size_mb} MB`}
              onPress={() => Alert.alert('File Size Limit', 'Current maximum file size is 50MB. This helps ensure faster uploads and better performance. Contact support if you need to upload larger files.')}
              adminOnly={true}
            />
            <InfoItem
              icon="document-outline"
              title="Allowed File Types"
              value={`${preferences.upload_settings.allowed_file_types.length} types`}
              onPress={() => Alert.alert('Supported File Types', `Currently supported file types:\n\n• ${preferences.upload_settings.allowed_file_types.join('\n• ')}\n\nThese formats ensure optimal processing and compatibility with our AI analysis features.`)}
              adminOnly={true}
            />
          </CollapsibleSection>
        )}

        {/* Display Settings Section */}
        {preferences && (
          <CollapsibleSection
            title="Display"
            isExpanded={expandedSections.display}
            onToggle={() => toggleSection('display')}
          >
            {/* Theme Selector */}
            <View style={dynamicStyles.settingItem}>
              <View style={dynamicStyles.settingIcon}>
                <Ionicons name="color-palette-outline" size={20} color={colors.textSecondary} />
              </View>
              <View style={dynamicStyles.settingContent}>
                <Text style={dynamicStyles.settingTitle}>Theme</Text>
              </View>
            </View>
            <View style={dynamicStyles.themeOptions}>
              <TouchableOpacity
                style={[dynamicStyles.themeOption, theme === 'light' && dynamicStyles.themeOptionActive]}
                onPress={() => setTheme('light')}
              >
                <View style={[dynamicStyles.themeIcon, { backgroundColor: '#ffffff', borderColor: '#e0e0e0' }]}>
                  <View style={[dynamicStyles.themeIconInner, { backgroundColor: '#f5f5f5' }]} />
                </View>
                <Text style={[dynamicStyles.themeOptionText, theme === 'light' && dynamicStyles.themeOptionTextActive]}>
                  Light
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[dynamicStyles.themeOption, theme === 'dark' && dynamicStyles.themeOptionActive]}
                onPress={() => setTheme('dark')}
              >
                <View style={[dynamicStyles.themeIcon, { backgroundColor: '#1a1a1a', borderColor: '#333' }]}>
                  <View style={[dynamicStyles.themeIconInner, { backgroundColor: '#2a2a2a' }]} />
                </View>
                <Text style={[dynamicStyles.themeOptionText, theme === 'dark' && dynamicStyles.themeOptionTextActive]}>
                  Dark
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[dynamicStyles.themeOption, theme === 'system' && dynamicStyles.themeOptionActive]}
                onPress={() => setTheme('system')}
              >
                <View style={[dynamicStyles.themeIcon, { backgroundColor: '#ffffff', borderColor: '#e0e0e0' }]}>
                  <View style={[dynamicStyles.themeIconInner, { backgroundColor: '#1a1a1a', width: '50%' }]} />
                </View>
                <Text style={[dynamicStyles.themeOptionText, theme === 'system' && dynamicStyles.themeOptionTextActive]}>
                  System
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={dynamicStyles.infoItem}
              onPress={() => !defaultHomeSaving && setDefaultHomePickerOpen(true)}
              disabled={defaultHomeSaving}
            >
              <View style={dynamicStyles.settingIcon}>
                <Ionicons name="home-outline" size={20} color={colors.textSecondary} />
              </View>
              <View style={dynamicStyles.settingContent}>
                <Text style={dynamicStyles.settingTitle}>Default screen</Text>
                <Text style={dynamicStyles.settingSubtitle}>Opens after you sign in</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                {defaultHomeSaving ? (
                  <ActivityIndicator size="small" color="#007AFF" />
                ) : (
                  <>
                    <Text style={[dynamicStyles.settingValue, { marginRight: 4 }]} numberOfLines={1}>
                      {defaultHomeLabel}
                    </Text>
                    <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
                  </>
                )}
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={dynamicStyles.infoItem}
              onPress={() => !visibleAppsSaving && setChooseAppsPickerOpen(true)}
              disabled={visibleAppsSaving}
            >
              <View style={dynamicStyles.settingIcon}>
                <Ionicons name="apps-outline" size={20} color={colors.textSecondary} />
              </View>
              <View style={dynamicStyles.settingContent}>
                <Text style={dynamicStyles.settingTitle}>Choose your apps</Text>
                <Text style={dynamicStyles.settingSubtitle}>
                  ChatGD, Reach, and Calendar stay on
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                {visibleAppsSaving ? (
                  <ActivityIndicator size="small" color="#007AFF" />
                ) : (
                  <>
                    <Text style={[dynamicStyles.settingValue, { marginRight: 4 }]} numberOfLines={1}>
                      {visibleAppsSummaryLabel}
                    </Text>
                    <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
                  </>
                )}
              </View>
            </TouchableOpacity>
            
            {/* Display Scale Control */}
            <View style={dynamicStyles.settingItem}>
              <View style={dynamicStyles.settingIcon}>
                <Ionicons name="text-outline" size={20} color={colors.textSecondary} />
              </View>
              <View style={dynamicStyles.settingContent}>
                <Text style={dynamicStyles.settingTitle}>Display Size</Text>
                <Text style={dynamicStyles.settingSubtitle}>
                  {scale === 1.0 ? 'Default' : scale < 1.0 ? 'Smaller' : 'Larger'} ({Math.round(scale * 100)}%)
                </Text>
              </View>
            </View>
            <View style={dynamicStyles.scaleSliderContainer}>
              <View style={dynamicStyles.scaleLabels}>
                <Text style={dynamicStyles.scaleLabel}>Smaller</Text>
                <Text style={dynamicStyles.scaleLabel}>Default</Text>
                <Text style={dynamicStyles.scaleLabel}>Larger</Text>
              </View>
              <View style={dynamicStyles.scaleButtons}>
                <TouchableOpacity
                  style={[dynamicStyles.scaleButton, scale === MIN_SCALE && dynamicStyles.scaleButtonActive]}
                  onPress={() => setScale(MIN_SCALE)}
                >
                  <Ionicons name="remove-outline" size={18} color={scale === MIN_SCALE ? '#007AFF' : colors.textSecondary} />
                </TouchableOpacity>
                {[0.9, 1.0, 1.1, 1.2, 1.3, 1.4, MAX_SCALE].map((value) => (
                  <TouchableOpacity
                    key={value}
                    style={[
                      dynamicStyles.scaleButton,
                      scale === value && dynamicStyles.scaleButtonActive,
                      Math.abs(scale - value) < 0.05 && dynamicStyles.scaleButtonActive
                    ]}
                    onPress={() => setScale(value)}
                  >
                    <View style={[
                      dynamicStyles.scaleButtonDot,
                      scale === value || Math.abs(scale - value) < 0.05
                        ? { backgroundColor: '#007AFF' }
                        : { backgroundColor: colors.border }
                    ]} />
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={[dynamicStyles.scaleButton, scale === MAX_SCALE && dynamicStyles.scaleButtonActive]}
                  onPress={() => setScale(MAX_SCALE)}
                >
                  <Ionicons name="add-outline" size={18} color={scale === MAX_SCALE ? '#007AFF' : colors.textSecondary} />
                </TouchableOpacity>
              </View>
            </View>
            
            <EnhancedSettingItem
              icon="resize-outline"
              title="Show File Sizes"
              subtitle="Display file sizes in document lists"
              value={preferences.display.show_file_sizes}
              onToggle={(value) => togglePreference('display.show_file_sizes', value)}
              feature="display.show_file_sizes"
            />
            <EnhancedSettingItem
              icon="time-outline"
              title="Show Upload Dates"
              subtitle="Display upload dates in document lists"
              value={preferences.display.show_upload_dates}
              onToggle={(value) => togglePreference('display.show_upload_dates', value)}
              feature="display.show_upload_dates"
            />
            <EnhancedSettingItem
              icon="grid-outline"
              title="Grid View Default"
              subtitle="Use grid view by default for documents"
              value={preferences.display.grid_view_default}
              onToggle={(value) => togglePreference('display.grid_view_default', value)}
              feature="display.grid_view_default"
            />
            <InfoItem
              icon="list-outline"
              title="Items Per Page"
              value={`${preferences.display.items_per_page} items`}
              onPress={() => {
                Alert.alert(
                  'Items Per Page',
                  'How many documents to load per page in file lists.',
                  [
                    {
                      text: '10',
                      onPress: () =>
                        void updatePreferences({
                          ...preferences,
                          display: { ...preferences.display, items_per_page: 10 },
                        }),
                    },
                    {
                      text: '20',
                      onPress: () =>
                        void updatePreferences({
                          ...preferences,
                          display: { ...preferences.display, items_per_page: 20 },
                        }),
                    },
                    {
                      text: '50',
                      onPress: () =>
                        void updatePreferences({
                          ...preferences,
                          display: { ...preferences.display, items_per_page: 50 },
                        }),
                    },
                    { text: 'Cancel', style: 'cancel' },
                  ],
                );
              }}
              adminOnly={true}
            />
          </CollapsibleSection>
        )}

        {/* Privacy Section */}
        {preferences && (
          <CollapsibleSection
            title="Privacy & Data"
            isExpanded={expandedSections.privacy}
            onToggle={() => toggleSection('privacy')}
          >
            <EnhancedSettingItem
              icon="analytics-outline"
              title="Analytics Tracking"
              subtitle="Help improve the app with usage data"
              value={preferences.privacy.analytics_tracking}
              onToggle={(value) => togglePreference('privacy.analytics_tracking', value)}
              feature="privacy.analytics_tracking"
            />
            <EnhancedSettingItem
              icon="bug-outline"
              title="Crash Reporting"
              subtitle="Send crash reports to help fix issues"
              value={preferences.privacy.crash_reporting}
              onToggle={(value) => togglePreference('privacy.crash_reporting', value)}
              feature="privacy.crash_reporting"
            />
            <EnhancedSettingItem
              icon="stats-chart-outline"
              title="Usage Statistics"
              subtitle="Share anonymous usage statistics"
              value={preferences.privacy.usage_statistics}
              onToggle={(value) => togglePreference('privacy.usage_statistics', value)}
              feature="privacy.usage_statistics"
              adminOnly={true}
            />
          </CollapsibleSection>
        )}

        {/* About Section */}
        <CollapsibleSection
          title="About"
          isExpanded={expandedSections.about}
          onToggle={() => toggleSection('about')}
        >
          <InfoItem
            icon="information-circle-outline"
            title="App Version"
            value={(() => {
              const appVersion = Constants.expoConfig?.version || '1.0.0';
              const buildNumber = Platform.OS === 'ios' 
                ? Constants.expoConfig?.ios?.buildNumber 
                : Constants.expoConfig?.android?.versionCode;
              return buildNumber 
                ? `${appVersion} (Build ${buildNumber})`
                : appVersion;
            })()}
          />
          <InfoItem
            icon="help-circle-outline"
            title="Help & Support"
            value="Get help with the app"
            onPress={() => router.navigate('/(tabs)/help')}
          />
          <InfoItem
            icon="book-outline"
            title="Learn"
            value="Watch videos and explore features"
            onPress={() => {
              const url = 'https://grabdocs.com/features#features-grid';
              if (Platform.OS === 'web') {
                window.open(url, '_blank');
              } else {
                void Linking.openURL(url);
              }
            }}
          />
          <InfoItem
            icon="accessibility-outline"
            title="Report Accessibility Issue"
            value="Contact us about accessibility"
            onPress={() => Linking.openURL('mailto:support@grabdocs.com?subject=Accessibility%20Support')}
          />
          <InfoItem
            icon="document-text-outline"
            title="Privacy Policy"
            value="Read our privacy policy"
            onPress={() => {
              Alert.alert(
                'Privacy Policy',
                'Open Privacy Policy in browser?',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { 
                    text: 'Open', 
                    onPress: () => {
                                             const url = 'https://www.grabdocs.com/privacy-policy';
                       if (Platform.OS === 'web') {
                         window.open(url, '_blank');
                       } else {
                         Linking.openURL(url);
                       }
                    }
                  }
                ]
              );
            }}
          />
          <InfoItem
            icon="shield-checkmark-outline"
            title="Terms of Service"
            value="Read our terms of service"
            onPress={() => {
              Alert.alert(
                'Terms of Service',
                'Open Terms of Service in browser?',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { 
                    text: 'Open', 
                    onPress: () => {
                                             const url = 'https://www.grabdocs.com/terms-of-service';
                       if (Platform.OS === 'web') {
                         window.open(url, '_blank');
                       } else {
                         Linking.openURL(url);
                       }
                    }
                  }
                ]
              );
            }}
          />
        </CollapsibleSection>

        {/* Account Section */}
        <CollapsibleSection
          title="Account"
          isExpanded={expandedSections.account}
          onToggle={() => toggleSection('account')}
        >
          {/* User Profile Info */}
          {profile && (
            <>
              <View style={dynamicStyles.profileCard}>
                <View style={dynamicStyles.profileIcon}>
                  {(() => {
                    const first = (profile.first_name || '').trim();
                    const last = (profile.last_name || '').trim();
                    const initials = (first.charAt(0) + last.charAt(0)).toUpperCase();
                    if (initials) {
                      return <Text style={dynamicStyles.profileInitials}>{initials}</Text>;
                    }
                    return <Ionicons name="person" size={32} color="#fff" />;
                  })()}
                </View>
                <View style={dynamicStyles.profileInfo}>
                  <Text style={dynamicStyles.profileName}>
                    {profile.first_name || profile.last_name
                      ? `${profile.first_name} ${profile.last_name}`.trim()
                      : profile.username}
                  </Text>
                  <Text style={dynamicStyles.profileEmail}>{profile.email}</Text>
                  <Text style={[dynamicStyles.profileEmail, { marginTop: 4 }]}>
                    {profile.phone_number || profile.masked_phone_number
                      ? `Phone • ${profile.masked_phone_number || profile.phone_number}${
                          profile.phone_verified_at ? ' ✓ Verified' : ' (unverified)'
                        }`
                      : 'No phone on file'}
                  </Text>
                  <Text style={[dynamicStyles.profileEmail, { marginTop: 4, fontSize: 13, opacity: 0.8 }]}>
                    Member since • {formatJoinDate(profile.created_at)} •{' '}
                    {planDisplayName || (profile.is_admin ? 'Enterprise' : 'Free Plan')}
                  </Text>
                  {profile.is_admin && (
                    <View style={dynamicStyles.adminBadge}>
                      <Ionicons name="shield" size={12} color="#fff" />
                      <Text style={dynamicStyles.adminText}>Admin</Text>
                    </View>
                  )}
                </View>
              </View>
            </>
          )}
          
          <TouchableOpacity 
            style={dynamicStyles.dangerItem}
            onPress={() => {
              Alert.alert(
                'Delete Account',
                'Are you sure you want to delete your account? This action is irreversible and will permanently delete all your data, documents, and account information.\n\nYou will be redirected to our data deletion request page.',
                [
                  { 
                    text: 'Cancel', 
                    style: 'cancel' 
                  },
                  {
                    text: 'Continue',
                    style: 'destructive',
                    onPress: () => {
                      const url = 'https://grabdocs.com/data-deletion-request';
                      if (Platform.OS === 'web') {
                        window.open(url, '_blank');
                      } else {
                        Linking.openURL(url);
                      }
                    }
                  }
                ]
              );
            }}
          >
            <View style={dynamicStyles.settingIcon}>
              <Ionicons name="trash-outline" size={20} color="#FF3B30" />
            </View>
            <View style={dynamicStyles.settingContent}>
              <Text style={[dynamicStyles.settingTitle, dynamicStyles.dangerText]}>Delete Account</Text>
              <Text style={dynamicStyles.settingSubtitle}>Request account deletion</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#FF3B30" />
          </TouchableOpacity>
          
          <FeedbackTouchable 
            style={dynamicStyles.dangerItem}
            onPress={handleSignOut}
            loading={signingOut}
            replaceWithSpinner={false}
            spinnerColor="#FF3B30"
          >
            <View style={dynamicStyles.settingIcon}>
              <Ionicons name="log-out-outline" size={20} color="#FF3B30" />
            </View>
            <View style={dynamicStyles.settingContent}>
              <Text style={[dynamicStyles.settingTitle, dynamicStyles.dangerText]}>Sign Out</Text>
              <Text style={dynamicStyles.settingSubtitle}>Sign out of your account</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#FF3B30" />
          </FeedbackTouchable>
        </CollapsibleSection>
      </ScrollView>

      <PhoneVerificationSheet
        visible={phoneVerifyOpen}
        mode={phoneSheetMode}
        onClose={() => {
          setPhoneVerifyOpen(false);
          setPhoneSheetMode('add');
          if (params.openPhone || params.section === 'profile' || params.section === 'security') {
            skipAboutResetRef.current = true;
            router.setParams({ openPhone: undefined, section: undefined } as any);
          }
        }}
        initialPhone={
          phoneSheetMode === 'change'
            ? ''
            : profile?.phone_number && !String(profile.phone_number).includes('*')
              ? profile.phone_number
              : ''
        }
        onRequiresMfa={(info, retrySave) => {
          phoneSaveRetryRef.current = retrySave;
          setPhoneVerifyOpen(false);
          openMfa(
            (info.purpose as MfaPurpose) || 'phone_change',
            async () => {
              try {
                const retry = phoneSaveRetryRef.current;
                phoneSaveRetryRef.current = null;
                await retry?.();
                void loadSettings(true);
              } catch (e: any) {
                Alert.alert('Error', e?.data?.message || e?.message || 'Failed to save phone');
              }
            },
            {
              preferredMethod:
                info.method === 'phone' || info.method === 'email' ? info.method : null,
              authPolicy: 'user_choice',
            },
          );
        }}
        onSuccess={(phoneNumber) => {
          const digits = String(phoneNumber || '').replace(/\D/g, '');
          const masked = digits.length >= 4 ? `***-***-${digits.slice(-4)}` : phoneNumber;
          setProfile((prev) =>
            prev
              ? {
                  ...prev,
                  phone_number: masked,
                  masked_phone_number: masked,
                  has_phone: !!digits,
                  phone_verified_at: new Date().toISOString(),
                  is_verified: true,
                }
              : prev,
          );
          setPhoneSheetMode('add');
          if (params.openPhone || params.section === 'profile' || params.section === 'security') {
            skipAboutResetRef.current = true;
            router.setParams({ openPhone: undefined, section: undefined } as any);
          }
          void loadSettings(true);
        }}
      />

      <MfaVerificationSheet
        visible={mfaOpen}
        purpose={mfaPurpose}
        email={profile?.email}
        hasPhone={!!(profile?.has_phone || profile?.phone_number || profile?.masked_phone_number)}
        authPolicy={mfaAuthPolicy}
        preferredMethod={mfaPreferredMethod}
        onClose={() => {
          setMfaOpen(false);
        }}
        onSuccess={() => {
          const cb = mfaOnSuccessRef.current;
          mfaOnSuccessRef.current = null;
          setMfaOpen(false);
          cb?.();
        }}
      />


      <Modal
        visible={defaultHomePickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => !defaultHomeSaving && setDefaultHomePickerOpen(false)}
      >
        <TouchableOpacity
          style={dynamicStyles.modalOverlay}
          activeOpacity={1}
          onPress={() => !defaultHomeSaving && setDefaultHomePickerOpen(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            onPress={(e) => e.stopPropagation()}
            style={[dynamicStyles.modalCard, dynamicStyles.defaultHomeModalCard, { backgroundColor: colors.sectionBackground }]}
          >
            <Text style={dynamicStyles.defaultHomeModalTitle}>Default screen</Text>
            <Text style={dynamicStyles.defaultHomeModalSubtitle}>
              Choose where the app opens after you sign in (same as web).
            </Text>
            <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
              {defaultHomeOptions.map((opt) => (
                <FeedbackTouchable
                  key={opt.webPath}
                  style={dynamicStyles.defaultHomeOptionRow}
                  onPress={() => applyDefaultHomeSelection(opt.webPath)}
                  disabled={defaultHomeSaving}
                  loading={defaultHomeSaving}
                  replaceWithSpinner={false}
                  spinnerColor="#007AFF"
                >
                  <Text style={dynamicStyles.defaultHomeOptionLabel}>{opt.label}</Text>
                  {(defaultHomeWebPath || MOBILE_MAIN_HOME_WEB_ALIAS) === opt.webPath ? (
                    <Ionicons name="checkmark-circle" size={22} color="#007AFF" />
                  ) : (
                    <Ionicons name="ellipse-outline" size={22} color={colors.border} />
                  )}
                </FeedbackTouchable>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={[dynamicStyles.secondaryButton, { marginTop: 16 }]}
              onPress={() => !defaultHomeSaving && setDefaultHomePickerOpen(false)}
            >
              <Text style={dynamicStyles.secondaryButtonText}>Cancel</Text>
            </TouchableOpacity>
            {defaultHomeSaving && (
              <View style={{ alignItems: 'center', marginTop: 12 }}>
                <ActivityIndicator color="#007AFF" />
              </View>
            )}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <AdaptiveListPickerModal
        visible={chooseAppsPickerOpen}
        onClose={() => !visibleAppsSaving && setChooseAppsPickerOpen(false)}
        title="Choose your apps"
        itemCount={appChoices.length}
        footer={
          <View style={dynamicStyles.chooseAppsFooter}>
            <TouchableOpacity
              style={dynamicStyles.chooseAppsShowAll}
              onPress={() => void applyHideAllApps()}
              disabled={visibleAppsSaving}
              accessibilityRole="button"
              accessibilityLabel="Hide all apps"
            >
              <Text style={dynamicStyles.chooseAppsHideAllText}>Hide all apps</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={dynamicStyles.chooseAppsShowAll}
              onPress={() => void applyShowAllApps()}
              disabled={visibleAppsSaving}
              accessibilityRole="button"
              accessibilityLabel="Show all apps"
            >
              <Text style={dynamicStyles.chooseAppsShowAllText}>Show all apps</Text>
            </TouchableOpacity>
          </View>
        }
      >
        <Text style={dynamicStyles.chooseAppsHint}>
          ChatGD, Reach, and Calendar stay on. Show all apps turns the rest on. Hide all apps turns the rest off. You can also switch apps one at a time.
        </Text>
        <Text style={dynamicStyles.chooseAppsGroupLabel}>Always on</Text>
        {appChoices.filter((app) => app.section === 'always-on').map((app) => (
          <View key={app.key} style={dynamicStyles.chooseAppsRow}>
            <View style={dynamicStyles.chooseAppsRowText}>
              <Text style={dynamicStyles.chooseAppsRowLabel}>{app.title}</Text>
              <Text style={dynamicStyles.chooseAppsRowHint}>
                {app.description ? `${app.description} · Always on` : 'Always on'}
              </Text>
            </View>
            <Switch
              value={true}
              disabled
              trackColor={{ false: colors.switchTrackOff, true: colors.success }}
              thumbColor={colors.switchThumbAndroid(true)}
              ios_backgroundColor={colors.switchTrackOff}
            />
          </View>
        ))}
        <Text style={dynamicStyles.chooseAppsGroupLabel}>Apps</Text>
        {appChoices.filter((app) => app.section === 'apps').map((app) => {
          const locked = app.alwaysOn || isMobileAppToggleLocked(app.webKey, disabledApps);
          const companyDisabled = Boolean(disabledApps[app.webKey]);
          const visible = isRegistryAppVisible(app.webKey, hiddenApps, disabledApps);
          return (
            <View key={app.key} style={dynamicStyles.chooseAppsRow}>
              <View style={dynamicStyles.chooseAppsRowText}>
                <Text style={dynamicStyles.chooseAppsRowLabel}>{app.title}</Text>
                {companyDisabled ? (
                  <Text style={dynamicStyles.chooseAppsRowHint}>Disabled by company</Text>
                ) : app.description ? (
                  <Text style={dynamicStyles.chooseAppsRowHint}>{app.description}</Text>
                ) : null}
              </View>
              <Switch
                value={visible}
                onValueChange={(next) => void applyVisibleAppToggle(app.key, next)}
                disabled={locked || visibleAppsSaving}
                trackColor={{ false: colors.switchTrackOff, true: colors.success }}
                thumbColor={colors.switchThumbAndroid(visible)}
                ios_backgroundColor={colors.switchTrackOff}
              />
            </View>
          );
        })}
      </AdaptiveListPickerModal>

      {/* GrabDocs Set/Change PIN modal - commented out; app lock uses biometric + device passcode only
      <Modal visible={showSetPinModal} ...>
        ... Set PIN / Confirm PIN / Save ...
      </Modal>
      */}

      </TapToToggleHeaderView>
    </SafeAreaView>
  );
}
