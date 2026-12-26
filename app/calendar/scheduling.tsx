import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    BackHandler,
    Keyboard,
    Linking,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon, { appHeaderButtonStyle } from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import GuestPreviewCalendar from '../../components/scheduling/GuestPreviewCalendar';
import RescheduleReminderField from '../../components/scheduling/RescheduleReminderField';
import ClientsButton from '../../components/clients/ClientsButton';
import { createBookingShareAdapter } from '../../components/share/resourceAdapters';
import ShareAccessSheet from '../../components/share/ShareAccessSheet';
import {
    pickDocumentsLikeFilesScreen,
    pickGalleryImagesLikeFilesScreen,
} from '../../components/signatures/DocumentSourcePicker';
import {
    Badge,
    Card,
    DetailRow,
    dividerStyle,
    EmptyState,
    fieldStyle,
    kitStyles,
    ListRow,
    Notice,
    PrimaryButton,
    SecondaryButton,
    SectionHeader,
    Segmented,
    Sheet,
    SheetAction,
    SheetOption,
    SwitchRow,
    TextAction,
    useScreenPalette,
} from '../../components/ui/screenKit';
import { FRONTEND_URL } from '../../constants/Config';
import { useMinimizableSheet } from '../../hooks/useMinimizableSheet';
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
const DAY_NAMES: Record<(typeof DAYS)[number], string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};
const INTERVALS = [15, 30, 45, 60];
/** iOS can't open a sheet while another one is still closing. */
const SHEET_SWAP_MS = 350;
const TABS = [{ key: 'events', label: 'Event types' }, { key: 'hours', label: 'Hours' }] as const;
const KINDS = [{ key: 'one_on_one', label: 'One person' }, { key: 'group', label: 'A group' }] as const;
const AVAILABILITY_MODES = [
  { value: 'weekly', label: 'Every week', help: 'The same hours repeat each week.' },
  { value: 'weekly_with_overrides', label: 'Every week, with changes', help: 'Weekly hours, plus dates you close or give different hours.' },
  { value: 'specific_dates', label: 'Only certain dates', help: 'Guests can book only the dates you add. Weekly hours are not used.' },
] as const;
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
type BoundDateField = 'availabilityStartDate' | 'availabilityEndDate' | 'newDate';

function formatIsoDate(value: string): string {
  const parts = parseIsoDateParts(value);
  if (!parts) return value;
  return new Date(parts.y, parts.m - 1, parts.d).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return [hours ? `${hours} hr` : null, minutes || !hours ? `${minutes} min` : null].filter(Boolean).join(' ');
}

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
  const palette = useScreenPalette();
  const inputStyle = [fieldStyle(palette), { backgroundColor: palette.card }];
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
  const [pickerDate, setPickerDate] = useState(() => new Date());
  const [selectedType, setSelectedType] = useState<number | null>(null);
  const [accessTypeId, setAccessTypeId] = useState<number | null>(null);
  const [signups, setSignups] = useState<Signup[]>([]);
  const [signupsState, setSignupsState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [menuTypeId, setMenuTypeId] = useState<number | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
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
  const signupsForRef = useRef<number | null>(null);
  draftCountRef.current = draftFiles.length;
  const [tab, setTab] = useState<'events' | 'hours'>('events');
  const [eventsView, setEventsView] = useState<'list' | 'detail' | 'create'>('list');
  const [kbInset, setKbInset] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const scrollHostRef = useRef<View>(null);
  const scrollYRef = useRef(0);
  const keyboardTopRef = useRef(0);
  const kbInsetRef = useRef(0);
  kbInsetRef.current = kbInset;

  const refreshSlotHealth = useCallback(async () => {
    setSlotHealthLoading(true);
    try {
      const res = await bookingSlotHealth();
      setSlotHealthInfo(res || null);
    } catch {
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
    setInterval(String(saved.slot_interval_minutes ?? 30));
    setNotice(String(saved.minimum_notice_minutes ?? 0));
    setWindowDays(String(saved.booking_window_days ?? 60));
    setBufferBefore(String(saved.buffer_before_minutes ?? 0));
    setBufferAfter(String(saved.buffer_after_minutes ?? 0));
    setTypes(list.event_types || []);
    setForms(formList.forms || []);
  }, [refreshSlotHealth]);

  const initialLoad = useCallback(() => {
    setLoadState('loading');
    load().then(() => setLoadState('ready')).catch(() => setLoadState('failed'));
  }, [load]);

  useEffect(() => {
    initialLoad();
  }, [initialLoad]);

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

  const addDate = (iso: string) => {
    setDateHours((current) => (current[iso] !== undefined ? current : {
      ...current,
      [iso]: availabilityMode === 'weekly_with_overrides' ? [] : [{ start: '09:00', end: '17:00' }],
    }));
  };

  const applyBoundDate = (field: BoundDateField, date: Date) => {
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    if (field === 'availabilityStartDate') setAvailabilityStartDate(iso);
    else if (field === 'availabilityEndDate') setAvailabilityEndDate(iso);
    else addDate(iso);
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
  const displayConflicts = useMemo(() => saveTimeConflicts || [], [saveTimeConflicts]);
  /** One banner only — prefer a blocking conflict over warnings. */
  const primaryConflict = useMemo(
    () => displayConflicts.find((c) => c.blocking) || displayConflicts[0] || null,
    [displayConflicts],
  );
  // Save sits in the footer, so bring the reason into view when a save reports a problem.
  useEffect(() => {
    if (primaryConflict) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [primaryConflict]);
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
        setSlotHealthInfo(health || null);
        postSaveConflicts = snapshotHoursConflicts(
          healthConflicts.map((c: AvailabilityConflict) => ({
            ...c,
            message: `${c.message} (Checked against your saved schedule; save to recheck.)`,
          })),
        );
        setSaveTimeConflicts(postSaveConflicts);
      } catch {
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

  const reopenFiles = () => {
    setTimeout(() => setFilesOpen(true), SHEET_SWAP_MS);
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
      setEventsView('list');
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
  const title = eventsView === 'create' ? 'New event type' : eventsView === 'detail' ? (selected?.name || 'Event type') : 'Scheduling';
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

  const loadSignups = (typeId: number) => {
    setSignups([]);
    setSignupsState('loading');
    signupsForRef.current = typeId;
    bookingListSignups(typeId)
      .then((data) => {
        if (signupsForRef.current !== typeId) return;
        setSignups(data.signups || []);
        setSignupsState('ready');
      })
      .catch(() => { if (signupsForRef.current === typeId) setSignupsState('failed'); });
  };

  const openDetail = (item: EventType) => {
    setSelectedType(item.id);
    setEventsView('detail');
    loadSignups(item.id);
  };

  const goBack = () => {
    if (eventsView !== 'list') {
      setEventsView('list');
      return;
    }
    router.back();
  };

  // Android's back button should leave the form or event before it leaves Scheduling.
  useFocusEffect(
    useCallback(() => {
      if (eventsView === 'list') return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setEventsView('list');
        return true;
      });
      return () => sub.remove();
    }, [eventsView]),
  );

  const menuType = types.find((item) => item.id === menuTypeId) || null;
  const menuIndex = listedTypes.findIndex((item) => item.id === menuTypeId);
  const canCreate = !!name.trim() && SLUG_RE.test(slug) && !creating && !uploadingFiles;
  const showHours = tab === 'hours' && eventsView === 'list';

  /** Close the event menu before showing anything else, since iOS drops overlapping sheets. */
  const fromMenu = (action: () => void) => {
    setMenuTypeId(null);
    setTimeout(action, SHEET_SWAP_MS);
  };

  const copyBookingLink = async (item: EventType) => {
    await Clipboard.setStringAsync(`${FRONTEND_URL.replace(/\/$/, '')}${item.public_path}`);
    notify('Copied', 'Booking link copied.');
  };

  const sendRescheduleRequest = async () => {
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
      notify('Could not send', error?.response?.data?.error || 'Could not send the reschedule request.');
    } finally {
      setRequestRescheduleLoading(false);
    }
  };

  const renderTime = (label: string, value: string, onPress: () => void) => (
    <TouchableOpacity
      style={[styles.time, { borderColor: palette.border }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${formatTime12hr(value)}`}
    >
      <Text style={[styles.timeText, { color: palette.text }]}>{formatTime12hr(value)}</Text>
    </TouchableOpacity>
  );

  const renderIntervals = (
    label: string,
    intervals: Interval[],
    onPick: (index: number, field: 'start' | 'end', value: string) => void,
    onChange: (next: Interval[]) => void,
  ) => (
    <View style={styles.intervals}>
      {intervals.map((row, index) => (
        <View key={index} style={styles.intervalRow}>
          {renderTime(`${label} start`, row.start, () => onPick(index, 'start', row.start))}
          <Text style={[styles.timeText, { color: palette.muted }]}>–</Text>
          {renderTime(`${label} end`, row.end, () => onPick(index, 'end', row.end))}
          <TouchableOpacity
            onPress={() => onChange(intervals.filter((_, itemIndex) => itemIndex !== index))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${label} hours`}
            style={styles.removeTime}
          >
            <Ionicons name="close" size={20} color={palette.muted} />
          </TouchableOpacity>
        </View>
      ))}
      <View style={styles.addHours}>
        <TextAction label="Add hours" onPress={() => onChange([...intervals, { start: '13:00', end: '17:00' }])} palette={palette} />
      </View>
    </View>
  );

  const renderNumber = (label: string, unit: string, value: string, onChange: (value: string) => void, first = false) => (
    <View style={[styles.numberRow, !first && dividerStyle(palette)]}>
      <Text style={[styles.numberLabel, { color: palette.text }]}>{label}</Text>
      <TextInput
        style={[styles.numberInput, { borderColor: palette.border, color: palette.text }]}
        value={value}
        onChangeText={onChange}
        keyboardType="number-pad"
        accessibilityLabel={`${label}, ${unit}`}
        onFocus={revealFocusedField}
      />
      <Text style={[styles.numberUnit, { color: palette.muted }]}>{unit}</Text>
    </View>
  );

  const renderHours = () => (
    <>
      {primaryConflict ? (
        <Notice
          tone={primaryConflict.blocking ? 'danger' : 'warning'}
          text={primaryConflict.message}
          detail={[
            ...(primaryConflict.details?.slice(0, 5) || []),
            primaryConflict.dates?.length
              ? `${primaryConflict.dates.slice(0, 8).map(formatIsoDate).join('\n')}${primaryConflict.dates.length > 8 ? '\n…' : ''}`
              : null,
          ].filter(Boolean).join('\n')}
          palette={palette}
        />
      ) : null}

      <View style={kitStyles.section}>
        <SectionHeader label="When you're available" palette={palette} />
        <Card palette={palette}>
          {AVAILABILITY_MODES.map((option, index) => {
            const on = availabilityMode === option.value;
            return (
              <ListRow
                key={option.value}
                first={index === 0}
                title={option.label}
                detail={option.help}
                detailLines={3}
                onPress={() => setAvailabilityMode(option.value)}
                trailing={(
                  <Ionicons
                    name={on ? 'radio-button-on' : 'radio-button-off'}
                    size={22}
                    color={on ? palette.accent : palette.muted}
                    accessibilityLabel={on ? 'Selected' : 'Not selected'}
                  />
                )}
                palette={palette}
              />
            );
          })}
        </Card>
      </View>

      {availabilityMode !== 'specific_dates' ? (
        <View style={kitStyles.section}>
          <SectionHeader label="Weekly hours" palette={palette} />
          <Card palette={palette}>
            {DAYS.map((day, dayIndex) => {
              const intervals = hours[day] || [];
              const open = intervals.length > 0;
              return (
                <View key={day} style={dayIndex > 0 && dividerStyle(palette)}>
                  <SwitchRow
                    first
                    title={DAY_NAMES[day]}
                    detail={open ? null : 'Unavailable'}
                    value={open}
                    onChange={(next) => setDayIntervals(day, next ? [{ start: '09:00', end: '17:00' }] : [])}
                    palette={palette}
                  />
                  {open ? renderIntervals(
                    DAY_NAMES[day],
                    intervals,
                    (index, field, value) => openTimePicker(day, index, field, value),
                    (next) => setDayIntervals(day, next),
                  ) : null}
                </View>
              );
            })}
          </Card>
        </View>
      ) : null}

      {availabilityMode !== 'weekly' ? (
        <View style={kitStyles.section}>
          <SectionHeader label={availabilityMode === 'specific_dates' ? 'Dates' : 'Changed dates'} palette={palette}>
            <TextAction label="Add date" onPress={() => openBoundDatePicker('newDate', '')} palette={palette} />
          </SectionHeader>
          {Object.keys(dateHours).length === 0 ? (
            <Text style={[kitStyles.note, { color: palette.muted }]}>
              {availabilityMode === 'specific_dates'
                ? 'Add the dates guests can book. Your weekly hours are not used.'
                : 'Add a date to close it or give it different hours.'}
            </Text>
          ) : (
            <Card palette={palette}>
              {Object.keys(dateHours).sort().map((dayKey, dateIndex) => {
                const intervals = dateHours[dayKey] || [];
                const closed = intervals.length === 0;
                const label = formatIsoDate(dayKey);
                return (
                  <View key={dayKey} style={dateIndex > 0 && dividerStyle(palette)}>
                    <ListRow
                      first
                      title={label}
                      detail={closed ? 'Unavailable' : null}
                      trailing={(
                        <View style={styles.dateActions}>
                          {closed || availabilityMode === 'weekly_with_overrides' ? (
                            <TextAction
                              label={closed ? 'Open' : 'Close'}
                              onPress={() => setDateHours({ ...dateHours, [dayKey]: closed ? [{ start: '09:00', end: '17:00' }] : [] })}
                              palette={palette}
                            />
                          ) : null}
                          <TouchableOpacity
                            onPress={() => {
                              const next = { ...dateHours };
                              delete next[dayKey];
                              setDateHours(next);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${label}`}
                            hitSlop={10}
                          >
                            <Ionicons name="trash-outline" size={20} color={palette.muted} />
                          </TouchableOpacity>
                        </View>
                      )}
                      palette={palette}
                    />
                    {closed ? null : renderIntervals(
                      label,
                      intervals,
                      (index, field, value) => openDateHoursTimePicker(dayKey, index, field, value),
                      (next) => setDateHours({ ...dateHours, [dayKey]: next }),
                    )}
                  </View>
                );
              })}
            </Card>
          )}
        </View>
      ) : null}

      <View style={kitStyles.section}>
        <SectionHeader label="Start a booking every" palette={palette} />
        <Segmented
          options={INTERVALS.map((minutes) => ({ key: String(minutes), label: `${minutes} min` }))}
          value={interval}
          onChange={setInterval}
          palette={palette}
        />
      </View>

      <View style={kitStyles.section}>
        <SectionHeader label="Booking rules" palette={palette} />
        <Card palette={palette}>
          {renderNumber('Minimum notice', 'min', notice, setNotice, true)}
          {renderNumber('Book up to', 'days ahead', windowDays, setWindowDays)}
          {windowNeedsSync && saveSuggestedWindowDays != null ? (
            <View style={styles.windowFix}>
              <TextAction
                label={`Use ${saveSuggestedWindowDays} days to reach all your dates`}
                onPress={() => setWindowDays(String(saveSuggestedWindowDays))}
                palette={palette}
              />
            </View>
          ) : null}
          {renderNumber('Break before', 'min', bufferBefore, setBufferBefore)}
          {renderNumber('Break after', 'min', bufferAfter, setBufferAfter)}
          <ListRow
            title="Available from"
            detail={availabilityStartDate ? formatIsoDate(availabilityStartDate) : 'Any date'}
            onPress={() => openBoundDatePicker('availabilityStartDate', availabilityStartDate)}
            trailing={availabilityStartDate ? <TextAction label="Clear" onPress={() => setAvailabilityStartDate('')} palette={palette} /> : undefined}
            palette={palette}
          />
          <ListRow
            title="Available until"
            detail={availabilityEndDate ? formatIsoDate(availabilityEndDate) : 'No end date'}
            onPress={() => openBoundDatePicker('availabilityEndDate', availabilityEndDate)}
            trailing={availabilityEndDate ? <TextAction label="Clear" onPress={() => setAvailabilityEndDate('')} palette={palette} /> : undefined}
            palette={palette}
          />
          <ListRow title="Time zone" detail={timezone.replace(/_/g, ' ')} palette={palette} />
        </Card>
        {slotHealthLoading ? (
          <View style={styles.checking}>
            <ActivityIndicator size="small" color={palette.muted} />
            <Text style={[kitStyles.note, { color: palette.muted }]}>Checking your calendar for days with no free times…</Text>
          </View>
        ) : slotHealthInfo?.horizon_limited ? (
          <Text style={[kitStyles.note, styles.afterCard, { color: palette.muted }]}>
            Only the first {slotHealthInfo.horizon_days} days are checked against your calendar. Guests can book through{' '}
            {slotHealthInfo.window_last_date ? formatIsoDate(slotHealthInfo.window_last_date) : 'the end of your window'}.
          </Text>
        ) : null}
      </View>
    </>
  );

  const renderEvents = () => (
    <>
      {listedTypes.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          title="No event types yet"
          body="Create one to get a link people can use to book time with you."
          actionLabel="Create event type"
          onAction={() => setEventsView('create')}
          palette={palette}
        />
      ) : (
        <Card palette={palette}>
          {listedTypes.map((item, index) => (
            <View key={item.id} style={index > 0 && dividerStyle(palette)}>
              <ListRow
                first
                title={item.name}
                detail={`${formatMinutes(item.duration_minutes)} · ${kindLabel(item.kind)}`}
                onPress={() => openDetail(item)}
                trailing={(
                  <View style={styles.eventEnd}>
                    {!item.active ? <Badge label="Off" palette={palette} /> : null}
                    <TouchableOpacity
                      onPress={() => setMenuTypeId(item.id)}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={`Actions for ${item.name}`}
                    >
                      <Ionicons name="ellipsis-horizontal" size={20} color={palette.muted} />
                    </TouchableOpacity>
                  </View>
                )}
                palette={palette}
              />
              {item.form_problem ? (
                <Text style={[styles.formProblem, { color: palette.danger }]}>Guests can&apos;t book: form {item.form_problem}</Text>
              ) : null}
            </View>
          ))}
        </Card>
      )}
    </>
  );

  const renderCreate = () => (
    <>
      <View style={styles.field}>
        <Text style={[kitStyles.caption, { color: palette.muted }]}>Name</Text>
        <TextInput
          style={inputStyle}
          placeholder="Intro call"
          placeholderTextColor={palette.muted}
          accessibilityLabel="Name"
          value={name}
          onChangeText={(value) => {
            setName(value);
            if (!slugEdited) setSlug(slugFromName(value));
          }}
          onFocus={revealFocusedField}
        />
      </View>
      <View style={styles.field}>
        <Text style={[kitStyles.caption, { color: palette.muted }]}>Link ending</Text>
        <TextInput
          style={inputStyle}
          placeholder="intro-call"
          placeholderTextColor={palette.muted}
          accessibilityLabel="Link ending"
          autoCapitalize="none"
          autoCorrect={false}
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
        {slugInvalid ? (
          <Text style={[kitStyles.help, { color: palette.danger }]}>Use lowercase letters, numbers, and hyphens, like intro-call.</Text>
        ) : null}
      </View>
      <View style={styles.field}>
        <Text style={[kitStyles.caption, { color: palette.muted }]}>Who can book each time</Text>
        <Segmented options={KINDS} value={kind} onChange={setKind} palette={palette} />
      </View>

      <View style={kitStyles.section}>
        <Card palette={palette}>
          {renderNumber('Length', 'min', duration, setDuration, true)}
          {kind === 'group' ? renderNumber('Seats', 'people', seatLimit, setSeatLimit) : null}
          <DetailRow icon="document-text-outline" label="Form" value={formTitle} editable onPress={() => setFormPickerOpen(true)} palette={palette} />
          <DetailRow
            icon="attach-outline"
            label="Files for guests"
            value={uploadingFiles ? 'Uploading…' : draftFiles.length ? String(draftFiles.length) : 'None'}
            editable={!uploadingFiles}
            onPress={() => setFilesOpen(true)}
            palette={palette}
          />
          <SwitchRow title="Add a Reach meeting link" value={addReach} onChange={setAddReach} palette={palette} />
        </Card>
      </View>

      {!addReach ? (
        <View style={styles.field}>
          <Text style={[kitStyles.caption, { color: palette.muted }]}>Other meeting link (optional)</Text>
          <TextInput
            style={inputStyle}
            value={meetingLink}
            onChangeText={setMeetingLink}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://example.com/meeting"
            placeholderTextColor={palette.muted}
            accessibilityLabel="Other meeting link"
            onFocus={revealFocusedField}
          />
          <Text style={[kitStyles.help, { color: palette.muted }]}>Leave blank to meet in person.</Text>
        </View>
      ) : null}
      <PrimaryButton label="Create event type" busy={creating} disabled={!canCreate} onPress={() => void createType()} palette={palette} />
    </>
  );

  const renderSignup = (row: Signup, item: EventType) => {
    const calendarEventId = typeof row.calendar_event_id === 'number' && row.calendar_event_id > 0 ? row.calendar_event_id : null;
    const requestLines = row.host_reschedule_request_reason ? [
      row.host_reschedule_requested_at ? `Sent ${formatWhen(row.host_reschedule_requested_at)}` : null,
      row.host_reschedule_reminder_sent_at
        ? `Reminder sent ${formatWhen(row.host_reschedule_reminder_sent_at)}`
        : row.host_reschedule_reminder_at
          ? `Reminder on ${formatWhen(row.host_reschedule_reminder_at)} if they haven't rebooked`
          : null,
      `Reason: ${row.host_reschedule_request_reason}`,
    ].filter(Boolean) : [];
    const meta = [styles.signupMeta, { color: palette.muted }];
    return (
      <Card key={row.id} palette={palette}>
        <View style={styles.signup}>
          <View style={styles.signupHead}>
            <Text style={[styles.signupName, { color: palette.text }]}>{row.guest_name}</Text>
            <Badge
              label={row.status.charAt(0).toUpperCase() + row.status.slice(1).replace(/_/g, ' ')}
              tone={row.status === 'confirmed' ? 'success' : 'muted'}
              palette={palette}
            />
          </View>
          <Text style={[styles.signupWhen, { color: palette.text }]}>{formatWhen(row.start_time)}</Text>
          <Text selectable style={meta}>{row.guest_email}</Text>
          {requestLines.length > 0 ? (
            <View style={styles.signupBlock}>
              <Text style={[styles.signupWhen, { color: palette.text }]}>You asked for another time</Text>
              <Text style={meta}>{requestLines.join('\n')}</Text>
            </View>
          ) : null}
          {row.guest_change_reason ? <Text style={meta}>Guest&apos;s reason: {row.guest_change_reason}</Text> : null}
          {answerLines(row.form_response).map((answer) => (
            <Text key={answer.key} style={meta}>{answer.key}: {answer.text}</Text>
          ))}
          <View style={styles.signupActions}>
            {calendarEventId != null ? (
              <ClientsButton itemType="calendar_event" itemId={calendarEventId} allowCreate compact />
            ) : null}
            {row.form_response_id && item.form_id ? (
              <TextAction
                label="Form response"
                onPress={() => void Linking.openURL(`${FRONTEND_URL}/form-builder/${item.form_id}?response=${row.form_response_id}`)}
                palette={palette}
              />
            ) : null}
            {row.status === 'confirmed' && Date.parse(row.start_time) > Date.now() ? (
              <TextAction
                label="Request another time"
                onPress={() => {
                  setRequestRescheduleTarget({
                    typeId: item.id,
                    bookingId: row.id,
                    guestName: row.guest_name,
                    startTime: row.start_time,
                  });
                  setRequestRescheduleReason('');
                  setRequestRescheduleRemind(false);
                  setRequestRescheduleReminderAt(null);
                }}
                palette={palette}
              />
            ) : null}
          </View>
        </View>
      </Card>
    );
  };

  const renderDetail = (item: EventType) => (
    <>
      {item.form_problem ? (
        <Notice tone="danger" text="Guests can't book this right now" detail={`Form ${item.form_problem}.`} palette={palette} />
      ) : null}
      <View style={kitStyles.section}>
        <Card palette={palette}>
          <ListRow
            first
            icon="time-outline"
            title={formatMinutes(item.duration_minutes)}
            detail={kindLabel(item.kind)}
            trailing={item.active ? null : <Badge label="Off" palette={palette} />}
            palette={palette}
          />
          <ListRow icon="copy-outline" title="Copy booking link" detail={item.public_path} detailLines={1} onPress={() => void copyBookingLink(item)} palette={palette} />
          <ListRow icon="share-outline" title="Share" onPress={() => setAccessTypeId(item.id)} palette={palette} />
        </Card>
      </View>

      <View style={kitStyles.section}>
        <SectionHeader label="Bookings" count={signupsState === 'ready' ? signups.length : undefined} palette={palette} />
        {signupsState === 'loading' ? <ActivityIndicator style={styles.signupsLoading} color={palette.accent} /> : null}
        {signupsState === 'failed' ? (
          <Notice text="Bookings didn't load." actionLabel="Try again" onAction={() => loadSignups(item.id)} palette={palette} />
        ) : null}
        {signupsState === 'ready' && signups.length === 0 ? (
          <Text style={[kitStyles.note, { color: palette.muted }]}>No one has booked this yet.</Text>
        ) : null}
        {signupsState === 'ready' && signups.length > 0 ? (
          <View style={styles.signups}>{signups.map((row) => renderSignup(row, item))}</View>
        ) : null}
      </View>

      <Card palette={palette}>
        <ListRow
          first
          icon="power-outline"
          title={item.active ? 'Turn off booking' : 'Turn on booking'}
          color={item.active ? palette.danger : palette.accent}
          onPress={() => toggleEventActive(item, { leaveDetail: true })}
          palette={palette}
        />
      </Card>
    </>
  );

  const renderBody = () => {
    if (loadState === 'loading') return <ActivityIndicator style={kitStyles.loading} color={palette.accent} />;
    if (loadState === 'failed') {
      return (
        <EmptyState
          icon="cloud-offline-outline"
          title="Scheduling didn't load"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={initialLoad}
          palette={palette}
        />
      );
    }
    if (eventsView === 'create') return renderCreate();
    if (eventsView === 'detail' && selected) return renderDetail(selected);
    return showHours ? renderHours() : renderEvents();
  };

  return (
    <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top', 'left', 'right']}>
      <View style={kitStyles.header}>
        <AppBackButton onPress={goBack} />
        <AppHeaderTitle>{title}</AppHeaderTitle>
        {showTabs && tab === 'events' && loadState === 'ready' ? (
          <TouchableOpacity
            style={appHeaderButtonStyle}
            onPress={() => setEventsView('create')}
            accessibilityRole="button"
            accessibilityLabel="Create event type"
          >
            <AppHeaderIcon name="add" color={palette.accent} />
          </TouchableOpacity>
        ) : null}
      </View>
      {showTabs ? (
        <View style={styles.tabs}>
          <Segmented options={TABS} value={tab} onChange={setTab} palette={palette} />
        </View>
      ) : null}
      <View ref={scrollHostRef} style={kitStyles.flex}>
        <ScrollView
          key={eventsView === 'list' ? tab : eventsView}
          ref={scrollRef}
          style={kitStyles.flex}
          contentContainerStyle={[
            kitStyles.content,
            { paddingBottom: Math.max(showHours ? 16 : listBottomPad, 48 + kbInset) },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          nestedScrollEnabled
          scrollEventThrottle={16}
          onScroll={(event) => {
            scrollYRef.current = event.nativeEvent.contentOffset.y;
          }}
        >
          {renderBody()}
        </ScrollView>
      </View>

      {showHours && loadState === 'ready' ? (
        <View style={[styles.footer, dividerStyle(palette), { backgroundColor: palette.card, paddingBottom: listBottomPad - 4 }]}>
          <View style={kitStyles.flex}>
            <SecondaryButton label="Preview" onPress={() => setPreviewOpen(true)} palette={palette} />
          </View>
          <View style={kitStyles.flex}>
            <PrimaryButton label="Save hours" busy={savingHours} onPress={() => void saveHours()} palette={palette} />
          </View>
        </View>
      ) : null}

      <Sheet visible={menuType !== null} title={menuType?.name || ''} onClose={() => setMenuTypeId(null)} palette={palette}>
        {menuType ? (
          <>
            <SheetAction icon="copy-outline" label="Copy booking link" onPress={() => fromMenu(() => void copyBookingLink(menuType))} palette={palette} />
            <SheetAction icon="share-outline" label="Share" onPress={() => fromMenu(() => setAccessTypeId(menuType.id))} palette={palette} />
            {listedTypes.length > 1 ? (
              <>
                <SheetAction icon="arrow-up-outline" label="Move up" disabled={reordering || menuIndex <= 0} onPress={() => void moveEventType(menuType.id, -1)} palette={palette} />
                <SheetAction
                  icon="arrow-down-outline"
                  label="Move down"
                  disabled={reordering || menuIndex === listedTypes.length - 1}
                  onPress={() => void moveEventType(menuType.id, 1)}
                  palette={palette}
                />
              </>
            ) : null}
            <SheetAction
              icon="power-outline"
              label={menuType.active ? 'Turn off booking' : 'Turn on booking'}
              color={menuType.active ? palette.danger : undefined}
              onPress={() => fromMenu(() => toggleEventActive(menuType))}
              palette={palette}
            />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={previewOpen} title="What guests see" onClose={() => setPreviewOpen(false)} palette={palette}>
        <Text style={[styles.sheetText, { color: palette.muted }]}>
          Pick an event type to see its open times with the hours on this screen. Nothing is saved.
        </Text>
        <GuestPreviewCalendar types={types} settings={previewSettings} />
      </Sheet>

      <Sheet visible={filesOpen} title="Files for guests" onClose={() => setFilesOpen(false)} palette={palette}>
        <Text style={[styles.sheetText, { color: palette.muted }]}>Guests see these beside the calendar. Up to {MAX_GUEST_FILES} files.</Text>
        {draftFiles.map((file) => (
          <View key={file.fileId} style={styles.fileRow}>
            <Text numberOfLines={1} style={[styles.fileName, { color: palette.text }]}>{file.name}</Text>
            <TextAction
              label="Remove"
              color={palette.danger}
              onPress={() => setDraftFiles((current) => current.filter((item) => item.fileId !== file.fileId))}
              palette={palette}
            />
          </View>
        ))}
        <SheetAction
          icon="cloud-upload-outline"
          label={uploadingFiles ? 'Uploading…' : 'Upload a file'}
          disabled={uploadingFiles || draftFiles.length >= MAX_GUEST_FILES}
          onPress={openGuestUploadOptions}
          palette={palette}
        />
        <SheetAction
          icon="folder-open-outline"
          label="Choose from GrabDocs"
          disabled={uploadingFiles || draftFiles.length >= MAX_GUEST_FILES}
          onPress={() => {
            setFilesOpen(false);
            setTimeout(() => setLibraryOpen(true), SHEET_SWAP_MS);
          }}
          palette={palette}
        />
      </Sheet>

      <UploadOptionsModal
        visible={uploadSheet.visible}
        expandNonce={uploadSheet.expandNonce}
        isUploading={uploadingFiles}
        onDismiss={() => {
          uploadSheet.close();
          reopenFiles();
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
          reopenFiles();
        }}
        onAddFiles={(files) => {
          addDraftFiles(files.map((file) => ({ fileId: file.id, name: file.name })));
          setLibraryOpen(false);
          reopenFiles();
        }}
      />

      <Sheet visible={formPickerOpen} title="Form" onClose={() => setFormPickerOpen(false)} palette={palette}>
        {[{ id: null as number | null, title: 'No form' }, ...forms].map((form) => (
          <SheetOption
            key={form.id ?? 'none'}
            label={form.title}
            selected={formId === form.id}
            onPress={() => {
              setFormId(form.id);
              setFormPickerOpen(false);
            }}
            palette={palette}
          />
        ))}
      </Sheet>

      <Sheet
        visible={timeTarget !== null}
        title={timeTarget?.field === 'end' ? 'End time' : 'Start time'}
        onClose={() => setTimeTarget(null)}
        footer={<PrimaryButton label="Done" onPress={() => setTimeTarget(null)} palette={palette} />}
        palette={palette}
      >
        {timeTarget ? (
          <DateTimePicker
            value={pickerDate}
            mode="time"
            display="spinner"
            is24Hour={false}
            themeVariant={palette.isDark ? 'dark' : 'light'}
            onChange={(_, date) => {
              if (!date) return;
              setPickerDate(date);
              applyPickedTime(timeTarget, date);
            }}
          />
        ) : null}
      </Sheet>

      <Sheet
        visible={boundDateField !== null}
        title={boundDateField === 'availabilityStartDate' ? 'Available from' : boundDateField === 'availabilityEndDate' ? 'Available until' : 'Add a date'}
        onClose={() => setBoundDateField(null)}
        footer={(
          <PrimaryButton
            label={boundDateField === 'newDate' ? 'Add date' : 'Done'}
            onPress={() => {
              if (boundDateField) applyBoundDate(boundDateField, pickerDate);
              setBoundDateField(null);
            }}
            palette={palette}
          />
        )}
        palette={palette}
      >
        <DateTimePicker
          value={pickerDate}
          mode="date"
          display="spinner"
          themeVariant={palette.isDark ? 'dark' : 'light'}
          onChange={(_, date) => { if (date) setPickerDate(date); }}
        />
      </Sheet>

      <ShareAccessSheet
        visible={accessTypeId != null}
        adapter={accessTypeId != null ? createBookingShareAdapter(accessTypeId) : null}
        onClose={() => setAccessTypeId(null)}
      />

      <Sheet
        visible={requestRescheduleTarget != null}
        title="Request another time"
        onClose={() => { if (!requestRescheduleLoading) setRequestRescheduleTarget(null); }}
        footer={(
          <PrimaryButton
            label="Send request"
            busy={requestRescheduleLoading}
            disabled={!requestRescheduleReason.trim()}
            onPress={() => void sendRescheduleRequest()}
            palette={palette}
          />
        )}
        palette={palette}
      >
        <Text style={[styles.sheetText, { color: palette.muted }]}>
          Ask {requestRescheduleTarget?.guestName || 'the guest'} to pick a new time. Their current time stays reserved.
        </Text>
        <TextInput
          style={[fieldStyle(palette), styles.reason]}
          multiline
          value={requestRescheduleReason}
          onChangeText={setRequestRescheduleReason}
          placeholder="Reason for the guest"
          placeholderTextColor={palette.muted}
          accessibilityLabel="Reason for the guest"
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
          textColor={palette.text}
          secondaryColor={palette.muted}
        />
      </Sheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tabs: { paddingHorizontal: 16, paddingBottom: 8 },
  footer: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  field: { marginBottom: 16 },

  intervals: { gap: 8, paddingHorizontal: 14, paddingBottom: 14 },
  intervalRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  time: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  timeText: { fontSize: 15 },
  removeTime: { width: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
  addHours: { alignItems: 'flex-start', paddingTop: 4 },
  dateActions: { flexDirection: 'row', alignItems: 'center', gap: 20 },

  numberRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 58, paddingHorizontal: 14, paddingVertical: 6 },
  numberLabel: { flex: 1, fontSize: 16, fontWeight: '500' },
  numberInput: { width: 72, minHeight: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, fontSize: 16, textAlign: 'center' },
  numberUnit: { minWidth: 32, fontSize: 14 },
  windowFix: { alignItems: 'flex-start', paddingHorizontal: 14, paddingBottom: 12 },
  checking: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  afterCard: { marginTop: 8 },

  eventEnd: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  formProblem: { fontSize: 13, lineHeight: 18, paddingHorizontal: 14, paddingBottom: 12 },

  signups: { gap: 12 },
  signupsLoading: { marginVertical: 24 },
  signup: { gap: 4, padding: 14 },
  signupHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  signupName: { flex: 1, fontSize: 16, fontWeight: '600' },
  signupWhen: { fontSize: 15, lineHeight: 21, fontWeight: '500' },
  signupMeta: { fontSize: 14, lineHeight: 20 },
  signupBlock: { marginTop: 6 },
  signupActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, marginTop: 6 },

  sheetText: { fontSize: 14, lineHeight: 20, marginBottom: 12 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  fileName: { flex: 1, fontSize: 16 },
  reason: { minHeight: 96, textAlignVertical: 'top' },
});
