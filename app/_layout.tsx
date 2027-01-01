// Import polyfills for mobile compatibility
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, DeviceEventEmitter, findNodeHandle, Linking, LogBox, Platform, Pressable, StyleSheet } from 'react-native';
import 'react-native-url-polyfill/auto';
import { errorLogger } from '../services/errorLogger';

// ErrorUtils might be a global in some React Native versions, or imported
// Try to get it from global if not available as import
const ErrorUtils = (global as any).ErrorUtils || require('react-native').ErrorUtils;

// Only suppress specific development warnings that are known and non-critical
LogBox.ignoreLogs([
  'expo-notifications: Android Push notifications',
  'expo-notifications functionality is not fully supported',
  'Linking requires a build-time setting',
  'react-native-hms module was not found', // HMS is native-only, expected in Expo Go
  '@100mslive/react-native-hms', // HMS module errors
]);

import { ShareIntentProvider } from 'expo-share-intent';
import { SplashScreen, Stack, usePathname, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import GlobalProgressBar from '../components/GlobalProgressBar';
import NetworkIndicator from '../components/NetworkIndicator';
import { AppLockProvider, useAppLock } from '../contexts/AppLockContext';
import { DisplayScaleProvider } from '../contexts/DisplayScaleContext';
import { Enhanced2FAAuthProvider } from '../contexts/Enhanced2FAAuthContext';
import { UserPreferencesProvider } from '../contexts/UserPreferencesContext';
import { VisibleAppsProvider } from '../contexts/VisibleAppsContext';
import ChatGDBottomSheetHost from '../components/chatgd/ChatGDBottomSheet';
import ActionMenuModal, { type ActionMenuItem } from '../components/ActionMenuModal';
import { ChatGDSheetProvider } from '../contexts/ChatGDSheetContext';
import { HeaderVisibilityProvider } from '../contexts/HeaderVisibilityContext';
import { ThemeProvider, useTheme } from '../contexts/ThemeContext';
import { useTabletLayout } from '../hooks/useTabletLayout';
import { apiClient } from '../services/api';
import { useProgressStore } from '../services/progressService';
import { checkMinVersion, checkOtaAndFetch, checkSoftStoreUpdate, fetchAppConfig, reportUpdateTelemetry } from '../services/updateService';
import { isTasksAppPath, refreshDefaultHomePathFromWebUser } from '../utils/defaultHomePath';
import { shouldShowPersistentBottomNav } from '../utils/persistentBottomNavInset';
import { runSignatureGCOnLaunch } from '../services/signatureFileGC';
import { evictStaleSessions } from '../services/signatureSessionCache';
import AppLockScreen from './components/AppLockScreen';
import DataRightsConsentScreen from './components/DataRightsConsentScreen';
import DriveConnectIntroModal from './components/DriveConnectIntroModal';
import { useVisibleApps } from '../contexts/VisibleAppsContext';
import {
  extractRegistryFromPayload,
  normalizePreferenceMap,
  type AppFeatureFromApi,
} from '../utils/visibleApps';
import {
  readVisibleAppsSetupLocal,
  writeVisibleAppsSetupLocal,
} from '../utils/visibleAppsSetupLocal';
import OtaUpdateBanner from './components/OtaUpdateBanner';
import SoftStoreUpdateBanner from './components/SoftStoreUpdateBanner';
import PersistentBottomNavigation from './components/PersistentBottomNavigation';
import UpdateRequiredScreen from './components/UpdateRequiredScreen';
import { AuthProvider, useAuth } from './context/auth';
import { LimitErrorProvider } from '../contexts/LimitErrorContext';
import { getNotificationScreen, parseNotificationPath, initializePushNotifications, pushNotificationService, isJoinRequestNotificationAction, executeJoinRequestNotificationAction, isEmailReplyNotificationAction, getEmailReplyComposeScreen, isReachMeetingStartedNotificationType, getReachMeetingJoinPath, MEETING_STATUS_CHANGED_EVENT } from './services/pushNotifications';
import ReachMeetingStartedBanner from './components/ReachMeetingStartedBanner';
import SecureChatBanner from './components/SecureChatBanner';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL, STORAGE_KEYS } from '../constants/Config';
import { secureStorage } from '../utils/storage';
import {
  OPEN_SECURE_CHAT_EVENT,
  getOpenSecureChatId,
  parseSecureChatId,
  shouldShowSecureChatBanner,
} from '../utils/openSecureChat';
import { isOwnSecureChatMessage, liveSecureChatBannerCopy } from '../utils/secureChatLiveBanner';
import { playIncomingSecureChatSound } from '../utils/secureChatMessageSound';
import {
  fetchChatAndAckDelivery,
  receiveSecureChatMessage,
  syncSecureChatDelivery,
} from '../utils/secureChatReceive';
import { resetAppIconBadge } from '../utils/appIconBadge';
import { refreshAppIconBadge, refreshSecureChatUnread } from '../utils/secureChatUnread';
import IncomingShareBridge from '../components/incoming/IncomingShareBridge';
import {
  canonicalizeReachMeetingId,
  hasLiveReachMeetingMounted,
  resumeLiveReachMeetingRoute,
  REACH_CURRENT_MEETING_KEY,
  REACH_MEETING_NOTIFICATION_ID,
} from '../constants/reachMeeting';

// Prevent the splash screen from auto-hiding (ignore if native splash not ready yet)
SplashScreen.preventAutoHideAsync().catch((err) => {
  if (!err?.message?.includes('No native splash screen registered')) {
    console.warn('SplashScreen.preventAutoHideAsync failed:', err);
  }
});

/** Reach meeting-started top banner auto-dismisses after this TTL. */
const MEETING_STARTED_BANNER_TTL_MS = 30 * 60 * 1000;

function RootLayoutNav() {
  const { visible, minimized, progressData, minimizeProgress, expandProgress, closeProgress } = useProgressStore();
  const { isDark } = useTheme();
  const { user, loading: authLoading } = useAuth();
  const { isLocked, appLockEnabled } = useAppLock();
  const router = useRouter();
  const segments = useSegments();
  const pathname = usePathname();
  const { isTablet } = useTabletLayout();
  const showShellNav = shouldShowPersistentBottomNav(pathname);
  const useSideRail = isTablet && showShellNav;
  const pushListenerRef = useRef<{ remove: () => void } | null>(null);
  const receivedNotifListenerRef = useRef<{ remove: () => void } | null>(null);
  const lastNotificationResponse = Notifications.useLastNotificationResponse();
  // User id present when auth bootstrap finished — only auto-open notification targets on cold
  // start with an existing session, never right after sign-in/sign-up in the same app session.
  const coldStartAuthenticatedUserIdRef = useRef<string | null | undefined>(undefined);
  const [appLockReminderVisible, setAppLockReminderVisible] = useState(false);
  const { refresh: refreshVisibleApps, isHomeAppVisible } = useVisibleApps();
  const [needsDataRightsConsent, setNeedsDataRightsConsent] = useState(false);
  const [needsVisibleAppsSetup, setNeedsVisibleAppsSetup] = useState(false);
  const [needsDriveConnectSetup, setNeedsDriveConnectSetup] = useState(false);
  const [inMessageWorkspace, setInMessageWorkspace] = useState(false);
  const [driveConnectIntroAccepted, setDriveConnectIntroAccepted] = useState(false);
  const [welcomeRegistry, setWelcomeRegistry] = useState<AppFeatureFromApi[]>([]);
  const [welcomeHiddenApps, setWelcomeHiddenApps] = useState<Record<string, boolean>>({});
  const [meetingStartedBanner, setMeetingStartedBanner] = useState<{
    meetingId: string;
    message: string;
    notificationId?: number;
    /** Epoch ms when the meeting-start event was received / created — banner auto-hides after 30 min. */
    startedAtMs: number;
  } | null>(null);
  const [secureChatBanner, setSecureChatBanner] = useState<{
    chatId: number | null;
    message: string;
  } | null>(null);
  const dismissedMeetingIdsRef = useRef<Set<string>>(new Set());
  // Latest authenticated user, readable from notification listener callbacks without re-registering.
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Hide top bar (NetworkIndicator) on meeting screen to avoid black banner and full-screen meeting UX
  const isMeetingScreen = segments.some((s) => String(s).includes('hms-meeting-interface'));
  const isJoinMeetingScreen = segments.some((s) => String(s) === 'join-meeting');

  const clearMeetingStartedBannerIfJoined = useCallback(async (candidateMeetingId?: string) => {
    try {
      const current = await AsyncStorage.getItem(REACH_CURRENT_MEETING_KEY);
      const currentCanon = current ? canonicalizeReachMeetingId(current) : '';
      if (!currentCanon) return;
      setMeetingStartedBanner((prev) => {
        if (!prev) return prev;
        const prevCanon = canonicalizeReachMeetingId(prev.meetingId);
        if (candidateMeetingId && canonicalizeReachMeetingId(candidateMeetingId) !== prevCanon) {
          return prev;
        }
        if (prevCanon === currentCanon) return null;
        return prev;
      });
    } catch {
      // ignore
    }
  }, []);

  const maybeShowMeetingStartedBanner = useCallback(
    async (payload: {
      meetingId: string;
      message: string;
      notificationId?: number;
      startedAtMs?: number;
    }) => {
      const meetingId = String(payload.meetingId || '').trim();
      if (!meetingId) return;
      const canon = canonicalizeReachMeetingId(meetingId);
      if (!canon || dismissedMeetingIdsRef.current.has(canon)) return;

      const startedAtMs =
        typeof payload.startedAtMs === 'number' && Number.isFinite(payload.startedAtMs)
          ? payload.startedAtMs
          : Date.now();
      if (Date.now() - startedAtMs >= MEETING_STARTED_BANNER_TTL_MS) {
        dismissedMeetingIdsRef.current.add(canon);
        return;
      }

      try {
        const current = await AsyncStorage.getItem(REACH_CURRENT_MEETING_KEY);
        if (current && canonicalizeReachMeetingId(current) === canon) return;
      } catch {
        // ignore storage errors
      }

      setMeetingStartedBanner({
        meetingId: canon,
        message: payload.message || 'A Reach meeting started. Join to participate.',
        notificationId: payload.notificationId,
        startedAtMs,
      });
    },
    []
  );

  // Foreground push: show OTA-style banner when a workspace/chat meeting starts.
  // Also emit meeting_status_changed so the Reach list can refresh immediately.
  useEffect(() => {
    if (!user) {
      setMeetingStartedBanner(null);
      setSecureChatBanner(null);
      resetAppIconBadge();
      return;
    }
    let mounted = true;
    pushNotificationService
      .addNotificationReceivedListener((notification) => {
        if (!mounted || !userRef.current) return;
        const content = notification.request.content;
        const data = (content.data || {}) as Record<string, unknown>;
        const type = data.type ?? data.action_type;
        if (typeof content.badge === 'number' && Number.isFinite(content.badge)) {
          void pushNotificationService.setBadgeCount(content.badge);
        }
        void refreshAppIconBadge();

        if (type === 'meeting_status_changed' || isReachMeetingStartedNotificationType(type)) {
          DeviceEventEmitter.emit(MEETING_STATUS_CHANGED_EVENT, data);
        }

        if (type === 'chat_message') {
          const chatId = parseSecureChatId(data.chat_id ?? data.conversation_id);
          // A push is only a wake-up. Fetch the message, persist it, then ACK delivery.
          if (chatId && userRef.current?.id != null) {
            void fetchChatAndAckDelivery(userRef.current.id, chatId);
          }
          if (AppState.currentState === 'active') {
            void playIncomingSecureChatSound({
              chat_id: chatId,
              message_id: data.message_id ?? data.messageId,
            });
          }
          if (!shouldShowSecureChatBanner(chatId, getOpenSecureChatId())) return;
          const message =
            (typeof content.body === 'string' && content.body.trim()) ||
            (typeof content.title === 'string' && content.title.trim()) ||
            'You have a new secure message.';
          setSecureChatBanner((prev) => {
            if (prev && prev.chatId != null && chatId != null && prev.chatId === chatId) {
              return prev.message ? prev : { chatId, message };
            }
            return { chatId, message };
          });
          return;
        }

        if (!isReachMeetingStartedNotificationType(type)) return;
        const joinPath = getReachMeetingJoinPath(data as Record<string, any>);
        const rawMid = data.meeting_id ?? data.meetingId;
        let meetingId = rawMid != null ? String(rawMid).trim() : '';
        if (!meetingId && joinPath) {
          const m = joinPath.match(/meeting_id=([^&]+)/);
          if (m?.[1]) {
            try {
              meetingId = decodeURIComponent(m[1]);
            } catch {
              meetingId = m[1];
            }
          }
        }
        if (!meetingId) return;
        const message =
          (typeof content.body === 'string' && content.body.trim()) ||
          (typeof content.title === 'string' && content.title.trim()) ||
          'A Reach meeting started. Join to participate.';
        void maybeShowMeetingStartedBanner({ meetingId, message });
      })
      .then((subscription) => {
        if (!mounted) {
          subscription.remove();
          return;
        }
        receivedNotifListenerRef.current = subscription;
      });
    return () => {
      mounted = false;
      receivedNotifListenerRef.current?.remove();
      receivedNotifListenerRef.current = null;
    };
  }, [user, maybeShowMeetingStartedBanner]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(OPEN_SECURE_CHAT_EVENT, (chatId: number | null) => {
      setSecureChatBanner((prev) => {
        if (!prev) return prev;
        if (prev.chatId != null && chatId != null && prev.chatId === chatId) return null;
        return prev;
      });
    });
    return () => {
      sub.remove();
    };
  }, []);

  // Live Secure Messaging: show the in-app banner even when a push is delayed or unavailable.
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    let socket: Socket | null = null;

    const presentLiveBanner = (payload: any) => {
      if (cancelled || !userRef.current) return;
      if (AppState.currentState === 'background') return;
      if (isOwnSecureChatMessage(payload, userRef.current.id)) return;
      const chatId = parseSecureChatId(payload?.chat_id ?? payload?.message?.chat_id);
      void playIncomingSecureChatSound(payload);
      if (!shouldShowSecureChatBanner(chatId, getOpenSecureChatId())) return;
      const message = liveSecureChatBannerCopy(payload);
      setSecureChatBanner((prev) => {
        if (prev && prev.chatId != null && chatId != null && prev.chatId === chatId) {
          return prev;
        }
        return { chatId, message };
      });
    };

    void (async () => {
      try {
        const token = await secureStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
        if (!token || cancelled) return;
        const isLocalApi = /localhost|127\.0\.0\.1|192\.168\.|10\.\d+\./.test(API_BASE_URL);
        socket = io(API_BASE_URL, {
          auth: { token },
          transports: isLocalApi ? ['polling', 'websocket'] : ['websocket'],
          upgrade: isLocalApi,
          reconnection: true,
          reconnectionDelay: 1000,
          reconnectionAttempts: 5,
          timeout: 20000,
          path: '/socket.io/',
        });
        if (cancelled) {
          socket.removeAllListeners();
          socket.disconnect();
          socket = null;
          return;
        }
        const joinUserRoom = () => {
          const uid = userRef.current?.id;
          if (uid != null) socket?.emit('join_user_room', { user_id: uid });
        };
        const receiveLiveChatMessage = (payload: any) => {
          const uid = userRef.current?.id;
          if (uid == null) return;
          void receiveSecureChatMessage(uid, payload);
        };
        socket.on('connect', () => {
          joinUserRoom();
          const uid = userRef.current?.id;
          if (uid != null) void syncSecureChatDelivery(uid);
        });
        socket.on('new_chat_message', receiveLiveChatMessage);
        socket.on('chat_notification', receiveLiveChatMessage);
        socket.on('new_chat_message', presentLiveBanner);
        socket.on('chat_notification', presentLiveBanner);
        socket.on('new_chat_message', () => {
          void refreshSecureChatUnread();
        });
        socket.on('chat_notification', () => {
          void refreshSecureChatUnread();
        });
        socket.on('chat_receipts_updated', () => {
          void refreshSecureChatUnread();
        });
      } catch {
        /* non-fatal */
      }
    })();

    return () => {
      cancelled = true;
      socket?.removeAllListeners();
      socket?.disconnect();
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) {
      resetAppIconBadge();
      return;
    }
    void refreshAppIconBadge();
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const openSub = DeviceEventEmitter.addListener(OPEN_SECURE_CHAT_EVENT, () => {
      void refreshSecureChatUnread();
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void refreshSecureChatUnread();
      }, 800);
    });
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshAppIconBadge();
        if (user?.id != null) void syncSecureChatDelivery(user.id);
      }
    });
    return () => {
      openSub.remove();
      appSub.remove();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [user?.id]);

  // When app returns to foreground, surface any unread meeting-started inbox items.
  useEffect(() => {
    if (!user) return;

    const checkUnreadMeetingStarted = async () => {
      try {
        const res = await apiClient.getNotifications();
        if (!res?.success || !res?.data) return;
        const list = (res.data.notifications ?? []) as Array<{
          id: number;
          title?: string;
          message?: string;
          type?: string;
          read?: boolean;
          created_at?: string;
          metadata?: Record<string, any>;
        }>;
        const now = Date.now();
        const hit = list.find((n) => {
          if (n.read) return false;
          if (!isReachMeetingStartedNotificationType(n.type) &&
              !isReachMeetingStartedNotificationType(n.metadata?.action_type)) {
            return false;
          }
          const mid = n.metadata?.meeting_id ?? n.metadata?.meetingId;
          if (!mid) return false;
          const canon = canonicalizeReachMeetingId(mid);
          if (!canon || dismissedMeetingIdsRef.current.has(canon)) return false;
          if (n.created_at) {
            const createdMs = new Date(n.created_at).getTime();
            if (Number.isFinite(createdMs) && now - createdMs >= MEETING_STARTED_BANNER_TTL_MS) {
              return false;
            }
          }
          return true;
        });
        if (!hit) return;
        const mid = String(hit.metadata?.meeting_id ?? hit.metadata?.meetingId);
        const message =
          (hit.message && String(hit.message).trim()) ||
          (hit.title && String(hit.title).trim()) ||
          'A Reach meeting started. Join to participate.';
        const createdMs = hit.created_at ? new Date(hit.created_at).getTime() : Date.now();
        await maybeShowMeetingStartedBanner({
          meetingId: mid,
          message,
          notificationId: hit.id,
          startedAtMs: Number.isFinite(createdMs) ? createdMs : Date.now(),
        });
      } catch {
        // non-fatal
      }
    };

    void checkUnreadMeetingStarted();
    // Safety net: clear sticky "In GrabDocs meeting / Tap to return" when no call is live.
    if (!hasLiveReachMeetingMounted()) {
      Notifications.dismissNotificationAsync(REACH_MEETING_NOTIFICATION_ID).catch(() => {});
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void checkUnreadMeetingStarted();
        void clearMeetingStartedBannerIfJoined();
        if (!hasLiveReachMeetingMounted()) {
          Notifications.dismissNotificationAsync(REACH_MEETING_NOTIFICATION_ID).catch(() => {});
        }
      }
    });
    return () => sub.remove();
  }, [user, maybeShowMeetingStartedBanner, clearMeetingStartedBannerIfJoined]);

  // Drop banner once the user is already in that meeting or on the join/call screens for it.
  useEffect(() => {
    if (!meetingStartedBanner) return;
    if (isMeetingScreen || isJoinMeetingScreen) {
      setMeetingStartedBanner(null);
      return;
    }
    void clearMeetingStartedBannerIfJoined(meetingStartedBanner.meetingId);
  }, [
    meetingStartedBanner,
    isMeetingScreen,
    isJoinMeetingScreen,
    clearMeetingStartedBannerIfJoined,
  ]);

  // Auto-remove meeting-started banner 30 minutes after the meeting started / notification time.
  useEffect(() => {
    if (!meetingStartedBanner) return;
    const remaining =
      MEETING_STARTED_BANNER_TTL_MS - (Date.now() - meetingStartedBanner.startedAtMs);
    if (remaining <= 0) {
      dismissedMeetingIdsRef.current.add(
        canonicalizeReachMeetingId(meetingStartedBanner.meetingId),
      );
      if (meetingStartedBanner.notificationId != null) {
        apiClient.markNotificationRead(meetingStartedBanner.notificationId).catch(() => {});
      }
      setMeetingStartedBanner(null);
      return;
    }
    const timer = setTimeout(() => {
      setMeetingStartedBanner((prev) => {
        if (!prev) return prev;
        if (prev.meetingId !== meetingStartedBanner.meetingId) return prev;
        dismissedMeetingIdsRef.current.add(canonicalizeReachMeetingId(prev.meetingId));
        if (prev.notificationId != null) {
          apiClient.markNotificationRead(prev.notificationId).catch(() => {});
        }
        return null;
      });
    }, remaining);
    return () => clearTimeout(timer);
  }, [meetingStartedBanner]);

  const handleMeetingStartedJoin = useCallback(() => {
    const banner = meetingStartedBanner;
    if (!banner) return;
    dismissedMeetingIdsRef.current.add(canonicalizeReachMeetingId(banner.meetingId));
    setMeetingStartedBanner(null);
    if (banner.notificationId != null) {
      apiClient.markNotificationRead(banner.notificationId).catch(() => {});
    }
    const path = getReachMeetingJoinPath({ meeting_id: banner.meetingId });
    if (!path) return;
    try {
      const { pathname, params } = parseNotificationPath(path);
      if (params && Object.keys(params).length > 0) {
        router.push({ pathname, params } as any);
      } else {
        router.push(pathname as any);
      }
    } catch {
      router.push('/quick-reach/meeting-call' as any);
    }
  }, [meetingStartedBanner, router]);

  const handleMeetingStartedDismiss = useCallback(() => {
    const banner = meetingStartedBanner;
    if (!banner) return;
    dismissedMeetingIdsRef.current.add(canonicalizeReachMeetingId(banner.meetingId));
    setMeetingStartedBanner(null);
    if (banner.notificationId != null) {
      apiClient.markNotificationRead(banner.notificationId).catch(() => {});
    }
  }, [meetingStartedBanner]);

  useEffect(() => {
    if (!user) return;
    void runSignatureGCOnLaunch();
    void evictStaleSessions();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshDefaultHomePathFromWebUser();
        useProgressStore.getState().cleanupStaleProgress();
      }
    });
    return () => sub.remove();
  }, [user]);

  const APP_LOCK_REMINDER_KEY = '@grabdocs_app_lock_reminder_last_shown';
  const APP_LOCK_REMINDER_OPTOUT_KEY = '@grabdocs_app_lock_reminder_opt_out';
  const REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

  // Register for push and send token to backend when user is logged in
  useEffect(() => {
    if (!user) return;
    let mounted = true;
    initializePushNotifications().then((token) => {
      if (mounted && token) {
        apiClient.registerPushToken(token).catch(() => {});
      }
    });
    return () => { mounted = false; };
  }, [user]);

  // Remind user to enable app lock periodically until they do (GrabDocs PIN hidden; unlock via biometric + device passcode)
  // Do not show when user opened the app from an external link (deep link / universal link)
  const openedViaLinkRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!user || appLockEnabled) return;

    const maybeShowReminder = async () => {
      try {
        const optedOut = await AsyncStorage.getItem(APP_LOCK_REMINDER_OPTOUT_KEY);
        if (optedOut === 'true') return;

        if (openedViaLinkRef.current === null) {
          const initialUrl = await Linking.getInitialURL();
          openedViaLinkRef.current = !!(initialUrl && initialUrl.trim().length > 0);
        }
        if (openedViaLinkRef.current) return;

        const lastStr = await AsyncStorage.getItem(APP_LOCK_REMINDER_KEY);
        const lastShown = lastStr ? parseInt(lastStr, 10) : 0;
        if (lastShown && Date.now() - lastShown < REMINDER_INTERVAL_MS) return;

        setAppLockReminderVisible(true);
        await AsyncStorage.setItem(APP_LOCK_REMINDER_KEY, String(Date.now()));
      } catch {
        // ignore storage/alert errors
      }
    };

    const sub = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') maybeShowReminder();
    });

    // Show once on mount if they're logged in and no PIN (e.g. first open), unless opened via link
    maybeShowReminder();

    return () => sub.remove();
  }, [user, appLockEnabled, router]);

  useEffect(() => {
    if (authLoading || coldStartAuthenticatedUserIdRef.current !== undefined) return;
    coldStartAuthenticatedUserIdRef.current = user?.id ?? null;
  }, [authLoading, user?.id]);

  // On logout, mark the cold-start id as "no session" (null, not undefined) so a same-session
  // re-login is treated as a FRESH login — notification auto-open stays disabled until the next
  // cold start. Without this, the guard below could fail open and hijack a re-login to /notifications.
  useEffect(() => {
    if (!user && coldStartAuthenticatedUserIdRef.current) {
      coldStartAuthenticatedUserIdRef.current = null;
    }
  }, [user]);

  const navigateFromNotificationData = useCallback(
    (data: Record<string, unknown>) => {
      // Minimized-call "Tap to return": pop back to the mounted HMS screen.
      // router.push would mount a second HMSPrebuilt and Android throws preview-already-started.
      const notifType = String(data?.type ?? '');
      const meetingIdForResume =
        data?.meetingId != null
          ? String(data.meetingId)
          : data?.meeting_id != null
            ? String(data.meeting_id)
            : '';
      if (notifType === 'meeting_minimized' && meetingIdForResume) {
        const live = resumeLiveReachMeetingRoute(meetingIdForResume);
        if (live) {
          try {
            router.dismissTo(live as any);
            return;
          } catch {
            // Fall through to path-based navigation if dismissTo is unavailable.
          }
        }
      }

      const path = getNotificationScreen(data as Record<string, any>);
      if (isTasksAppPath(path) && !isHomeAppVisible('tasks')) {
        router.push('/(tabs)');
        return;
      }
      try {
        const { pathname, params } = parseNotificationPath(path);
        if (params && Object.keys(params).length > 0) {
          router.push({ pathname, params } as any);
        } else {
          router.push(pathname as any);
        }
      } catch {
        router.push('/(tabs)');
      }
    },
    [router, isHomeAppVisible]
  );

  const handleNotificationResponse = useCallback(
    async (response: Notifications.NotificationResponse) => {
      if (!userRef.current) return;

      const notifId = response.notification.request.identifier;
      const actionId = response.actionIdentifier;
      const data = (response.notification.request.content.data || {}) as Record<string, unknown>;

      if (isJoinRequestNotificationAction(actionId)) {
        if (lastHandledNotifIdRef.current === notifId) return;
        lastHandledNotifIdRef.current = notifId;
        AsyncStorage.setItem(LAST_HANDLED_NOTIF_KEY, notifId).catch(() => {});
        try {
          await executeJoinRequestNotificationAction(actionId, data as Record<string, any>);
          await Notifications.dismissNotificationAsync(notifId).catch(() => {});
        } catch (err) {
          console.warn('Join request notification action failed:', err);
        }
        return;
      }

      if (isEmailReplyNotificationAction(actionId)) {
        if (lastHandledNotifIdRef.current === notifId) return;
        lastHandledNotifIdRef.current = notifId;
        AsyncStorage.setItem(LAST_HANDLED_NOTIF_KEY, notifId).catch(() => {});
        try {
          const path = getEmailReplyComposeScreen(data as Record<string, any>);
          const { pathname, params } = parseNotificationPath(path);
          if (params && Object.keys(params).length > 0) {
            router.push({ pathname, params } as any);
          } else {
            router.push(pathname as any);
          }
          await Notifications.dismissNotificationAsync(notifId).catch(() => {});
        } catch (err) {
          console.warn('Email reply notification action failed:', err);
        }
        return;
      }

      if (actionId !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      if (lastHandledNotifIdRef.current === notifId) return;
      lastHandledNotifIdRef.current = notifId;
      AsyncStorage.setItem(LAST_HANDLED_NOTIF_KEY, notifId).catch(() => {});
      navigateFromNotificationData(data);
    },
    [navigateFromNotificationData, router]
  );

  // AsyncStorage key used to persist the last notification ID that was handled so that
  // a stale lastNotificationResponse from a previous session is never re-processed after
  // the user logs in (or after an app restart).
  const LAST_HANDLED_NOTIF_KEY = '@grabdocs_last_handled_notif_id';

  // In-memory dedup for the current session: prevents the same notification from being
  // processed twice if React re-runs the effect (e.g. due to an unrelated state change).
  const lastHandledNotifIdRef = useRef<string | null>(null);

  // When user taps a notification and app was killed, listener is not registered yet — use last response.
  // Guard behind `user` so unauthenticated users are never routed to /notifications.
  // Double-guard with in-memory + AsyncStorage dedup so a stale lastNotificationResponse
  // from a previous session does not route the user to /notifications every time they log in.
  useEffect(() => {
    if (!user) return;
    // Fresh login in this session (Google, email, etc.) — never hijack with stale notification state.
    if (coldStartAuthenticatedUserIdRef.current !== user.id) return;
    if (!lastNotificationResponse) return;

    const notifId = lastNotificationResponse.notification.request.identifier;
    if (lastHandledNotifIdRef.current === notifId) return;

    void (async () => {
      try {
        const previouslyHandledId = await AsyncStorage.getItem(LAST_HANDLED_NOTIF_KEY);
        if (previouslyHandledId === notifId) {
          lastHandledNotifIdRef.current = notifId;
          return;
        }
      } catch {
        // Non-fatal: storage errors must not block notification routing.
      }

      await handleNotificationResponse(lastNotificationResponse);
    })();
  }, [user, lastNotificationResponse, handleNotificationResponse]);

  // When user taps a push notification (app already running), open the right screen or run action buttons.
  useEffect(() => {
    let cancelled = false;
    pushNotificationService.addNotificationResponseReceivedListener((response) => {
      void handleNotificationResponse(response);
    }).then((subscription) => {
      if (cancelled) {
        subscription.remove();
        return;
      }
      pushListenerRef.current = subscription;
    });
    return () => {
      cancelled = true;
      pushListenerRef.current?.remove();
      pushListenerRef.current = null;
    };
  }, [handleNotificationResponse]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('grabdocs:drive-connect-setup-done', () => {
      setDriveConnectIntroAccepted(true);
      setNeedsDriveConnectSetup(false);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!user) {
      setNeedsDataRightsConsent(false);
      setNeedsVisibleAppsSetup(false);
      setNeedsDriveConnectSetup(false);
      setInMessageWorkspace(false);
      setDriveConnectIntroAccepted(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.getUserProfile();
        const data = (res as any)?.data ?? res;
        if (cancelled) return;
        const needsConsent = !!data?.needsDataRightsConsent;
        const needsApps = !!data?.needsVisibleAppsSetup;
        const needsDrive = !!data?.needsDriveConnectSetup;
        const inMessage = !!data?.inMessageWorkspace;
        setNeedsDataRightsConsent(needsConsent);
        setNeedsVisibleAppsSetup(needsApps);
        setNeedsDriveConnectSetup(needsDrive);
        setInMessageWorkspace(inMessage);
        setDriveConnectIntroAccepted(false);
        setWelcomeHiddenApps(normalizePreferenceMap(data?.hiddenApps ?? data?.hidden_apps));
        const fromPref = extractRegistryFromPayload(data);
        if (fromPref.length) setWelcomeRegistry(fromPref);
        else if (Array.isArray(data?.appFeatures)) {
          setWelcomeRegistry(data.appFeatures as AppFeatureFromApi[]);
        }
        if (!needsConsent && !needsApps && user.id) {
          const localDone = await readVisibleAppsSetupLocal(user.id);
          if (!localDone) await writeVisibleAppsSetupLocal(user.id);
        }
      } catch {
        if (!cancelled) {
          setNeedsDataRightsConsent(false);
          setNeedsVisibleAppsSetup(false);
          setNeedsDriveConnectSetup(false);
          setInMessageWorkspace(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const showLock = !!user && appLockEnabled && isLocked;
  const mainContentRef = useRef<any>(null);

  const handleSkipToContent = () => {
    const handle = findNodeHandle(mainContentRef.current);
    if (handle != null) {
      AccessibilityInfo.setAccessibilityFocus(handle);
    }
  };

  const appLockReminderItems = useMemo((): ActionMenuItem[] => [
    {
      id: 'settings',
      label: 'Open Settings',
      icon: 'settings-outline',
      iconColor: '#007AFF',
      onPress: () => router.navigate('/(tabs)/settings'),
    },
    {
      id: 'later',
      label: 'Later',
      icon: 'time-outline',
      onPress: () => {},
    },
    {
      id: 'opt-out',
      label: "Don't remind me again",
      icon: 'notifications-off-outline',
      destructive: true,
      onPress: () => {
        void AsyncStorage.setItem(APP_LOCK_REMINDER_OPTOUT_KEY, 'true');
      },
    },
  ], [router]);

  return (
    <>
      {showLock && <AppLockScreen />}
      {!showLock &&
        !inMessageWorkspace &&
        (needsDataRightsConsent || needsVisibleAppsSetup) && (
        <DataRightsConsentScreen
          userId={user?.id}
          needsConsent={needsDataRightsConsent}
          needsAppsSetup={needsVisibleAppsSetup}
          needsDriveConnectSetup={needsDriveConnectSetup}
          registry={welcomeRegistry}
          hiddenApps={welcomeHiddenApps}
          onAccepted={(detail) => {
            setNeedsDataRightsConsent(false);
            setNeedsVisibleAppsSetup(false);
            if (detail?.hiddenApps) {
              setWelcomeHiddenApps(normalizePreferenceMap(detail.hiddenApps));
            }
            void refreshVisibleApps();
            if (detail?.goToDriveConnect) {
              router.push('/grabdocs-connect?onboarding=1');
            } else if (!needsDriveConnectSetup) {
              setDriveConnectIntroAccepted(true);
            }
          }}
        />
      )}
      {!showLock &&
        !inMessageWorkspace &&
        !needsDataRightsConsent &&
        !needsVisibleAppsSetup &&
        needsDriveConnectSetup &&
        !driveConnectIntroAccepted &&
        !(segments as string[]).includes('grabdocs-connect') && (
          <DriveConnectIntroModal
            visible
            onDismissed={() => {
              setDriveConnectIntroAccepted(true);
              setNeedsDriveConnectSetup(false);
            }}
          />
        )}
      <StatusBar style={isMeetingScreen ? "light" : isDark ? "light" : "dark"} />
      {/* Skip to main content - WCAG 2.4.1 Bypass Blocks; visually hidden, first focusable for screen readers */}
      <Pressable
        onPress={handleSkipToContent}
        style={styles.skipLink}
        accessibilityLabel="Skip to main content"
        accessibilityRole="button"
      >
        <View />
      </Pressable>
      {/* Persistent Network Indicator - hidden on meeting screen for full-screen UX */}
      {!isMeetingScreen && !meetingStartedBanner && !secureChatBanner && (
        <SafeAreaView
          style={styles.networkIndicatorContainer}
          edges={['top']}
          pointerEvents="box-none"
        >
          <NetworkIndicator compact persistent />
        </SafeAreaView>
      )}
      <ChatGDSheetProvider>
      {/* flex:1 wrapper so ChatGD's absolute overlay (no Modal) covers the shell and
          minimized peeks still let Home/Apps taps pass through.
          On tablet shell routes the nav is a side rail (row); phone keeps bottom tabs.
          ChatGD stays outside the row so it never becomes a third flex column. */}
      <View style={styles.chatGdShell}>
      <View style={[styles.chatGdShell, useSideRail && styles.chatGdShellTablet]}>
      {useSideRail ? <PersistentBottomNavigation /> : null}
      <View ref={mainContentRef} style={[styles.mainContainer, { backgroundColor: isDark ? '#151718' : '#fff' }]} accessibilityLabel="Main content">
        <HeaderVisibilityProvider>
        {/* detachInactiveScreens: false — a minimized Reach call keeps HMS mounted under
            quick-reach when the user is on Home/tabs; otherwise swipe-back tears down WebRTC. */}
        <Stack screenOptions={{ headerShown: false, detachInactiveScreens: false }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
          <Stack.Screen name="login-success" options={{ headerShown: false }} />
          <Stack.Screen name="login-error" options={{ headerShown: false }} />
          {/* Match file routes: app/analytics/dashboard.tsx — not "analytics" */}
          <Stack.Screen name="analytics/dashboard" options={{ headerShown: false }} />
          <Stack.Screen name="bookmarks" options={{ headerShown: false }} />
          <Stack.Screen name="drafts" options={{ headerShown: false }} />
          {/* Documents tab lives under (tabs)/documents — no root app/documents */}
          <Stack.Screen name="forms" options={{ headerShown: false }} />
          <Stack.Screen name="calendar" options={{ headerShown: false }} />
          <Stack.Screen
            name="quick-reach"
            options={{
              headerShown: false,
              freezeOnBlur: false,
              // iOS: a disabled swipe on the nested HMS screen falls through to this parent
              // route and pops the whole quick-reach group, killing the call. Lock it from
              // the first frame the meeting route is active (prejoin + in-call).
              gestureEnabled: !isMeetingScreen,
              fullScreenGestureEnabled: false,
            }}
          />
          <Stack.Screen name="join-meeting" options={{ headerShown: false }} />
          <Stack.Screen name="incoming-import" options={{ headerShown: false }} />
          <Stack.Screen name="meeting/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="+not-found" options={{ headerShown: false }} />
          <Stack.Screen name="upload-links" options={{ headerShown: false }} />
          <Stack.Screen name="intake" options={{ headerShown: false }} />
          <Stack.Screen name="clients" options={{ headerShown: false }} />
          <Stack.Screen name="tasks" options={{ headerShown: false }} />
          <Stack.Screen name="assist" options={{ headerShown: false }} />
          <Stack.Screen name="email-sync" options={{ headerShown: false }} />
          <Stack.Screen name="email-oauth" options={{ headerShown: false }} />
          <Stack.Screen name="signatures" options={{ headerShown: false }} />
          <Stack.Screen name="workspaces" options={{ headerShown: false }} />
          <Stack.Screen name="billing" options={{ headerShown: false }} />
          <Stack.Screen name="grabdocs-connect" options={{ headerShown: false }} />
          <Stack.Screen name="integrations" options={{ headerShown: false }} />
          <Stack.Screen name="scanner" options={{ headerShown: false }} />
          <Stack.Screen name="public-upload" options={{ headerShown: false }} />
          <Stack.Screen name="notifications" options={{ headerShown: false }} />
          <Stack.Screen name="verify-email-change" options={{ headerShown: false }} />
          <Stack.Screen name="secure-message-invite" options={{ headerShown: false }} />
          <Stack.Screen name="workspace-invite" options={{ headerShown: false }} />
        </Stack>
        </HeaderVisibilityProvider>
        {!useSideRail ? (
          <View style={styles.bottomNavContainer}>
            <PersistentBottomNavigation />
          </View>
        ) : null}
      </View>
      </View>
      <ChatGDBottomSheetHost />
      </View>
      </ChatGDSheetProvider>
      <ActionMenuModal
        visible={appLockReminderVisible}
        title="Set up app lock"
        message="For better security, lock the app 10 minutes after you leave it. You can unlock with Face ID, Touch ID, or your device passcode.

Go to Settings → Security & 2FA to turn it on."
        items={appLockReminderItems}
        onClose={() => setAppLockReminderVisible(false)}
      />
      <Toast />
      <GlobalProgressBar
        visible={visible}
        minimized={minimized}
        progressData={progressData}
        onMinimize={minimizeProgress}
        onExpand={expandProgress}
        onClose={closeProgress}
      />
      {meetingStartedBanner && !isMeetingScreen && !isJoinMeetingScreen && (
        <ReachMeetingStartedBanner
          message={meetingStartedBanner.message}
          onJoin={handleMeetingStartedJoin}
          onDismiss={handleMeetingStartedDismiss}
        />
      )}
      {secureChatBanner && !meetingStartedBanner && !isMeetingScreen && !isJoinMeetingScreen && (
        <SecureChatBanner
          message={secureChatBanner.message}
          onOpen={() => {
            const chatId = secureChatBanner.chatId;
            setSecureChatBanner(null);
            if (chatId != null) {
              router.push(`/user-chat?chatId=${chatId}` as any);
            } else {
              router.push('/user-chat' as any);
            }
          }}
          onDismiss={() => setSecureChatBanner(null)}
        />
      )}
    </>
  );
}

function AuthWrapper() {
  const { loading } = useAuth();
  const [updateRequired, setUpdateRequired] = useState<{ storeUrl: string; message?: string } | null>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [softStoreUpdate, setSoftStoreUpdate] = useState<{
    message: string;
    storeUrl: string;
    latestVersion?: string;
  } | null>(null);
  const lastUpdateCheckRef = useRef(0);
  const UPDATE_CHECK_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes

  useEffect(() => {
    if (!loading) {
      SplashScreen.hideAsync().catch((err) => {
        if (!err?.message?.includes('No native splash screen registered')) {
          console.warn('SplashScreen.hideAsync failed:', err);
        }
      });
    }
  }, [loading]);

  const runUpdateChecks = useCallback(async () => {
    try {
      const config = await fetchAppConfig();
      const minResult = await checkMinVersion(undefined, config);
      if (minResult.mustUpdate) {
        reportUpdateTelemetry('min_version_blocked', {}).catch(() => {});
        setUpdateRequired({ storeUrl: minResult.storeUrl, message: minResult.message });
        setSoftStoreUpdate(null);
        return;
      }
      setUpdateRequired(null);
      if (minResult.softWarning) {
        setSoftStoreUpdate({
          message: minResult.softWarning.message,
          storeUrl: minResult.softWarning.storeUrl,
        });
        return;
      }
      const soft = await checkSoftStoreUpdate(undefined, config);
      if (soft.updateAvailable) {
        setSoftStoreUpdate({
          message: `A new version of GrabDocs (${soft.latestVersion}) is available. Update for the latest features and fixes.`,
          storeUrl: soft.storeUrl,
          latestVersion: soft.latestVersion,
        });
      } else {
        setSoftStoreUpdate(null);
      }
    } catch {
      setSoftStoreUpdate(null);
    }
  }, []);

  // Min version + soft store update: fetch config once, then run both checks.
  useEffect(() => {
    if (loading) return;
    runUpdateChecks();
  }, [loading, runUpdateChecks]);

  // Re-check when app comes to foreground, but throttle to once per 10 minutes
  // to avoid hitting the config endpoint on every app switch.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (Date.now() - lastUpdateCheckRef.current < UPDATE_CHECK_COOLDOWN_MS) return;
      lastUpdateCheckRef.current = Date.now();
      runUpdateChecks();
      // Also re-check OTA when returning to foreground (e.g. update published while app was backgrounded)
      if (!updateRequired) {
        checkOtaAndFetch().then(({ updateReady: ready }) => {
          if (ready) setUpdateReady(true);
        });
      }
    });
    return () => sub.remove();
  }, [runUpdateChecks, updateRequired]);

  // OTA: check and fetch silently; show banner when ready (user restarts when they want)
  useEffect(() => {
    if (loading || updateRequired) return;
    let mounted = true;
    checkOtaAndFetch().then(({ updateReady: ready }) => {
      if (mounted && ready) setUpdateReady(true);
    });
    return () => { mounted = false; };
  }, [loading, updateRequired]);

  if (loading) {
    return null;
  }

  if (updateRequired) {
    return <UpdateRequiredScreen storeUrl={updateRequired.storeUrl} message={updateRequired.message} />;
  }

  return (
    <View style={styles.bannerHost}>
      <View style={styles.bannerHost}>
      <ShareIntentProvider options={{ resetOnBackground: false, disabled: Platform.OS === 'web' }}>
      <LimitErrorProvider>
        <IncomingShareBridge />
        <RootLayoutNav />
      </LimitErrorProvider>
      </ShareIntentProvider>
      </View>
      {updateReady && <OtaUpdateBanner />}
      {!updateReady && softStoreUpdate && (
        <SoftStoreUpdateBanner
          message={softStoreUpdate.message}
          storeUrl={softStoreUpdate.storeUrl}
          latestVersion={softStoreUpdate.latestVersion}
          persistDismissForVersion={softStoreUpdate.latestVersion}
          onDismiss={() => setSoftStoreUpdate(null)}
        />
      )}
    </View>
  );
}

export default function RootLayout() {
  useEffect(() => {
    // Check if ErrorUtils is available (may not be in all React Native versions)
    if (typeof ErrorUtils === 'undefined' || !ErrorUtils) {
      console.warn('⚠️ ErrorUtils is not available - skipping global error handler setup');
      return;
    }

    // Set up global error handler for unhandled errors
    let originalErrorHandler: ((error: Error, isFatal?: boolean) => void) | undefined;
    
    try {
      originalErrorHandler = ErrorUtils.getGlobalHandler?.();
    } catch (err) {
      console.warn('⚠️ Could not get original error handler:', err);
    }
    
    try {
      ErrorUtils.setGlobalHandler?.((error: Error, isFatal?: boolean) => {
        // Try to log to backend, but don't let it crash the app
        try {
          errorLogger.logError(error, {
            severity: isFatal ? 'critical' : 'error',
            screenName: 'Global',
            userAction: 'Unhandled Error',
            errorType: 'UnhandledError',
          });
        } catch (logError) {
          // If error logging fails, just log to console
          console.error('Failed to log error to backend:', logError);
        }
        
        // Call original handler
        if (originalErrorHandler) {
          originalErrorHandler(error, isFatal);
        }
      });
    } catch (err) {
      console.warn('⚠️ Could not set global error handler:', err);
    }

    // Set up global promise rejection handler
    const unhandledRejectionHandler = (reason: any) => {
      try {
        const error = reason instanceof Error 
          ? reason 
          : new Error(String(reason || 'Unhandled Promise Rejection'));
        
        errorLogger.logError(error, {
          severity: 'error',
          screenName: 'Global',
          userAction: 'Unhandled Promise Rejection',
          errorType: 'UnhandledPromiseRejection',
        });
      } catch (logError) {
        // If error logging fails, just log to console
        console.error('Failed to log promise rejection to backend:', logError);
      }
    };

    // Handle unhandled promise rejections
    if (typeof global !== 'undefined' && global.Promise) {
      const originalUnhandledRejection = global.onunhandledrejection;
      global.onunhandledrejection = (event: any) => {
        unhandledRejectionHandler(event?.reason);
        if (originalUnhandledRejection && typeof originalUnhandledRejection === 'function') {
          (originalUnhandledRejection as any).call(global as any, event);
        }
      };
    }

    // Cleanup on unmount
    return () => {
      try {
        if (ErrorUtils && ErrorUtils.setGlobalHandler && originalErrorHandler) {
          ErrorUtils.setGlobalHandler(originalErrorHandler);
        }
      } catch (err) {
        console.warn('⚠️ Could not restore original error handler:', err);
      }
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <DisplayScaleProvider>
            <UserPreferencesProvider>
            <AuthProvider>
              <VisibleAppsProvider>
              <Enhanced2FAAuthProvider>
                <AppLockProvider>
                  <AuthWrapper />
                </AppLockProvider>
              </Enhanced2FAAuthProvider>
              </VisibleAppsProvider>
            </AuthProvider>
            </UserPreferencesProvider>
          </DisplayScaleProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  bannerHost: {
    flex: 1,
  },
  skipLink: {
    position: 'absolute',
    left: -10000,
    top: 0,
    width: 1,
    height: 1,
    zIndex: 9999,
  },
  mainContainer: {
    flex: 1,
  },
  chatGdShell: {
    flex: 1,
  },
  chatGdShellTablet: {
    flexDirection: 'row',
  },
  networkIndicatorContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    alignItems: 'flex-end', // Align to the right
    marginTop: -4,
    paddingTop: 0,
    paddingRight: 8,
  },
  bottomNavContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 100,
  },
}); 