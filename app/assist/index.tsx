import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon, { appHeaderActionsStyle, appHeaderButtonStyle } from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import AskHistoryPanel from '../../components/assist/AskHistoryPanel';
import AssistSourceSheet, {
  type AssistSourceContent,
} from '../../components/assist/AssistSourceSheet';
import GeneralFileViewerModal from '../../components/GeneralFileViewerModal';
import MinimizableBottomSheet from '../../components/MinimizableBottomSheet';
import {
  Card,
  DetailRow,
  EmptyState,
  fieldStyle,
  kitStyles,
  ListRow,
  Notice,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  Sheet,
  SheetAction,
  SwitchRow,
  TextAction,
  useScreenPalette,
} from '../../components/ui/screenKit';
import { API_BASE_URL } from '../../constants/Config';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';
import PlanUpgradeNotice from '../../components/PlanUpgradeNotice';
import { usePlanFeature } from '../../hooks/usePlanFeature';
import { createTaskHref } from '../../utils/createTaskHref';
import { persistentBottomNavContentPad } from '../../utils/persistentBottomNavInset';
import {
  addBriefItemToCalendar,
  archiveCursorStalled,
  archiveCursorsActive,
  generateTodayBrief,
  getBriefItemSource,
  getTodayBrief,
  patchBriefItem,
  summarizeArchiveSync,
  type AssistBriefItem,
} from '../../services/assistApi';
import { isNetworkError } from '../../utils/networkErrors';
import { trackRecentApp } from '../../utils/recentApps';
import { maskPhonesInText } from '../../utils/phoneUtils';

function briefText(item: AssistBriefItem, text?: string | null) {
  return (item.source_refs || []).some((r) => r?.kind === 'call') ? maskPhonesInText(text) : text;
}

function itemHasOpenableSource(item: AssistBriefItem): boolean {
  return (item.source_refs || []).some((r) =>
    ['email', 'call', 'file'].includes(String(r?.kind || '')),
  );
}

function briefGenerateErrorMessage(error: any): string {
  if (isNetworkError(error)) {
    return 'No connection. Connect to the internet and try again.';
  }
  const reason = error?.response?.data?.reason || error?.response?.data?.error;
  if (reason === 'paused_credits') return 'Not enough platform credits to build today’s brief.';
  if (reason === 'llm_unavailable' || reason === 'llm_failed') {
    return 'Could not build the brief right now. Try again in a moment.';
  }
  if (reason === 'setup_incomplete') return 'Finish Assist setup before generating a brief.';
  return error?.response?.data?.message || 'Could not generate today’s brief.';
}

const LIST_PREVIEW = 5;

/** iOS can't open a sheet while another one is still closing. */
const SHEET_SWAP_MS = 350;

const TYPE_LABELS: Record<string, string> = {
  todo: 'To do',
  appointment: 'Appointment',
  commitment_by_me: 'You promised',
  commitment_to_me: 'Promised to you',
  bill_payment: 'Bill',
  call_followup: 'Call follow-up',
};

type SectionKey = 'new_today' | 'still_open' | 'done' | 'dismissed';

function typeLabel(raw: string): string {
  const key = raw || 'todo';
  const text = key.replace(/_/g, ' ');
  return TYPE_LABELS[key] || text.charAt(0).toUpperCase() + text.slice(1);
}

function formatDue(due?: string | null): string | null {
  if (!due) return null;
  try {
    const d = new Date(due);
    if (Number.isNaN(d.getTime())) return String(due).slice(0, 10);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return String(due).slice(0, 10);
  }
}

function suggestedCalendarStart(dueAt?: string | null): Date {
  if (dueAt) {
    const d = new Date(dueAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(0);
  d.setHours(d.getHours() + 1);
  return d;
}

function formatWhenLabel(date: Date): string {
  return date.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function dueInputValue(due?: string | null): string {
  if (!due) return '';
  try {
    const d = new Date(due);
    if (Number.isNaN(d.getTime())) return String(due).slice(0, 10);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  } catch {
    return String(due).slice(0, 10);
  }
}

const ASSIST_TITLE_MAX_LENGTH = 300;

function isValidAssistDueDate(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function AssistShortcutRows({
  first,
  showPhoneCalls,
  showOfficeAssistant,
  showPeople = true,
  palette,
  onPhoneCalls,
  onOfficeAssistant,
  onPeople,
}: {
  first?: boolean;
  showPhoneCalls: boolean;
  showOfficeAssistant: boolean;
  showPeople?: boolean;
  palette: ReturnType<typeof useScreenPalette>;
  onPhoneCalls: () => void;
  onOfficeAssistant: () => void;
  onPeople: () => void;
}) {
  return (
    <>
      {showPhoneCalls ? (
        <ListRow
          first={first}
          icon="call-outline"
          title="Phone calls"
          onPress={onPhoneCalls}
          palette={palette}
        />
      ) : null}
      {showOfficeAssistant ? (
        <ListRow
          first={Boolean(first) && !showPhoneCalls}
          icon="business-outline"
          title="Office Assistant"
          detail="Calls, SMS, and email"
          onPress={onOfficeAssistant}
          palette={palette}
        />
      ) : null}
      {showPeople ? (
      <ListRow
        first={Boolean(first) && !showPhoneCalls && !showOfficeAssistant}
        icon="people-outline"
        title="People"
        onPress={onPeople}
        palette={palette}
      />
      ) : null}
    </>
  );
}

export default function AssistTodayScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ owner_user_id?: string; ask?: string }>();
  const ownerId = params.owner_user_id ? Number(params.owner_user_id) : undefined;
  const palette = useScreenPalette();
  const { isHomeAppVisible } = useVisibleApps();
  const briefFeature = usePlanFeature('feature_daily_brief');
  const recordingFeature = usePlanFeature('feature_call_recording');
  const briefAllowed = Boolean(ownerId) || briefFeature;
  const recordingAllowed = Boolean(ownerId) || recordingFeature;
  const assistFeature = usePlanFeature('feature_assist');
  const assistAllowed = Boolean(ownerId) || assistFeature;
  const insets = useSafeAreaInsets();
  const listBottomPad = persistentBottomNavContentPad(insets.bottom);
  const [askOpen, setAskOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [menuItem, setMenuItem] = useState<AssistBriefItem | null>(null);
  const [mailboxIssue, setMailboxIssue] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [syncActive, setSyncActive] = useState(false);
  const [syncStalled, setSyncStalled] = useState(false);
  const [setupCompleted, setSetupCompleted] = useState(true);
  const [canGenerateBrief, setCanGenerateBrief] = useState(false);
  const [canRegenerateBrief, setCanRegenerateBrief] = useState(false);
  const [needsBriefRefresh, setNeedsBriefRefresh] = useState(false);
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [counts, setCounts] = useState({ new_today: 0, still_open: 0, done: 0 });
  const [newToday, setNewToday] = useState<AssistBriefItem[]>([]);
  const [stillOpen, setStillOpen] = useState<AssistBriefItem[]>([]);
  const [done, setDone] = useState<AssistBriefItem[]>([]);
  const [dismissed, setDismissed] = useState<AssistBriefItem[]>([]);
  const [doneOpen, setDoneOpen] = useState(false);
  const [dismissedOpen, setDismissedOpen] = useState(false);
  const [callsEnabled, setCallsEnabled] = useState(false);
  const [officeEnabled, setOfficeEnabled] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [sectionPanel, setSectionPanel] = useState<{
    key: SectionKey;
    title: string;
    items: AssistBriefItem[];
  } | null>(null);
  const [sourcePanel, setSourcePanel] = useState<AssistSourceContent | null>(null);
  const [fileViewer, setFileViewer] = useState<{
    visible: boolean;
    fileId: number;
    title: string;
    pdfUri: string | null;
    expandNonce: number;
  }>({ visible: false, fileId: 0, title: 'Document', pdfUri: null, expandNonce: 0 });
  const [editing, setEditing] = useState<AssistBriefItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDetail, setEditDetail] = useState('');
  const [editDue, setEditDue] = useState('');
  const [editDueOpen, setEditDueOpen] = useState(false);
  const [calendarItem, setCalendarItem] = useState<AssistBriefItem | null>(null);
  const [calStart, setCalStart] = useState(() => suggestedCalendarStart());
  const [calEnd, setCalEnd] = useState(() => {
    const s = suggestedCalendarStart();
    return new Date(s.getTime() + 60 * 60 * 1000);
  });
  const [calAllDay, setCalAllDay] = useState(false);
  const [calSaving, setCalSaving] = useState(false);
  const [showIosCalStart, setShowIosCalStart] = useState(false);
  const [showIosCalEnd, setShowIosCalEnd] = useState(false);
  const [calDueHint, setCalDueHint] = useState(false);

  useEffect(() => {
    void trackRecentApp('assist');
  }, []);

  useEffect(() => {
    if (params.ask === '1' || params.ask === 'true') {
      if (!assistAllowed) {
        router.replace('/assist/office' as any);
        return;
      }
      setAskOpen(true);
      router.setParams({ ask: undefined } as any);
    }
  }, [params.ask, assistAllowed, router]);

  const applyBriefShell = useCallback((brief: any) => {
    const cursors = brief?.cursors || [];
    const bad = cursors.find((c: any) =>
      ['paused_disconnected', 'error_auth'].includes(c.status),
    );
    setMailboxIssue(
      bad?.status === 'error_auth'
        ? 'Mailbox needs reconnect before Assist can keep syncing.'
        : bad
          ? 'Mailbox is disconnected. Assist archive is kept. Reconnect on the Email Replies mailbox page.'
          : null,
    );
    setSyncStatus(summarizeArchiveSync(cursors));
    setSyncActive(archiveCursorsActive(cursors));
    setSyncStalled((cursors || []).some((c: any) => archiveCursorStalled(c)));
    setSetupCompleted(Boolean(brief?.setup_completed));
    setCallsEnabled(Boolean(brief?.calls_enabled));
    setOfficeEnabled(Boolean(brief?.office_enabled) && !ownerId);
    setCanGenerateBrief(Boolean(brief?.can_generate) && !brief?.brief);
    setCanRegenerateBrief(Boolean(brief?.can_regenerate) && Boolean(brief?.brief));
    setNeedsBriefRefresh(Boolean(brief?.needs_refresh));
  }, [ownerId]);

  const loadBrief = useCallback(async () => {
    const brief = await getTodayBrief(ownerId);
    applyBriefShell(brief);
    // Only clear when the API explicitly says setup is incomplete (avoid zeroing Done on partial/odd payloads).
    if (brief && brief.setup_completed === false) {
      setNewToday([]);
      setStillOpen([]);
      setDone([]);
      setDismissed([]);
      setCounts({ new_today: 0, still_open: 0, done: 0 });
      return brief;
    }
    setCounts(brief?.counts || { new_today: 0, still_open: 0, done: 0 });
    setNewToday(brief?.items?.new_today || []);
    setStillOpen(brief?.items?.still_open || []);
    setDone(brief?.items?.done || []);
    setDismissed(brief?.items?.dismissed || []);
    return brief;
  }, [applyBriefShell, ownerId]);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      await loadBrief();
      setLoaded(true);
    } catch {
      setLoadFailed(true);
    }
  }, [loadBrief]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const runGenerateBrief = async () => {
    if (generatingBrief || ownerId) return;
    setGeneratingBrief(true);
    try {
      const res = await generateTodayBrief();
      if (res?.ok === false) {
        Alert.alert('Daily Brief', briefGenerateErrorMessage({ response: { data: res } }));
        return;
      }
      await loadBrief();
      Alert.alert('Daily Brief', 'Brief updated.');
    } catch (e: any) {
      Alert.alert('Daily Brief', briefGenerateErrorMessage(e));
    } finally {
      setGeneratingBrief(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  React.useEffect(() => {
    if (!loaded || ownerId || assistAllowed || !officeEnabled) return;
    router.replace('/assist/office' as any);
  }, [loaded, ownerId, assistAllowed, officeEnabled, router]);

  useEffect(() => {
    if (!setupCompleted || !syncActive || ownerId) return undefined;
    const timer = setInterval(() => {
      void loadBrief().catch(() => undefined);
    }, 8000);
    return () => clearInterval(timer);
  }, [setupCompleted, syncActive, ownerId, loadBrief]);

  const allItems = useMemo(
    () => [...newToday, ...stillOpen, ...done, ...dismissed],
    [newToday, stillOpen, done, dismissed],
  );

  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    for (const it of allItems) {
      if (it.item_type) set.add(it.item_type);
    }
    return Array.from(set).sort();
  }, [allItems]);

  const filterItems = useCallback(
    (items: AssistBriefItem[]) =>
      typeFilter === 'all' ? items : items.filter((i) => i.item_type === typeFilter),
    [typeFilter],
  );

  const filteredNew = useMemo(() => filterItems(newToday), [filterItems, newToday]);
  const filteredOpen = useMemo(() => filterItems(stillOpen), [filterItems, stillOpen]);
  const filteredDone = useMemo(() => filterItems(done), [filterItems, done]);
  const filteredDismissed = useMemo(() => filterItems(dismissed), [filterItems, dismissed]);

  const removeFromSectionPanel = (id: number) => {
    setSectionPanel((prev) =>
      prev ? { ...prev, items: prev.items.filter((i) => i.id !== id) } : null,
    );
  };

  const reopenItem = async (item: AssistBriefItem) => {
    try {
      await patchBriefItem(item.id, { status: 'open' }, ownerId);
      setSectionPanel((prev) =>
        prev ? { ...prev, items: prev.items.filter((i) => i.id !== item.id) } : null,
      );
      await loadBrief();
    } catch {
      Alert.alert('Daily Brief', 'Could not reopen that item.');
    }
  };

  const markDone = async (item: AssistBriefItem) => {
    try {
      await patchBriefItem(item.id, { status: 'done' }, ownerId);
      removeFromSectionPanel(item.id);
      await loadBrief();
    } catch (e: any) {
      Alert.alert(
        'Assist',
        isNetworkError(e)
          ? 'No connection. Connect to the internet and try again.'
          : 'Could not check off this item.',
      );
    }
  };

  const dismiss = async (item: AssistBriefItem) => {
    try {
      await patchBriefItem(item.id, { status: 'dismissed' }, ownerId);
      removeFromSectionPanel(item.id);
      await loadBrief();
    } catch {
      Alert.alert('Assist', 'Could not dismiss this item.');
    }
  };

  const openSource = async (item: AssistBriefItem) => {
    try {
      const res = await getBriefItemSource(item.id, ownerId);
      const sources = res?.sources || [];
      const call = sources.find((s: any) => s.kind === 'call');
      if (call?.id) {
        router.push(
          (ownerId
            ? { pathname: `/assist/calls/${call.id}`, params: { owner_user_id: String(ownerId) } }
            : `/assist/calls/${call.id}`) as any,
        );
        return;
      }
      // Prefer the email body in-app over opening an attachment download in Chrome.
      const email = sources.find((s: any) => s.kind === 'email');
      if (email) {
        setSourcePanel({ type: 'email', email });
        return;
      }
      const file = sources.find((s: any) => s.kind === 'file' && (s.file_url || s.id));
      if (file?.file_url || file?.id) {
        const path = String(file.file_url || '');
        const pdfUri = path
          ? path.startsWith('http')
            ? path
            : `${String(API_BASE_URL || '').replace(/\/$/, '')}${path}`
          : null;
        setFileViewer((prev) => ({
          visible: true,
          fileId: Number(file.id) || 0,
          title: file.filename || item.title || 'Document',
          pdfUri,
          expandNonce: prev.expandNonce + 1,
        }));
        return;
      }
      setSourcePanel({
        type: 'message',
        title: item.title || 'Source',
        body: 'No email or call is linked to this item.',
      });
    } catch (e: any) {
      setSourcePanel({
        type: 'message',
        title: 'Source',
        body: isNetworkError(e)
          ? 'No connection. Connect to the internet and try again.'
          : 'Could not load the source for this item.',
      });
    }
  };

  const openCalendarSheet = (item: AssistBriefItem) => {
    const start = suggestedCalendarStart(item.due_at);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    setCalStart(start);
    setCalEnd(end);
    setCalAllDay(false);
    setCalDueHint(Boolean(item.due_at));
    setShowIosCalStart(false);
    setShowIosCalEnd(false);
    setCalendarItem(item);
  };

  const openEdit = (item: AssistBriefItem) => {
    setEditing(item);
    setEditTitle(item.title);
    setEditDetail(item.detail || '');
    setEditDue(dueInputValue(item.due_at));
    setEditDueOpen(false);
  };

  const editDueDate = () => (editDue ? new Date(`${editDue}T12:00:00`) : new Date());

  const openEditDuePicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: editDueDate(),
        mode: 'date',
        onChange: (event, date) => {
          if (event?.type === 'set' && date) setEditDue(dueInputValue(date.toISOString()));
        },
      });
      return;
    }
    if (!editDue) setEditDue(dueInputValue(new Date().toISOString()));
    setEditDueOpen(true);
  };

  const openCalPicker = (which: 'start' | 'end') => {
    const current = which === 'start' ? calStart : calEnd;
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current,
        mode: 'date',
        onChange: (event, date) => {
          if (event?.type !== 'set' || !date) return;
          DateTimePickerAndroid.open({
            value: date,
            mode: 'time',
            is24Hour: false,
            onChange: (timeEvent, time) => {
              const merged = new Date(date);
              if (timeEvent?.type === 'set' && time) {
                merged.setHours(time.getHours(), time.getMinutes(), 0, 0);
              }
              if (which === 'start') {
                setCalStart(merged);
                setCalEnd((prev) => (prev <= merged ? new Date(merged.getTime() + 60 * 60 * 1000) : prev));
              } else {
                setCalEnd(merged);
              }
            },
          });
        },
      });
      return;
    }
    setShowIosCalStart(which === 'start');
    setShowIosCalEnd(which === 'end');
  };

  const confirmCalendar = async () => {
    if (!calendarItem || calSaving) return;
    if (!calAllDay && calEnd <= calStart) {
      Alert.alert('Calendar', 'End must be after start.');
      return;
    }
    setCalSaving(true);
    try {
      const end = calAllDay ? calStart : calEnd;
      const res = await addBriefItemToCalendar(calendarItem.id, ownerId, {
        start_time: calStart.toISOString(),
        end_time: end.toISOString(),
        all_day: calAllDay,
      });
      setCalendarItem(null);
      Alert.alert(
        'Calendar',
        res?.deduped
          ? res?.message || 'This item is already on your calendar for that date and time.'
          : 'Added to your calendar.',
      );
      await loadBrief();
    } catch (e: any) {
      const code = e?.response?.data?.error;
      const message = e?.response?.data?.message || 'Could not add this item.';
      if (code === 'calendar_connect_required' || code === 'calendar_unavailable') {
        Alert.alert('Calendar', message, [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open calendar', onPress: () => router.push('/calendar' as any) },
        ]);
        return;
      }
      Alert.alert('Calendar', message);
    } finally {
      setCalSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const title = editTitle.trim();
    if (!title) {
      Alert.alert('Edit item', 'Title is required.');
      return;
    }
    if (title.length > ASSIST_TITLE_MAX_LENGTH) {
      Alert.alert('Edit item', `Title can be at most ${ASSIST_TITLE_MAX_LENGTH} characters.`);
      return;
    }
    const due = editDue.trim();
    if (due && !isValidAssistDueDate(due)) {
      Alert.alert('Edit item', 'Enter a valid date.');
      return;
    }
    try {
      await patchBriefItem(
        editing.id,
        {
          title,
          detail: editDetail,
          due_at: due ? due : null,
        },
        ownerId,
      );
      setEditing(null);
      await loadBrief();
    } catch (e: any) {
      const code = e?.response?.data?.error;
      const msg =
        e?.response?.data?.message ||
        (code === 'title_required' ? 'Title is required.' : null) ||
        (code === 'title_too_long' ? 'Title can be at most 300 characters.' : null) ||
        (code === 'invalid_due_at' ? 'Enter a valid date.' : null) ||
        'Could not save the edit.';
      Alert.alert(code === 'invalid_due_at' ? 'Edit item' : 'Assist', msg);
    }
  };

  const listOpen = Boolean(sectionPanel);

  const fromMenu = (action: () => void) => {
    setMenuItem(null);
    if (listOpen) {
      action();
      return;
    }
    setTimeout(action, SHEET_SWAP_MS);
  };

  const openMenu = (item: AssistBriefItem) => {
    setMenuItem(item);
  };

  const openItemSource = (item: AssistBriefItem) => {
    if (!sectionPanel) {
      void openSource(item);
      return;
    }
    setSectionPanel(null);
    setTimeout(() => void openSource(item), SHEET_SWAP_MS);
  };

  const renderItem = (item: AssistBriefItem) => {
    const due = formatDue(item.due_at);
    const open = item.status === 'open';
    return (
      <Card key={item.id} palette={palette}>
        <View style={styles.item}>
          <Text style={[styles.itemMeta, { color: palette.muted }]}>
            {[typeLabel(item.item_type), due ? `Due ${due}` : null].filter(Boolean).join(' · ')}
          </Text>
          <Text style={[styles.itemTitle, { color: palette.text }]}>{briefText(item, item.title)}</Text>
          {item.detail ? <Text style={[styles.itemDetail, { color: palette.muted }]}>{briefText(item, item.detail)}</Text> : null}
          <View style={styles.itemActions}>
            {open ? <TextAction label="Mark done" onPress={() => void markDone(item)} palette={palette} /> : null}
            {item.status === 'done' || item.status === 'dismissed' ? (
              <TextAction label="Reopen" onPress={() => void reopenItem(item)} palette={palette} />
            ) : null}
            {itemHasOpenableSource(item) ? (
              <TextAction label="View source" onPress={() => openItemSource(item)} palette={palette} />
            ) : null}
            {open ? (
              <TouchableOpacity
                onPress={() => openMenu(item)}
                hitSlop={12}
                style={styles.itemMenu}
                accessibilityRole="button"
                accessibilityLabel={`More actions for ${briefText(item, item.title)}`}
              >
                <Ionicons name="ellipsis-horizontal" size={20} color={palette.muted} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </Card>
    );
  };

  const renderSection = (
    key: SectionKey,
    title: string,
    items: AssistBriefItem[],
    empty: string,
    collapsible = false,
  ) => {
    const open = key === 'dismissed' ? dismissedOpen : doneOpen;
    const setOpen = key === 'dismissed' ? setDismissedOpen : setDoneOpen;
    return (
      <View style={kitStyles.section}>
        <SectionHeader label={title} count={items.length} palette={palette}>
          {collapsible && items.length > 0 ? (
            <TextAction label={open ? 'Hide' : 'Show'} onPress={() => setOpen((v) => !v)} palette={palette} />
          ) : null}
        </SectionHeader>
        {items.length === 0 ? (
          <Text style={[kitStyles.note, { color: palette.muted }]}>{empty}</Text>
        ) : collapsible && !open ? null : (
          <View style={styles.items}>
            {items.slice(0, LIST_PREVIEW).map(renderItem)}
            {items.length > LIST_PREVIEW ? (
              <SecondaryButton label={`View all ${items.length}`} onPress={() => setSectionPanel({ key, title, items })} palette={palette} />
            ) : null}
          </View>
        )}
      </View>
    );
  };

  const renderToday = () => (
    <>
      {loadFailed ? (
        <Notice text="Couldn't refresh Assist." actionLabel="Try again" onAction={() => void refresh()} palette={palette} />
      ) : null}
      {mailboxIssue ? (
        <Notice
          text={mailboxIssue}
          actionLabel={ownerId ? undefined : 'Open mailbox'}
          onAction={ownerId ? undefined : () => router.push('/email-sync/mailbox' as any)}
          palette={palette}
        />
      ) : null}
      {syncStatus && (syncStalled || syncActive) ? (
        <Notice
          tone={syncStalled ? 'warning' : 'info'}
          text={syncStalled ? 'Mail import is stuck' : 'Importing your mail'}
          detail={syncStatus}
          palette={palette}
        />
      ) : null}

      {!briefAllowed ? (
        <>
          <View style={kitStyles.section}>
            <PlanUpgradeNotice feature="feature_daily_brief" />
          </View>
          <View style={kitStyles.section}>
            <Card palette={palette}>
              <AssistShortcutRows
                first
                showPhoneCalls={callsEnabled && recordingAllowed}
                showOfficeAssistant={officeEnabled && !ownerId}
                showPeople={assistAllowed}
                palette={palette}
                onPhoneCalls={() => router.push(
                  (ownerId
                    ? { pathname: '/assist/calls', params: { owner_user_id: String(ownerId) } }
                    : '/assist/calls') as any,
                )}
                onOfficeAssistant={() => router.push('/assist/office' as any)}
                onPeople={() => router.push('/assist/people' as any)}
              />
            </Card>
          </View>
        </>
      ) : (
        <>
      <View style={kitStyles.section}>
        <Card palette={palette}>
          <View style={styles.stats}>
            {([
              ['New today', counts.new_today],
              ['Still open', counts.still_open],
              ['Done', counts.done],
            ] as const).map(([label, n]) => (
              <View key={label} accessible accessibilityLabel={`${label}, ${n}`} style={styles.stat}>
                <Text style={[styles.statNum, { color: palette.text }]}>{n}</Text>
                <Text style={[styles.statLabel, { color: palette.muted }]}>{label}</Text>
              </View>
            ))}
          </View>
          <AssistShortcutRows
            showPhoneCalls={callsEnabled && recordingAllowed}
            showOfficeAssistant={officeEnabled && !ownerId}
            showPeople={assistAllowed}
            palette={palette}
            onPhoneCalls={() => router.push(
              (ownerId
                ? { pathname: '/assist/calls', params: { owner_user_id: String(ownerId) } }
                : '/assist/calls') as any,
            )}
            onOfficeAssistant={() => router.push('/assist/office' as any)}
            onPeople={() => router.push('/assist/people' as any)}
          />
        </Card>
      </View>

      {canGenerateBrief || canRegenerateBrief ? (
        <View style={[kitStyles.section, styles.brief]}>
          <Text style={[kitStyles.note, { color: palette.muted }]}>
            {canGenerateBrief
              ? "Today's brief isn't ready yet. It arrives on schedule, or you can create it now."
              : needsBriefRefresh
                ? 'Your mailbox changed since this brief was made. Update it to bring in new follow-ups.'
                : "Update today's brief with your latest mail, calls and calendar."}
          </Text>
          {canGenerateBrief ? (
            <PrimaryButton label="Create today's brief" busy={generatingBrief} onPress={() => void runGenerateBrief()} palette={palette} />
          ) : (
            <SecondaryButton label="Update brief" busy={generatingBrief} onPress={() => void runGenerateBrief()} palette={palette} />
          )}
        </View>
      ) : null}

      {availableTypes.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filters} contentContainerStyle={styles.filterRow}>
          {['all', ...availableTypes].map((type) => {
            const active = typeFilter === type;
            return (
              <TouchableOpacity
                key={type}
                onPress={() => setTypeFilter(type)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[
                  styles.filter,
                  { borderColor: active ? palette.accent : palette.border, backgroundColor: active ? palette.tint : palette.card },
                ]}
              >
                <Text style={[styles.filterText, { color: active ? palette.accent : palette.text }]}>
                  {type === 'all' ? 'All' : typeLabel(type)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      ) : null}

      {renderSection('new_today', 'New today', filteredNew, 'Nothing new yet.')}
      {renderSection('still_open', 'Still open', filteredOpen, "You're all caught up.")}
      {renderSection('done', 'Done', filteredDone, 'Nothing marked done yet.', true)}
      {renderSection('dismissed', 'Dismissed', filteredDismissed, 'Nothing dismissed.', true)}
        </>
      )}
    </>
  );

  const renderBody = () => {
    if (!loaded) {
      return loadFailed ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="Assist didn't load"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => void load()}
          palette={palette}
        />
      ) : <ActivityIndicator style={kitStyles.loading} color={palette.accent} />;
    }
    if (!setupCompleted && assistAllowed) {
      return (
        <>
          <EmptyState
            icon="sparkles-outline"
            title="Finish setting up Assist"
            body="Connect your mailbox, choose how far back to look, and turn on the daily brief."
            actionLabel="Continue setup"
            onAction={() => router.push('/assist/setup' as any)}
            palette={palette}
          />
          <View style={kitStyles.section}>
            <Card palette={palette}>
              <AssistShortcutRows
                first
                showPhoneCalls={callsEnabled && recordingAllowed}
                showOfficeAssistant={officeEnabled && !ownerId}
                showPeople={assistAllowed}
                palette={palette}
                onPhoneCalls={() => router.push(
                  (ownerId
                    ? { pathname: '/assist/calls', params: { owner_user_id: String(ownerId) } }
                    : '/assist/calls') as any,
                )}
                onOfficeAssistant={() => router.push('/assist/office' as any)}
                onPeople={() => router.push('/assist/people' as any)}
              />
            </Card>
          </View>
        </>
      );
    }
    return renderToday();
  };

  return (
    <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top', 'left', 'right']}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>Assist</AppHeaderTitle>
        <View style={appHeaderActionsStyle}>
          {assistAllowed ? (
          <TouchableOpacity style={appHeaderButtonStyle} onPress={() => setAskOpen(true)} accessibilityLabel="Ask" accessibilityRole="button">
            <AppHeaderIcon name="chatbubbles-outline" color={palette.accent} />
          </TouchableOpacity>
          ) : null}
          {ownerId ? null : (
            <TouchableOpacity
              style={appHeaderButtonStyle}
              onPress={() => router.push('/assist/settings' as any)}
              accessibilityLabel="Settings"
              accessibilityRole="button"
            >
              <AppHeaderIcon name="settings-outline" color={palette.accent} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView
        style={kitStyles.flex}
        contentContainerStyle={[kitStyles.content, { paddingBottom: listBottomPad }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} colors={[palette.fill]} />}
      >
        {renderBody()}
      </ScrollView>

      {listOpen ? null : (
        <Sheet visible={menuItem !== null} title={menuItem?.title || ''} onClose={() => setMenuItem(null)} palette={palette}>
          {menuItem ? (
            <>
              <SheetAction icon="calendar-outline" label="Add to calendar" onPress={() => fromMenu(() => openCalendarSheet(menuItem))} palette={palette} />
              {isHomeAppVisible('tasks') ? (
                <SheetAction
                  icon="checkbox-outline"
                  label="Create a task"
                  onPress={() => fromMenu(() => router.push(createTaskHref({
                    title: menuItem.title,
                    description: menuItem.detail || undefined,
                    due_at: menuItem.due_at,
                    source_type: ownerId ? undefined : 'assist_brief_item',
                    source_id: ownerId ? undefined : menuItem.id,
                  }) as any))}
                  palette={palette}
                />
              ) : null}
              <SheetAction icon="create-outline" label="Edit" onPress={() => fromMenu(() => openEdit(menuItem))} palette={palette} />
              <SheetAction icon="close-circle-outline" label="Dismiss" onPress={() => fromMenu(() => void dismiss(menuItem))} palette={palette} />
            </>
          ) : null}
        </Sheet>
      )}

      <MinimizableBottomSheet
        visible={listOpen}
        onClose={() => {
          setSectionPanel(null);
          setMenuItem(null);
          setEditing(null);
          setCalendarItem(null);
        }}
        title={sectionPanel?.title || ''}
        subtitle={sectionPanel ? `${sectionPanel.items.length} ${sectionPanel.items.length === 1 ? 'item' : 'items'}` : undefined}
        heightRatio={0.9}
        minimizable={false}
        overlay={
          listOpen ? (
            <>
              <Sheet
                visible={menuItem !== null}
                title={menuItem?.title || ''}
                onClose={() => setMenuItem(null)}
                palette={palette}
                presentation="overlay"
              >
                {menuItem ? (
                  <>
                    <SheetAction icon="calendar-outline" label="Add to calendar" onPress={() => fromMenu(() => openCalendarSheet(menuItem))} palette={palette} />
                    {isHomeAppVisible('tasks') ? (
                      <SheetAction
                        icon="checkbox-outline"
                        label="Create a task"
                        onPress={() => fromMenu(() => router.push(createTaskHref({
                          title: menuItem.title,
                          description: menuItem.detail || undefined,
                          due_at: menuItem.due_at,
                          source_type: ownerId ? undefined : 'assist_brief_item',
                          source_id: ownerId ? undefined : menuItem.id,
                        }) as any))}
                        palette={palette}
                      />
                    ) : null}
                    <SheetAction icon="create-outline" label="Edit" onPress={() => fromMenu(() => openEdit(menuItem))} palette={palette} />
                    <SheetAction icon="close-circle-outline" label="Dismiss" onPress={() => fromMenu(() => void dismiss(menuItem))} palette={palette} />
                  </>
                ) : null}
              </Sheet>
              <Sheet
                visible={editing !== null}
                title="Edit item"
                onClose={() => setEditing(null)}
                footer={<PrimaryButton label="Save" disabled={!editTitle.trim()} onPress={() => void saveEdit()} palette={palette} />}
                palette={palette}
                presentation="overlay"
              >
                <Text style={[styles.sheetText, { color: palette.muted }]}>This changes the item in Assist only. The original email stays the same.</Text>
                <TextInput
                  value={editTitle}
                  onChangeText={(value) => setEditTitle(value.slice(0, ASSIST_TITLE_MAX_LENGTH))}
                  maxLength={ASSIST_TITLE_MAX_LENGTH}
                  placeholder="Title"
                  placeholderTextColor={palette.muted}
                  accessibilityLabel="Title"
                  style={fieldStyle(palette)}
                />
                <TextInput
                  value={editDetail}
                  onChangeText={setEditDetail}
                  placeholder="Notes"
                  placeholderTextColor={palette.muted}
                  accessibilityLabel="Notes"
                  multiline
                  style={[fieldStyle(palette), styles.notes]}
                />
                <View style={styles.sheetRow}>
                  <SheetAction
                    icon="calendar-outline"
                    label={editDue ? formatDue(`${editDue}T12:00:00`) || editDue : 'No due date'}
                    onPress={openEditDuePicker}
                    palette={palette}
                  />
                  {editDue ? <TextAction label="Clear" onPress={() => { setEditDue(''); setEditDueOpen(false); }} palette={palette} /> : null}
                </View>
                {editDueOpen && Platform.OS === 'ios' ? (
                  <DateTimePicker
                    value={editDueDate()}
                    mode="date"
                    display="inline"
                    themeVariant={palette.isDark ? 'dark' : 'light'}
                    accentColor={palette.accent}
                    onChange={(_event, date) => { if (date) setEditDue(dueInputValue(date.toISOString())); }}
                  />
                ) : null}
              </Sheet>
              <Sheet
                visible={calendarItem !== null}
                title="Add to calendar"
                onClose={() => { if (!calSaving) setCalendarItem(null); }}
                footer={<PrimaryButton label="Add event" busy={calSaving} onPress={() => void confirmCalendar()} palette={palette} />}
                palette={palette}
                presentation="overlay"
              >
                <Text style={[styles.sheetText, { color: palette.muted }]}>
                  {[calendarItem?.title, calDueHint ? 'The time is suggested from the due date.' : null].filter(Boolean).join('\n')}
                </Text>
                <Card palette={palette}>
                  <SwitchRow first title="All day" value={calAllDay} onChange={setCalAllDay} palette={palette} />
                  <DetailRow icon="time-outline" label="Starts" value={formatWhenLabel(calStart)} editable onPress={() => openCalPicker('start')} palette={palette} />
                  {!calAllDay ? (
                    <DetailRow icon="time-outline" label="Ends" value={formatWhenLabel(calEnd)} editable onPress={() => openCalPicker('end')} palette={palette} />
                  ) : null}
                </Card>
                {Platform.OS === 'ios' && (showIosCalStart || (showIosCalEnd && !calAllDay)) ? (
                  <DateTimePicker
                    key={showIosCalStart ? 'start' : 'end'}
                    value={showIosCalStart ? calStart : calEnd}
                    mode="datetime"
                    display="spinner"
                    themeVariant={palette.isDark ? 'dark' : 'light'}
                    onChange={(_event, date) => {
                      if (!date) return;
                      if (!showIosCalStart) {
                        setCalEnd(date);
                        return;
                      }
                      setCalStart(date);
                      setCalEnd((prev) => (prev <= date ? new Date(date.getTime() + 60 * 60 * 1000) : prev));
                    }}
                  />
                ) : null}
              </Sheet>
            </>
          ) : null
        }
      >
        <ScrollView contentContainerStyle={styles.panel}>
          {sectionPanel?.items.length
            ? sectionPanel.items.map(renderItem)
            : <Text style={[kitStyles.note, { color: palette.muted }]}>No items left in this list.</Text>}
        </ScrollView>
      </MinimizableBottomSheet>

      {listOpen ? null : (
        <>
          <Sheet
            visible={editing !== null}
            title="Edit item"
            onClose={() => setEditing(null)}
            footer={<PrimaryButton label="Save" disabled={!editTitle.trim()} onPress={() => void saveEdit()} palette={palette} />}
            palette={palette}
          >
            <Text style={[styles.sheetText, { color: palette.muted }]}>This changes the item in Assist only. The original email stays the same.</Text>
            <TextInput
              value={editTitle}
              onChangeText={(value) => setEditTitle(value.slice(0, ASSIST_TITLE_MAX_LENGTH))}
              maxLength={ASSIST_TITLE_MAX_LENGTH}
              placeholder="Title"
              placeholderTextColor={palette.muted}
              accessibilityLabel="Title"
              style={fieldStyle(palette)}
            />
            <TextInput
              value={editDetail}
              onChangeText={setEditDetail}
              placeholder="Notes"
              placeholderTextColor={palette.muted}
              accessibilityLabel="Notes"
              multiline
              style={[fieldStyle(palette), styles.notes]}
            />
            <View style={styles.sheetRow}>
              <SheetAction
                icon="calendar-outline"
                label={editDue ? formatDue(`${editDue}T12:00:00`) || editDue : 'No due date'}
                onPress={openEditDuePicker}
                palette={palette}
              />
              {editDue ? <TextAction label="Clear" onPress={() => { setEditDue(''); setEditDueOpen(false); }} palette={palette} /> : null}
            </View>
            {editDueOpen && Platform.OS === 'ios' ? (
              <DateTimePicker
                value={editDueDate()}
                mode="date"
                display="inline"
                themeVariant={palette.isDark ? 'dark' : 'light'}
                accentColor={palette.accent}
                onChange={(_event, date) => { if (date) setEditDue(dueInputValue(date.toISOString())); }}
              />
            ) : null}
          </Sheet>

          <Sheet
            visible={calendarItem !== null}
            title="Add to calendar"
            onClose={() => { if (!calSaving) setCalendarItem(null); }}
            footer={<PrimaryButton label="Add event" busy={calSaving} onPress={() => void confirmCalendar()} palette={palette} />}
            palette={palette}
          >
            <Text style={[styles.sheetText, { color: palette.muted }]}>
              {[calendarItem?.title, calDueHint ? 'The time is suggested from the due date.' : null].filter(Boolean).join('\n')}
            </Text>
            <Card palette={palette}>
              <SwitchRow first title="All day" value={calAllDay} onChange={setCalAllDay} palette={palette} />
              <DetailRow icon="time-outline" label="Starts" value={formatWhenLabel(calStart)} editable onPress={() => openCalPicker('start')} palette={palette} />
              {!calAllDay ? (
                <DetailRow icon="time-outline" label="Ends" value={formatWhenLabel(calEnd)} editable onPress={() => openCalPicker('end')} palette={palette} />
              ) : null}
            </Card>
            {Platform.OS === 'ios' && (showIosCalStart || (showIosCalEnd && !calAllDay)) ? (
              <DateTimePicker
                key={showIosCalStart ? 'start' : 'end'}
                value={showIosCalStart ? calStart : calEnd}
                mode="datetime"
                display="spinner"
                themeVariant={palette.isDark ? 'dark' : 'light'}
                onChange={(_event, date) => {
                  if (!date) return;
                  if (!showIosCalStart) {
                    setCalEnd(date);
                    return;
                  }
                  setCalStart(date);
                  setCalEnd((prev) => (prev <= date ? new Date(date.getTime() + 60 * 60 * 1000) : prev));
                }}
              />
            ) : null}
          </Sheet>
        </>
      )}

      <AssistSourceSheet visible={Boolean(sourcePanel)} content={sourcePanel} onClose={() => setSourcePanel(null)} />

      <GeneralFileViewerModal
        visible={fileViewer.visible}
        expandNonce={fileViewer.expandNonce}
        fileId={fileViewer.fileId}
        title={fileViewer.title}
        pdfUri={fileViewer.pdfUri}
        onClose={() => setFileViewer((s) => ({ ...s, visible: false }))}
      />

      <AskHistoryPanel visible={askOpen} onClose={() => setAskOpen(false)} ownerUserId={ownerId} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', paddingVertical: 14 },
  stat: { flex: 1, alignItems: 'center' },
  statNum: { fontSize: 22, fontWeight: '700' },
  statLabel: { fontSize: 13, marginTop: 2 },
  brief: { gap: 12 },
  filters: { flexGrow: 0, marginBottom: 16 },
  filterRow: { gap: 8 },
  filter: { minHeight: 36, justifyContent: 'center', borderWidth: 1, borderRadius: 10, paddingHorizontal: 14 },
  filterText: { fontSize: 14, fontWeight: '500' },
  items: { gap: 8 },
  item: { padding: 14 },
  itemMeta: { fontSize: 13, marginBottom: 2 },
  itemTitle: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  itemDetail: { fontSize: 14, lineHeight: 20, marginTop: 4 },
  itemActions: { flexDirection: 'row', alignItems: 'center', gap: 20, marginTop: 12 },
  itemMenu: { marginLeft: 'auto' },
  panel: { gap: 8, paddingHorizontal: 16, paddingBottom: 28 },
  sheetText: { fontSize: 14, lineHeight: 20, marginBottom: 12 },
  notes: { minHeight: 96, marginTop: 8, textAlignVertical: 'top' },
  sheetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 4 },
});
