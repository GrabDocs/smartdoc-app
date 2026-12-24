import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Keyboard,
    Linking,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AdaptiveListPickerModal from '../../components/AdaptiveListPickerModal';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import GuestPreviewCalendar from '../../components/scheduling/GuestPreviewCalendar';
import RescheduleReminderField from '../../components/scheduling/RescheduleReminderField';
import ClientsButton from '../../components/clients/ClientsButton';
import MinimizableBottomSheet from '../../components/MinimizableBottomSheet';
import { createBookingShareAdapter } from '../../components/share/resourceAdapters';
import ShareAccessSheet from '../../components/share/ShareAccessSheet';
import {
    pickDocumentsLikeFilesScreen,
    pickGalleryImagesLikeFilesScreen,
} from '../../components/signatures/DocumentSourcePicker';
import { FRONTEND_URL } from '../../constants/Config';
import { useMinimizableSheet } from '../../hooks/useMinimizableSheet';
import { useThemeColors } from '../../hooks/useThemeColors';
import { persistentBottomNavContentPad } from '../../utils/persistentBottomNavInset';
import { apiService } from '../../services/api';
import {
    bookingAttachEventFile,
    bookingCreateEventType,
    bookingDeactivateEventType,
    bookingGetProfile,
    bookingListEventTypes,
    bookingListForms,
    bookingListSignups,
    bookingReorderEventTypes,
    bookingRequestReschedule,
    bookingPeriodImpact,
    bookingSlotHealth,
    bookingUpdateEventType,
    bookingUpdateProfile,
} from '../../services/bookingApi';
import { localSlotFitConflicts, losesGuestTimes } from '../../utils/schedulingAvailability';
import { useFileStore } from '../../stores/fileStore';
import { compressImageForUpload, convertHeicToPng, isHeicFile } from '../../utils/imageConversion';
import { takeQueuedGuestFiles } from '../../utils/schedulingGuestFiles';
import { getUserPreferences } from '../../utils/userPreferences';
import { UploadOptionsModal } from '../components/UploadOptionsModal';
import { GrabDocsAttachPicker } from '../email-sync/_components/GrabDocsAttachPicker';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DAY_LABELS: Record<(typeof DAYS)[number], string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};
const INTERVALS = [15, 30, 45, 60];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_GUEST_FILES = 5;

type PendingFile = { fileId: number; name: string };
type LocalAsset = { uri: string; name: string; type: string; size?: number };

type Interval = { start: string; end: string };
type Hours = Record<string, Interval[]>;
type DateHours = Record<string, Interval[]>;
type AvailabilityMode = 'weekly' | 'specific_dates' | 'weekly_with_overrides';
type AvailabilityConflict = {
  code: string;
  message: string;
  dates?: string[];
  details?: string[];
  booking_window_locked?: boolean;
  suggested_booking_window_days?: number;
  blocking?: boolean;
};

function parseIsoDateParts(value: string): { y: number; m: number; d: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  return { y, m, d };
}

function hostTodayIso(timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function daysBetweenIso(startIso: string, endIso: string): number {
  const a = parseIsoDateParts(startIso);
  const b = parseIsoDateParts(endIso);
  if (!a || !b) return 0;
  return Math.round(
    (Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000,
  );
}

function requiredBookingWindowDays(todayIso: string, targetIso: string): number {
  const delta = daysBetweenIso(todayIso, targetIso);
  if (delta < 0) return 1;
  return Math.max(1, Math.min(365, delta + 1));
}

function openDateKeys(dateHours: DateHours): string[] {
  return Object.entries(dateHours)
    .filter(([, rows]) => Array.isArray(rows) && rows.length > 0)
    .map(([key]) => key)
    .filter((key) => !!parseIsoDateParts(key))
    .sort();
}

function scheduleBoundEndIso(
  mode: AvailabilityMode,
  dateHours: DateHours,
  periodStart: string,
  periodEnd: string,
): string | null {
  let open = openDateKeys(dateHours);
  if (periodStart) open = open.filter((d) => d >= periodStart);
  if (periodEnd) open = open.filter((d) => d <= periodEnd);
  if (mode === 'specific_dates') {
    if (!open.length) return periodEnd || null;
    return open[open.length - 1];
  }
  return periodEnd || null;
}

function weekdayKeyFromIso(iso: string): (typeof DAYS)[number] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const jsDay = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
  return DAYS[(jsDay + 6) % 7];
}

function localAvailabilityConflicts(args: {
  mode: AvailabilityMode;
  weeklyHours?: Hours;
  dateHours: DateHours;
  periodStart: string;
  periodEnd: string;
  windowDays: number;
  timezone: string;
}): AvailabilityConflict[] {
  const { mode, weeklyHours, dateHours, periodStart, periodEnd, windowDays, timezone } = args;
  const conflicts: AvailabilityConflict[] = [];
  const today = hostTodayIso(timezone);
  const days = Math.max(1, Math.min(365, Number(windowDays) || 1));
  const todayParts = parseIsoDateParts(today);
  let windowLast = today;
  if (todayParts) {
    const last = new Date(Date.UTC(todayParts.y, todayParts.m - 1, todayParts.d));
    last.setUTCDate(last.getUTCDate() + (days - 1));
    windowLast = last.toISOString().slice(0, 10);
  }

  if (periodStart && periodEnd && periodEnd < periodStart) {
    conflicts.push({
      code: 'period_inverted',
      message: 'Available until must be on or after Available from.',
      blocking: true,
    });
  }

  if (periodEnd && periodEnd < today) {
    conflicts.push({
      code: 'period_ended',
      message: 'Available until is in the past, so guests will see no times.',
      blocking: false,
    });
  }

  const open = openDateKeys(dateHours);
  const futureOpen = open.filter((d) => d >= today);
  if (mode === 'specific_dates' && open.length === 0) {
    conflicts.push({
      code: 'specific_dates_empty',
      message: 'Specific dates mode has no open dates configured, so guests will see no times.',
      blocking: false,
    });
  } else if (mode === 'specific_dates' && open.length > 0 && futureOpen.length === 0) {
    conflicts.push({
      code: 'specific_dates_all_past',
      message: 'All configured specific dates are in the past, so guests will see no times.',
      blocking: false,
    });
  }

  if (mode === 'specific_dates' && weeklyHours && futureOpen.length > 0) {
    const covered = new Set(
      futureOpen
        .filter((d) => (!periodStart || d >= periodStart) && (!periodEnd || d <= periodEnd))
        .map((d) => weekdayKeyFromIso(d))
        .filter((d): d is (typeof DAYS)[number] => !!d),
    );
    const missing = DAYS.filter(
      (day) => Array.isArray(weeklyHours[day]) && weeklyHours[day].length > 0 && !covered.has(day),
    );
    if (missing.length) {
      const labels = missing.map((day) => DAY_LABELS[day]).join(', ');
      conflicts.push({
        code: 'specific_dates_missing_weekdays',
        message: `Specific dates mode ignores weekly hours. Your weekly schedule includes ${labels}, but none of the upcoming specific dates fall on those days, so guests will not see them. Add those dates explicitly, or switch to Weekly hours.`,
        details: missing.map((day) => DAY_LABELS[day]),
        blocking: false,
      });
    }
  }

  const outside = open.filter((d) => (periodStart && d < periodStart) || (periodEnd && d > periodEnd));
  if (outside.length && (mode === 'specific_dates' || mode === 'weekly_with_overrides')) {
    conflicts.push({
      code: 'period_excludes_dates',
      message: 'Some configured dates fall outside the availability period and will not be offered.',
      dates: outside,
      blocking: false,
    });
  }

  const boundEnd = scheduleBoundEndIso(mode, dateHours, periodStart, periodEnd);
  if (boundEnd && boundEnd >= today && boundEnd > windowLast) {
    const suggested = requiredBookingWindowDays(today, boundEnd);
    conflicts.push({
      code: 'booking_window_excludes_dates',
      message: `Booking window (${days} days) ends on ${windowLast}, before availability through ${boundEnd}. Increase to ${suggested} days to cover those dates, or leave as-is if that is intentional.`,
      suggested_booking_window_days: suggested,
      booking_window_locked: false,
      blocking: false,
    });
  }

  return conflicts;
}

type EventType = {
  id: number;
  name: string;
  public_path: string;
  duration_minutes: number;
  kind: string;
  active: boolean;
  sort_order?: number;
  form_id?: number | null;
  seat_limit?: number | null;
  add_reach_link?: boolean;
  custom_meeting_url?: string | null;
  form_problem?: string | null;
};

function compareEventTypes(a: EventType, b: EventType) {
  const aOrder = typeof a.sort_order === 'number' ? a.sort_order : Number.POSITIVE_INFINITY;
  const bOrder = typeof b.sort_order === 'number' ? b.sort_order : Number.POSITIVE_INFINITY;
  if (aOrder !== bOrder) return aOrder - bOrder;
  return Number(!!b.active) - Number(!!a.active) || b.id - a.id;
}

type Signup = {
  id: number;
  guest_name: string;
  guest_email: string;
  start_time: string;
  status: string;
  form_response_id?: number | null;
  form_response?: Record<string, unknown> | null;
  calendar_event_id?: number | null;
  guest_change_reason?: string | null;
  host_reschedule_request_reason?: string | null;
  host_reschedule_requested_at?: string | null;
  host_reschedule_reminder_at?: string | null;
  host_reschedule_reminder_sent_at?: string | null;
};

function slugFromName(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 255);
}

function kindLabel(kind: string) {
  return kind === 'group' ? 'Group' : 'One-on-one';
}

type TimeTarget =
  | { kind: 'weekly'; day: (typeof DAYS)[number]; index: number; field: 'start' | 'end' }
  | { kind: 'date'; dateKey: string; index: number; field: 'start' | 'end' };
type BoundDateField = 'availabilityStartDate' | 'availabilityEndDate' | 'newDateKey';

function parseTime(value: string): Date {
  const date = new Date();
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  const hours = match ? Number(match[1]) : 9;
  const minutes = match ? Number(match[2]) : 0;
  date.setHours(Number.isFinite(hours) ? hours : 9, Number.isFinite(minutes) ? minutes : 0, 0, 0);
  return date;
}

function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Display HH:mm as 12-hour with AM/PM (storage stays 24h). */
function formatTime12hr(value: string): string {
  if (!value || typeof value !== 'string') return '';
  const match = value.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return value;
  let h = Number(match[1]);
  const mins = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(mins)) return value;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(mins).padStart(2, '0')} ${ampm}`;
}

function answerLines(response: Record<string, unknown> | null | undefined) {
  if (!response) return [];
  return Object.entries(response).map(([key, value]) => {
    const text = value != null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
    return { key, text };
  });
}

export default function CalendarSchedulingScreen() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const listBottomPad = persistentBottomNavContentPad(insets.bottom);
  const router = useRouter();
  const [types, setTypes] = useState<EventType[]>([]);
  const [forms, setForms] = useState<{ id: number; title: string }[]>([]);
  const [hours, setHours] = useState<Hours>({});
  const [availabilityMode, setAvailabilityMode] = useState<AvailabilityMode>('weekly');
  const [dateHours, setDateHours] = useState<DateHours>({});
  const [availabilityStartDate, setAvailabilityStartDate] = useState('');
  const [availabilityEndDate, setAvailabilityEndDate] = useState('');
  const [savedAvailabilityStartDate, setSavedAvailabilityStartDate] = useState('');
  const [savedAvailabilityEndDate, setSavedAvailabilityEndDate] = useState('');
  const [newDateKey, setNewDateKey] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [interval, setInterval] = useState('30');
  const [notice, setNotice] = useState('0');
  const [windowDays, setWindowDays] = useState('60');
  const [bufferBefore, setBufferBefore] = useState('0');
  const [bufferAfter, setBufferAfter] = useState('0');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [duration, setDuration] = useState('30');
  const [seatLimit, setSeatLimit] = useState('5');
  const [addReach, setAddReach] = useState(true);
  const [meetingLink, setMeetingLink] = useState('');
  const [kind, setKind] = useState<'one_on_one' | 'group'>('one_on_one');
  const [formId, setFormId] = useState<number | null>(null);
  const [formPickerOpen, setFormPickerOpen] = useState(false);
  const [timeTarget, setTimeTarget] = useState<TimeTarget | null>(null);
  const [boundDateField, setBoundDateField] = useState<BoundDateField | null>(null);
  const [timePickerNonce, setTimePickerNonce] = useState(0);
  const [datePickerNonce, setDatePickerNonce] = useState(0);
  const [pickerDate, setPickerDate] = useState(() => new Date());
  const [selectedType, setSelectedType] = useState<number | null>(null);
  const [accessTypeId, setAccessTypeId] = useState<number | null>(null);
  const [signups, setSignups] = useState<Signup[]>([]);
  const [requestRescheduleTarget, setRequestRescheduleTarget] = useState<{
    typeId: number;
    bookingId: number;
    guestName: string;
    startTime: string;
  } | null>(null);
  const [requestRescheduleReason, setRequestRescheduleReason] = useState('');
  const [requestRescheduleRemind, setRequestRescheduleRemind] = useState(false);
  const [requestRescheduleReminderAt, setRequestRescheduleReminderAt] = useState<Date | null>(null);
  const [requestRescheduleLoading, setRequestRescheduleLoading] = useState(false);
  const [savingHours, setSavingHours] = useState(false);
  /** Popup so feedback is visible even when the form is scrolled past the top. */
  const notify = useCallback((title: string, body?: string) => {
    Alert.alert(title, body);
  }, []);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [slotHealth, setSlotHealth] = useState<AvailabilityConflict[]>([]);
  const [slotHealthLoading, setSlotHealthLoading] = useState(false);
  const [slotHealthInfo, setSlotHealthInfo] = useState<{
    window_last_date?: string | null;
    horizon_days?: number;
    horizon_limited?: boolean;
  } | null>(null);
  /** Conflict banner snapshot from the last Save hours click; null while editing. */
  const [saveTimeConflicts, setSaveTimeConflicts] = useState<AvailabilityConflict[] | null>(null);
  const skipSaveConflictClearRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [draftFiles, setDraftFiles] = useState<PendingFile[]>([]);
  const [filesOpen, setFilesOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const uploadSheet = useMinimizableSheet();
  const draftCountRef = useRef(0);
  const resumeFilesRef = useRef(false);
  draftCountRef.current = draftFiles.length;
  const [tab, setTab] = useState<'events' | 'hours'>('events');
  const [eventsView, setEventsView] = useState<'list' | 'detail'>('list');
  const [kbInset, setKbInset] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const scrollHostRef = useRef<View>(null);
  const scrollYRef = useRef(0);
  const keyboardTopRef = useRef(0);
  const kbInsetRef = useRef(0);
  kbInsetRef.current = kbInset;

  const styles = useMemo(() => createStyles(colors), [colors]);

  const refreshSlotHealth = useCallback(async () => {
    setSlotHealthLoading(true);
    try {
      const res = await bookingSlotHealth();
      setSlotHealth(Array.isArray(res?.conflicts) ? res.conflicts : []);
      setSlotHealthInfo(res || null);
    } catch {
      setSlotHealth([]);
      setSlotHealthInfo(null);
    } finally {
      setSlotHealthLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    void refreshSlotHealth();
    const [profile, list, formList] = await Promise.all([
      bookingGetProfile(),
      bookingListEventTypes(),
      bookingListForms(),
    ]);
    const saved = profile.profile || {};
    setTimezone(saved.timezone || 'UTC');
    setHours(saved.weekly_hours || {});
    const mode = saved.availability_mode;
    setAvailabilityMode(
      mode === 'specific_dates' || mode === 'weekly_with_overrides' ? mode : 'weekly'
    );
    setDateHours(saved.date_hours && typeof saved.date_hours === 'object' ? saved.date_hours : {});
    const startBound = saved.availability_start_date || '';
    const endBound = saved.availability_end_date || '';
    setAvailabilityStartDate(startBound);
    setAvailabilityEndDate(endBound);
    setSavedAvailabilityStartDate(startBound);
    setSavedAvailabilityEndDate(endBound);
    setInterval(String(saved.slot_interval_minutes ?? 30));
    setNotice(String(saved.minimum_notice_minutes ?? 0));
    setWindowDays(String(saved.booking_window_days ?? 60));
    setBufferBefore(String(saved.buffer_before_minutes ?? 0));
    setBufferAfter(String(saved.buffer_after_minutes ?? 0));
    setTypes(list.event_types || []);
    setForms(formList.forms || []);
  }, [refreshSlotHealth]);

  React.useEffect(() => {
    load().catch(() => notify('Scheduling', 'Could not load scheduling.'));
  }, [load, notify]);

  const revealFocusedField = useCallback(() => {
    const delay = kbInsetRef.current > 0 ? 40 : 280;
    setTimeout(() => {
      const focused = TextInput.State.currentlyFocusedInput() as {
        measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void;
      } | null;
      const keyboardTop = keyboardTopRef.current;
      if (!focused?.measureInWindow || keyboardTop <= 0) return;
      focused.measureInWindow((_x, y, _width, height) => {
        const overlap = y + height + 24 - keyboardTop;
        if (overlap > 1) {
          scrollRef.current?.scrollTo({ y: scrollYRef.current + overlap, animated: true });
        }
      });
    }, delay);
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = (event: { endCoordinates: { screenY: number; height: number } }) => {
      const screenY = event.endCoordinates.screenY;
      const height = event.endCoordinates.height;
      keyboardTopRef.current = screenY;
      const host = scrollHostRef.current;
      if (!host) {
        setKbInset(Math.max(0, Math.round(height)));
        return;
      }
      host.measureInWindow((_x, y, _w, h) => {
        const bottom = y + h;
        let inset = bottom > 0 && screenY > 0 ? bottom - screenY : height;
        if (height > 0) inset = Math.min(Math.max(0, inset), height);
        setKbInset(Math.max(0, Math.round(inset)));
      });
    };
    const onHide = () => {
      keyboardTopRef.current = 0;
      setKbInset(0);
    };
    const showSub = Keyboard.addListener(showEvent, onShow);
    const hideSub = Keyboard.addListener(hideEvent, onHide);
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (kbInset <= 0) return;
    const timer = setTimeout(() => revealFocusedField(), 60);
    return () => clearTimeout(timer);
  }, [kbInset, revealFocusedField]);

  const setDayIntervals = (day: string, next: Interval[]) => setHours({ ...hours, [day]: next });

  const applyPickedTime = useCallback((target: TimeTarget, date: Date) => {
    const next = formatTime(date);
    if (target.kind === 'weekly') {
      setHours((current) => {
        const intervals = current[target.day] || [];
        return {
          ...current,
          [target.day]: intervals.map((item, itemIndex) =>
            itemIndex === target.index ? { ...item, [target.field]: next } : item,
          ),
        };
      });
      return;
    }
    setDateHours((current) => {
      const intervals = current[target.dateKey] || [];
      return {
        ...current,
        [target.dateKey]: intervals.map((item, itemIndex) =>
          itemIndex === target.index ? { ...item, [target.field]: next } : item,
        ),
      };
    });
  }, []);

  const openTimePickerFor = (target: TimeTarget, value: string) => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: parseTime(value),
        mode: 'time',
        is24Hour: false,
        onChange: (event, date) => {
          if (event.type !== 'set' || !date) return;
          applyPickedTime(target, date);
        },
      });
      return;
    }
    setPickerDate(parseTime(value));
    setTimeTarget(target);
    setTimePickerNonce((nonce) => nonce + 1);
  };

  const openTimePicker = (day: (typeof DAYS)[number], index: number, field: 'start' | 'end', value: string) => {
    openTimePickerFor({ kind: 'weekly', day, index, field }, value);
  };

  const openDateHoursTimePicker = (dateKey: string, index: number, field: 'start' | 'end', value: string) => {
    openTimePickerFor({ kind: 'date', dateKey, index, field }, value);
  };

  const parseBoundDate = (value: string) => {
    const parts = parseIsoDateParts(value);
    if (!parts) return new Date();
    return new Date(parts.y, parts.m - 1, parts.d);
  };

  const applyBoundDate = (field: BoundDateField, date: Date) => {
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    if (field === 'availabilityStartDate') setAvailabilityStartDate(iso);
    else if (field === 'availabilityEndDate') setAvailabilityEndDate(iso);
    else setNewDateKey(iso);
  };

  const openBoundDatePicker = (field: BoundDateField, value: string) => {
    const current = parseBoundDate(value);
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current,
        mode: 'date',
        onChange: (event, date) => {
          if (event.type !== 'set' || !date) return;
          applyBoundDate(field, date);
        },
      });
      return;
    }
    setPickerDate(current);
    setBoundDateField(field);
    setDatePickerNonce((nonce) => nonce + 1);
  };

  const formTitle = forms.find((form) => form.id === formId)?.title || 'No form';
  const slugInvalid = !!slug && !SLUG_RE.test(slug);

  const todayIso = hostTodayIso(timezone);
  const openDateCount = Object.values(dateHours).filter((rows) => Array.isArray(rows) && rows.length > 0).length;
  const futureOpenDateCount = Object.entries(dateHours).filter(
    ([key, rows]) => key >= todayIso && Array.isArray(rows) && rows.length > 0,
  ).length;

  const availabilityConflicts = useMemo(
    () => [
      ...localAvailabilityConflicts({
        mode: availabilityMode,
        weeklyHours: hours,
        dateHours,
        periodStart: availabilityStartDate,
        periodEnd: availabilityEndDate,
        windowDays: Number(windowDays) || 1,
        timezone,
      }),
      ...localSlotFitConflicts({
        mode: availabilityMode,
        weeklyHours: hours,
        dateHours,
        periodStart: availabilityStartDate,
        periodEnd: availabilityEndDate,
        windowDays: Number(windowDays) || 1,
        slotInterval: Number(interval) || 30,
        noticeMinutes: Number(notice) || 0,
        eventTypes: types,
        timezone,
      }),
    ],
    [availabilityMode, hours, dateHours, availabilityStartDate, availabilityEndDate, windowDays, interval, notice, types, timezone],
  );
  // Drop save-time banners when the hours form changes (not while applying a save response).
  useEffect(() => {
    if (skipSaveConflictClearRef.current) {
      skipSaveConflictClearRef.current = false;
      return;
    }
    setSaveTimeConflicts(null);
  }, [
    availabilityMode,
    hours,
    dateHours,
    availabilityStartDate,
    availabilityEndDate,
    windowDays,
    interval,
    notice,
    bufferBefore,
    bufferAfter,
  ]);
  const displayConflicts = saveTimeConflicts || [];
  /** One banner only — prefer a blocking conflict over warnings. */
  const primaryConflict = useMemo(
    () => displayConflicts.find((c) => c.blocking) || displayConflicts[0] || null,
    [displayConflicts],
  );
  const saveSuggestedWindowDays = displayConflicts.reduce<number | null>((max, c) => {
    if (c.suggested_booking_window_days == null) return max;
    const next = Number(c.suggested_booking_window_days);
    if (!Number.isFinite(next)) return max;
    return max == null ? next : Math.max(max, next);
  }, null);
  const windowNeedsSync =
    saveTimeConflicts != null &&
    saveSuggestedWindowDays != null &&
    (Number(windowDays) || 0) < saveSuggestedWindowDays;

  const previewSettings = {
    weekly_hours: hours,
    availability_mode: availabilityMode,
    date_hours: dateHours,
    availability_start_date: availabilityStartDate || null,
    availability_end_date: availabilityEndDate || null,
    timezone,
    slot_interval_minutes: Number(interval) || 30,
    minimum_notice_minutes: Number(notice) || 0,
    booking_window_days: Number(windowDays) || 1,
    buffer_before_minutes: Number(bufferBefore) || 0,
    buffer_after_minutes: Number(bufferAfter) || 0,
  };

  const snapshotHoursConflicts = (extra: AvailabilityConflict[] = []) => {
    const seen = new Set<string>();
    const out: AvailabilityConflict[] = [];
    for (const conflict of [...availabilityConflicts, ...extra]) {
      if (seen.has(conflict.code)) continue;
      seen.add(conflict.code);
      out.push(conflict);
    }
    return out;
  };

  const saveHours = async () => {
    const blocking = availabilityConflicts.find((c) => c.blocking);
    if (blocking) {
      // Show conflict at top on Save only (kept inline so it stays while editing hours).
      setSaveTimeConflicts(snapshotHoursConflicts());
      return;
    }
    const zeroTimes = availabilityConflicts.filter(losesGuestTimes);
    if (zeroTimes.length) {
      const proceed = await new Promise<boolean>((resolve) => {
        Alert.alert(
          'Guests will lose times',
          `${zeroTimes.map((c) => `• ${c.message}`).join('\n\n')}\n\nSave anyway?`,
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Save', onPress: () => resolve(true) },
          ]
        );
      });
      if (!proceed) {
        setSaveTimeConflicts(snapshotHoursConflicts());
        return;
      }
    }
    if (availabilityMode === 'specific_dates' && (openDateCount === 0 || futureOpenDateCount === 0)) {
      const proceed = await new Promise<boolean>((resolve) => {
        Alert.alert(
          futureOpenDateCount === 0 && openDateCount > 0 ? 'Dates are in the past' : 'No open dates',
          futureOpenDateCount === 0 && openDateCount > 0
            ? 'All configured specific dates are in the past. Guests will see no available times. Save anyway?'
            : 'Specific dates mode has no open dates configured. Guests will see no available times. Save anyway?',
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Save', onPress: () => resolve(true) },
          ]
        );
      });
      if (!proceed) return;
    }
    if (availabilityEndDate && availabilityEndDate < todayIso) {
      const proceed = await new Promise<boolean>((resolve) => {
        Alert.alert(
          'Period ended',
          'Available until is in the past. Guests will see no available times. Save anyway?',
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Save', onPress: () => resolve(true) },
          ]
        );
      });
      if (!proceed) return;
    }
    try {
      const impact = await bookingPeriodImpact({
        availability_start_date: availabilityStartDate || null,
        availability_end_date: availabilityEndDate || null,
        availability_mode: availabilityMode,
        date_hours: dateHours,
        weekly_hours: hours,
      });
      const affected = Number(impact?.affected_bookings || 0);
      if (affected > 0) {
        const proceed = await new Promise<boolean>((resolve) => {
          Alert.alert(
            'Existing bookings outside schedule',
            `${affected} upcoming confirmed booking${affected === 1 ? '' : 's'} fall outside this schedule. Those bookings will remain scheduled unless you cancel them. Save anyway?`,
            [
              { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Save', onPress: () => resolve(true) },
            ]
          );
        });
        if (!proceed) return;
      }
    } catch {
      // Allow save; server validates period shape.
    }
    setSavingHours(true);
    try {
      const res = await bookingUpdateProfile({
        weekly_hours: hours,
        availability_mode: availabilityMode,
        date_hours: dateHours,
        availability_start_date: availabilityStartDate || null,
        availability_end_date: availabilityEndDate || null,
        slot_interval_minutes: Number(interval),
        minimum_notice_minutes: Number(notice),
        booking_window_days: Number(windowDays),
        buffer_before_minutes: Number(bufferBefore),
        buffer_after_minutes: Number(bufferAfter),
      });
      const saved = res?.profile;
      const patchesFormFields =
        saved?.booking_window_days != null ||
        (saved?.date_hours != null && typeof saved.date_hours === 'object');
      if (patchesFormFields) skipSaveConflictClearRef.current = true;
      if (saved?.booking_window_days != null) {
        setWindowDays(String(saved.booking_window_days));
      }
      if (saved?.date_hours && typeof saved.date_hours === 'object') {
        setDateHours(saved.date_hours);
      }
      setSavedAvailabilityStartDate(availabilityStartDate);
      setSavedAvailabilityEndDate(availabilityEndDate);
      const savedParts: string[] = [];
      if (res?.window_adjusted) {
        savedParts.push(
          `Booking window set to ${saved?.booking_window_days} days so it reaches your availability dates.`,
        );
      }
      let postSaveConflicts: AvailabilityConflict[] = [];
      try {
        const health = await bookingSlotHealth();
        const healthConflicts = Array.isArray(health?.conflicts) ? health.conflicts : [];
        setSlotHealth(healthConflicts);
        setSlotHealthInfo(health || null);
        postSaveConflicts = snapshotHoursConflicts(
          healthConflicts.map((c) => ({
            ...c,
            message: `${c.message} (Checked against your saved schedule; save to recheck.)`,
          })),
        );
        setSaveTimeConflicts(postSaveConflicts);
      } catch {
        setSlotHealth([]);
        setSlotHealthInfo(null);
        postSaveConflicts = snapshotHoursConflicts();
        setSaveTimeConflicts(postSaveConflicts);
      }
      const topConflict = postSaveConflicts.find((c) => c.blocking) || postSaveConflicts[0];
      if (topConflict?.message) savedParts.push(topConflict.message);
      notify('Schedule saved', savedParts.length ? savedParts.join('\n\n') : undefined);
    } catch (err: any) {
      notify('Could not save schedule', err?.response?.data?.error || 'Could not save hours.');
    } finally {
      setSavingHours(false);
    }
  };

  const addDraftFiles = (next: PendingFile[]) => {
    setDraftFiles((current) => {
      const merged = [...current];
      for (const file of next) {
        if (merged.length >= MAX_GUEST_FILES) break;
        if (merged.some((item) => item.fileId === file.fileId)) continue;
        merged.push(file);
      }
      return merged;
    });
  };

  const uploadLocalAssets = async (assets: LocalAsset[]) => {
    const room = MAX_GUEST_FILES - draftCountRef.current;
    if (room <= 0 || !assets.length) return;
    setUploadingFiles(true);
    try {
      const prefs = await getUserPreferences();
      const added: PendingFile[] = [];
      for (const asset of assets.slice(0, room)) {
        if (asset.size && asset.size > 10 * 1024 * 1024) {
          notify('Upload', 'Each file must be 10 MB or smaller.');
          continue;
        }
        let file: LocalAsset = {
          uri: asset.uri,
          name: asset.name || 'file',
          type: asset.type || 'application/octet-stream',
          size: asset.size,
        };
        if (isHeicFile(file)) file = await convertHeicToPng(file);
        if (prefs.file_management.compress_images) {
          file = await compressImageForUpload(file, true);
        }
        const form = new FormData();
        form.append('file', {
          uri: file.uri,
          name: file.name,
          type: file.type || 'application/octet-stream',
        } as any);
        const response = await apiService.uploadFileWithProgressPolling(form, undefined, { filename: file.name });
        const fileId = (response as { file?: { id?: number } }).file?.id;
        if (!fileId) {
          notify('Upload', 'Upload finished without a file.');
          continue;
        }
        added.push({ fileId, name: file.name });
      }
      if (added.length) addDraftFiles(added);
    } catch (err: any) {
      notify('Upload', err?.response?.data?.error || err?.message || 'Could not upload that file.');
    } finally {
      setUploadingFiles(false);
    }
  };

  const openGuestUploadOptions = () => {
    if (uploadingFiles || draftCountRef.current >= MAX_GUEST_FILES) return;
    setFilesOpen(false);
    setTimeout(() => uploadSheet.open(), 300);
  };

  const runGuestUpload = (work: () => Promise<LocalAsset[] | null>) => {
    if (uploadingFiles) return;
    uploadSheet.close();
    setTimeout(() => {
      void (async () => {
        try {
          const assets = await work();
          if (assets?.length) await uploadLocalAssets(assets);
        } catch (err: any) {
          notify('Upload', err?.message || 'Could not upload that file.');
        } finally {
          setFilesOpen(true);
        }
      })();
    }, 500);
  };

  const handleGuestUploadFiles = () => {
    if (useFileStore.getState().isDocumentPickerOpen || uploadingFiles) return;
    runGuestUpload(async () => {
      await useFileStore.getState().forceResetDocumentPicker();
      useFileStore.getState().setDocumentPickerOpen(true);
      try {
        const assets = await pickDocumentsLikeFilesScreen();
        if (!assets?.length) return null;
        return assets.map((asset) => ({
          uri: asset.uri,
          name: asset.name || 'file',
          type: asset.mimeType || 'application/octet-stream',
          size: asset.size,
        }));
      } finally {
        useFileStore.getState().setDocumentPickerOpen(false);
      }
    });
  };

  const handleGuestUploadCamera = () => {
    if (uploadingFiles || draftCountRef.current >= MAX_GUEST_FILES) return;
    uploadSheet.close();
    resumeFilesRef.current = true;
    router.push({ pathname: '/scanner', params: { returnTo: 'scheduling-guest' } });
  };

  useFocusEffect(
    useCallback(() => {
      const queued = takeQueuedGuestFiles();
      if (queued.length) addDraftFiles(queued);
      if (queued.length || resumeFilesRef.current) {
        resumeFilesRef.current = false;
        setFilesOpen(true);
      }
    }, []),
  );

  const handleGuestUploadGallery = () => {
    if (useFileStore.getState().isImagePickerOpen || uploadingFiles) return;
    runGuestUpload(async () => {
      useFileStore.getState().setImagePickerOpen(true);
      try {
        const assets = await pickGalleryImagesLikeFilesScreen();
        if (!assets?.length) return null;
        return assets.map((asset) => ({
          uri: asset.uri,
          name: asset.name || 'image.jpg',
          type: asset.mimeType || 'image/jpeg',
        }));
      } finally {
        useFileStore.getState().setImagePickerOpen(false);
      }
    });
  };

  const handleGuestUploadByLink = () => {
    uploadSheet.close();
    resumeFilesRef.current = true;
    router.push('/upload-by-link-code');
  };

  const createType = async () => {
    setCreating(true);
    try {
      const created = await bookingCreateEventType({
        name,
        slug: slug.toLowerCase(),
        duration_minutes: Number(duration) || 30,
        kind,
        seat_limit: kind === 'group' ? Number(seatLimit) || 1 : null,
        form_id: formId,
        add_reach_link: addReach,
        custom_meeting_url: addReach ? '' : meetingLink.trim(),
      });
      const createdType = created?.event_type as
        | { id?: number; slug?: string; public_path?: string }
        | undefined;
      const typeId = createdType?.id;
      const failedNames: string[] = [];
      if (typeId) {
        for (const file of draftFiles) {
          try {
            await bookingAttachEventFile(typeId, file.fileId);
          } catch {
            failedNames.push(file.name);
          }
        }
      }
      const requestedSlug = slug.toLowerCase();
      setName('');
      setSlug('');
      setSlugEdited(false);
      setAddReach(true);
      setMeetingLink('');
      setDraftFiles([]);
      const createdNote =
        createdType?.public_path && createdType.slug && createdType.slug !== requestedSlug
          ? `Your booking link is ${createdType.public_path}.`
          : undefined;
      notify(
        'Event type created',
        failedNames.length
          ? `${createdNote ? `${createdNote} ` : ''}Could not attach: ${failedNames.join(', ')}.`
          : createdNote,
      );
      await load();
    } catch (err: any) {
      notify(
        'Could not create event type',
        err?.response?.data?.error || 'Could not create this event type.',
      );
    } finally {
      setCreating(false);
    }
  };

  const selected = types.find((item) => item.id === selectedType) || null;
  const showTabs = eventsView === 'list';
  const title = eventsView === 'detail' ? (selected?.name || 'Event') : 'Scheduling';
  const listedTypes = useMemo(
    () => [...types].sort(compareEventTypes),
    [types],
  );

  const moveEventType = useCallback(
    async (typeId: number, direction: -1 | 1) => {
      if (reordering) return;
      const ordered = [...types].sort(compareEventTypes);
      const index = ordered.findIndex((item) => item.id === typeId);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= ordered.length) return;
      const next = [...ordered];
      const [picked] = next.splice(index, 1);
      next.splice(nextIndex, 0, picked);
      setTypes(next.map((item, sortOrder) => ({ ...item, sort_order: sortOrder })));
      setReordering(true);
      try {
        const response = await bookingReorderEventTypes(next.map((item) => item.id));
        setTypes(response.event_types || next);
      } catch (err: any) {
        Alert.alert('Scheduling', err?.response?.data?.error || 'Could not reorder these event types.');
        await load();
      } finally {
        setReordering(false);
      }
    },
    [load, reordering, types],
  );

  const toggleEventActive = useCallback(
    (item: EventType, opts?: { leaveDetail?: boolean }) => {
      const nextActive = !item.active;
      const request = nextActive
        ? bookingUpdateEventType(item.id, { ...item, active: true })
        : bookingDeactivateEventType(item.id);
      void request
        .then(async () => {
          await load();
          if (!nextActive && opts?.leaveDetail) setEventsView('list');
        })
        .catch((err: any) =>
          Alert.alert(
            'Scheduling',
            err?.response?.data?.error ||
              (nextActive
                ? 'Could not activate this event type.'
                : 'Could not deactivate this event type.'),
          ),
        );
    },
    [load],
  );

  const openDetail = (item: EventType) => {
    setSelectedType(item.id);
    setSignups([]);
    setEventsView('detail');
    bookingListSignups(item.id)
      .then((data) => setSignups(data.signups || []))
      .catch(() => Alert.alert('Scheduling', 'Could not load signups.'));
  };

  const goBack = () => {
    if (eventsView !== 'list') {
      setEventsView('list');
      return;
    }
    router.back();
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={styles.header}>
        <AppBackButton onPress={goBack} />
        <AppHeaderTitle>{title}</AppHeaderTitle>
        <View style={{ width: 40 }} />
      </View>
      {showTabs ? (
        <View style={styles.tabs}>
          {([
            ['events', 'Events'],
            ['hours', 'Hours'],
          ] as const).map(([key, label]) => {
            const on = tab === key;
            return (
              <TouchableOpacity
                key={key}
                style={[styles.tab, on && styles.tabOn]}
                onPress={() => setTab(key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.tabText, on && styles.tabTextOn]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
      <View ref={scrollHostRef} style={styles.scrollHost}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[styles.body, { paddingBottom: Math.max(listBottomPad, 48 + kbInset) }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        nestedScrollEnabled
        scrollEventThrottle={16}
        onScroll={(event) => {
          scrollYRef.current = event.nativeEvent.contentOffset.y;
        }}
      >
        {primaryConflict ? (
          <View style={[styles.conflictBanner, primaryConflict.blocking && styles.conflictBannerBlocking, styles.topConflictBanner]}>
            <Text style={[styles.conflictText, primaryConflict.blocking && styles.conflictTextBlocking]}>
              {primaryConflict.message}
            </Text>
            {primaryConflict.details?.slice(0, 5).map((line) => (
              <Text key={line} style={styles.conflictDates}>• {line}</Text>
            ))}
            {primaryConflict.dates?.length ? (
              <Text style={styles.conflictDates}>
                Dates: {primaryConflict.dates.slice(0, 8).join(', ')}
                {primaryConflict.dates.length > 8 ? '…' : ''}
              </Text>
            ) : null}
          </View>
        ) : null}

        {tab === 'hours' && eventsView === 'list' ? (
        <>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Availability schedule</Text>
          <View style={styles.modeRow}>
            {(
              [
                { value: 'weekly' as const, label: 'Weekly', help: 'Offer appointments on a recurring weekly schedule.' },
                { value: 'specific_dates' as const, label: 'Specific dates', help: 'Offer appointments only on the dates you select. These dates do not repeat weekly.' },
                { value: 'weekly_with_overrides' as const, label: 'Weekly + overrides', help: 'Use your regular weekly hours, with the ability to open or close individual dates.' },
              ] as const
            ).map((option) => {
              const on = availabilityMode === option.value;
              return (
                <TouchableOpacity
                  key={option.value}
                  style={[styles.modeChip, on && styles.chipOn]}
                  onPress={() => setAvailabilityMode(option.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={option.label}
                  accessibilityHint={option.help}
                >
                  <Text style={[styles.modeChipText, on && styles.chipTextOn]} numberOfLines={2}>
                    {option.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {availabilityMode !== 'specific_dates' ? (
            <>
              <Text style={[styles.label, { marginTop: 8 }]}>Weekly hours</Text>
              {DAYS.map((day) => {
                const intervals = hours[day] || [];
                const open = intervals.length > 0;
                return (
                  <View key={day} style={styles.dayBlock}>
                    <View style={styles.dayHeader}>
                      <TouchableOpacity
                        style={styles.dayToggle}
                        onPress={() => {
                          if (open) setDayIntervals(day, []);
                          else setDayIntervals(day, [{ start: '09:00', end: '17:00' }]);
                        }}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: open }}
                        accessibilityLabel={`${DAY_LABELS[day]} available`}
                      >
                        <Ionicons
                          name={open ? 'checkbox' : 'square-outline'}
                          size={22}
                          color={open ? '#2563eb' : colors.textSecondary}
                        />
                        <Text style={styles.dayLabel}>{DAY_LABELS[day]}</Text>
                      </TouchableOpacity>
                      {!open ? <Text style={styles.unavailable}>Unavailable</Text> : null}
                    </View>
                    {open ? (
                      <View style={styles.intervalCol}>
                        {intervals.map((row, index) => (
                          <View key={`${day}-${index}`} style={styles.intervalRow}>
                            <TouchableOpacity
                              style={styles.time}
                              onPress={() => openTimePicker(day, index, 'start', row.start)}
                              accessibilityRole="button"
                              accessibilityLabel={`${DAY_LABELS[day]} start`}
                            >
                              <Text style={styles.timeText}>{formatTime12hr(row.start)}</Text>
                            </TouchableOpacity>
                            <Text style={styles.dash}>–</Text>
                            <TouchableOpacity
                              style={styles.time}
                              onPress={() => openTimePicker(day, index, 'end', row.end)}
                              accessibilityRole="button"
                              accessibilityLabel={`${DAY_LABELS[day]} end`}
                            >
                              <Text style={styles.timeText}>{formatTime12hr(row.end)}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => setDayIntervals(day, intervals.filter((_, itemIndex) => itemIndex !== index))}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={`Remove ${DAY_LABELS[day]} hours`}
                              style={styles.removeBtn}
                            >
                              <Ionicons name="close" size={20} color={colors.textSecondary} />
                            </TouchableOpacity>
                          </View>
                        ))}
                        <TouchableOpacity
                          onPress={() => setDayIntervals(day, [...intervals, { start: '13:00', end: '17:00' }])}
                        >
                          <Text style={styles.link}>Add hours</Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </>
          ) : null}

          {(availabilityMode === 'specific_dates' || availabilityMode === 'weekly_with_overrides') ? (
            <View style={{ marginTop: 12 }}>
              <Text style={styles.label}>
                {availabilityMode === 'specific_dates' ? 'Specific dates' : 'Date overrides'}
              </Text>
              {availabilityMode === 'specific_dates' ? (
                <Text style={styles.conflictHint}>
                  Guests only see the dates listed here. Weekly hours are ignored — to offer Fridays, add each Friday date (or switch to Weekly).
                </Text>
              ) : null}
              <TouchableOpacity style={styles.pickerField} onPress={() => openBoundDatePicker('newDateKey', newDateKey)}>
                <Text style={styles.pickerValue}>{newDateKey || 'Pick a date'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ marginTop: 8 }}
                onPress={() => {
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDateKey)) {
                    Alert.alert('Date', 'Pick a date first');
                    return;
                  }
                  if (dateHours[newDateKey] !== undefined) {
                    setNewDateKey('');
                    return;
                  }
                  setDateHours({
                    ...dateHours,
                    [newDateKey]:
                      availabilityMode === 'weekly_with_overrides'
                        ? []
                        : [{ start: '09:00', end: '17:00' }],
                  });
                  setNewDateKey('');
                }}
              >
                <Text style={styles.link}>Add date</Text>
              </TouchableOpacity>
              {Object.keys(dateHours)
                .sort()
                .map((dayKey) => {
                  const intervals = dateHours[dayKey] || [];
                  const closed = intervals.length === 0;
                  return (
                    <View key={dayKey} style={styles.dateBlock}>
                      <View style={styles.dateLabelRow}>
                        <Text style={styles.dayLabel}>{dayKey}</Text>
                        <TouchableOpacity
                          onPress={() => {
                            const next = { ...dateHours };
                            delete next[dayKey];
                            setDateHours(next);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${dayKey} and all hours on that date`}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Ionicons name="trash-outline" size={18} color="#dc2626" />
                        </TouchableOpacity>
                      </View>
                      {availabilityMode === 'weekly_with_overrides' ? (
                        <TouchableOpacity
                          onPress={() =>
                            setDateHours({
                              ...dateHours,
                              [dayKey]: closed ? [{ start: '09:00', end: '17:00' }] : [],
                            })
                          }
                        >
                          <Text style={styles.link}>{closed ? 'Mark available' : 'Mark unavailable'}</Text>
                        </TouchableOpacity>
                      ) : null}
                      {closed ? (
                        <Text style={styles.unavailable}>Unavailable</Text>
                      ) : (
                        <View style={styles.intervalCol}>
                          {intervals.map((row, index) => (
                            <View key={`${dayKey}-${index}`} style={styles.intervalRow}>
                              <TouchableOpacity
                                style={styles.time}
                                onPress={() => openDateHoursTimePicker(dayKey, index, 'start', row.start)}
                              >
                                <Text style={styles.timeText}>{formatTime12hr(row.start)}</Text>
                              </TouchableOpacity>
                              <Text style={styles.dash}>–</Text>
                              <TouchableOpacity
                                style={styles.time}
                                onPress={() => openDateHoursTimePicker(dayKey, index, 'end', row.end)}
                              >
                                <Text style={styles.timeText}>{formatTime12hr(row.end)}</Text>
                              </TouchableOpacity>
                            </View>
                          ))}
                          <TouchableOpacity
                            onPress={() =>
                              setDateHours({
                                ...dateHours,
                                [dayKey]: [...intervals, { start: '13:00', end: '17:00' }],
                              })
                            }
                          >
                            <Text style={styles.link}>Add hours</Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  );
                })}
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Booking rules</Text>
          <View style={styles.grid}>
            <View style={styles.field}>
              <Text style={styles.label}>Timezone</Text>
              <View style={[styles.pickerField, styles.inputDisabled]}>
                <Text style={styles.pickerValue} numberOfLines={1}>{timezone}</Text>
              </View>
            </View>
            <View style={[styles.field, { width: '100%' }]}>
              <Text style={styles.label}>Offer starts every</Text>
              <View style={styles.chipRow}>
                {INTERVALS.map((minutes) => {
                  const on = interval === String(minutes);
                  return (
                    <TouchableOpacity
                      key={minutes}
                      style={[styles.chip, on && styles.chipOn]}
                      onPress={() => setInterval(String(minutes))}
                    >
                      <Text style={[styles.chipText, on && styles.chipTextOn]}>{minutes}m</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Min notice (min)</Text>
              <TextInput style={styles.input} value={notice} onChangeText={setNotice} keyboardType="number-pad" onFocus={revealFocusedField} />
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Window (days)</Text>
              <TextInput
                style={styles.input}
                value={windowDays}
                onChangeText={setWindowDays}
                keyboardType="number-pad"
                onFocus={revealFocusedField}
              />
              {windowNeedsSync && saveSuggestedWindowDays != null ? (
                <TouchableOpacity onPress={() => setWindowDays(String(saveSuggestedWindowDays))}>
                  <Text style={styles.conflictHint}>
                    Set window to {saveSuggestedWindowDays} days so guests can reach your dates (then Save schedule)
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Buffer before (min)</Text>
              <TextInput style={styles.input} value={bufferBefore} onChangeText={setBufferBefore} keyboardType="number-pad" onFocus={revealFocusedField} />
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Buffer after (min)</Text>
              <TextInput style={styles.input} value={bufferAfter} onChangeText={setBufferAfter} keyboardType="number-pad" onFocus={revealFocusedField} />
            </View>
            <View style={styles.pair}>
              <View style={styles.pairField}>
                <Text style={styles.label}>Available from</Text>
                <TouchableOpacity
                  style={styles.pickerField}
                  onPress={() => openBoundDatePicker('availabilityStartDate', availabilityStartDate)}
                >
                  <Text style={styles.pickerValue}>{availabilityStartDate || 'Optional'}</Text>
                </TouchableOpacity>
                {availabilityStartDate ? (
                  <TouchableOpacity onPress={() => setAvailabilityStartDate('')}>
                    <Text style={styles.link}>Clear</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <View style={styles.pairField}>
                <Text style={styles.label}>Available until</Text>
                <TouchableOpacity
                  style={styles.pickerField}
                  onPress={() => openBoundDatePicker('availabilityEndDate', availabilityEndDate)}
                >
                  <Text style={styles.pickerValue}>{availabilityEndDate || 'Optional'}</Text>
                </TouchableOpacity>
                {availabilityEndDate ? (
                  <TouchableOpacity onPress={() => setAvailabilityEndDate('')}>
                    <Text style={styles.link}>Clear</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          </View>
          <View style={styles.healthRow}>
            {slotHealthLoading ? <ActivityIndicator size="small" color={colors.primary} /> : null}
            <Text style={styles.conflictDates}>
              {slotHealthLoading
                ? 'Checking your calendar for days guests would see as empty…'
                : slotHealthInfo?.horizon_limited
                  ? `Your window runs to ${slotHealthInfo.window_last_date}; days after the first ${slotHealthInfo.horizon_days} are not checked for calendar conflicts.`
                  : ''}
            </Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.hoursActions}>
            <TouchableOpacity style={[styles.button, styles.hoursAction]} onPress={() => void saveHours()} disabled={savingHours}>
              <Text style={styles.buttonText} numberOfLines={1}>{savingHours ? 'Saving…' : 'Save schedule'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.secondaryButton, styles.hoursAction]} onPress={() => setPreviewOpen(true)}>
              <Text style={styles.secondaryButtonText} numberOfLines={1}>Preview calendar</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.unavailable}>
            Saves availability for all event types. Existing booking links pick this up on the next load.
          </Text>
        </View>
        </>
        ) : null}

        {tab === 'events' && eventsView === 'list' ? (
        <>
        <View style={styles.card}>
          <View style={styles.grid}>
            <View style={styles.field}>
              <Text style={styles.label}>Name</Text>
              <TextInput
                style={styles.input}
                placeholder="Intro call"
                placeholderTextColor={colors.textSecondary}
                value={name}
                onChangeText={(value) => {
                  setName(value);
                  if (!slugEdited) setSlug(slugFromName(value));
                }}
                onFocus={revealFocusedField}
              />
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Link slug</Text>
              <TextInput
                style={styles.input}
                placeholder="intro-call"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
                value={slug}
                onChangeText={(value) => {
                  const next = value.toLowerCase();
                  if (!next) {
                    setSlugEdited(false);
                    setSlug(slugFromName(name));
                    return;
                  }
                  setSlugEdited(true);
                  setSlug(next);
                }}
                onFocus={revealFocusedField}
              />
            </View>
          </View>
          <View style={styles.pair}>
            <View style={styles.pairField}>
              <Text style={styles.label}>Duration (min)</Text>
              <TextInput style={styles.input} value={duration} onChangeText={setDuration} keyboardType="number-pad" onFocus={revealFocusedField} />
            </View>
            <View style={styles.pairField}>
              <Text style={styles.label}>Kind</Text>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  style={[styles.chip, kind === 'one_on_one' && styles.chipOn]}
                  onPress={() => setKind('one_on_one')}
                >
                  <Text style={[styles.chipText, kind === 'one_on_one' && styles.chipTextOn]}>1:1</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chip, kind === 'group' && styles.chipOn]}
                  onPress={() => setKind('group')}
                >
                  <Text style={[styles.chipText, kind === 'group' && styles.chipTextOn]}>Group</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
          <View style={styles.pair}>
            {kind === 'group' ? (
              <View style={styles.pairField}>
                <Text style={styles.label}>Seats</Text>
                <TextInput style={styles.input} value={seatLimit} onChangeText={setSeatLimit} keyboardType="number-pad" onFocus={revealFocusedField} />
              </View>
            ) : null}
            <TouchableOpacity style={styles.pairField} onPress={() => setFormPickerOpen(true)}>
              <Text style={styles.label}>Form</Text>
              <View style={styles.pickerField}>
                <Text style={styles.pickerValue} numberOfLines={1}>{formTitle}</Text>
                <Ionicons name="chevron-down" size={18} color={colors.textSecondary} />
              </View>
            </TouchableOpacity>
          </View>
          {slugInvalid ? (
            <Text style={styles.slugError}>Use lowercase letters, numbers, and hyphens, like intro-call.</Text>
          ) : null}
          <View style={styles.reachFilesRow}>
            <TouchableOpacity
              style={styles.checkRow}
              onPress={() => setAddReach((value) => !value)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: addReach }}
            >
              <Ionicons
                name={addReach ? 'checkbox' : 'square-outline'}
                size={22}
                color={addReach ? '#2563eb' : colors.textSecondary}
              />
              <Text style={[styles.checkLabel, styles.reachLabel]} numberOfLines={2}>
                Add a Reach meeting link
              </Text>
            </TouchableOpacity>
            <View style={styles.filesField}>
              <Text style={styles.label}>Files for guests</Text>
              <TouchableOpacity
                style={styles.filesButton}
                onPress={() => setFilesOpen(true)}
                disabled={uploadingFiles}
                accessibilityRole="button"
                accessibilityLabel="Files for guests"
              >
                <Ionicons name="attach" size={18} color={colors.text} />
                <Text style={styles.filesButtonText} numberOfLines={1}>
                  {uploadingFiles
                    ? 'Uploading…'
                    : draftFiles.length
                      ? `Add files (${draftFiles.length})`
                      : 'Add files'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
          {!addReach ? (
            <View style={styles.meetingField}>
              <Text style={styles.label}>External meeting link</Text>
              <TextInput
                style={styles.input}
                value={meetingLink}
                onChangeText={setMeetingLink}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="https://example.com/meeting"
                placeholderTextColor={colors.textSecondary}
                onFocus={revealFocusedField}
              />
              <Text style={styles.unavailable}>Optional. Leave blank to meet in person.</Text>
            </View>
          ) : null}
          <TouchableOpacity
            style={[styles.button, (!name.trim() || !SLUG_RE.test(slug) || creating || uploadingFiles) && styles.buttonDisabled]}
            disabled={!name.trim() || !SLUG_RE.test(slug) || creating || uploadingFiles}
            onPress={() => void createType()}
          >
            <Text style={styles.buttonText}>{creating ? 'Creating…' : 'Create event type'}</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.listTitle}>Event types</Text>
        {listedTypes.length === 0 ? (
          <Text style={styles.empty}>No event types yet. Create one above to get a booking link.</Text>
        ) : (
          listedTypes.map((item, index) => {
            return (
              <View key={item.id} style={styles.card}>
                <View style={styles.typeHead}>
                  <Text style={styles.typeName} numberOfLines={1}>{item.name}</Text>
                  <Text style={styles.badge}>{item.duration_minutes}m</Text>
                  <Text style={styles.badge}>{kindLabel(item.kind)}</Text>
                  {!item.active ? <Text style={styles.badgeMuted}>Inactive</Text> : null}
                </View>
                <Text style={styles.path} numberOfLines={1}>{item.public_path}</Text>
                {item.form_problem ? (
                  <Text style={[styles.conflictText, styles.conflictTextBlocking]}>
                    Form {item.form_problem} — guests can't book
                  </Text>
                ) : null}
                <View style={styles.actionRow}>
                  {listedTypes.length > 1 ? (
                    <>
                      <TouchableOpacity
                        style={[styles.action, (reordering || index === 0) && styles.buttonDisabled]}
                        disabled={reordering || index === 0}
                        onPress={() => void moveEventType(item.id, -1)}
                        accessibilityRole="button"
                        accessibilityLabel={`Move ${item.name} up`}
                      >
                        <Text style={styles.actionText}>Move up</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.action, (reordering || index === listedTypes.length - 1) && styles.buttonDisabled]}
                        disabled={reordering || index === listedTypes.length - 1}
                        onPress={() => void moveEventType(item.id, 1)}
                        accessibilityRole="button"
                        accessibilityLabel={`Move ${item.name} down`}
                      >
                        <Text style={styles.actionText}>Move down</Text>
                      </TouchableOpacity>
                    </>
                  ) : null}
                  <TouchableOpacity
                    style={styles.action}
                    onPress={async () => {
                      const base = FRONTEND_URL.replace(/\/$/, '');
                      await Clipboard.setStringAsync(`${base}${item.public_path}`);
                      notify('Copied', 'Booking link copied.');
                    }}
                  >
                    <Text style={styles.actionText}>Copy</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.action} onPress={() => setAccessTypeId(item.id)}>
                    <Text style={styles.actionText}>Share</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.action} onPress={() => openDetail(item)}>
                    <Text style={styles.actionText}>Signups</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.action} onPress={() => toggleEventActive(item)}>
                    <Text style={item.active ? styles.actionDanger : styles.actionSuccess}>
                      {item.active ? 'Deactivate' : 'Activate'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
        </>
        ) : null}

        {tab === 'events' && eventsView === 'detail' && selected ? (
          <View style={styles.card}>
            <View style={styles.typeHead}>
              <Text style={styles.badge}>{selected.duration_minutes}m</Text>
              <Text style={styles.badge}>{kindLabel(selected.kind)}</Text>
              {!selected.active ? <Text style={styles.badgeMuted}>Inactive</Text> : null}
            </View>
            <Text style={styles.path}>{selected.public_path}</Text>
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={styles.action}
                onPress={async () => {
                  const base = FRONTEND_URL.replace(/\/$/, '');
                  await Clipboard.setStringAsync(`${base}${selected.public_path}`);
                  notify('Copied', 'Booking link copied.');
                }}
              >
                <Text style={styles.actionText}>Copy link</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.action} onPress={() => setAccessTypeId(selected.id)}>
                <Text style={styles.actionText}>Share</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.action}
                onPress={() => toggleEventActive(selected, { leaveDetail: true })}
              >
                <Text style={selected.active ? styles.actionDanger : styles.actionSuccess}>
                  {selected.active ? 'Deactivate' : 'Activate'}
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.sectionTitle}>Signups</Text>
            {signups.length === 0 ? (
              <Text style={styles.unavailable}>No signups yet.</Text>
            ) : (
              signups.map((row) => {
                const answers = answerLines(row.form_response);
                const calendarEventId =
                  typeof row.calendar_event_id === 'number' && row.calendar_event_id > 0
                    ? row.calendar_event_id
                    : null;
                return (
                  <View key={row.id} style={styles.signup}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={[styles.signupName, { flex: 1 }]} numberOfLines={1}>
                        {row.guest_name}
                        <Text style={styles.signupMeta}> · {row.status}</Text>
                      </Text>
                      {calendarEventId != null ? (
                        <ClientsButton itemType="calendar_event" itemId={calendarEventId} allowCreate compact />
                      ) : null}
                    </View>
                    <Text style={styles.signupMeta} numberOfLines={1}>{row.guest_email}</Text>
                    <Text style={styles.signupMeta}>{new Date(row.start_time).toLocaleString()}</Text>
                    {row.host_reschedule_request_reason ? (
                      <Text style={styles.signupMeta} numberOfLines={6}>
                        Another time requested
                        {row.host_reschedule_requested_at
                          ? `\nRequest sent: ${new Date(row.host_reschedule_requested_at).toLocaleString()}`
                          : ''}
                        {row.host_reschedule_reminder_sent_at
                          ? `\nReminder sent: ${new Date(row.host_reschedule_reminder_sent_at).toLocaleString()}`
                          : row.host_reschedule_reminder_at
                            ? `\nReminder if they haven't rebooked: ${new Date(row.host_reschedule_reminder_at).toLocaleString()}`
                            : ''}
                        {`\nReason: ${row.host_reschedule_request_reason}`}
                      </Text>
                    ) : null}
                    {row.guest_change_reason ? (
                      <Text style={styles.signupMeta} numberOfLines={4}>
                        {row.host_reschedule_request_reason ? 'Guest: ' : 'Reason: '}
                        {row.guest_change_reason}
                      </Text>
                    ) : null}
                    {row.status === 'confirmed' && selected && Date.parse(row.start_time) > Date.now() ? (
                      <TouchableOpacity
                        onPress={() => {
                          setRequestRescheduleTarget({
                            typeId: selected.id,
                            bookingId: row.id,
                            guestName: row.guest_name,
                            startTime: row.start_time,
                          });
                          setRequestRescheduleReason('');
                          setRequestRescheduleRemind(false);
                          setRequestRescheduleReminderAt(null);
                        }}
                      >
                        <Text style={styles.link}>Request another time</Text>
                      </TouchableOpacity>
                    ) : null}
                    {answers.map((answer) => (
                      <Text key={answer.key} style={styles.signupMeta} numberOfLines={2}>
                        {answer.key}: {answer.text}
                      </Text>
                    ))}
                    {row.form_response_id && selected.form_id ? (
                      <TouchableOpacity
                        onPress={() =>
                          Linking.openURL(`${FRONTEND_URL}/form-builder/${selected.form_id}?response=${row.form_response_id}`)
                        }
                      >
                        <Text style={styles.link}>Form response</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        ) : null}
      </ScrollView>
      </View>

      <Modal
        visible={previewOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.previewModalCard}>
            <View style={styles.previewModalHeader}>
              <View style={styles.previewModalTitleWrap}>
                <Text style={styles.sectionTitle}>Preview what guests see</Text>
                <Text style={styles.sectionHint}>
                  Pick an event type to see the times guests would get from your current schedule and calendar. This preview does not save anything.
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setPreviewOpen(false)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.previewModalBody} keyboardShouldPersistTaps="handled">
              <GuestPreviewCalendar types={types} settings={previewSettings} />
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={filesOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setFilesOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.sectionTitle}>Files for guests</Text>
            <Text style={styles.sectionHint}>Guests see these beside the calendar. Up to {MAX_GUEST_FILES} files.</Text>
            {draftFiles.length === 0 ? (
              <Text style={styles.empty}>No files yet.</Text>
            ) : (
              draftFiles.map((file) => (
                <View key={file.fileId} style={styles.fileRow}>
                  <Text style={styles.fileName} numberOfLines={1}>{file.name}</Text>
                  <TouchableOpacity
                    onPress={() => setDraftFiles((current) => current.filter((item) => item.fileId !== file.fileId))}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${file.name}`}
                  >
                    <Text style={styles.actionDanger}>Remove</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={styles.action}
                disabled={uploadingFiles || draftFiles.length >= MAX_GUEST_FILES}
                onPress={openGuestUploadOptions}
              >
                <Text style={styles.actionText}>{uploadingFiles ? 'Uploading…' : 'Upload'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.action}
                disabled={uploadingFiles || draftFiles.length >= MAX_GUEST_FILES}
                onPress={() => {
                  setFilesOpen(false);
                  setLibraryOpen(true);
                }}
              >
                <Text style={styles.actionText}>From GrabDocs</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.action} onPress={() => setFilesOpen(false)}>
                <Text style={styles.actionText}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <UploadOptionsModal
        visible={uploadSheet.visible}
        expandNonce={uploadSheet.expandNonce}
        isUploading={uploadingFiles}
        onDismiss={() => {
          uploadSheet.close();
          setFilesOpen(true);
        }}
        onFiles={handleGuestUploadFiles}
        onCamera={handleGuestUploadCamera}
        onGallery={handleGuestUploadGallery}
        onLink={handleGuestUploadByLink}
      />

      <GrabDocsAttachPicker
        visible={libraryOpen}
        onClose={() => {
          setLibraryOpen(false);
          setFilesOpen(true);
        }}
        onAddFiles={(files) => {
          addDraftFiles(files.map((file) => ({ fileId: file.id, name: file.name })));
          setLibraryOpen(false);
          setFilesOpen(true);
        }}
      />

      <AdaptiveListPickerModal
        visible={formPickerOpen}
        onClose={() => setFormPickerOpen(false)}
        title="Form"
        itemCount={forms.length + 1}
      >
        <TouchableOpacity
          style={styles.pickerItem}
          onPress={() => {
            setFormId(null);
            setFormPickerOpen(false);
          }}
        >
          <Text style={styles.pickerItemText}>No form</Text>
          {formId == null ? <Ionicons name="checkmark" size={18} color="#2563eb" /> : null}
        </TouchableOpacity>
        {forms.map((form) => (
          <TouchableOpacity
            key={form.id}
            style={styles.pickerItem}
            onPress={() => {
              setFormId(form.id);
              setFormPickerOpen(false);
            }}
          >
            <Text style={styles.pickerItemText} numberOfLines={1}>{form.title}</Text>
            {formId === form.id ? <Ionicons name="checkmark" size={18} color="#2563eb" /> : null}
          </TouchableOpacity>
        ))}
      </AdaptiveListPickerModal>

      {timeTarget && Platform.OS === 'ios' ? (
        <MinimizableBottomSheet
          visible
          minimizable={false}
          expandNonce={timePickerNonce}
          onClose={() => setTimeTarget(null)}
          title={timeTarget.field === 'start' ? 'Start' : 'End'}
          sheetHeight={300}
        >
          <DateTimePicker
            value={pickerDate}
            mode="time"
            display="spinner"
            is24Hour={false}
            themeVariant={colors.isDark ? 'dark' : 'light'}
            onChange={(_, date) => {
              if (!date) return;
              setPickerDate(date);
              applyPickedTime(timeTarget, date);
            }}
          />
        </MinimizableBottomSheet>
      ) : null}

      {boundDateField && Platform.OS === 'ios' ? (
        <MinimizableBottomSheet
          visible
          minimizable={false}
          expandNonce={datePickerNonce}
          onClose={() => setBoundDateField(null)}
          title="Date"
          sheetHeight={300}
        >
          <DateTimePicker
            value={pickerDate}
            mode="date"
            display="spinner"
            themeVariant={colors.isDark ? 'dark' : 'light'}
            onChange={(_, date) => {
              if (!date) return;
              setPickerDate(date);
              applyBoundDate(boundDateField, date);
            }}
          />
        </MinimizableBottomSheet>
      ) : null}

      <ShareAccessSheet
        visible={accessTypeId != null}
        adapter={accessTypeId != null ? createBookingShareAdapter(accessTypeId) : null}
        onClose={() => setAccessTypeId(null)}
      />

      <Modal
        visible={requestRescheduleTarget != null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!requestRescheduleLoading) setRequestRescheduleTarget(null);
        }}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 }}>
          <View style={[styles.card, { padding: 16 }]}>
            <Text style={styles.sectionTitle}>Request another time</Text>
            <Text style={styles.signupMeta}>
              Ask {requestRescheduleTarget?.guestName || 'the guest'} to pick a new slot. Their current time stays reserved.
            </Text>
            <TextInput
              style={[styles.input, { minHeight: 96, textAlignVertical: 'top', marginTop: 12 }]}
              multiline
              value={requestRescheduleReason}
              onChangeText={setRequestRescheduleReason}
              placeholder="Reason for the guest"
              maxLength={2000}
              editable={!requestRescheduleLoading}
            />
            <RescheduleReminderField
              appointmentStart={requestRescheduleTarget?.startTime}
              enabled={requestRescheduleRemind}
              onEnabledChange={setRequestRescheduleRemind}
              value={requestRescheduleReminderAt}
              onChange={setRequestRescheduleReminderAt}
              disabled={requestRescheduleLoading}
              textColor={colors.text}
              secondaryColor={colors.textSecondary}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 16 }}>
              <TouchableOpacity
                disabled={requestRescheduleLoading}
                onPress={() => setRequestRescheduleTarget(null)}
              >
                <Text style={styles.link}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={requestRescheduleLoading || !requestRescheduleReason.trim()}
                onPress={async () => {
                  if (!requestRescheduleTarget || requestRescheduleLoading) return;
                  if (requestRescheduleRemind && !requestRescheduleReminderAt) {
                    notify('Choose a time', 'Choose when to send the reminder.');
                    return;
                  }
                  setRequestRescheduleLoading(true);
                  try {
                    await bookingRequestReschedule(
                      requestRescheduleTarget.typeId,
                      requestRescheduleTarget.bookingId,
                      requestRescheduleReason.trim(),
                      requestRescheduleRemind && requestRescheduleReminderAt
                        ? requestRescheduleReminderAt.toISOString()
                        : null,
                    );
                    const data = await bookingListSignups(requestRescheduleTarget.typeId);
                    setSignups(data.signups || []);
                    setRequestRescheduleTarget(null);
                    setRequestRescheduleReason('');
                    setRequestRescheduleRemind(false);
                    setRequestRescheduleReminderAt(null);
                    notify(
                      'Request sent',
                      requestRescheduleRemind
                        ? 'The guest will get an email now, and a reminder if they have not rebooked.'
                        : 'The guest will get an email to choose another time.',
                    );
                  } catch (error: any) {
                    notify(
                      'Could not send',
                      error?.response?.data?.error || 'Could not send the reschedule request.',
                    );
                  } finally {
                    setRequestRescheduleLoading(false);
                  }
                }}
              >
                <Text style={styles.link}>
                  {requestRescheduleLoading ? 'Sending…' : 'Send request'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function createStyles(colors: ReturnType<typeof useThemeColors>) {
  return StyleSheet.create({
    safe: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 8,
      paddingBottom: 4,
    },
    scrollHost: { flex: 1 },
    scroll: { flex: 1 },
    body: { paddingHorizontal: 16, paddingBottom: 32, gap: 14 },
    tabs: {
      flexDirection: 'row',
      marginHorizontal: 16,
      marginBottom: 8,
      padding: 3,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.isDark ? '#111827' : '#e5e7eb',
    },
    tab: { flex: 1, alignItems: 'center', borderRadius: 8, paddingVertical: 10 },
    tabOn: {
      backgroundColor: colors.isDark ? colors.surface : '#ffffff',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.isDark ? colors.border : '#d1d5db',
      ...Platform.select({
        ios: {
          shadowColor: '#000',
          shadowOpacity: 0.08,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
        },
        android: { elevation: 1 },
        default: {},
      }),
    },
    tabText: { fontSize: 16, fontWeight: '600', color: colors.textSecondary },
    tabTextOn: { color: colors.text, fontWeight: '700' },
    card: {
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 12,
    },
    sectionTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
    sectionHint: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
    dayBlock: { gap: 8, paddingVertical: 4 },
    dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    dayToggle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    dayLabel: { fontSize: 16, fontWeight: '600', color: colors.text },
    dateBlock: { gap: 8, marginTop: 12 },
    dateLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    unavailable: { fontSize: 15, color: colors.textSecondary },
    intervalCol: { gap: 8 },
    intervalRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    time: {
      flex: 1,
      minWidth: 0,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 10,
      backgroundColor: colors.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
    timeText: {
      fontSize: 16,
      color: colors.text,
      textAlign: 'center',
    },
    dash: { fontSize: 16, color: colors.textSecondary },
    removeBtn: { padding: 4 },
    link: { color: '#2563eb', fontSize: 15, fontWeight: '600' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    pair: { flexDirection: 'row', gap: 12, width: '100%' },
    field: { width: '48%', flexGrow: 1, gap: 6 },
    pairField: { flex: 1, minWidth: 0, gap: 6 },
    label: { fontSize: 14, fontWeight: '600', color: colors.text },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 16,
      color: colors.text,
      backgroundColor: colors.background,
    },
    inputDisabled: { opacity: 0.55 },
    conflictHint: { fontSize: 14, lineHeight: 20, color: '#b45309', marginTop: 4 },
    conflictList: { marginTop: 10, gap: 6 },
    topConflictBanner: { marginBottom: 12 },
    conflictBanner: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: '#f59e0b',
      backgroundColor: colors.isDark ? '#422006' : '#fffbeb',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    conflictBannerBlocking: {
      borderColor: '#ef4444',
      backgroundColor: colors.isDark ? '#450a0a' : '#fef2f2',
    },
    conflictText: { fontSize: 15, lineHeight: 21, color: colors.isDark ? '#fde68a' : '#92400e' },
    conflictTextBlocking: { color: colors.isDark ? '#fecaca' : '#991b1b' },
    conflictDates: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, marginTop: 4 },
    healthRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
    hoursActions: { flexDirection: 'row', alignItems: 'stretch', gap: 8, marginTop: 4 },
    hoursAction: { flex: 1, alignItems: 'center', alignSelf: 'auto', paddingHorizontal: 8 },
    secondaryButton: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      alignSelf: 'flex-start',
      backgroundColor: colors.card,
    },
    secondaryButtonText: { color: colors.text, fontSize: 16, fontWeight: '600', textAlign: 'center' },
    previewModalCard: {
      width: '100%',
      maxWidth: 520,
      maxHeight: '88%',
      borderRadius: 12,
      backgroundColor: colors.card,
      padding: 16,
    },
    previewModalHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 8 },
    previewModalTitleWrap: { flex: 1, minWidth: 0, gap: 4 },
    previewModalBody: { flexGrow: 0 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    modeRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
    modeChip: {
      flex: 1,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 10,
      backgroundColor: colors.background,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 64,
    },
    modeChipText: { fontSize: 14, lineHeight: 18, color: colors.text, textAlign: 'center', fontWeight: '600' },
    chip: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: colors.background,
    },
    chipOn: { borderColor: '#2563eb', backgroundColor: colors.isDark ? '#1e3a5f' : '#eff6ff' },
    chipText: { fontSize: 15, color: colors.text },
    chipTextOn: { color: '#2563eb', fontWeight: '700' },
    button: { backgroundColor: '#2563eb', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignSelf: 'flex-start' },
    buttonDisabled: { opacity: 0.5 },
    buttonText: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
    slugError: { fontSize: 14, lineHeight: 20, color: '#dc2626' },
    pickerField: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 12,
      backgroundColor: colors.background,
    },
    pickerValue: { flex: 1, fontSize: 16, color: colors.text },
    reachFilesRow: {
      gap: 12,
    },
    filesField: { gap: 6, alignItems: 'flex-start' },
    filesButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: colors.background,
    },
    filesButtonText: { fontSize: 15, fontWeight: '600', color: colors.text },
    checkRow: { flex: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, paddingBottom: 4 },
    reachLabel: { flex: 1, flexShrink: 1, fontSize: 16 },
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      justifyContent: 'center',
      padding: 24,
    },
    modalCard: {
      borderRadius: 12,
      backgroundColor: colors.surface,
      padding: 16,
      gap: 12,
    },
    fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    fileName: { flex: 1, fontSize: 16, color: colors.text },
    meetingField: { width: '100%', gap: 6 },
    checkLabel: { fontSize: 16, color: colors.text },
    listTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginTop: 4 },
    empty: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
    typeHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    typeName: { fontSize: 17, fontWeight: '700', color: colors.text, flexShrink: 1 },
    badge: {
      fontSize: 13,
      color: colors.textSecondary,
      backgroundColor: colors.background,
      borderRadius: 8,
      overflow: 'hidden',
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    badgeMuted: {
      fontSize: 13,
      color: '#b45309',
      backgroundColor: colors.isDark ? '#451a03' : '#fffbeb',
      borderRadius: 8,
      overflow: 'hidden',
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    path: { fontSize: 14, color: colors.textSecondary },
    actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    action: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    actionText: { fontSize: 15, fontWeight: '600', color: colors.text },
    actionDanger: { fontSize: 15, fontWeight: '600', color: '#dc2626' },
    actionSuccess: { fontSize: 15, fontWeight: '600', color: '#15803d' },
    signupBox: { gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 12 },
    signup: { gap: 4 },
    signupName: { fontSize: 16, fontWeight: '600', color: colors.text },
    signupMeta: { fontSize: 14, lineHeight: 20, fontWeight: '400', color: colors.textSecondary },
    pickerItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 12,
      paddingHorizontal: 4,
      gap: 8,
    },
    pickerItemText: { flex: 1, fontSize: 16, color: colors.text },
  });
}
