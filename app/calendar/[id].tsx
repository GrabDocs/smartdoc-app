import * as Clipboard from 'expo-clipboard';
import { useNetworkState } from 'expo-network';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Keyboard,
    KeyboardAvoidingView,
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
import LinkifiedText from '../../components/LinkifiedText';
import MinimizableBottomSheet from '../../components/MinimizableBottomSheet';
import ClientsButton from '../../components/clients/ClientsButton';
import CreateTaskLink from '../../components/tasks/CreateTaskLink';
import { calendarIsCompanyAdmin, useCalendarProfile } from '../../hooks/useCalendarProfile';
import { resendCooldownKey, useResendCooldown, formatRemainingCountdown } from '../../hooks/useResendCooldown';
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
import {
  Badge,
  Card,
  dividerStyle,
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
  SheetOption,
  TextAction,
  useScreenPalette,
  type ScreenPalette,
} from '../../components/ui/screenKit';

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
  palette,
}: {
  eventId: number;
  participantId: number;
  deviceOffline: boolean;
  palette: ScreenPalette;
}) {
  const [sending, setSending] = useState(false);
  const { remainingSec, isCoolingDown, markSent } = useResendCooldown(
    resendCooldownKey('calendar', eventId, participantId),
  );

  return (
    <TextAction
      label={sending ? 'Sending…' : isCoolingDown ? `Resend in ${formatRemainingCountdown(remainingSec)}` : 'Resend invite'}
      disabled={isCoolingDown || sending}
      palette={palette}
      onPress={async () => {
        if (deviceOffline) {
          Alert.alert('Offline', 'Resend requires a connection.');
          return;
        }
        if (isCoolingDown) {
          Alert.alert('Please wait', `You can resend in ${formatRemainingCountdown(remainingSec)}`);
          return;
        }
        setSending(true);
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
        } finally {
          setSending(false);
        }
      }}
    />
  );
}

function rsvpStatus(status?: string | null): { label: string; tone: 'muted' | 'success' | 'warning' | 'danger' } | null {
  const s = String(status ?? '').toLowerCase().trim();
  if (!s) return null;
  if (s === 'accepted') return { label: 'Going', tone: 'success' };
  if (s === 'declined') return { label: 'Not going', tone: 'danger' };
  if (s === 'tentative') return { label: 'Maybe', tone: 'warning' };
  if (s === 'needs-action') return { label: 'No reply yet', tone: 'muted' };
  return { label: s.charAt(0).toUpperCase() + s.slice(1), tone: 'muted' };
}

const RSVP_CHOICES = [
  { status: 'accepted', label: 'Yes' },
  { status: 'tentative', label: 'Maybe' },
  { status: 'declined', label: 'No' },
] as const;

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
  const palette = useScreenPalette();
  const insets = useSafeAreaInsets();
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
  const [rsvpBusy, setRsvpBusy] = useState<'accepted' | 'tentative' | 'declined' | null>(null);
  const [actionBusy, setActionBusy] = useState<'cancel' | 'remove' | 'request' | null>(null);
  const [requestRescheduleOpen, setRequestRescheduleOpen] = useState(false);
  const [requestRescheduleBookingId, setRequestRescheduleBookingId] = useState<number | null>(null);
  const [requestRescheduleReason, setRequestRescheduleReason] = useState('');
  const [requestRescheduleRemind, setRequestRescheduleRemind] = useState(false);
  const [requestRescheduleReminderAt, setRequestRescheduleReminderAt] = useState<Date | null>(null);
  const [noteBusy, setNoteBusy] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<number | null>(null);
  const [participantInfo, setParticipantInfo] = useState<CalendarParticipantRow | null>(null);
  const [kbInset, setKbInset] = useState(0);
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
    if (kbInset <= 0 || !notesOpen) return;
    const timer = setTimeout(() => notesScrollRef.current?.scrollToEnd({ animated: true }), 80);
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
  const myRsvpStatus = useMemo(() => {
    const email = (profile?.email || '').trim().toLowerCase();
    if (!email || !Array.isArray(event?.participants)) return null;
    const me = event.participants.find((p) => (p.email || '').trim().toLowerCase() === email);
    return String(me?.status ?? '').toLowerCase().trim() || null;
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

  const sendingEmailRef = useRef(false);
  const sendParticipantEmail = useCallback(async (email: string) => {
    if (sendingEmailRef.current) return;
    sendingEmailRef.current = true;
    setParticipantInfo(null);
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
  }, [event?.title, router]);

  const copyParticipantEmail = useCallback(async (email: string) => {
    setParticipantInfo(null);
    try {
      await Clipboard.setStringAsync(email);
      Alert.alert('Copied', 'Email address copied.');
    } catch {
      Alert.alert('Copy', 'Could not copy the email address.');
    }
  }, []);

  const looksLikeGoogleInstanceId = (externalId?: string | null) =>
    Boolean(externalId && /^.+_\d{8}T\d{6}Z$/.test(externalId));

  const isRecurringEvent = useMemo(() => {
    if (!event) return Boolean(occurrenceStart);
    if (String(event.rrule || '').trim()) return true;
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

  const header = (
    <View style={kitStyles.header}>
      <AppBackButton />
      <AppHeaderTitle>Event</AppHeaderTitle>
      {event && canManageEvent ? (
        <TouchableOpacity style={appHeaderButtonStyle} onPress={handleEdit} accessibilityRole="button" accessibilityLabel="Edit event">
          <AppHeaderIcon name="create-outline" color={palette.accent} />
        </TouchableOpacity>
      ) : null}
    </View>
  );

  if (!Number.isFinite(eventId) || loading || !event) {
    const retryable = Number.isFinite(eventId) && !deviceOffline;
    return (
      <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top', 'left', 'right']}>
        {header}
        {Number.isFinite(eventId) && loading ? (
          <ActivityIndicator style={kitStyles.loading} color={palette.accent} />
        ) : (
          <EmptyState
            icon={deviceOffline ? 'cloud-offline-outline' : 'calendar-outline'}
            title={deviceOffline ? 'Not saved on this device' : "This event didn't load"}
            body={deviceOffline
              ? 'Open this event once while online to keep a copy here.'
              : retryable ? 'Check your connection and try again.' : 'The link to this event is not valid.'}
            actionLabel={retryable ? 'Try again' : undefined}
            onAction={retryable ? () => {
              setLoading(true);
              void loadEvent().finally(() => setLoading(false));
            } : undefined}
            palette={palette}
          />
        )}
      </SafeAreaView>
    );
  }

  const locationLabel = calendarDisplayLocation(event.location);
  const isCancelled = String(event.status ?? '').toLowerCase() === 'cancelled';
  const joinEligible = !isCancelled && !!(event.meeting_url || event.video_call_id || meetingInfo);
  const hasMeetingFiles = !!(meetingInfo && (
    meetingInfo.has_recording || meetingInfo.has_transcript || meetingInfo.has_summary || meetingInfo.has_chat
  ));
  const participants: CalendarParticipantRow[] = Array.isArray(event.participants) ? event.participants : [];
  const myEmail = (profile?.email || '').toLowerCase();
  const canRsvp = !isCancelled && !isOrganizer && participants.some((p) => (p.email || '').toLowerCase() === myEmail);
  const requestable = (event.confirmed_bookings || []).filter((row) => {
    const raw = row.start_time || event.start_time;
    const at = raw ? Date.parse(raw) : NaN;
    return !Number.isNaN(at) && at > Date.now();
  });
  const showType = !isPersonalAccount || event.event_type === 'company';

  const whenTitle = !event.start_time ? null : event.all_day
    ? formatEventWhen(event)
    : formatUtcIsoForDevice(event.start_time, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const whenDetail = !event.start_time || event.all_day ? null : [
    formatUtcIsoForDevice(event.start_time, { hour: 'numeric', minute: '2-digit' }),
    event.end_time ? formatUtcIsoForDevice(event.end_time, { hour: 'numeric', minute: '2-digit' }) : null,
  ].filter(Boolean).join(' – ');

  const respond = async (status: 'accepted' | 'tentative' | 'declined') => {
    if (deviceOffline) {
      Alert.alert('Offline', 'Responding requires a connection.');
      return;
    }
    setRsvpBusy(status);
    try {
      await calendarRsvp(eventId, status, rsvpComment.trim() || undefined);
      setRsvpComment('');
      await loadEvent();
    } catch (e: any) {
      Alert.alert('Response not sent', e?.response?.data?.error || 'Check your connection and try again.');
    } finally {
      setRsvpBusy(null);
    }
  };

  const sendRescheduleRequest = async () => {
    const booking = (event.confirmed_bookings || []).find((row) => row.id === requestRescheduleBookingId);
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
        requestRescheduleRemind && requestRescheduleReminderAt ? requestRescheduleReminderAt.toISOString() : null,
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
      Alert.alert('Could not send', e?.response?.data?.error || 'Could not send the reschedule request.');
    } finally {
      setActionBusy(null);
    }
  };

  const confirmDeleteNote = (noteId: number) => {
    Alert.alert('Delete note?', 'This note will be removed from the event.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (deviceOffline) {
            Alert.alert('Offline', 'Deleting notes requires a connection.');
            return;
          }
          setDeletingNoteId(noteId);
          try {
            await noteDelete(noteId);
            await loadNotes();
          } catch (e: any) {
            Alert.alert('Note not deleted', e?.response?.data?.error || 'Check your connection and try again.');
          } finally {
            setDeletingNoteId(null);
          }
        },
      },
    ]);
  };

  const resetNoteForm = () => {
    setEditingNote(null);
    setNewNoteTitle('');
    setNewNoteBody('');
  };

  const infoEmail = (participantInfo?.email || '').trim();
  const infoRows: [string, string | null | undefined][] = participantInfo ? [
    ['Response', rsvpStatus(participantInfo.status)?.label],
    ['Note', (participantInfo.response_comment || '').trim()],
    ['Responded', participantInfo.responded_at ? formatUtcIsoForDevice(participantInfo.responded_at) : null],
    ['Attendance', participantAttendanceLabel(participantInfo)],
    ['GrabDocs account', participantAccountName(participantInfo)],
  ] : [];

  return (
    <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top', 'left', 'right']}>
      {header}
      <ScrollView
        style={kitStyles.flex}
        contentContainerStyle={[
          kitStyles.content,
          { paddingBottom: insets.bottom + 24 + (Platform.OS === 'android' && !notesOpen ? kbInset : 0) },
        ]}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={(
          <RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={palette.accent} colors={[palette.fill]} />
        )}
      >
        {deviceOffline ? (
          <Notice text="You're offline" detail="This is a saved copy. Connect to respond, add notes or see changes." palette={palette} />
        ) : null}

        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>{event.title || 'Untitled event'}</Text>
          {isCancelled || showType ? (
            <View style={styles.badges}>
              {isCancelled ? <Badge label="Canceled" tone="danger" palette={palette} /> : null}
              {showType ? <Badge label={event.event_type === 'company' ? 'Company' : 'Personal'} palette={palette} /> : null}
            </View>
          ) : null}
        </View>

        {joinEligible ? (
          <View style={styles.join}>
            <PrimaryButton
              label="Join meeting"
              onPress={() => navigateJoinMeeting(router, event.meeting_url, meetingInfo, event.video_call_id)}
              palette={palette}
            />
          </View>
        ) : null}

        <View style={kitStyles.section}>
          <Card palette={palette}>
            {whenTitle ? <ListRow first icon="calendar-outline" title={whenTitle} detail={whenDetail} palette={palette} /> : null}
            {locationLabel ? (
              <ListRow
                first={!whenTitle}
                icon="location-outline"
                title={locationLabel}
                detail="Open in maps"
                onPress={() => void openMapsForLocationLabel(locationLabel)}
                palette={palette}
              />
            ) : null}
            {event.organizer ? (
              <ListRow
                first={!whenTitle && !locationLabel}
                icon="person-outline"
                title={event.organizer.name || event.organizer.email || 'Unknown'}
                detail="Organizer"
                palette={palette}
              />
            ) : null}
            <View style={[styles.links, dividerStyle(palette)]}>
              <ClientsButton itemType="calendar_event" itemId={eventId} allowCreate compact lockWhenSet={!!event.video_call_id} />
              <CreateTaskLink
                label="Tasks"
                title={event.title ? `Prepare: ${event.title}` : undefined}
                source_type="calendar_event"
                source_id={eventId}
              />
            </View>
          </Card>
        </View>

        {canRsvp ? (
          <View style={kitStyles.section}>
            <SectionHeader label="Are you going?" palette={palette} />
            <View style={kitStyles.buttonRow}>
              {RSVP_CHOICES.map((choice) => (
                <View key={choice.status} style={kitStyles.flex}>
                  <SecondaryButton
                    label={choice.label}
                    selected={myRsvpStatus === choice.status}
                    busy={rsvpBusy === choice.status}
                    disabled={rsvpBusy !== null}
                    onPress={() => void respond(choice.status)}
                    palette={palette}
                  />
                </View>
              ))}
            </View>
            <TextInput
              style={[fieldStyle(palette), styles.rsvpNote, { backgroundColor: palette.card }]}
              placeholder="Add a note for the organizer (optional)"
              placeholderTextColor={palette.muted}
              accessibilityLabel="Note for the organizer"
              value={rsvpComment}
              onChangeText={setRsvpComment}
              multiline
            />
          </View>
        ) : null}

        {event.description || event.notes ? (
          <View style={kitStyles.section}>
            <SectionHeader label="Details" palette={palette} />
            <Card palette={palette}>
              <View style={styles.details}>
                {event.description ? (
                  <LinkifiedText style={[styles.detailsText, { color: palette.text }]} linkColor={palette.accent}>
                    {stripAssistBriefMarkers(String(event.description))}
                  </LinkifiedText>
                ) : null}
                {event.notes ? (
                  <View>
                    <Text style={[kitStyles.caption, { color: palette.muted }]}>Event notes</Text>
                    <LinkifiedText style={[styles.detailsText, { color: palette.text }]} linkColor={palette.accent}>
                      {String(event.notes)}
                    </LinkifiedText>
                  </View>
                ) : null}
              </View>
            </Card>
          </View>
        ) : null}

        <View style={kitStyles.section}>
          <Card palette={palette}>
            <ListRow
              first
              icon="book-outline"
              title="Notebook"
              detail={notes.length ? `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}` : 'No notes yet'}
              onPress={() => setNotesOpen(true)}
              palette={palette}
            />
            {hasMeetingFiles ? (
              <ListRow
                icon="folder-open-outline"
                title="Meeting files"
                detail="Recording, transcript, summary and chat"
                onPress={openReachMeetingAssets}
                palette={palette}
              />
            ) : null}
          </Card>
        </View>

        {participants.length > 0 ? (
          <View style={kitStyles.section}>
            <SectionHeader label="Participants" count={participants.length} palette={palette} />
            <Card palette={palette}>
              {participants.map((p, index) => {
                const isHost = participantIsHost(p, event.organizer?.email);
                const status = rsvpStatus(p.status);
                return (
                  <ListRow
                    key={String(p.id ?? p.email)}
                    first={index === 0}
                    title={p.name || p.email || 'Participant'}
                    detail={p.name && p.email && p.name !== p.email ? p.email : null}
                    detailLines={1}
                    onPress={() => setParticipantInfo(p)}
                    trailing={(
                      <View style={styles.participantEnd}>
                        {isHost ? <Badge label="Host" palette={palette} /> : status ? (
                          <Badge label={status.label} tone={status.tone} palette={palette} />
                        ) : null}
                        {!isHost && p.status === 'needs-action' && canManageEvent && p.id ? (
                          <CalendarResendInviteButton eventId={eventId} participantId={p.id} deviceOffline={deviceOffline} palette={palette} />
                        ) : null}
                      </View>
                    )}
                    palette={palette}
                  />
                );
              })}
            </Card>
          </View>
        ) : null}

        {canManageEvent || canRemoveFromCalendar ? (
          <Card palette={palette}>
            {canManageEvent && requestable.length > 0 ? (
              <ListRow
                first
                icon="time-outline"
                title="Request another time"
                onPress={() => {
                  setRequestRescheduleBookingId(requestable[0]?.id ?? null);
                  setRequestRescheduleReason('');
                  setRequestRescheduleRemind(false);
                  setRequestRescheduleReminderAt(null);
                  setRequestRescheduleOpen(true);
                }}
                palette={palette}
              />
            ) : null}
            {canManageEvent ? (
              <ListRow
                first={requestable.length === 0}
                icon="close-circle-outline"
                title="Cancel event"
                color={palette.danger}
                busy={actionBusy === 'cancel'}
                disabled={actionBusy !== null && actionBusy !== 'cancel'}
                onPress={handleCancelEvent}
                palette={palette}
              />
            ) : null}
            {canRemoveFromCalendar ? (
              <ListRow
                first={!canManageEvent}
                icon="trash-outline"
                title="Remove from my calendar"
                color={palette.danger}
                busy={actionBusy === 'remove'}
                disabled={actionBusy !== null && actionBusy !== 'remove'}
                onPress={handleRemoveFromCalendar}
                palette={palette}
              />
            ) : null}
          </Card>
        ) : null}
      </ScrollView>

      <MinimizableBottomSheet visible={notesOpen} onClose={() => setNotesOpen(false)} title="Notebook" heightRatio={0.92} minimizable={false}>
        <KeyboardAvoidingView style={kitStyles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            ref={notesScrollRef}
            style={kitStyles.flex}
            contentContainerStyle={[styles.notebook, { paddingBottom: 24 + kbInset }]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {notesLoading && notes.length === 0 ? <ActivityIndicator color={palette.accent} /> : null}
            {deviceOffline ? <Text style={[kitStyles.note, { color: palette.muted }]}>Notes are unavailable offline.</Text> : null}
            {notes.map((n) => (
              <Card key={String(n.id)} palette={palette}>
                <View style={styles.noteCard}>
                  <Text style={[styles.noteTitle, { color: palette.text }]}>{n.title}</Text>
                  <LinkifiedText style={[styles.detailsText, { color: palette.text }]} linkColor={palette.accent}>
                    {n.content || ''}
                  </LinkifiedText>
                  {n.id ? (
                    <View style={styles.noteActions}>
                      <ClientsButton itemType="note" itemId={Number(n.id)} compact />
                      <CreateTaskLink
                        label="Tasks"
                        title={n.title ? `Follow up: ${n.title}` : undefined}
                        source_type="note"
                        source_id={Number(n.id)}
                      />
                      {userNumericId != null && n.user_id === userNumericId ? (
                        <View style={styles.noteOwnerActions}>
                          <TextAction
                            label="Edit"
                            onPress={() => {
                              setEditingNote(n);
                              setNewNoteTitle(n.title || '');
                              setNewNoteBody(n.content || '');
                            }}
                            palette={palette}
                          />
                          <TextAction
                            label={deletingNoteId === n.id ? 'Deleting…' : 'Delete'}
                            color={palette.danger}
                            disabled={deletingNoteId === n.id}
                            onPress={() => confirmDeleteNote(n.id)}
                            palette={palette}
                          />
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </Card>
            ))}
            <View style={styles.noteForm}>
              <SectionHeader label={editingNote ? 'Edit note' : 'New note'} palette={palette}>
                {editingNote ? <TextAction label="Cancel" onPress={resetNoteForm} palette={palette} /> : null}
              </SectionHeader>
              <TextInput
                style={fieldStyle(palette)}
                placeholder="Title"
                placeholderTextColor={palette.muted}
                accessibilityLabel="Note title"
                value={newNoteTitle}
                onChangeText={setNewNoteTitle}
              />
              <TextInput
                style={[fieldStyle(palette), styles.multiline]}
                placeholder="Write a note"
                placeholderTextColor={palette.muted}
                accessibilityLabel="Note text"
                multiline
                value={newNoteBody}
                onChangeText={setNewNoteBody}
              />
              <PrimaryButton label={editingNote ? 'Save note' : 'Add note'} busy={noteBusy} onPress={() => void saveNote()} palette={palette} />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </MinimizableBottomSheet>

      <Sheet
        visible={requestRescheduleOpen}
        title="Request another time"
        onClose={() => { if (actionBusy !== 'request') setRequestRescheduleOpen(false); }}
        footer={(
          <PrimaryButton
            label="Send request"
            busy={actionBusy === 'request'}
            disabled={!requestRescheduleReason.trim() || !requestRescheduleBookingId}
            onPress={() => void sendRescheduleRequest()}
            palette={palette}
          />
        )}
        palette={palette}
      >
        <Text style={[styles.sheetText, { color: palette.muted }]}>The appointment stays reserved until the guest picks a new time.</Text>
        {requestable.length > 1 ? requestable.map((row) => (
          <SheetOption
            key={row.id}
            label={row.guest_name || row.guest_email || 'Guest'}
            detail={row.guest_email}
            selected={requestRescheduleBookingId === row.id}
            onPress={() => setRequestRescheduleBookingId(row.id)}
            palette={palette}
          />
        )) : null}
        <TextInput
          style={[fieldStyle(palette), styles.multiline]}
          multiline
          value={requestRescheduleReason}
          onChangeText={setRequestRescheduleReason}
          placeholder="Reason for the guest"
          placeholderTextColor={palette.muted}
          accessibilityLabel="Reason for the guest"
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
          textColor={palette.text}
          secondaryColor={palette.muted}
        />
      </Sheet>

      <Sheet
        visible={participantInfo !== null}
        title={participantInfo?.name || infoEmail || 'Participant'}
        onClose={() => setParticipantInfo(null)}
        palette={palette}
      >
        {infoEmail ? <Text selectable style={[styles.sheetText, { color: palette.muted }]}>{infoEmail}</Text> : null}
        {infoRows.map(([label, value]) => (value ? (
          <View key={label} style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: palette.muted }]}>{label}</Text>
            <Text style={[styles.infoValue, { color: palette.text }]}>{value}</Text>
          </View>
        ) : null))}
        {infoEmail ? (
          <>
            <SheetAction icon="mail-outline" label="Send email" onPress={() => void sendParticipantEmail(infoEmail)} palette={palette} />
            <SheetAction icon="copy-outline" label="Copy email address" onPress={() => void copyParticipantEmail(infoEmail)} palette={palette} />
          </>
        ) : null}
      </Sheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  titleBlock: { gap: 8, marginBottom: 16, paddingHorizontal: 4 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  join: { marginBottom: 16 },
  links: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20, minHeight: 46, paddingHorizontal: 14, paddingVertical: 8 },
  rsvpNote: { marginTop: 8 },
  details: { gap: 16, padding: 14 },
  detailsText: { fontSize: 15, lineHeight: 22 },
  participantEnd: { alignItems: 'flex-end', gap: 6 },
  notebook: { gap: 12, paddingHorizontal: 16, paddingTop: 12 },
  noteCard: { gap: 6, padding: 14 },
  noteTitle: { fontSize: 16, fontWeight: '600' },
  noteActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, marginTop: 6 },
  noteOwnerActions: { flexDirection: 'row', gap: 20, marginLeft: 'auto' },
  noteForm: { gap: 8, marginTop: 12 },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  sheetText: { fontSize: 14, lineHeight: 20, marginBottom: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 8 },
  infoLabel: { fontSize: 15 },
  infoValue: { flexShrink: 1, fontSize: 15, fontWeight: '500', textAlign: 'right' },
});
