import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useNetworkState } from 'expo-network';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Dimensions,
    Keyboard,
    KeyboardAvoidingView,
    Modal,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FeedbackTouchable } from '../../components/FeedbackTouchable';
import LinkifiedText from '../../components/LinkifiedText';
import MinimizableBottomSheet from '../../components/MinimizableBottomSheet';
import ClientsButton from '../../components/clients/ClientsButton';
import CreateTaskLink from '../../components/tasks/CreateTaskLink';
import { calendarIsCompanyAdmin, useCalendarProfile } from '../../hooks/useCalendarProfile';
import { resendCooldownKey, useResendCooldown, formatRemainingCountdown } from '../../hooks/useResendCooldown';
import { useThemeColors } from '../../hooks/useThemeColors';
import { openMapsForLocationLabel } from '../../utils/openMapsQuery';
import { stripAssistBriefMarkers } from '../../utils/linkifyPlainText';
import {
    calendarConnections,
    calendarDeleteEvent,
    calendarEventCanRemoveFromCalendar,
    calendarEventIsOrganizer,
    calendarEventMeeting,
    calendarGetEvent,
    calendarIdentityEmails,
    calendarRemoveFromCalendar,
    calendarResendInvite,
    calendarRsvp,
    calendarSyncGoogleWithStaleConnectionRecovery,
    noteCreate,
    noteDelete,
    notesForCalendarEvent,
    noteUpdate,
    type CalendarEvent,
} from '../../services/calendarApi';
import {
    getCalendarEventDetailOffline,
    getCalendarIdentityEmails,
    invalidateCalendarListCache,
    isCalendarFetchOfflineError,
    removeCalendarEventDetailOffline,
    saveCalendarEventDetailOffline,
    saveCalendarIdentityEmails,
} from '../../utils/calendarCache';
import { isDeviceOfflineForCalendar } from '../../utils/calendarOffline';
import { navigateJoinMeeting } from '../../utils/calendarReachJoin';
import { calendarDisplayLocation, formatEventWhen, formatUtcIsoForDevice } from '../../utils/calendarTime';
import { bookingRequestReschedule } from '../../services/bookingApi';
import { composeMailboxEmail, emailApiError, emailSyncWorkspaceId } from '../../services/emailSyncApi';
import RescheduleReminderField from '../../components/scheduling/RescheduleReminderField';

import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon, { appHeaderButtonStyle } from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import { truncateAppHeaderTitle } from '../../utils/chatTitleDisplay';
import {
    anchoredPopoverCardStyle,
    anchoredPopoverOverlayStyle,
    floatingDialogSurfaceStyle,
} from '../../utils/dialogSurfaceStyles';

type CalendarParticipantRow = {
  id?: number;
  email?: string;
  name?: string;
  status?: string;
  is_organizer?: boolean;
  participant_type?: string;
  type?: string;
  response_comment?: string | null;
  responded_at?: string | null;
  user_info?: {
    username?: string;
    email?: string;
    first_name?: string;
    last_name?: string;
  };
};

function participantIsHost(
  participant: { is_organizer?: boolean; email?: string },
  organizerEmail?: string | null,
): boolean {
  if (participant.is_organizer) return true;
  const email = (participant.email || '').trim().toLowerCase();
  const organizer = (organizerEmail || '').trim().toLowerCase();
  return !!email && email === organizer;
}

function participantAccountName(participant: CalendarParticipantRow): string | null {
  const info = participant.user_info;
  if (!info) return null;
  const full = [info.first_name, info.last_name].filter(Boolean).join(' ').trim();
  return full || (info.username || '').trim() || null;
}

function participantAttendanceLabel(participant: CalendarParticipantRow): string | null {
  const raw = String(participant.participant_type || participant.type || '').trim().toLowerCase();
  if (!raw || raw === 'required') return null;
  if (raw === 'optional') return 'Optional';
  return raw;
}

function CalendarResendInviteButton({
  eventId,
  participantId,
  deviceOffline,
}: {
  eventId: number;
  participantId: number;
  deviceOffline: boolean;
}) {
  const { remainingSec, isCoolingDown, markSent } = useResendCooldown(
    resendCooldownKey('calendar', eventId, participantId),
  );

  return (
    <FeedbackTouchable
      spinnerColor="#007AFF"
      disabled={isCoolingDown}
      style={isCoolingDown ? { opacity: 0.55 } : undefined}
      onPress={async () => {
        if (deviceOffline) {
          Alert.alert('Offline', 'Resend requires a connection.');
          return;
        }
        if (isCoolingDown) {
          Alert.alert('Please wait', `You can resend in ${formatRemainingCountdown(remainingSec)}`);
          return;
        }
        try {
          await calendarResendInvite(eventId, participantId);
          markSent();
          Alert.alert('Sent', 'Invitation resent');
        } catch (e: any) {
          const status = e?.response?.status;
          Alert.alert(
            'Error',
            e?.response?.data?.error ||
              (status === 403 ? 'Only the organizer can resend invitations' : 'Resend failed')
          );
        }
      }}
    >
      <Text style={{ color: '#007AFF' }}>
        {isCoolingDown ? `Resend in ${formatRemainingCountdown(remainingSec)}` : 'Resend'}
      </Text>
    </FeedbackTouchable>
  );
}

function rsvpStatusBadge(status?: string | null): {
  label: string;
  backgroundColor: string;
  color: string;
} | null {
  const s = String(status ?? '').toLowerCase().trim();
  if (!s) return null;
  switch (s) {
    case 'accepted':
      return { label: 'accepted', backgroundColor: '#DCFCE7', color: '#166534' };
    case 'declined':
      return { label: 'declined', backgroundColor: '#FEE2E2', color: '#991B1B' };
    case 'tentative':
      return { label: 'tentative', backgroundColor: '#FEF3C7', color: '#92400E' };
    case 'needs-action':
      return { label: 'needs action', backgroundColor: '#F3F4F6', color: '#4B5563' };
    default:
      return { label: s, backgroundColor: '#F3F4F6', color: '#4B5563' };
  }
}

export default function CalendarEventDetailScreen() {
  const { id: idParam, occurrence_start: occurrenceStartParam } = useLocalSearchParams<{
    id?: string;
    occurrence_start?: string;
  }>();
  const eventId = Number(idParam);
  const occurrenceStart =
    typeof occurrenceStartParam === 'string' && occurrenceStartParam.trim()
      ? occurrenceStartParam.trim()
      : Array.isArray(occurrenceStartParam) && typeof occurrenceStartParam[0] === 'string'
        ? occurrenceStartParam[0].trim()
        : '';
  const router = useRouter();
  const colors = useThemeColors();
  const { profile, refresh: refreshProfile } = useCalendarProfile();

  const networkState = useNetworkState();
  const deviceOffline = useMemo(
    () => isDeviceOfflineForCalendar(networkState),
    [networkState?.isConnected, networkState?.type, networkState?.isInternetReachable]
  );

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [event, setEvent] = useState<CalendarEvent | null>(null);
  const [identityEmails, setIdentityEmails] = useState<string[]>([]);
  const [meetingInfo, setMeetingInfo] = useState<any | null>(null);
  const [notes, setNotes] = useState<any[]>([]);
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesLoading, setNotesLoading] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteBody, setNewNoteBody] = useState('');
  const [editingNote, setEditingNote] = useState<any | null>(null);
  const [rsvpComment, setRsvpComment] = useState('');
  const [actionBusy, setActionBusy] = useState<'cancel' | 'remove' | 'request' | null>(null);
  const [requestRescheduleOpen, setRequestRescheduleOpen] = useState(false);
  const [requestRescheduleBookingId, setRequestRescheduleBookingId] = useState<number | null>(null);
  const [requestRescheduleReason, setRequestRescheduleReason] = useState('');
  const [requestRescheduleRemind, setRequestRescheduleRemind] = useState(false);
  const [requestRescheduleReminderAt, setRequestRescheduleReminderAt] = useState<Date | null>(null);
  const [noteBusy, setNoteBusy] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<number | null>(null);
  const [participantMenu, setParticipantMenu] = useState<CalendarParticipantRow | null>(null);
  const [participantMenuAnchor, setParticipantMenuAnchor] = useState<{ top: number; right: number } | null>(null);
  const [participantInfo, setParticipantInfo] = useState<CalendarParticipantRow | null>(null);
  const participantKebabRefs = useRef<Record<string, View | null>>({});
  const [kbInset, setKbInset] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const notesScrollRef = useRef<ScrollView>(null);
  /** Set before cancel/remove so in-flight focus reloads do not alert "Event not found". */
  const leavingDetailRef = useRef(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKbInset(Math.max(0, Math.round(e.endCoordinates.height)));
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKbInset(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (kbInset <= 0) return;
    const timer = setTimeout(() => {
      if (notesOpen) {
        notesScrollRef.current?.scrollToEnd({ animated: true });
      } else {
        scrollRef.current?.scrollToEnd({ animated: true });
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [kbInset, notesOpen]);

  const loadEvent = useCallback(async () => {
    if (!Number.isFinite(eventId) || leavingDetailRef.current) return;

    if (deviceOffline) {
      const cached = await getCalendarEventDetailOffline(eventId);
      if (cached) {
        setEvent(cached as CalendarEvent);
        setMeetingInfo(null);
      } else {
        setEvent(null);
      }
      return;
    }

    try {
      const ev = await calendarGetEvent(eventId);
      if (leavingDetailRef.current) return;
      setEvent(ev);
      await saveCalendarEventDetailOffline(ev as Record<string, unknown>);
      try {
        const m = await calendarEventMeeting(eventId);
        if (leavingDetailRef.current) return;
        if (m?.has_meeting && m.meeting) setMeetingInfo(m.meeting);
        else setMeetingInfo(null);
      } catch {
        setMeetingInfo(null);
      }
    } catch (e: any) {
      if (leavingDetailRef.current) return;
      // Soft-deleted after cancel/remove — leave quietly; do not flash "Event not found".
      if (e?.response?.status === 404) {
        setEvent(null);
        setMeetingInfo(null);
        await removeCalendarEventDetailOffline(eventId);
        router.replace('/calendar' as any);
        return;
      }
      const cached = await getCalendarEventDetailOffline(eventId);
      if (cached) {
        setEvent(cached as CalendarEvent);
        setMeetingInfo(null);
        if (!isCalendarFetchOfflineError(e)) {
          Alert.alert('Error', e?.response?.data?.error || e?.message || 'Failed to load event');
        }
      } else {
        Alert.alert('Error', e?.response?.data?.error || e?.message || 'Failed to load event');
      }
    }
  }, [eventId, deviceOffline, router]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadEvent();
    } finally {
      setRefreshing(false);
    }
  }, [loadEvent]);

  /** First paint for this event id shows spinner; later focuses (e.g. back from Edit) refresh silently. */
  const initialDetailLoadRef = useRef(false);

  useEffect(() => {
    initialDetailLoadRef.current = false;
    leavingDetailRef.current = false;
  }, [eventId]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        if (!Number.isFinite(eventId) || leavingDetailRef.current) {
          setLoading(false);
          return;
        }
        const blocking = !initialDetailLoadRef.current;
        if (blocking) setLoading(true);
        const cachedIds = await getCalendarIdentityEmails();
        if (!cancelled && !leavingDetailRef.current && cachedIds.length) setIdentityEmails(cachedIds);
        await loadEvent();
        initialDetailLoadRef.current = true;
        if (!cancelled && !leavingDetailRef.current) setLoading(false);
        if (deviceOffline || leavingDetailRef.current) return;
        try {
          const conns = await calendarConnections();
          const emails = calendarIdentityEmails(profile, conns);
          if (!cancelled && !leavingDetailRef.current) setIdentityEmails(emails);
          await saveCalendarIdentityEmails(emails);
        } catch {
          /* keep cached identities */
        }
        try {
          await calendarSyncGoogleWithStaleConnectionRecovery({ silent: true });
          if (!cancelled && !leavingDetailRef.current) await loadEvent();
        } catch {
          /* sync is best-effort; GET already computed permissions */
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [eventId, loadEvent, deviceOffline, profile])
  );

  useEffect(() => {
    refreshProfile();
  }, [refreshProfile]);

  const loadNotes = useCallback(async () => {
    if (!Number.isFinite(eventId)) return;
    if (deviceOffline) {
      setNotes([]);
      return;
    }
    setNotesLoading(true);
    try {
      const list = await notesForCalendarEvent(eventId);
      setNotes(list);
    } catch {
      Alert.alert('Error', 'Failed to load notes');
    } finally {
      setNotesLoading(false);
    }
  }, [eventId, deviceOffline]);

  useEffect(() => {
    if (!event || !Number.isFinite(eventId)) return;
    if (deviceOffline) {
      setNotes([]);
      return;
    }
    notesForCalendarEvent(eventId).then(setNotes).catch(() => setNotes([]));
  }, [event, eventId, deviceOffline]);

  useEffect(() => {
    if (notesOpen && Number.isFinite(eventId)) loadNotes();
  }, [notesOpen, eventId, loadNotes]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        safe: { flex: 1, backgroundColor: colors.background },
        header: { flexDirection: 'row', alignItems: 'center', padding: 12 , backgroundColor: colors.headerBackground },
        h1: {
          fontSize: 20,
          fontWeight: '700',
          color: colors.text,
          flex: 1,
          flexShrink: 1,
          minWidth: 0,
        },
        body: { padding: 16, paddingBottom: 48 },
        meta: { color: colors.textSecondary, fontSize: 14, marginBottom: 8 },
        pill: {
          alignSelf: 'flex-start',
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: 8,
          backgroundColor: colors.surface,
          marginBottom: 12,
        },
        statusPill: {
          alignSelf: 'flex-start',
          paddingHorizontal: 12,
          paddingVertical: 4,
          borderRadius: 999,
        },
        statusPillText: {
          fontSize: 13,
          fontWeight: '600',
          textTransform: 'lowercase',
        },
        btn: {
          backgroundColor: '#007AFF',
          padding: 14,
          borderRadius: 10,
          marginBottom: 10,
          alignItems: 'center',
        },
        btnRowHalf: { flex: 1, marginBottom: 0 },
        btnRowFull: { flex: 1, marginBottom: 0 },
        btnSecondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
        btnDanger: { backgroundColor: '#ef4444' },
        btnText: { color: '#fff', fontWeight: '600' },
        btnTextDark: { color: colors.text, fontWeight: '600' },
        rowBtn: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
        smallBtn: { flex: 1, padding: 10, borderRadius: 8, backgroundColor: colors.surface, alignItems: 'center' },
        label: { fontWeight: '600', color: colors.text, marginTop: 12 },
        kebabBtn: { padding: 6, marginLeft: 4 },
        menuItem: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 14,
          paddingVertical: 12,
        },
        menuText: { fontSize: 16, color: colors.text },
        infoLabel: { fontSize: 12, color: colors.textSecondary, marginTop: 12 },
        infoValue: { fontSize: 16, color: colors.text, marginTop: 2 },
        input: {
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          padding: 10,
          marginTop: 6,
          color: colors.text,
          backgroundColor: colors.surface,
        },
      }),
    [colors]
  );

  const userNumericId = profile?.id ?? null;
  const isPersonalAccount = useMemo(() => (profile?.company_id ?? 0) === 0, [profile?.company_id]);
  const isOrganizer = calendarEventIsOrganizer(event, profile, identityEmails);
  const isAdmin = calendarIsCompanyAdmin(profile);
  /** Organizer authority, or company-admin for company events (matches web). */
  const canManageEvent = !!(
    event &&
    (isOrganizer || (event.event_type === 'company' && isAdmin))
  );
  const canRemoveFromCalendar = calendarEventCanRemoveFromCalendar(event, profile, {
    canManageEvent,
  });
  const myRsvpBadge = useMemo(() => {
    const email = (profile?.email || '').trim().toLowerCase();
    if (!email || !Array.isArray(event?.participants)) return null;
    const me = event.participants.find((p) => (p.email || '').trim().toLowerCase() === email);
    return rsvpStatusBadge(me?.status);
  }, [event?.participants, profile?.email]);

  const leaveEventAndGoToList = useCallback(async () => {
    leavingDetailRef.current = true;
    await removeCalendarEventDetailOffline(eventId);
    await invalidateCalendarListCache();
    router.replace('/calendar' as any);
  }, [eventId, router]);

  const handleEdit = useCallback(() => {
    if (deviceOffline) {
      Alert.alert('Offline', 'Editing requires a connection.');
      return;
    }
    router.push(`/calendar/edit/${eventId}` as any);
  }, [deviceOffline, eventId, router]);

  const performRemoveFromCalendar = useCallback(async () => {
    setActionBusy('remove');
    leavingDetailRef.current = true;
    try {
      await calendarRemoveFromCalendar(eventId);
      await leaveEventAndGoToList();
    } catch (e: any) {
      leavingDetailRef.current = false;
      Alert.alert('Error', e?.response?.data?.error || 'Could not remove event from your calendar');
    } finally {
      setActionBusy(null);
    }
  }, [eventId, leaveEventAndGoToList]);

  const handleRemoveFromCalendar = useCallback(() => {
    if (deviceOffline) {
      Alert.alert('Offline', 'Removing from calendar requires a connection.');
      return;
    }
    Alert.alert(
      'Remove from my calendar',
      'This removes the event from your calendar only. Other participants will not be notified.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            void performRemoveFromCalendar();
          },
        },
      ]
    );
  }, [deviceOffline, performRemoveFromCalendar]);

  const closeParticipantMenu = useCallback(() => {
    setParticipantMenu(null);
    setParticipantMenuAnchor(null);
  }, []);

  const openParticipantMenu = useCallback((rowKey: string, participant: CalendarParticipantRow) => {
    const place = (x: number, y: number, w: number, h: number) => {
      const { width: screenWidth, height: screenHeight } = Dimensions.get('window');
      const email = (participant.email || '').trim();
      const menuH = (email ? 3 : 1) * 48;
      const below = y + h + 6;
      const top = below + menuH > screenHeight - 16 ? Math.max(8, y - menuH - 6) : below;
      setParticipantMenuAnchor({ top, right: Math.max(8, screenWidth - x - w) });
      setParticipantMenu(participant);
    };
    const node = participantKebabRefs.current[rowKey];
    if (node) {
      node.measureInWindow(place);
      return;
    }
    const { width } = Dimensions.get('window');
    place(width - 48, 160, 32, 32);
  }, []);

  const sendingEmailRef = useRef(false);
  const sendParticipantEmail = useCallback(async (email: string) => {
    if (sendingEmailRef.current) return;
    sendingEmailRef.current = true;
    closeParticipantMenu();
    const subject = (event?.title || '').trim();
    try {
      const workspaceId = await emailSyncWorkspaceId();
      const res = await composeMailboxEmail({
        workspace_id: workspaceId,
        to: email,
        subject: subject || undefined,
      });
      const threadId = res.thread?.id;
      if (!threadId) throw new Error('No thread');
      router.push({
        pathname: '/email-sync/thread/[id]',
        params: {
          id: String(threadId),
          workspaceId: String(workspaceId),
          filter: 'drafts',
          compose: '1',
          newMessage: '1',
          to: email,
        },
      } as any);
    } catch (e) {
      Alert.alert('Email', emailApiError(e, 'Could not start a new email'));
    } finally {
      sendingEmailRef.current = false;
    }
  }, [closeParticipantMenu, event?.title, router]);

  const copyParticipantEmail = useCallback(async (email: string) => {
    closeParticipantMenu();
    try {
      await Clipboard.setStringAsync(email);
      Alert.alert('Copied', 'Email address copied.');
    } catch {
      Alert.alert('Copy', 'Could not copy the email address.');
    }
  }, [closeParticipantMenu]);

  const looksLikeGoogleInstanceId = (externalId?: string | null) =>
    Boolean(externalId && /^.+_\d{8}T\d{6}Z$/.test(externalId));

  const isRecurringEvent = useMemo(() => {
    if (!event) return Boolean(occurrenceStart);
    if ((event.rrule || '').trim()) return true;
    if ((event as any).recurrence_parent_id) return true;
    if (looksLikeGoogleInstanceId((event as any).external_event_id)) return true;
    return Boolean(occurrenceStart);
  }, [event, occurrenceStart]);

  const runCancelEvent = useCallback(
    async (scope: 'series' | 'occurrence') => {
      setActionBusy('cancel');
      leavingDetailRef.current = true;
      try {
        await calendarDeleteEvent(eventId, {
          scope,
          occurrence_start:
            scope === 'occurrence'
              ? occurrenceStart || event?.start_time || undefined
              : undefined,
        });
        await leaveEventAndGoToList();
      } catch (e: any) {
        leavingDetailRef.current = false;
        const data = e?.response?.data;
        if (data?.code === 'use_remove_from_calendar') {
          setActionBusy(null);
          Alert.alert(
            'Remove from calendar?',
            data?.error ||
              'You are not the organizer. Remove this event from your calendar only?',
            [
              { text: 'Keep', style: 'cancel' },
              {
                text: 'Remove',
                style: 'destructive',
                onPress: () => {
                  void performRemoveFromCalendar();
                },
              },
            ]
          );
          return;
        }
        Alert.alert('Error', data?.error || 'Cancel failed');
      } finally {
        setActionBusy((prev) => (prev === 'cancel' ? null : prev));
      }
    },
    [event?.start_time, eventId, leaveEventAndGoToList, occurrenceStart, performRemoveFromCalendar]
  );

  const handleCancelEvent = useCallback(() => {
    if (deviceOffline) {
      Alert.alert('Offline', 'Canceling requires a connection.');
      return;
    }
    if (isRecurringEvent) {
      Alert.alert(
        'Cancel event',
        'Cancel only this occurrence, or the entire series? Participants will be notified.',
        [
          { text: 'Keep', style: 'cancel' },
          {
            text: 'This occurrence',
            style: 'destructive',
            onPress: () => {
              void runCancelEvent('occurrence');
            },
          },
          {
            text: 'Entire series',
            style: 'destructive',
            onPress: () => {
              void runCancelEvent('series');
            },
          },
        ]
      );
      return;
    }
    Alert.alert(
      'Cancel event',
      'This cancels the event for everyone. Participants will be notified.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Cancel event',
          style: 'destructive',
          onPress: () => {
            void runCancelEvent('series');
          },
        },
      ]
    );
  }, [deviceOffline, isRecurringEvent, runCancelEvent]);

  const saveNote = async () => {
    if (deviceOffline) {
      Alert.alert('Offline', 'Notes require a connection.');
      return;
    }
    if (!newNoteTitle.trim() || !newNoteBody.trim()) {
      Alert.alert('Note', 'Enter title and content');
      return;
    }
    setNoteBusy(true);
    try {
      if (editingNote) {
        await noteUpdate(editingNote.id, { title: newNoteTitle.trim(), content: newNoteBody.trim() });
      } else {
        await noteCreate({
          source_type: 'calendar_event',
          source_id: eventId,
          title: newNoteTitle.trim(),
          content: newNoteBody.trim(),
        });
      }
      setNewNoteTitle('');
      setNewNoteBody('');
      setEditingNote(null);
      await loadNotes();
    } catch (e: any) {
      Alert.alert('Error', e?.response?.data?.error || 'Could not save note');
    } finally {
      setNoteBusy(false);
    }
  };

  /** Reach hub assets experience (same as meeting list folder icon), not the legacy calendar assets page. */
  const openReachMeetingAssets = useCallback(() => {
    if (!Number.isFinite(eventId)) return;
    const rawId = meetingInfo?.meeting_id ?? meetingInfo?.meetingId;
    const mid = rawId != null ? String(rawId).trim() : '';
    if (!mid) {
      router.push(`/calendar/assets/${eventId}` as any);
      return;
    }
    const title =
      (meetingInfo?.room_name && String(meetingInfo.room_name).trim()) ||
      (typeof event?.title === 'string' && event.title.trim()) ||
      'Meeting';
    router.push({
      pathname: '/quick-reach/meeting-details',
      params: {
        meetingId: mid,
        meetingTitle: title,
        roomCode: mid,
        entry: 'assets',
      },
    } as any);
  }, [router, eventId, meetingInfo, event]);

  if (!Number.isFinite(eventId)) {
    return (
      <SafeAreaView style={styles.safe}>
        <Text style={{ padding: 16, color: colors.text }}>Invalid event</Text>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <AppBackButton />
        </View>
        <ActivityIndicator style={{ marginTop: 40 }} />
      </SafeAreaView>
    );
  }

  if (!event) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <AppBackButton />
        </View>
        <Text style={[styles.meta, { paddingHorizontal: 16, marginTop: 24 }]}>
          {deviceOffline
            ? 'This event is not saved on this device. Open it once while online to save a copy.'
            : 'Could not load this event.'}
        </Text>
      </SafeAreaView>
    );
  }

  const locationLabel = calendarDisplayLocation(event.location);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle shrink={false}>
          {truncateAppHeaderTitle(event.title || 'Event')}
        </AppHeaderTitle>
        <TouchableOpacity
          style={appHeaderButtonStyle}
          onPress={() => void onRefresh()}
          disabled={refreshing}
          accessibilityLabel="Refresh"
          accessibilityRole="button"
        >
          <AppHeaderIcon name="refresh" color={refreshing ? '#999' : colors.tint ?? '#007AFF'} />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 52 : 0}
      >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.body, { paddingBottom: 32 + (notesOpen ? 0 : kbInset) }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
      >
        {deviceOffline ? (
          <Text style={[styles.meta, { marginBottom: 12, color: colors.text }]}>
            Offline — showing saved copy. Connect for live updates, notes, and RSVP.
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <ClientsButton
            itemType="calendar_event"
            itemId={eventId}
            allowCreate
            compact
            lockWhenSet={!!event.video_call_id}
          />
          {Number.isFinite(eventId) ? (
            <CreateTaskLink
              label="Create task"
              title={event.title ? `Prepare: ${event.title}` : undefined}
              source_type="calendar_event"
              source_id={eventId}
            />
          ) : null}
          {(!isPersonalAccount || event.event_type === 'company') ? (
            <View style={[styles.pill, { marginBottom: 0 }]}>
              <Text style={{ color: colors.text, fontSize: 13 }}>
                {event.event_type === 'company' ? 'Company' : 'Personal'}
              </Text>
            </View>
          ) : null}
          {myRsvpBadge ? (
            <View style={[styles.statusPill, { backgroundColor: myRsvpBadge.backgroundColor }]}>
              <Text style={[styles.statusPillText, { color: myRsvpBadge.color }]}>{myRsvpBadge.label}</Text>
            </View>
          ) : null}
          {String(event.status ?? '').toLowerCase() === 'cancelled' ? (
            <View style={[styles.statusPill, { backgroundColor: '#FEE2E2' }]}>
              <Text style={[styles.statusPillText, { color: '#991B1B' }]}>cancelled</Text>
            </View>
          ) : null}
        </View>
        {event.start_time ? (
          <Text style={[styles.meta, { color: colors.text }]}>
            {event.all_day
              ? formatEventWhen(event)
              : `${formatUtcIsoForDevice(event.start_time, { dateStyle: 'full', timeStyle: 'short' })}${
                  event.end_time
                    ? ` → ${formatUtcIsoForDevice(event.end_time, { timeStyle: 'short' })}`
                    : ''
                }`}
          </Text>
        ) : null}
        {locationLabel ? (
          <Text
            style={[styles.meta, { color: colors.tint ?? '#007AFF' }]}
            selectable
            onPress={() => void openMapsForLocationLabel(locationLabel)}
            accessibilityRole="link"
            accessibilityLabel={`Map options for ${locationLabel}`}
          >
            📍 {locationLabel}
          </Text>
        ) : null}
        {event.organizer ? (
          <Text style={styles.meta}>
            Organized by {event.organizer.name || event.organizer.email || '—'}
          </Text>
        ) : null}
        {event.description ? (
          <LinkifiedText style={[styles.meta, { color: colors.text }]} linkColor={colors.primary || '#007AFF'}>
            {stripAssistBriefMarkers(String(event.description))}
          </LinkifiedText>
        ) : null}
        {event.notes ? (
          <LinkifiedText style={[styles.meta, { color: colors.text }]} linkColor={colors.primary || '#007AFF'}>
            {`Event notes: ${event.notes}`}
          </LinkifiedText>
        ) : null}

        {(() => {
          const joinEligible =
            String(event.status ?? '').toLowerCase() !== 'cancelled' &&
            !!(event.meeting_url || event.video_call_id || meetingInfo);
          return (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10, alignItems: 'stretch' }}>
              {joinEligible ? (
                <TouchableOpacity
                  style={[styles.btn, styles.btnRowHalf]}
                  onPress={() => navigateJoinMeeting(router, event.meeting_url, meetingInfo, event.video_call_id)}
                >
                  <Text style={styles.btnText}>Join meeting</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={[styles.btn, styles.btnSecondary, joinEligible ? styles.btnRowHalf : styles.btnRowFull]}
                onPress={() => setNotesOpen(true)}
              >
                <Text style={styles.btnTextDark}>Notebook ({notes.length})</Text>
              </TouchableOpacity>
            </View>
          );
        })()}

        {meetingInfo &&
        (meetingInfo.has_recording ||
          meetingInfo.has_transcript ||
          meetingInfo.has_summary ||
          meetingInfo.has_chat) ? (
          <TouchableOpacity
            style={[styles.btn, styles.btnSecondary]}
            onPress={openReachMeetingAssets}
          >
            <Text style={styles.btnTextDark}>Meeting assets</Text>
          </TouchableOpacity>
        ) : null}

        {String(event.status ?? '').toLowerCase() !== 'cancelled' &&
        !isOrganizer &&
        Array.isArray(event.participants) &&
        event.participants.some((p: any) => (p.email || '').toLowerCase() === (profile?.email || '').toLowerCase()) ? (
          <View style={{ marginTop: 8 }}>
            <Text style={styles.label}>RSVP note (optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="Message to the organizer…"
              placeholderTextColor={colors.textSecondary}
              value={rsvpComment}
              onChangeText={setRsvpComment}
              multiline
              onFocus={() => {
                setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 280);
              }}
            />
            <View style={[styles.rowBtn, { marginTop: 8 }]}>
              <FeedbackTouchable
                style={styles.smallBtn}
                spinnerColor={colors.text}
                onPress={async () => {
                  if (deviceOffline) {
                    Alert.alert('Offline', 'RSVP requires a connection.');
                    return;
                  }
                  try {
                    await calendarRsvp(eventId, 'accepted', rsvpComment.trim() || undefined);
                    setRsvpComment('');
                    await loadEvent();
                  } catch (e: any) {
                    Alert.alert('RSVP', e?.response?.data?.error || 'Failed');
                  }
                }}
              >
                <Text style={{ color: colors.text }}>Accept</Text>
              </FeedbackTouchable>
              <FeedbackTouchable
                style={styles.smallBtn}
                spinnerColor={colors.text}
                onPress={async () => {
                  if (deviceOffline) {
                    Alert.alert('Offline', 'RSVP requires a connection.');
                    return;
                  }
                  try {
                    await calendarRsvp(eventId, 'tentative', rsvpComment.trim() || undefined);
                    setRsvpComment('');
                    await loadEvent();
                  } catch (e: any) {
                    Alert.alert('RSVP', e?.response?.data?.error || 'Failed');
                  }
                }}
              >
                <Text style={{ color: colors.text }}>Tentative</Text>
              </FeedbackTouchable>
              <FeedbackTouchable
                style={styles.smallBtn}
                spinnerColor={colors.text}
                onPress={async () => {
                  if (deviceOffline) {
                    Alert.alert('Offline', 'RSVP requires a connection.');
                    return;
                  }
                  try {
                    await calendarRsvp(eventId, 'declined', rsvpComment.trim() || undefined);
                    setRsvpComment('');
                    await loadEvent();
                  } catch (e: any) {
                    Alert.alert('RSVP', e?.response?.data?.error || 'Failed');
                  }
                }}
              >
                <Text style={{ color: colors.text }}>Decline</Text>
              </FeedbackTouchable>
            </View>
          </View>
        ) : null}

        {Array.isArray(event.participants) && event.participants.length > 0 ? (
          <View style={{ marginTop: 16 }}>
            <Text style={styles.label}>Participants</Text>
            {event.participants.map((p: CalendarParticipantRow) => {
              const statusBadge = rsvpStatusBadge(p.status);
              const rowKey = String(p.id ?? p.email);
              const isHost = participantIsHost(p, event.organizer?.email);
              const email = (p.email || '').trim();
              return (
              <View
                key={rowKey}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingVertical: 8,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                }}
              >
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={{ color: colors.text }}>{p.name || p.email}</Text>
                  {statusBadge ? (
                    <View style={[styles.statusPill, { backgroundColor: statusBadge.backgroundColor }]}>
                      <Text style={[styles.statusPillText, { color: statusBadge.color }]}>{statusBadge.label}</Text>
                    </View>
                  ) : (
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>—</Text>
                  )}
                </View>
                {isHost ? (
                  <View style={[styles.statusPill, { backgroundColor: colors.surface, marginLeft: 8 }]}>
                    <Text style={[styles.statusPillText, { color: colors.textSecondary }]}>host</Text>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 8 }}>
                    {p.status === 'needs-action' && canManageEvent && p.id ? (
                      <CalendarResendInviteButton
                        eventId={eventId}
                        participantId={p.id}
                        deviceOffline={deviceOffline}
                      />
                    ) : null}
                    <View
                      ref={(node) => {
                        participantKebabRefs.current[rowKey] = node;
                      }}
                      collapsable={false}
                    >
                      <TouchableOpacity
                        style={styles.kebabBtn}
                        hitSlop={8}
                        onPress={() => openParticipantMenu(rowKey, p)}
                        accessibilityRole="button"
                        accessibilityLabel={`Actions for ${p.name || email || 'participant'}`}
                      >
                        <Ionicons name="ellipsis-vertical" size={20} color={colors.textSecondary} />
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </View>
              );
            })}
          </View>
        ) : null}

        {canManageEvent ? (
          <View style={{ marginTop: 24, gap: 10 }}>
            <TouchableOpacity style={styles.btn} onPress={handleEdit} accessibilityLabel="Edit event">
              <Text style={styles.btnText}>Edit event</Text>
            </TouchableOpacity>
            {(() => {
              const requestable = (event.confirmed_bookings || []).filter((row) => {
                const raw = row.start_time || event.start_time;
                const at = raw ? Date.parse(raw) : NaN;
                return !Number.isNaN(at) && at > Date.now();
              });
              if (requestable.length === 0) return null;
              return (
                <TouchableOpacity
                  style={styles.btn}
                  accessibilityLabel="Request another time"
                  onPress={() => {
                    setRequestRescheduleBookingId(requestable[0]?.id ?? null);
                    setRequestRescheduleReason('');
                    setRequestRescheduleRemind(false);
                    setRequestRescheduleReminderAt(null);
                    setRequestRescheduleOpen(true);
                  }}
                >
                  <Text style={styles.btnText}>Request another time</Text>
                </TouchableOpacity>
              );
            })()}
            <FeedbackTouchable
              style={[styles.btn, styles.btnDanger]}
              onPress={handleCancelEvent}
              disabled={actionBusy != null}
              loading={actionBusy === 'cancel'}
              spinnerColor="#fff"
              accessibilityLabel="Cancel event"
            >
              <Text style={styles.btnText}>Cancel event</Text>
            </FeedbackTouchable>
          </View>
        ) : null}

        {canRemoveFromCalendar ? (
          <View style={{ marginTop: 24 }}>
            <FeedbackTouchable
              style={[styles.btn, styles.btnDanger]}
              onPress={handleRemoveFromCalendar}
              disabled={actionBusy != null}
              loading={actionBusy === 'remove'}
              spinnerColor="#fff"
              accessibilityLabel="Remove from my calendar"
            >
              <Text style={styles.btnText}>Remove from my calendar</Text>
            </FeedbackTouchable>
          </View>
        ) : null}
      </ScrollView>
      </KeyboardAvoidingView>

      <MinimizableBottomSheet
        visible={notesOpen}
        onClose={() => setNotesOpen(false)}
        title="Notebook"
        heightRatio={0.92}
        minimizable={false}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            ref={notesScrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 + kbInset }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {notesLoading ? <ActivityIndicator style={{ marginTop: 16 }} /> : null}
            {deviceOffline ? (
              <Text style={[styles.meta, { marginTop: 8 }]}>Notes are unavailable offline.</Text>
            ) : null}
            <View style={{ marginTop: 12 }}>
              {notes.map((n) => (
                <View key={String(n.id)} style={{ marginBottom: 12, padding: 10, backgroundColor: colors.surface, borderRadius: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ fontWeight: '600', color: colors.text, flex: 1 }}>{n.title}</Text>
                    {n.id ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <ClientsButton itemType="note" itemId={Number(n.id)} compact />
                        <CreateTaskLink
                          label="Task"
                          title={n.title ? `Follow up: ${n.title}` : undefined}
                          source_type="note"
                          source_id={Number(n.id)}
                        />
                      </View>
                    ) : null}
                  </View>
                  <LinkifiedText
                    style={{ color: colors.textSecondary, marginTop: 4 }}
                    linkColor={colors.primary || '#007AFF'}
                  >
                    {n.content || ''}
                  </LinkifiedText>
                  {userNumericId != null && n.user_id === userNumericId ? (
                    <View style={{ flexDirection: 'row', marginTop: 8, gap: 12 }}>
                      <TouchableOpacity
                        onPress={() => {
                          setEditingNote(n);
                          setNewNoteTitle(n.title || '');
                          setNewNoteBody(n.content || '');
                        }}
                      >
                        <Text style={{ color: '#007AFF' }}>Edit</Text>
                      </TouchableOpacity>
                      <FeedbackTouchable
                        loading={deletingNoteId === n.id}
                        spinnerColor="#ef4444"
                        onPress={() => {
                          Alert.alert('Delete note', 'Remove this note?', [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Delete',
                              style: 'destructive',
                              onPress: async () => {
                                if (deviceOffline) {
                                  Alert.alert('Offline', 'Deleting notes requires a connection.');
                                  return;
                                }
                                setDeletingNoteId(n.id);
                                try {
                                  await noteDelete(n.id);
                                  await loadNotes();
                                } catch (e: any) {
                                  Alert.alert('Error', e?.response?.data?.error || 'Failed');
                                } finally {
                                  setDeletingNoteId(null);
                                }
                              },
                            },
                          ]);
                        }}
                      >
                        <Text style={{ color: '#ef4444' }}>Delete</Text>
                      </FeedbackTouchable>
                    </View>
                  ) : null}
                </View>
              ))}
            </View>
            <Text style={styles.label}>{editingNote ? 'Edit note' : 'New note'}</Text>
            <TextInput
              style={styles.input}
              placeholder="Title"
              placeholderTextColor={colors.textSecondary}
              value={newNoteTitle}
              onChangeText={setNewNoteTitle}
              onFocus={() => {
                setTimeout(() => notesScrollRef.current?.scrollToEnd({ animated: true }), 280);
              }}
            />
            <TextInput
              style={[styles.input, { minHeight: 80 }]}
              placeholder="Content"
              placeholderTextColor={colors.textSecondary}
              multiline
              value={newNoteBody}
              onChangeText={setNewNoteBody}
              onFocus={() => {
                setTimeout(() => notesScrollRef.current?.scrollToEnd({ animated: true }), 280);
              }}
            />
            <FeedbackTouchable
              style={styles.btn}
              onPress={saveNote}
              disabled={noteBusy}
              loading={noteBusy}
              spinnerColor="#fff"
            >
              <Text style={styles.btnText}>{editingNote ? 'Update note' : 'Add note'}</Text>
            </FeedbackTouchable>
            {editingNote ? (
              <TouchableOpacity
                onPress={() => {
                  setEditingNote(null);
                  setNewNoteTitle('');
                  setNewNoteBody('');
                }}
              >
                <Text style={{ color: '#007AFF', textAlign: 'center', marginTop: 8 }}>Cancel edit</Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </MinimizableBottomSheet>

      <Modal
        visible={requestRescheduleOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (actionBusy !== 'request') setRequestRescheduleOpen(false);
        }}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: colors.card || '#fff', borderRadius: 12, padding: 16 }}>
            <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text, marginBottom: 8 }}>
              Request another time
            </Text>
            <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>
              The appointment stays reserved until the guest picks a new time.
            </Text>
            {(() => {
              const requestable = (event.confirmed_bookings || []).filter((row) => {
                const raw = row.start_time || event.start_time;
                const at = raw ? Date.parse(raw) : NaN;
                return !Number.isNaN(at) && at > Date.now();
              });
              if (requestable.length <= 1) return null;
              return (
                <View style={{ marginBottom: 12, gap: 8 }}>
                  {requestable.map((row) => (
                    <TouchableOpacity
                      key={row.id}
                      onPress={() => setRequestRescheduleBookingId(row.id)}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor:
                          requestRescheduleBookingId === row.id ? '#2563eb' : colors.border || '#ddd',
                      }}
                    >
                      <Text style={{ color: colors.text }}>{row.guest_name}</Text>
                      <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{row.guest_email}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              );
            })()}
            <TextInput
              style={[styles.input, { minHeight: 96, textAlignVertical: 'top' }]}
              multiline
              value={requestRescheduleReason}
              onChangeText={setRequestRescheduleReason}
              placeholder="Reason for the guest"
              placeholderTextColor={colors.textSecondary}
              maxLength={2000}
              editable={actionBusy !== 'request'}
            />
            <RescheduleReminderField
              appointmentStart={
                (event.confirmed_bookings || []).find((row) => row.id === requestRescheduleBookingId)?.start_time
                || event.start_time
              }
              enabled={requestRescheduleRemind}
              onEnabledChange={setRequestRescheduleRemind}
              value={requestRescheduleReminderAt}
              onChange={setRequestRescheduleReminderAt}
              disabled={actionBusy === 'request'}
              textColor={colors.text}
              secondaryColor={colors.textSecondary}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 16, marginTop: 16 }}>
              <TouchableOpacity
                disabled={actionBusy === 'request'}
                onPress={() => setRequestRescheduleOpen(false)}
              >
                <Text style={{ color: '#007AFF' }}>Cancel</Text>
              </TouchableOpacity>
              <FeedbackTouchable
                disabled={actionBusy === 'request' || !requestRescheduleReason.trim() || !requestRescheduleBookingId}
                loading={actionBusy === 'request'}
                spinnerColor="#007AFF"
                onPress={async () => {
                  const bookings = event.confirmed_bookings || [];
                  const booking = bookings.find((row) => row.id === requestRescheduleBookingId);
                  if (!booking || !requestRescheduleReason.trim()) return;
                  if (requestRescheduleRemind && !requestRescheduleReminderAt) {
                    Alert.alert('Choose a time', 'Choose when to send the reminder.');
                    return;
                  }
                  const startRaw = booking.start_time || event.start_time;
                  const startAt = startRaw ? Date.parse(startRaw) : NaN;
                  if (Number.isNaN(startAt) || startAt <= Date.now()) {
                    Alert.alert('Could not send', 'This booking can no longer be changed.');
                    return;
                  }
                  setActionBusy('request');
                  try {
                    await bookingRequestReschedule(
                      booking.event_type_id,
                      booking.id,
                      requestRescheduleReason.trim(),
                      requestRescheduleRemind && requestRescheduleReminderAt
                        ? requestRescheduleReminderAt.toISOString()
                        : null,
                    );
                    const reminded = requestRescheduleRemind;
                    setRequestRescheduleOpen(false);
                    setRequestRescheduleReason('');
                    setRequestRescheduleRemind(false);
                    setRequestRescheduleReminderAt(null);
                    await loadEvent();
                    Alert.alert(
                      'Request sent',
                      reminded
                        ? 'The guest will get an email now, and a reminder if they have not rebooked.'
                        : 'The guest will get an email to choose another time.',
                    );
                  } catch (e: any) {
                    Alert.alert(
                      'Could not send',
                      e?.response?.data?.error || 'Could not send the reschedule request.',
                    );
                  } finally {
                    setActionBusy(null);
                  }
                }}
              >
                <Text style={{ color: '#007AFF' }}>Send request</Text>
              </FeedbackTouchable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={participantMenu != null}
        transparent
        animationType="fade"
        onRequestClose={closeParticipantMenu}
      >
        <TouchableOpacity
          style={anchoredPopoverOverlayStyle(colors.isDark)}
          activeOpacity={1}
          onPress={closeParticipantMenu}
        >
          {participantMenu && participantMenuAnchor ? (
            <View
              style={[
                anchoredPopoverCardStyle(colors, colors.isDark, { minWidth: 200 }),
                { top: participantMenuAnchor.top, right: participantMenuAnchor.right },
              ]}
            >
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => {
                  const selected = participantMenu;
                  closeParticipantMenu();
                  setParticipantInfo(selected);
                }}
                accessibilityRole="button"
                accessibilityLabel="View info"
              >
                <Ionicons name="information-circle-outline" size={20} color={colors.text} />
                <Text style={styles.menuText}>View info</Text>
              </TouchableOpacity>
              {(participantMenu.email || '').trim() ? (
                <>
                  <TouchableOpacity
                    style={[styles.menuItem, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}
                    onPress={() => {
                      const email = (participantMenu.email || '').trim();
                      if (email) void sendParticipantEmail(email);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Send email"
                  >
                    <Ionicons name="mail-outline" size={20} color={colors.text} />
                    <Text style={styles.menuText}>Send email</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.menuItem, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}
                    onPress={() => {
                      const email = (participantMenu.email || '').trim();
                      if (email) void copyParticipantEmail(email);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Copy email"
                  >
                    <Ionicons name="copy-outline" size={20} color={colors.text} />
                    <Text style={styles.menuText}>Copy email</Text>
                  </TouchableOpacity>
                </>
              ) : null}
            </View>
          ) : null}
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={participantInfo != null}
        transparent
        animationType="fade"
        onRequestClose={() => setParticipantInfo(null)}
      >
        <TouchableOpacity
          style={{ flex: 1, justifyContent: 'center', padding: 24 }}
          activeOpacity={1}
          onPress={() => setParticipantInfo(null)}
        >
          <View style={{ ...StyleSheet.absoluteFillObject, backgroundColor: colors.isDark ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.45)' }} />
          {participantInfo ? (
            <View
              onStartShouldSetResponder={() => true}
              style={[
                floatingDialogSurfaceStyle(colors, colors.isDark, { borderRadius: 12 }),
                { padding: 16 },
              ]}
            >
              <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>
                {participantInfo.name || participantInfo.email || 'Participant'}
              </Text>
              {(participantInfo.email || '').trim() ? (
                <>
                  <Text style={styles.infoLabel}>Email</Text>
                  <Text style={styles.infoValue} selectable>
                    {participantInfo.email}
                  </Text>
                </>
              ) : null}
              {(() => {
                const response = rsvpStatusBadge(participantInfo.status);
                if (!response) return null;
                return (
                  <>
                    <Text style={styles.infoLabel}>Response</Text>
                    <View style={[styles.statusPill, { backgroundColor: response.backgroundColor, marginTop: 6 }]}>
                      <Text style={[styles.statusPillText, { color: response.color }]}>{response.label}</Text>
                    </View>
                  </>
                );
              })()}
              {(participantInfo.response_comment || '').trim() ? (
                <>
                  <Text style={styles.infoLabel}>Note</Text>
                  <Text style={styles.infoValue}>{participantInfo.response_comment}</Text>
                </>
              ) : null}
              {participantInfo.responded_at ? (
                <>
                  <Text style={styles.infoLabel}>Responded</Text>
                  <Text style={styles.infoValue}>{formatUtcIsoForDevice(participantInfo.responded_at)}</Text>
                </>
              ) : null}
              {participantAttendanceLabel(participantInfo) ? (
                <>
                  <Text style={styles.infoLabel}>Attendance</Text>
                  <Text style={styles.infoValue}>{participantAttendanceLabel(participantInfo)}</Text>
                </>
              ) : null}
              {participantAccountName(participantInfo) ? (
                <>
                  <Text style={styles.infoLabel}>GrabDocs account</Text>
                  <Text style={styles.infoValue}>{participantAccountName(participantInfo)}</Text>
                </>
              ) : null}
              <TouchableOpacity
                onPress={() => setParticipantInfo(null)}
                style={{ alignSelf: 'flex-end', marginTop: 18 }}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Text style={{ color: '#007AFF', fontWeight: '600' }}>Close</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}
