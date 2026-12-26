import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    AppState,
    type AppStateStatus,
    FlatList,
    RefreshControl,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import ActionMenuModal, { type ActionMenuItem } from '../../components/ActionMenuModal';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon, { appHeaderActionsStyle } from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import { FeedbackTouchable } from '../../components/FeedbackTouchable';
import { GoogleLogo } from '../../components/GoogleLogo';
import { MicrosoftLogo } from '../../components/MicrosoftLogo';
import { useThemeColors } from '../../hooks/useThemeColors';
import {
    composeMailboxEmail,
    deleteMailboxDraft,
    dismissMailboxThread,
    dismissMailboxThreads,
    emailApiError,
    emailSyncWorkspaceId,
    isOpenableMailboxThread,
    listMailboxThreads,
    markMailboxThreadAwaiting,
    mailboxCapabilities,
    mailboxPendingCount,
    mailboxPendingCounts,
    stopMailboxThreadAwaiting,
    syncMailbox,
    undismissMailboxThread,
    undoMailboxSend,
    type EmailThread,
    type ThreadAttention,
} from '../../services/emailSyncApi';
import { formatRemainingCountdown } from '../../utils/timeFormatting';
import { persistentBottomNavContentPad } from '../../utils/persistentBottomNavInset';
import { AttachmentNamesRow } from './_components/AttachmentNamesRow';
import { confirmCloseMailboxThread } from './_components/confirmCloseThread';
import { formatEmailWhen, formatWaitingAge, threadStatusDotColor } from './_components/emailFormat';
import UserAvatar from '../../components/UserAvatar';
import { personFromEmailHeader } from '../../utils/userAvatar';
import { openEmailInboxOAuth } from './_components/emailOAuth';
import {
    emailSyncCacheCanSend,
    emailSyncCachePending,
    emailSyncCacheReplies,
    emailSyncCacheSetPending,
    emailSyncCacheSetReplies,
    emailSyncCacheSetWorkspace,
    emailSyncClearUndo,
    emailSyncConsumeOAuthRefresh,
    emailSyncPeekOAuthRefresh,
    useEmailSyncUndo,
} from './_components/emailSyncCache';
import { EmailSyncTopTabs, type EmailSyncTab } from './_components/EmailSyncTopTabs';
import { EmailImportsPane } from './imports';
import { EmailSetupPane } from './mailbox';

const PRIMARY_FILTERS: { id: ThreadAttention; label: string }[] = [
  { id: 'pending', label: 'Needs reply' },
  { id: 'awaiting', label: 'Awaiting reply' },
  { id: 'candidates', label: 'Review' },
];
const MORE_FILTERS: { id: ThreadAttention; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'drafts', label: 'Drafts', icon: 'document-text-outline' },
  { id: 'sent', label: 'Sent', icon: 'paper-plane-outline' },
  { id: 'closed', label: 'Closed', icon: 'close-circle-outline' },
  { id: 'dismissed', label: 'Dismissed', icon: 'ban-outline' },
];
const ALL_FILTERS = new Set<ThreadAttention>([
  'pending', 'awaiting', 'candidates', 'drafts', 'sent', 'closed', 'dismissed',
]);

function isThreadAttention(v: string | undefined): v is ThreadAttention {
  return !!v && ALL_FILTERS.has(v as ThreadAttention);
}

export default function EmailInboxScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const listBottomPad = persistentBottomNavContentPad(insets.bottom);
  const params = useLocalSearchParams<{
    threadId?: string;
    workspaceId?: string;
    tab?: string;
    filter?: string;
    oauth?: string;
    compose?: string;
    client_id?: string;
    to?: string;
    subject?: string;
  }>();
  const initialTab: EmailSyncTab =
    params.tab === 'setup' || params.tab === 'imports' ? params.tab : 'replies';
  const [tab, setTab] = useState<EmailSyncTab>(initialTab);
  const [visited, setVisited] = useState({
    replies: initialTab === 'replies',
    setup: initialTab === 'setup',
    imports: initialTab === 'imports',
  });
  const [workspaceId, setWorkspaceId] = useState<number | null>(
    params.workspaceId ? Number(params.workspaceId) : null
  );
  const initialFilter: ThreadAttention = isThreadAttention(
    Array.isArray(params.filter) ? params.filter[0] : params.filter
  )
    ? ((Array.isArray(params.filter) ? params.filter[0] : params.filter) as ThreadAttention)
    : 'pending';
  const [filter, setFilter] = useState<ThreadAttention>(initialFilter);
  const [moreOpen, setMoreOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [threads, setThreads] = useState<EmailThread[]>(() => emailSyncCacheReplies('pending')?.threads || []);
  const [pending, setPending] = useState(emailSyncCachePending());
  const [awaitingCount, setAwaitingCount] = useState(0);
  const [hasMailbox, setHasMailbox] = useState<boolean | null>(() => {
    const hit = emailSyncCacheReplies('pending');
    return hit ? hit.hasMailbox : null;
  });
  const [loading, setLoading] = useState(() => !emailSyncCacheReplies('pending'));
  const [refreshing, setRefreshing] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [canSend, setCanSend] = useState(() => emailSyncCacheCanSend() === true);
  const [composing, setComposing] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const openedRef = useRef<string | null>(null);
  const composeBootRef = useRef(false);
  const swipeRefs = useRef<Map<number, Swipeable>>(new Map());
  const setupRefreshRef = useRef<{ refresh: () => Promise<void> }>(null);
  const importsRefreshRef = useRef<{ refresh: () => Promise<void> }>(null);

  const { undo, remainingSec: undoLeft } = useEmailSyncUndo();

  const selectTab = (next: EmailSyncTab) => {
    setTab(next);
    setVisited((v) => ({ ...v, [next]: true }));
  };

  useEffect(() => {
    if (params.tab === 'setup' || params.tab === 'imports' || params.tab === 'replies') {
      selectTab(params.tab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.tab]);

  useEffect(() => {
    const f = Array.isArray(params.filter) ? params.filter[0] : params.filter;
    if (isThreadAttention(f)) {
      setFilter(f);
    }
  }, [params.filter]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const id = await emailSyncWorkspaceId(params.workspaceId ? Number(params.workspaceId) : undefined);
        if (alive) {
          setWorkspaceId(id);
          emailSyncCacheSetWorkspace(id);
        }
      } catch {
        if (alive) setHasMailbox(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [params.workspaceId]);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const [caps, counts, list] = await Promise.all([
      mailboxCapabilities(workspaceId),
      mailboxPendingCounts(workspaceId),
      listMailboxThreads(workspaceId, filter),
    ]);
    setHasMailbox(!!caps.has_oauth_mailbox);
    const sendEnabled = (caps.connections || []).some((c) => c.send_enabled);
    setCanSend(sendEnabled);
    setPending(counts.count);
    setAwaitingCount(counts.awaiting_count);
    setThreads(list);
    emailSyncCacheSetPending(counts.count);
    emailSyncCacheSetReplies(filter, {
      threads: list,
      hasMailbox: !!caps.has_oauth_mailbox,
      canSend: sendEnabled,
    });
  }, [workspaceId, filter]);

  useEffect(() => {
    if (!workspaceId) return;
    const force = emailSyncPeekOAuthRefresh() || params.oauth === 'success';
    const hit = emailSyncCacheReplies(filter);
    if (hit && !force) {
      setThreads(hit.threads);
      setHasMailbox(hit.hasMailbox);
      if (hit.canSend != null) setCanSend(hit.canSend);
      else {
        const cachedSend = emailSyncCacheCanSend();
        if (cachedSend != null) setCanSend(cachedSend);
      }
      setLoading(false);
      // Thread list can be fresh while send capability was never cached, which
      // left Compose disabled until another filter forced a reload.
      if (!hit.stale && hit.canSend != null) return;
    }
    let alive = true;
    (async () => {
      if (!hit || force) setLoading(true);
      try {
        await load();
      } catch (e) {
        if (!hit) Alert.alert('Inbox', emailApiError(e, 'Could not load mail'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [load, workspaceId, filter, params.oauth]);

  // Quiet poll while Replies is focused so background mailbox sync shows up
  // without a pull-to-refresh. Pauses when the app is backgrounded or Sync is running.
  useEffect(() => {
    if (!workspaceId || tab !== 'replies') return;
    let alive = true;
    const quietLoad = async () => {
      if (!alive || syncing || AppState.currentState !== 'active') return;
      try {
        await load();
      } catch {
        /* keep current list */
      }
    };
    const interval = setInterval(() => {
      void quietLoad();
    }, 45_000);
    const onAppState = (next: AppStateStatus) => {
      if (next === 'active') void quietLoad();
    };
    const sub = AppState.addEventListener('change', onAppState);
    return () => {
      alive = false;
      clearInterval(interval);
      sub.remove();
    };
  }, [workspaceId, tab, load, syncing]);

  const reloadAfterOAuth = useCallback(async () => {
    if (!workspaceId) return;
    for (let i = 0; i < 6; i++) {
      await load();
      const caps = await mailboxCapabilities(workspaceId).catch(() => null);
      if (caps?.has_oauth_mailbox) return;
      await new Promise((r) => setTimeout(r, 400));
    }
  }, [workspaceId, load]);

  useFocusEffect(
    useCallback(() => {
      const fromDeepLink = params.oauth === 'success';
      if (!workspaceId || (!emailSyncConsumeOAuthRefresh() && !fromDeepLink)) return;
      let alive = true;
      (async () => {
        try {
          await reloadAfterOAuth();
        } catch {
          /* load errors already handled */
        }
        if (alive && fromDeepLink) {
          router.setParams({ oauth: undefined } as any);
        }
      })();
      return () => {
        alive = false;
      };
    }, [workspaceId, params.oauth, reloadAfterOAuth, router])
  );

  useEffect(() => {
    if (!params.threadId || openedRef.current === params.threadId || !workspaceId) return;
    openedRef.current = params.threadId;
    const composeFlag = Array.isArray(params.compose) ? params.compose[0] : params.compose;
    const wantCompose = composeFlag === '1' || composeFlag === 'true';
    const filterParam = Array.isArray(params.filter) ? params.filter[0] : params.filter;
    const attention = isThreadAttention(filterParam) ? filterParam : filter;
    router.push({
      pathname: '/email-sync/thread/[id]',
      params: {
        id: params.threadId,
        workspaceId: String(workspaceId),
        filter: attention,
        ...(wantCompose ? { compose: '1' } : {}),
      },
    } as any);
  }, [params.threadId, params.compose, params.filter, workspaceId, filter, router]);

  useEffect(() => {
    if (!workspaceId) return;
    const flag = Array.isArray(params.compose) ? params.compose[0] : params.compose;
    if (flag !== '1' && flag !== 'true') return;
    const existingThread = Array.isArray(params.threadId) ? params.threadId[0] : params.threadId;
    // Notification / Needs Reply deep-links carry threadId. compose=1 there means
    // expand the reply box on that thread, not start a brand-new email.
    if (existingThread) return;
    if (composeBootRef.current) return;
    composeBootRef.current = true;
    const toRaw = Array.isArray(params.to) ? params.to[0] : params.to;
    const subjectRaw = Array.isArray(params.subject) ? params.subject[0] : params.subject;
    const clientRaw = Array.isArray(params.client_id) ? params.client_id[0] : params.client_id;
    const clientId = clientRaw && /^\d+$/.test(clientRaw) ? Number(clientRaw) : undefined;
    void (async () => {
      try {
        const res = await composeMailboxEmail({
          workspace_id: workspaceId,
          to: typeof toRaw === 'string' && toRaw.trim() ? toRaw.trim() : undefined,
          subject: typeof subjectRaw === 'string' && subjectRaw.trim() ? subjectRaw.trim() : undefined,
          client_id: clientId && Number.isFinite(clientId) ? clientId : undefined,
        });
        const threadId = res.thread?.id;
        if (!threadId) throw new Error('No thread');
        setFilter('drafts');
        router.push({
          pathname: '/email-sync/thread/[id]',
          params: {
            id: String(threadId),
            workspaceId: String(workspaceId),
            filter: 'drafts',
            compose: '1',
            newMessage: '1',
            ...(clientId ? { client_id: String(clientId) } : {}),
            ...(typeof toRaw === 'string' && toRaw.trim() ? { to: toRaw.trim() } : {}),
          },
        } as any);
        router.setParams({
          compose: undefined,
          client_id: undefined,
          to: undefined,
          subject: undefined,
        } as any);
      } catch (e) {
        composeBootRef.current = false;
        Alert.alert('Email', emailApiError(e, 'Could not start a new email'));
      }
    })();
  }, [workspaceId, params.compose, params.threadId, params.to, params.client_id, params.subject, filter, router]);

  useEffect(() => {
    if (!workspaceId) return;
    const t = setInterval(() => {
      mailboxPendingCounts(workspaceId).then((counts) => {
        setPending(counts.count);
        setAwaitingCount(counts.awaiting_count);
        emailSyncCacheSetPending(counts.count);
      }).catch(() => {});
    }, 60000);
    return () => clearInterval(t);
  }, [workspaceId]);

  const triggerSync = useCallback(async () => {
    if (!workspaceId) return;
    setSyncing(true);
    try {
      await syncMailbox(workspaceId);
      await new Promise((r) => setTimeout(r, 2000));
      await load();
    } catch (e) {
      Alert.alert('Sync', emailApiError(e, 'Failed'));
    } finally {
      setSyncing(false);
    }
  }, [workspaceId, load]);

  const moreItems = useMemo<ActionMenuItem[]>(() => {
    const lists: ActionMenuItem[] = MORE_FILTERS.map((f) => ({
      id: f.id,
      label: f.label,
      icon: f.icon,
      onPress: () => {
        setSelectMode(false);
        setSelected([]);
        setFilter(f.id);
      },
    }));
    lists.push({
      id: 'sync',
      label: syncing ? 'Syncing…' : 'Sync mailbox',
      icon: 'sync-outline',
      onPress: () => {
        if (!syncing) void triggerSync();
      },
    });
    return lists;
  }, [syncing, triggerSync]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await triggerSync();
    } finally {
      setRefreshing(false);
    }
  }, [triggerSync]);

  const onHeaderRefresh = useCallback(async () => {
    if (tab === 'replies') {
      await onRefresh();
      return;
    }
    setRefreshing(true);
    try {
      if (tab === 'imports') {
        await importsRefreshRef.current?.refresh();
      } else if (tab === 'setup') {
        await setupRefreshRef.current?.refresh();
      }
    } finally {
      setRefreshing(false);
    }
  }, [tab, onRefresh]);

  const connect = async (provider: 'gmail' | 'outlook') => {
    if (!workspaceId) return;
    setConnecting(true);
    try {
      const r = await openEmailInboxOAuth(provider, workspaceId);
      if (r.result === 'error') Alert.alert('Could not connect', r.reason.replace(/_/g, ' '));
      if (r.result === 'success') await reloadAfterOAuth();
      else await load();
    } catch (e) {
      Alert.alert('Could not connect', emailApiError(e, 'Try again'));
    } finally {
      setConnecting(false);
    }
  };

  const startCompose = async () => {
    if (!workspaceId || composing) return;
    setComposing(true);
    try {
      const res = await composeMailboxEmail({ workspace_id: workspaceId });
      const threadId = res.thread?.id;
      if (!threadId) throw new Error('No thread');
      setFilter('drafts');
      router.push({
        pathname: '/email-sync/thread/[id]',
        params: {
          id: String(threadId),
          workspaceId: String(workspaceId),
          filter: 'drafts',
          compose: '1',
          newMessage: '1',
        },
      } as any);
    } catch (e) {
      Alert.alert('Email', emailApiError(e, 'Could not start a new email'));
    } finally {
      setComposing(false);
    }
  };

  const exitSelect = () => {
    setSelectMode(false);
    setSelected([]);
  };

  const toggleSelect = (id: number) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        safe: { flex: 1, backgroundColor: colors.headerBackground },
        header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingBottom: 4, backgroundColor: colors.headerBackground },
        iconBtn: { padding: 8, marginTop: 4 },
        pills: {
          flexDirection: 'row',
          alignItems: 'center',
          marginHorizontal: 12,
          marginBottom: 8,
        },
        pillGroup: {
          flex: 1,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
          borderRadius: 10,
          padding: 2,
          gap: 2,
          marginRight: 8,
        },
        pill: {
          paddingVertical: 7,
          paddingHorizontal: 8,
          borderRadius: 8,
          alignItems: 'center',
        },
        pillOn: { backgroundColor: colors.surface },
        pillTxt: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
        pillTxtOn: { color: colors.text },
        moreBtn: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: 7,
          paddingHorizontal: 10,
          borderRadius: 8,
          gap: 2,
        },
        moreBtnOn: {
          backgroundColor: colors.isDark ? '#F3F4F6' : '#111827',
        },
        moreTxt: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
        moreTxtOn: { color: colors.isDark ? '#111827' : '#fff' },
        selectBar: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
          paddingVertical: 8,
          gap: 12,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        row: {
          flexDirection: 'row',
          alignItems: 'flex-start',
          paddingHorizontal: 16,
          paddingVertical: 12,
          backgroundColor: colors.background,
          borderLeftWidth: 3,
        },
        check: {
          width: 22,
          height: 22,
          borderRadius: 4,
          borderWidth: 2,
          borderColor: '#007AFF',
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 1,
          marginRight: 10,
        },
        body: { flex: 1, minWidth: 0 },
        top: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 2 },
        subject: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
        when: { fontSize: 11, color: colors.textSecondary, marginLeft: 8 },
        swipe: { justifyContent: 'center', width: 88, alignItems: 'center' },
        emptyWrap: { paddingHorizontal: 28, paddingTop: 48, alignItems: 'center' },
        emptyTitle: { fontSize: 22, fontWeight: '700', color: colors.text, textAlign: 'center' },
        emptySub: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', marginTop: 8, lineHeight: 22 },
        provider: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          width: '100%',
          marginTop: 12,
          backgroundColor: colors.surface,
          borderRadius: 14,
          padding: 16,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        },
        providerTxt: { fontSize: 16, fontWeight: '600', color: colors.text },
      }),
    [colors]
  );

  const openThread = (t: EmailThread) => {
    if (selectMode) {
      toggleSelect(t.id);
      return;
    }
    if (!isOpenableMailboxThread(t)) {
      setThreads((prev) => prev.filter((x) => x.id !== t.id));
      return;
    }
    const isNew =
      t.draft_preview?.reply_mode === 'new' || !!t.provider_thread_id?.startsWith('compose-');
    router.push({
      pathname: '/email-sync/thread/[id]',
      params: {
        id: String(t.id),
        workspaceId: String(workspaceId || ''),
        filter,
        compose: isNew ? '1' : '',
        newMessage: isNew ? '1' : '',
      },
    } as any);
  };

  const discardDraftRow = async (item: EmailThread) => {
    const draftId = item.draft_preview?.id;
    if (!draftId) {
      Alert.alert('Drafts', 'Could not delete this draft.');
      return;
    }
    try {
      await deleteMailboxDraft(draftId);
      setThreads((prev) => prev.filter((t) => t.id !== item.id));
      await load();
    } catch (e) {
      Alert.alert('Drafts', emailApiError(e, 'Could not delete draft'));
    }
  };

  const renderItem = ({ item }: { item: EmailThread }) => {
    const on = selected.includes(item.id);
    const isDrafts = filter === 'drafts';
    return (
      <Swipeable
        ref={(ref) => {
          if (ref) swipeRefs.current.set(item.id, ref);
          else swipeRefs.current.delete(item.id);
        }}
        enabled={!selectMode}
        overshootRight={false}
        overshootLeft={false}
        renderRightActions={() => (
          <TouchableOpacity
            style={[
              styles.swipe,
              {
                backgroundColor: isDrafts
                  ? '#EF4444'
                  : filter === 'dismissed'
                    ? '#007AFF'
                    : '#8E8E93',
              },
            ]}
            onPress={async () => {
              swipeRefs.current.get(item.id)?.close();
              try {
                if (isDrafts) await discardDraftRow(item);
                else if (filter === 'dismissed') await undismissMailboxThread(item.id);
                else await dismissMailboxThread(item.id);
                if (!isDrafts) await load();
              } catch (e) {
                Alert.alert('Inbox', emailApiError(e, 'Action failed'));
              }
            }}
          >
            <Ionicons
              name={isDrafts ? 'trash' : filter === 'dismissed' ? 'arrow-undo' : 'close-circle'}
              size={22}
              color="#fff"
            />
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12, marginTop: 4 }}>
              {isDrafts ? 'Delete' : filter === 'dismissed' ? 'Restore' : 'Dismiss'}
            </Text>
          </TouchableOpacity>
        )}
        renderLeftActions={
          filter === 'dismissed' || isDrafts
            ? undefined
            : () => (
                <TouchableOpacity
                  style={[styles.swipe, { backgroundColor: filter === 'awaiting' ? '#3B82F6' : '#F59E0B' }]}
                  onPress={async () => {
                    swipeRefs.current.get(item.id)?.close();
                    if (filter === 'awaiting') {
                      try {
                        await stopMailboxThreadAwaiting(item.id);
                        await load();
                      } catch (e) {
                        Alert.alert('Awaiting', emailApiError(e, 'Could not stop awaiting'));
                      }
                      return;
                    }
                    confirmCloseMailboxThread(item.id, load);
                  }}
                >
                  <Ionicons name={filter === 'awaiting' ? 'pause-circle' : 'archive'} size={22} color="#fff" />
                  <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12, marginTop: 4 }}>
                    {filter === 'awaiting' ? 'Stop' : 'Close'}
                  </Text>
                </TouchableOpacity>
              )
        }
      >
        <TouchableOpacity
          style={[
            styles.row,
            { borderLeftColor: threadStatusDotColor(item) },
            on && { backgroundColor: colors.isDark ? '#1e3a5f33' : '#E8F1FF' },
          ]}
          onPress={() => openThread(item)}
          onLongPress={() => {
            if (filter === 'dismissed' || isDrafts) return;
            setSelectMode(true);
            setSelected([item.id]);
          }}
          activeOpacity={0.7}
        >
          {selectMode ? (
            <View style={[styles.check, on && { backgroundColor: '#007AFF' }]}>
              {on ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
            </View>
          ) : null}
          {!selectMode ? (
            <UserAvatar
              person={personFromEmailHeader((item.participants || []).filter(Boolean)[0] || '')}
              size={36}
              style={{ marginRight: 10 }}
            />
          ) : null}
          <View style={styles.body}>
            <View style={styles.top}>
              <Text style={styles.subject} numberOfLines={1}>
                {item.draft_preview?.reply_mode === 'new' || item.provider_thread_id?.startsWith('compose-')
                  ? item.subject || 'New message'
                  : item.subject || '(no subject)'}
              </Text>
              <Text style={styles.when}>
                {formatEmailWhen(
                  filter === 'dismissed'
                    ? item.dismissed_at || item.last_message_at
                    : filter === 'sent' || filter === 'awaiting'
                      ? item.last_outbound_at || item.last_message_at
                      : item.last_message_at,
                )}
              </Text>
            </View>
            {filter === 'drafts' && (item.draft_preview?.to?.length || item.draft_preview?.reply_mode === 'new') ? (
              <Text style={{ fontSize: 12, color: colors.textSecondary }} numberOfLines={1}>
                {item.draft_preview?.reply_mode === 'new' ? 'New message' : 'Reply draft'}
                {item.draft_preview?.to?.length ? ` · ${item.draft_preview.to.join(', ')}` : ''}
              </Text>
            ) : null}
            {filter === 'awaiting' ? (
              <Text style={{ fontSize: 12, color: colors.textSecondary }} numberOfLines={1}>
                {(item.participants || []).filter(Boolean).slice(0, 2).join(', ') || 'Recipient'}
                {item.last_outbound_at ? ` · Sent ${formatEmailWhen(item.last_outbound_at)}` : ''}
                {item.last_outbound_at ? ` · ${formatWaitingAge(item.last_outbound_at)}` : ''}
              </Text>
            ) : null}
            <AttachmentNamesRow attachments={item.attachments} names={item.attachment_names} />
          </View>
        </TouchableOpacity>
      </Swipeable>
    );
  };

  const emptyInbox = hasMailbox === false;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        {selectMode ? (
          <FeedbackTouchable onPress={exitSelect} accessibilityLabel="Cancel" style={styles.iconBtn}>
            <AppHeaderIcon name="close" color={colors.text} />
          </FeedbackTouchable>
        ) : (
          <AppBackButton />
        )}
        <AppHeaderTitle>{selectMode ? `${selected.length} selected` : 'Email Sync'}</AppHeaderTitle>
        {selectMode && filter !== 'dismissed' ? (
          <FeedbackTouchable
            style={styles.iconBtn}
            onPress={async () => {
              if (!selected.length) return;
              try {
                await dismissMailboxThreads(selected);
                exitSelect();
                await load();
              } catch (e) {
                Alert.alert('Dismiss', emailApiError(e, 'Could not dismiss'));
              }
            }}
          >
            <AppHeaderIcon name="close-circle-outline" color={colors.text} />
          </FeedbackTouchable>
        ) : selectMode ? (
          <View style={{ width: 44 }} />
        ) : (
          <View style={appHeaderActionsStyle}>
            <FeedbackTouchable
              style={styles.iconBtn}
              onPress={() => void onHeaderRefresh()}
              disabled={refreshing || (tab === 'replies' && syncing)}
              accessibilityLabel="Refresh"
              accessibilityRole="button"
            >
              <AppHeaderIcon
                name="refresh"
                color={refreshing || (tab === 'replies' && syncing) ? colors.textSecondary : colors.text}
              />
            </FeedbackTouchable>
            {tab === 'replies' && hasMailbox ? (
              <FeedbackTouchable
                style={styles.iconBtn}
                onPress={() => void startCompose()}
                disabled={!canSend || composing}
                accessibilityLabel="Compose"
              >
                <AppHeaderIcon name="create-outline" color={canSend ? colors.text : colors.textSecondary} />
              </FeedbackTouchable>
            ) : null}
          </View>
        )}
      </View>
      {!selectMode ? <EmailSyncTopTabs active={tab} pendingCount={pending} onChange={selectTab} /> : null}

      {workspaceId && (visited.setup || tab === 'setup') ? (
        <View style={{ flex: 1, display: tab === 'setup' ? 'flex' : 'none', backgroundColor: colors.background }}>
          <EmailSetupPane workspaceId={workspaceId} onPending={setPending} refreshRef={setupRefreshRef} />
        </View>
      ) : null}

      {workspaceId && (visited.imports || tab === 'imports') ? (
        <View style={{ flex: 1, display: tab === 'imports' ? 'flex' : 'none', backgroundColor: colors.background }}>
          <EmailImportsPane workspaceId={workspaceId} onPending={setPending} refreshRef={importsRefreshRef} />
        </View>
      ) : null}

      <View style={{ flex: 1, display: tab === 'replies' ? 'flex' : 'none', backgroundColor: colors.background }}>
      {undo && tab === 'replies' ? (
        <View style={{ marginHorizontal: 16, marginBottom: 8, padding: 10, borderRadius: 10, backgroundColor: colors.isDark ? '#3b2f1a' : '#FEF3C7', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ color: colors.isDark ? '#FDE68A' : '#92400E', fontSize: 13, flex: 1 }}>
            Sending in {formatRemainingCountdown(undoLeft, undo.maxSecs)}
          </Text>
          <TouchableOpacity
            onPress={async () => {
              try {
                await undoMailboxSend(undo.pendingId);
                emailSyncClearUndo();
                await load();
              } catch {
                emailSyncClearUndo();
                Alert.alert('Undo', 'Too late — already sending or sent.');
              }
            }}
          >
            <Text style={{ color: '#007AFF', fontWeight: '700' }}>Undo</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {hasMailbox ? (
        <>
          <View style={styles.pills}>
            <View style={styles.pillGroup}>
              {PRIMARY_FILTERS.map((f) => {
                const on = filter === f.id;
                const label =
                  f.id === 'pending' && pending > 0
                    ? `${f.label} ${pending}`
                    : f.id === 'awaiting' && awaitingCount > 0
                      ? `${f.label} ${awaitingCount}`
                      : f.label;
                return (
                  <TouchableOpacity
                    key={f.id}
                    style={[styles.pill, on && styles.pillOn]}
                    onPress={() => {
                      exitSelect();
                      setMoreOpen(false);
                      setFilter(f.id);
                    }}
                  >
                    <Text style={[styles.pillTxt, on && styles.pillTxtOn]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity
              style={[styles.moreBtn, MORE_FILTERS.some((f) => f.id === filter) && styles.moreBtnOn]}
              onPress={() => setMoreOpen(true)}
              accessibilityLabel="More lists"
            >
              <Text style={[styles.moreTxt, MORE_FILTERS.some((f) => f.id === filter) && styles.moreTxtOn]}>
                {MORE_FILTERS.find((f) => f.id === filter)?.label || 'More'}
              </Text>
              <Ionicons
                name="chevron-down"
                size={14}
                color={MORE_FILTERS.some((f) => f.id === filter) ? (colors.isDark ? '#111827' : '#fff') : colors.textSecondary}
              />
            </TouchableOpacity>
          </View>
          {syncing ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 8, gap: 6 }}>
              <ActivityIndicator size="small" color="#007AFF" />
              <Text style={{ color: '#007AFF', fontSize: 13 }}>Syncing mailbox…</Text>
            </View>
          ) : null}
        </>
      ) : null}

      {selectMode && filter !== 'dismissed' ? (
        <View style={styles.selectBar}>
          {filter !== 'awaiting' ? (
            <TouchableOpacity
              onPress={async () => {
                if (!selected.length) return;
                try {
                  await Promise.all(selected.map((id) => markMailboxThreadAwaiting(id)));
                  exitSelect();
                  await load();
                } catch (e) {
                  Alert.alert('Awaiting', emailApiError(e, 'Could not mark awaiting reply'));
                }
              }}
            >
              <Text style={{ color: '#007AFF', fontWeight: '700' }}>Awaiting reply</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={{ marginLeft: 'auto' }}
            onPress={async () => {
              if (!selected.length) return;
              await dismissMailboxThreads(selected);
              exitSelect();
              await load();
            }}
          >
            <Text style={{ color: '#007AFF', fontWeight: '700' }}>Dismiss</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {loading && hasMailbox === null ? (
        <ActivityIndicator style={{ marginTop: 40 }} color="#007AFF" />
      ) : emptyInbox ? (
        <View style={[styles.emptyWrap, { paddingBottom: listBottomPad }]}>
          <Ionicons name="mail-open-outline" size={48} color={colors.textSecondary} />
          <Text style={[styles.emptyTitle, { marginTop: 16 }]}>Reply from your phone</Text>
          <Text style={styles.emptySub}>
            Connect Gmail or Outlook. We’ll surface mail that needs a reply — swipe to finish it.
          </Text>
          <TouchableOpacity style={styles.provider} onPress={() => connect('gmail')} disabled={connecting}>
            <GoogleLogo size={22} />
            <Text style={styles.providerTxt}>{connecting ? 'Connecting…' : 'Continue with Google'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.provider} onPress={() => connect('outlook')} disabled={connecting}>
            <MicrosoftLogo size={22} />
            <Text style={styles.providerTxt}>Continue with Microsoft</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => selectTab('setup')} style={{ marginTop: 20 }}>
            <Text style={{ color: '#007AFF', fontWeight: '600' }}>Use a forwarding alias instead</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={threads}
          keyExtractor={(t) => String(t.id)}
          contentContainerStyle={{ paddingBottom: listBottomPad, flexGrow: 1 }}
          renderItem={renderItem}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ItemSeparatorComponent={() => (
            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 78 }} />
          )}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyTitle}>
                {filter === 'pending'
                  ? 'You’re caught up'
                  : filter === 'awaiting'
                    ? 'Nothing waiting on a reply'
                    : filter === 'dismissed'
                    ? 'Nothing dismissed'
                    : filter === 'drafts'
                      ? 'No unsent drafts'
                      : filter === 'closed'
                        ? 'No closed threads'
                      : filter === 'sent'
                        ? 'No sent mail yet'
                        : 'Nothing to review'}
              </Text>
              <Text style={styles.emptySub}>
                {filter === 'pending'
                  ? 'Pull down to sync. Swipe left to dismiss, right to close. Long-press to multi-select.'
                  : filter === 'awaiting'
                    ? 'Check Await reply when you send, or GrabDocs will flag asks automatically.'
                  : filter === 'drafts'
                    ? 'Compose a new email, or drafts from Clients and AI replies appear here until you send or discard them.'
                    : filter === 'sent'
                      ? 'Emails you send from GrabDocs appear here.'
                      : 'Pull down to sync.'}
              </Text>
              {filter === 'drafts' ? (
                <TouchableOpacity
                  onPress={() => void startCompose()}
                  disabled={!canSend || composing}
                  style={{ marginTop: 16, backgroundColor: '#2563EB', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 }}
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>{composing ? 'Opening…' : 'Compose'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          }
        />
      )}
      </View>
      <ActionMenuModal
        visible={moreOpen}
        title="More"
        items={moreItems}
        onClose={() => setMoreOpen(false)}
      />
    </SafeAreaView>
  );
}
