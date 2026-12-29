import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  DeviceEventEmitter,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../hooks/useThemeColors';
import { apiService } from '../services/api';

/**
 * Drive Connect (mobile). Mirrors manager-francis/frontend/src/pages/grabdocs-connect.tsx:
 * same endpoints, same button labels, same copy, same behaviour. Keep the two in sync.
 */

const CONNECT_BASE = '/api/v1/web/grabdocs-connect';

type ProviderSlug = 'dropbox' | 'google_drive' | 'onedrive' | 'box' | 'sharepoint';

interface ProviderInfo {
  enabled: boolean;
  slug?: string;
  display_name?: string;
}

interface Workspace {
  id: number;
  name: string;
}

interface Connection {
  id: number;
  workspace_id?: number;
  platform: string;
  slug?: ProviderSlug | string;
  display_name: string;
  account_name?: string;
  is_active: boolean;
  connection_error?: string | null;
  last_synced_at?: string | null;
  last_sync_status?: string | null;
  last_error?: string | null;
  reconnect_required: boolean;
  reconnect_blocked: boolean;
  search_hidden_until_reconnect: boolean;
  purge?: {
    state?: string | null;
    complete_by?: string | null;
    progress?: { deleted?: number; total?: number };
    cancellable?: boolean;
  };
  selected_roots: string[];
  selected_root_labels?: Record<string, string>;
  read_only_roots?: string[];
  read_only_file_ids?: string[];
  sync_folder_ids?: string[];
  sync_file_ids?: string[];
  sync_selection_count?: number;
  credit_shortfall_message?: string | null;
  merge_pending?: MergePendingItem[];
  first_pass_complete: boolean;
  first_pass_folders_left?: number;
  syncing?: boolean;
  credits_paused: boolean;
  credits_paused_message?: string | null;
  credits_spent_last_sync?: number;
  rate_limited_until?: string | null;
  skip_counts: Record<string, number>;
  write_root_name_conflict?: boolean;
  fallback_active?: boolean;
  fallback_reason?: string | null;
  preferred_destinations: Record<string, string>;
  storage_backend: string;
  linked_folders_count?: number;
  credits?: { allowed: boolean; message?: string; remaining?: number | null; limit?: number | null };
}

interface ImportedFile {
  id: number;
  filename: string;
  size?: number;
  index_status?: string;
  status: string;
  note?: string | null;
  external_item_id?: string;
  external_path?: string | null;
  can_remove?: boolean;
  can_save_to_grabdocs?: boolean;
}

interface RemovedItem {
  id: number;
  item_id: string;
  item_type: 'file' | 'folder';
  name: string;
  path?: string | null;
  removed_at?: string | null;
  file_count?: number;
  files?: { item_id: string; name: string; path?: string | null }[];
}

interface BrowseItem {
  id: string;
  name: string;
  path?: string;
  is_folder: boolean;
  size?: number | null;
  skip_label?: string | null;
  in_grabdocs?: boolean;
  excluded?: boolean;
  grabdocs_write_tree?: boolean;
  grabdocs_folder_id?: number | null;
  provider_link_active?: boolean;
  read_only?: boolean;
}

interface Estimate {
  files: number;
  tokens: number;
  truncated: boolean;
}

const PROVIDER_ORDER: { platform: string; slug: ProviderSlug; name: string; root: string; comingSoon?: boolean }[] = [
  { platform: 'dropbox_files', slug: 'dropbox', name: 'Dropbox', root: 'Dropbox' },
  { platform: 'google_drive_files', slug: 'google_drive', name: 'Google Drive', root: 'My Drive' },
  { platform: 'onedrive_files', slug: 'onedrive', name: 'OneDrive', root: 'OneDrive' },
  { platform: 'box_files', slug: 'box', name: 'Box', root: 'Box', comingSoon: true },
  { platform: 'sharepoint_files', slug: 'sharepoint', name: 'SharePoint', root: 'SharePoint', comingSoon: true },
];

const STATUS_LABEL: Record<string, string> = {
  synced: 'Synced',
  indexing: 'Importing',
  import_failed: 'Import failed',
  provider_missing: 'Missing on drive',
  out_of_sync_scope: 'Outside synced folders',
  saved_to_grabdocs: 'Saved to GrabDocs',
  grabdocs_created: 'Created by GrabDocs',
};

const FALLBACK_COPY: Record<string, string> = {
  grabdocs_folder_name_taken:
    'A folder named GrabDocs already exists on this drive. Rename or move it so GrabDocs can create its own folder.',
  reconnect_required: 'Reconnect the drive to save new files there.',
};

const SYNC_OPTIMISTIC_MS = 15000;
const JUST_SYNCED_MS = 8000;
const POLL_MS = 4000;

function errMessage(err: any, fallback: string): string {
  return err?.response?.data?.error || err?.response?.data?.message || fallback;
}

function formatDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

type MergeAction = 'keep_both' | 'replace_drive' | 'replace_grabdocs';
type MergeConflictFile = {
  name?: string;
  path?: string;
  folder?: string;
  file_id?: number | null;
  provider_item_id?: string | null;
  grabdocs_modified?: string | null;
  drive_modified?: string | null;
  grabdocs_size?: number | null;
  drive_size?: number | null;
  newer?: 'grabdocs' | 'drive' | null;
};
type MergePendingItem = {
  kind?: string;
  name?: string;
  provider_item_id?: string;
  counts?: { conflict?: number };
  files?: MergeConflictFile[];
  files_truncated?: boolean;
};

function mergeConflictCount(pending: MergePendingItem[]): number {
  return pending.reduce((sum, item) => {
    const counted = Number(item.counts?.conflict);
    if (Number.isFinite(counted) && counted > 0) return sum + counted;
    if (item.files?.length) return sum + item.files.length;
    return sum + 1;
  }, 0);
}

function mergeConflictFiles(pending: MergePendingItem[]): MergeConflictFile[] {
  const files: MergeConflictFile[] = [];
  for (const item of pending) {
    if (item.files?.length) {
      files.push(...item.files);
      continue;
    }
    files.push({
      name: item.name || item.provider_item_id || 'file',
      path: '',
      folder: item.kind === 'folder' ? item.name || '' : '',
    });
  }
  return files;
}

function mergeConflictBanner(drive: string, pending: MergePendingItem[]): string {
  const count = mergeConflictCount(pending);
  if (count <= 1) {
    const name =
      mergeConflictFiles(pending)[0]?.name || pending[0]?.name || pending[0]?.provider_item_id || 'a file';
    return `GrabDocs and ${drive} have different copies for ${name}. Confirm to keep the drive copy and save the GrabDocs version as a conflicted copy.`;
  }
  return `${count} files have different copies in GrabDocs and ${drive}. Confirm to keep each ${drive} copy and save the GrabDocs version as a conflicted copy.`;
}

function filterMergeConflictFiles(files: MergeConflictFile[], query: string): MergeConflictFile[] {
  const q = query.trim().toLowerCase();
  if (!q) return files;
  return files.filter((file) =>
    `${file.name || ''} ${file.path || ''} ${file.folder || ''}`.toLowerCase().includes(q),
  );
}

function formatConflictSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatConflictTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
}

function conflictFileKey(file: MergeConflictFile, idx: number): string {
  if (file.file_id) return String(file.file_id);
  if (file.provider_item_id) return String(file.provider_item_id);
  return `${file.path || file.name || 'file'}-${idx}`;
}

function conflictCopyLine(file: MergeConflictFile, drive: string): string {
  const grabdocs = [formatConflictTime(file.grabdocs_modified), formatConflictSize(file.grabdocs_size)]
    .filter(Boolean)
    .join(' · ');
  const remote = [formatConflictTime(file.drive_modified), formatConflictSize(file.drive_size)]
    .filter(Boolean)
    .join(' · ');
  const parts = [];
  if (grabdocs) parts.push(`GrabDocs ${grabdocs}`);
  if (remote) parts.push(`${drive} ${remote}`);
  if (file.newer === 'grabdocs') parts.push('GrabDocs newer');
  if (file.newer === 'drive') parts.push(`${drive} newer`);
  return parts.join(' · ');
}

function mergeConflictGroups(files: MergeConflictFile[]): { folder: string; files: MergeConflictFile[] }[] {
  const groups: { folder: string; files: MergeConflictFile[] }[] = [];
  const index = new Map<string, number>();
  for (const file of files) {
    const folder = (file.folder || '').trim() || 'Files';
    const existing = index.get(folder);
    if (existing == null) {
      index.set(folder, groups.length);
      groups.push({ folder, files: [file] });
    } else {
      groups[existing].files.push(file);
    }
  }
  return groups;
}

function formatSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** Card status for first-pass progress — avoid "folder(s)" jargon when selection may be files. */
function firstPassProgressCopy(foldersLeft?: number): string {
  if (!foldersLeft || foldersLeft < 1) return 'First sync in progress.';
  return `First sync in progress · ${plural(foldersLeft, 'place', 'places')} left to scan.`;
}

/** Crawl bookkeeping, not files that failed to import. */
const NON_IMPORT_SKIP_REASONS = new Set([
  'outside_selection',
  'detached',
  'one_shot',
  'write_root',
  'excluded',
  'rev_changed',
]);

function importFailureSkipCount(skipCounts?: Record<string, number> | null): number {
  return Object.entries(skipCounts || {}).reduce((total, [reason, count]) => {
    if (NON_IMPORT_SKIP_REASONS.has(reason)) return total;
    return total + (Number(count) || 0);
  }, 0);
}

/** Skip counts are crawl skips, not "items you did not select". */
function skippedItemsCopy(skipped: number): string {
  return `${plural(skipped, 'item', 'items')} could not be imported (shortcuts, unsupported, or restricted).`;
}

function listProvidersPlain(names: string[]): string {
  if (names.length === 0) return 'a connected cloud drive';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`;
}

function firstQuery(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Provider return on grabdocs://grabdocs-connect. Does not mean setup is complete. */
function readConnectReturn(url: string | null | undefined): {
  connected: boolean;
  error?: string;
  message?: string;
} | null {
  if (!url || !url.includes('grabdocs-connect')) return null;
  const parsed = Linking.parse(url);
  const q = parsed.queryParams || {};
  const error = firstQuery(q.error as string | string[] | undefined);
  const message = firstQuery(q.message as string | string[] | undefined);
  const connectedRaw = firstQuery(q.connected as string | string[] | undefined);
  return {
    connected: connectedRaw === '1' || connectedRaw === 'true',
    error,
    message,
  };
}

type ToastState = { id: number; text: string; kind: 'success' | 'error' | 'info' } | null;

function ToastBanner({ toast, bottom }: { toast: ToastState; bottom: number }) {
  if (!toast) return null;
  const bg = toast.kind === 'error' ? '#B91C1C' : toast.kind === 'info' ? '#334155' : '#15803D';
  return (
    <View pointerEvents="none" style={[styles.toastWrap, { bottom }]}>
      <View style={[styles.toast, { backgroundColor: bg }]}>
        <Text style={styles.toastText}>{toast.text}</Text>
      </View>
    </View>
  );
}

function Checkbox({
  checked,
  disabled,
  onPress,
  label,
  muted,
}: {
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
  label: string;
  muted: string;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: Boolean(disabled) }}
      style={{ opacity: disabled ? 0.4 : 1 }}
    >
      <Ionicons
        name={checked ? 'checkbox' : 'square-outline'}
        size={26}
        color={checked ? '#2563EB' : muted}
      />
    </TouchableOpacity>
  );
}

export default function GrabdocsConnectScreen() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{
    onboarding?: string;
    connected?: string;
    error?: string;
    message?: string;
  }>();
  const isOnboarding = params.onboarding === '1' || params.onboarding === 'true';

  const headerOptions = {
    title: 'Drive Connect',
    headerShown: true,
    headerStyle: { backgroundColor: colors.headerBackground },
    headerTintColor: colors.text,
    headerTitleStyle: { color: colors.text },
    headerShadowVisible: false,
    headerBackButtonDisplayMode: 'minimal' as const,
  };

  const muted = colors.textSecondary;
  const amber = colors.isDark ? '#FCD34D' : '#B45309';
  const link = colors.isDark ? '#60A5FA' : '#2563EB';
  const danger = colors.isDark ? '#F87171' : '#DC2626';
  const folderColor = colors.isDark ? '#FBBF24' : '#D97706';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [onboardingSaving, setOnboardingSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [providers, setProviders] = useState<Record<string, ProviderInfo>>({});
  const [connections, setConnections] = useState<Connection[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [toast, setToast] = useState<ToastState>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [disconnectFor, setDisconnectFor] = useState<Connection | null>(null);
  const [hideSearch, setHideSearch] = useState(false);
  const [deleteImported, setDeleteImported] = useState(false);

  const [viewFilesFor, setViewFilesFor] = useState<Connection | null>(null);
  const [mergeReviewFor, setMergeReviewFor] = useState<Connection | null>(null);
  const [mergeReviewQuery, setMergeReviewQuery] = useState('');
  const [mergeReviewLoading, setMergeReviewLoading] = useState(false);
  const [mergeReviewActions, setMergeReviewActions] = useState<Record<string, MergeAction>>({});
  const [imported, setImported] = useState<ImportedFile[]>([]);
  const [removed, setRemoved] = useState<RemovedItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const [browseFor, setBrowseFor] = useState<Connection | null>(null);
  const [browseItems, setBrowseItems] = useState<BrowseItem[]>([]);
  const [browseCursor, setBrowseCursor] = useState<string | null>(null);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [pickedRoots, setPickedRoots] = useState<Set<string>>(new Set());
  const [pickedFiles, setPickedFiles] = useState<Set<string>>(new Set());
  const [pickedReadOnly, setPickedReadOnly] = useState<Set<string>>(new Set());
  const [creditShortfall, setCreditShortfall] = useState<string | null>(null);
  const [rootLabels, setRootLabels] = useState<Record<string, string>>({});
  const [addBackFolders, setAddBackFolders] = useState<Set<string>>(new Set());
  const [folderStack, setFolderStack] = useState<{ id: string; name: string }[]>([]);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimateLowCredits, setEstimateLowCredits] = useState(false);
  const browseRequest = useRef(0);

  // Optimistic until the worker acquires a lease and the API reports syncing.
  const [pendingSync, setPendingSync] = useState<Record<number, number>>({});
  /** Brief "Synced" badge after a lease ends so the card has a clear finished state. */
  const [justSyncedAt, setJustSyncedAt] = useState<Record<number, number>>({});
  const wasSyncingRef = useRef<Record<number, boolean>>({});
  const lastOAuthNotice = useRef<string | null>(null);

  const showToast = useCallback((text: string, kind: 'success' | 'error' | 'info' = 'success') => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, kind });
    toastTimer.current = setTimeout(() => setToast(null), kind === 'error' ? 5000 : 3500);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const markSyncStarted = (connectionId: number) => {
    setPendingSync((prev) => ({ ...prev, [connectionId]: Date.now() }));
  };

  const isSyncing = (conn: Connection) => {
    if (conn.syncing) return true;
    const started = pendingSync[conn.id];
    return started != null && Date.now() - started < SYNC_OPTIMISTIC_MS;
  };

  const showJustSynced = (conn: Connection) => {
    if (isSyncing(conn)) return false;
    const at = justSyncedAt[conn.id];
    return at != null && Date.now() - at < JUST_SYNCED_MS;
  };

  const load = useCallback(async () => {
    try {
      const status = await apiService.client.get(`${CONNECT_BASE}/status`);
      setEnabled(Boolean(status.data?.enabled));
      setProviders(status.data?.providers || {});
      // Connections stay listed with the flag off so owners can still disconnect and remove data.
      const conns = await apiService.client.get(`${CONNECT_BASE}/connections`);
      setConnections(conns.data?.connections || []);
      setWorkspaces(conns.data?.workspaces || []);
    } catch (err: any) {
      showToast(errMessage(err, 'Could not load Drive Connect'), 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast]);

  const announceOAuthReturn = useCallback(
    (url: string | null | undefined) => {
      const returned = readConnectReturn(url);
      if (!returned) {
        void load();
        return;
      }
      if (returned.error) {
        const key = `error:${returned.error}:${returned.message || ''}`;
        if (lastOAuthNotice.current !== key) {
          lastOAuthNotice.current = key;
          showToast(returned.message || 'Could not connect. Please try again.', 'error');
        }
        return;
      }
      void load();
      if (returned.connected && lastOAuthNotice.current !== 'connected') {
        lastOAuthNotice.current = 'connected';
        showToast('Drive connected');
      }
    },
    [load, showToast],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!params.connected && !params.error) return;
    const q: string[] = [];
    if (params.connected) q.push(`connected=${encodeURIComponent(String(params.connected))}`);
    if (params.error) q.push(`error=${encodeURIComponent(String(params.error))}`);
    if (params.message) q.push(`message=${encodeURIComponent(String(params.message))}`);
    announceOAuthReturn(`grabdocs://grabdocs-connect?${q.join('&')}`);
  }, [params.connected, params.error, params.message, announceOAuthReturn]);

  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      if (!url?.includes('grabdocs-connect')) return;
      announceOAuthReturn(url);
    });
    return () => sub.remove();
  }, [announceOAuthReturn]);

  // Drop optimistic "Syncing" once the API reports it (or it times out), and flash "Synced"
  // when a lease ends — same state machine as the web page.
  useEffect(() => {
    setPendingSync((prev) => {
      const ids = Object.keys(prev);
      if (ids.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const key of ids) {
        const id = Number(key);
        const conn = connections.find((c) => c.id === id);
        const started = next[id];
        if (!conn || conn.syncing || (started != null && Date.now() - started > SYNC_OPTIMISTIC_MS)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    const finished: Record<number, number> = {};
    for (const conn of connections) {
      const nowSyncing = Boolean(conn.syncing) || pendingSync[conn.id] != null;
      const was = wasSyncingRef.current[conn.id];
      if (was && !nowSyncing) {
        finished[conn.id] = Date.now();
      }
      wasSyncingRef.current[conn.id] = nowSyncing;
    }
    if (Object.keys(finished).length > 0) {
      setJustSyncedAt((prev) => ({ ...prev, ...finished }));
    }
  }, [connections, pendingSync]);

  // Re-render while optimistic / "Synced" badges are time-limited, and prune expired ones.
  useEffect(() => {
    if (Object.keys(pendingSync).length === 0 && Object.keys(justSyncedAt).length === 0) {
      return undefined;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      setPendingSync((prev) => {
        const next = Object.fromEntries(
          Object.entries(prev).filter(([, at]) => now - at < SYNC_OPTIMISTIC_MS),
        ) as Record<number, number>;
        return Object.keys(next).length === Object.keys(prev).length ? prev : next;
      });
      setJustSyncedAt((prev) => {
        const next = Object.fromEntries(
          Object.entries(prev).filter(([, at]) => now - at < JUST_SYNCED_MS),
        ) as Record<number, number>;
        return Object.keys(next).length === Object.keys(prev).length ? prev : next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [pendingSync, justSyncedAt]);

  useEffect(() => {
    const needsPoll =
      connections.some(
        (c) =>
          c.syncing ||
          (c.is_active && (c.sync_selection_count || c.selected_roots?.length || 0) > 0 && !c.first_pass_complete),
      ) || Object.keys(pendingSync).length > 0;
    if (!needsPoll) return undefined;
    const timer = setInterval(() => {
      void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [connections, pendingSync, load]);

  const run = async (fn: () => Promise<void>, failMsg: string) => {
    setBusy(true);
    try {
      await fn();
    } catch (err: any) {
      showToast(errMessage(err, failMsg), 'error');
    } finally {
      setBusy(false);
    }
  };

  const confirm = (
    title: string,
    body: string,
    confirmLabel: string,
    onConfirm: () => void,
    isDanger = false,
  ) => {
    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel' },
      { text: confirmLabel, style: isDanger ? 'destructive' : 'default', onPress: onConfirm },
    ]);
  };

  const finishOnboarding = async (skipped: boolean) => {
    try {
      setOnboardingSaving(true);
      await apiService.completeDriveConnectSetup({ skipped });
      DeviceEventEmitter.emit('grabdocs:drive-connect-setup-done');
      if (router.canGoBack()) router.back();
      else router.replace('/(tabs)');
    } catch (err: any) {
      showToast(errMessage(err, 'Could not save'), 'error');
    } finally {
      setOnboardingSaving(false);
    }
  };

  const startOAuth = (slug: string, workspaceId?: number) =>
    run(async () => {
      const res = await apiService.client.post(`${CONNECT_BASE}/oauth/start`, {
        provider: slug,
        workspace_id: workspaceId,
        client: 'mobile',
        onboarding: isOnboarding,
      });
      const authUrl = res.data?.auth_url;
      if (!authUrl) {
        showToast(res.data?.error || 'Could not start connect', 'error');
        return;
      }
      const redirectUri = Linking.createURL('grabdocs-connect');
      lastOAuthNotice.current = null;
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (result.type === 'success') {
        announceOAuthReturn(result.url);
      }
      // cancel / dismiss: stay on this screen. Do not stamp setup complete. Android often
      // delivers the return URL before this resolves as dismiss; the Linking listener
      // surfaces provider errors from that URL.
    }, 'Could not start connect');

  const confirmDisconnect = () =>
    run(async () => {
      if (!disconnectFor) return;
      await apiService.client.post(`${CONNECT_BASE}/connections/${disconnectFor.id}/disconnect`, {
        hide_from_search: hideSearch,
        delete_imported: deleteImported,
      });
      showToast(
        deleteImported ? 'Disconnected. Imported data deletion is scheduled.' : 'Disconnected',
      );
      setDisconnectFor(null);
      setHideSearch(false);
      setDeleteImported(false);
      await load();
    }, 'Disconnect failed');

  const syncNow = (conn: Connection) =>
    run(async () => {
      await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/sync-now`);
      showToast('Sync started. Safe to leave this page.');
      markSyncStarted(conn.id);
      await load();
    }, 'Could not start sync');

  const toggleHideSearch = (conn: Connection) =>
    run(async () => {
      await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/hide-search`, {
        hidden: !conn.search_hidden_until_reconnect,
      });
      await load();
    }, 'Could not change search visibility');

  const cancelPurge = (conn: Connection) =>
    run(async () => {
      await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/purge/cancel`);
      showToast('Deletion cancelled');
      await load();
    }, 'Could not cancel deletion');

  const setDestination = (conn: Connection, workspaceId: number, toDrive: boolean) =>
    run(async () => {
      await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/preferred-destination`, {
        workspace_id: workspaceId,
        destination: toDrive ? conn.storage_backend : 'grabdocs',
      });
      showToast(
        toDrive
          ? `This workspace now syncs both ways with GrabDocs on ${conn.display_name}.`
          : 'New files will be saved in GrabDocs. Two-way sync for this workspace has stopped.',
      );
      await load();
    }, 'Could not change where new files are saved');

  /** True when another Drive Connect connection already saves this workspace's new files. */
  const workspaceClaimedElsewhere = (workspaceId: number, currentConn: Connection) =>
    connections.some((other) => {
      if (other.id === currentConn.id) return false;
      const dest = (other.preferred_destinations?.[String(workspaceId)] || 'grabdocs').toLowerCase();
      return dest !== 'grabdocs' && dest === (other.storage_backend || '').toLowerCase();
    });

  const connectionFor = (platform: string) => connections.find((c) => c.platform === platform);

  // ---------- Imported files ("View files") ----------

  const refreshFiles = async (conn: Connection) => {
    const res = await apiService.client.get(`${CONNECT_BASE}/connections/${conn.id}/files`);
    setImported(res.data?.files || []);
    setRemoved(res.data?.removed || []);
  };

  const openViewFiles = (conn: Connection) =>
    run(async () => {
      setViewFilesFor(conn);
      setSelectedIds(new Set());
      setImported([]);
      setRemoved([]);
      await refreshFiles(conn);
    }, 'Could not load imported files');

  const openInProvider = (conn: Connection, f: ImportedFile) =>
    run(async () => {
      const res = await apiService.client.get(`${CONNECT_BASE}/files/${f.id}/open`, {
        params: { format: 'json' },
        validateStatus: (s: number) => s < 500,
      });
      const url: string | undefined = res.data?.url;
      if (url) {
        await Linking.openURL(url);
        return;
      }
      // Older backend: the redirect was followed, so the final URL is the provider page.
      const finalUrl: string | undefined = (res as any)?.request?.responseURL;
      if (finalUrl && !finalUrl.includes(CONNECT_BASE)) {
        await Linking.openURL(finalUrl);
        return;
      }
      showToast(
        res.data?.message || res.data?.error || `Could not open this file in ${conn.display_name}`,
        'error',
      );
    }, 'Could not open this file');

  const saveFilesToGrabdocs = (conn: Connection, ids: number[], single?: ImportedFile) => {
    const drive = conn.display_name;
    const count = ids.length;
    const body = single
      ? `Save "${single.filename}" to GrabDocs storage?\n\n` +
        `This stops syncing with ${drive}. Open on ${drive} and Remove from GrabDocs will no longer apply to this file.`
      : `Save ${plural(count, 'file', 'files')} to GrabDocs storage?\n\n` +
        `This stops syncing with ${drive}. Open on ${drive} and Remove from GrabDocs will no longer apply to ${
          count === 1 ? 'this file' : 'these files'
        }.`;
    confirm('Save to GrabDocs?', body, 'Save to GrabDocs', () => {
      showToast(
        single
          ? 'Saving to GrabDocs. You will get a notification when it finishes.'
          : `Saving ${plural(count, 'file', 'files')} to GrabDocs. You will get a notification when it finishes.`,
      );
      if (!single) setSelectedIds(new Set());
      void run(async () => {
        await apiService.client.post(`${CONNECT_BASE}/files/save-to-grabdocs`, { file_ids: ids });
        await refreshFiles(conn);
      }, 'Could not save to GrabDocs');
    });
  };

  const removeFile = (conn: Connection, f: ImportedFile) => {
    confirm(
      'Remove from GrabDocs?',
      `Remove "${f.filename}" from GrabDocs? It stays on the drive and is not re-imported until you Add back.`,
      'Remove',
      () => {
        const removingId = f.id;
        void run(async () => {
          await apiService.client.post(`${CONNECT_BASE}/files/${removingId}/remove`);
          // Optimistic: drop from the list before refresh so a slow re-import poll cannot
          // make Remove look like a no-op.
          setImported((prev) => prev.filter((row) => row.id !== removingId));
          showToast('Removed from GrabDocs');
          await refreshFiles(conn);
        }, 'Could not remove this file');
      },
      true,
    );
  };

  const addBack = (conn: Connection, itemId: string, itemType: 'file' | 'folder') =>
    run(async () => {
      await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/add-back`, {
        item_id: itemId,
        item_type: itemType,
      });
      showToast('Added back. It re-imports on the next sync.');
      await refreshFiles(conn);
    }, 'Could not add back');

  // ---------- Folder / file picker ----------

  const loadFolder = async (conn: Connection, folderId: string, cursor?: string | null) => {
    const requestId = ++browseRequest.current;
    setBrowseError(null);
    setBrowseLoading(true);
    try {
      const res = await apiService.client.get(`${CONNECT_BASE}/connections/${conn.id}/browse`, {
        params: { folder_id: folderId, cursor: cursor || undefined },
      });
      if (requestId !== browseRequest.current) return;
      const items: BrowseItem[] = res.data?.items || [];
      setBrowseItems((prev) => (cursor ? [...prev, ...items] : items));
      setBrowseCursor(res.data?.has_more ? res.data?.cursor || null : null);
    } catch (err: any) {
      if (requestId !== browseRequest.current) return;
      setBrowseError(errMessage(err, 'Could not list this folder'));
    } finally {
      if (requestId === browseRequest.current) setBrowseLoading(false);
    }
  };

  const openBrowse = async (conn: Connection) => {
    const rootName = PROVIDER_ORDER.find((p) => p.platform === conn.platform)?.root || 'Drive';
    setBrowseFor(conn);
    setEstimate(null);
    setEstimateLowCredits(false);
    setFolderStack([{ id: 'root', name: rootName }]);
    setPickedRoots(new Set([...(conn.sync_folder_ids || conn.selected_roots || [])]));
    setPickedFiles(new Set(conn.sync_file_ids || []));
    setPickedReadOnly(new Set([...(conn.read_only_roots || []), ...(conn.read_only_file_ids || [])]));
    setCreditShortfall(null);
    setAddBackFolders(new Set());
    setRootLabels(conn.selected_root_labels || {});
    setBrowseItems([]);
    setBrowseCursor(null);
    await loadFolder(conn, 'root');
  };

  const closeBrowse = () => {
    browseRequest.current += 1;
    setBrowseFor(null);
    setEstimate(null);
    setEstimateLowCredits(false);
    setBrowseLoading(false);
  };

  const enterFolder = async (folderId: string, name: string) => {
    if (!browseFor) return;
    setFolderStack((s) => [...s, { id: folderId, name }]);
    setBrowseItems([]);
    setBrowseCursor(null);
    await loadFolder(browseFor, folderId);
  };

  const goToCrumb = async (index: number) => {
    if (!browseFor) return;
    const next = folderStack.slice(0, index + 1);
    setFolderStack(next);
    setBrowseItems([]);
    setBrowseCursor(null);
    await loadFolder(browseFor, next[next.length - 1].id);
  };

  const saveSelection = async () => {
    if (!browseFor) return;
    setBusy(true);
    setCreditShortfall(null);
    try {
      const res = await apiService.client.post(`${CONNECT_BASE}/connections/${browseFor.id}/selection`, {
        selected_roots: Array.from(new Set([...Array.from(pickedRoots), ...Array.from(pickedFiles)])),
        selected_root_labels: rootLabels,
        selected_file_ids: Array.from(pickedFiles),
        add_back_folder_ids: Array.from(addBackFolders),
        read_only_roots: Array.from(pickedReadOnly).filter((id) => pickedRoots.has(id)),
        read_only_file_ids: Array.from(pickedReadOnly).filter((id) => pickedFiles.has(id)),
      });
      showToast('Sync started. Safe to leave this page.');
      markSyncStarted(browseFor.id);
      closeBrowse();
      if ((res.data?.merge_pending || []).length) {
        showToast('Some copies differ. Confirm the first join before two-way sync starts.', 'info');
      }
      await load();
    } catch (err: any) {
      const data = err?.response?.data;
      if (data?.error_code === 'insufficient_credits') {
        const message = data?.error || 'Not enough platform credits to start sync. Add credits, then start sync again.';
        setCreditShortfall(message);
        showToast(message, 'error');
      } else {
        showToast(errMessage(err, 'Could not save your selection'), 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const openMergeReview = async (conn: Connection) => {
    setMergeReviewFor(conn);
    setMergeReviewQuery('');
    setMergeReviewActions({});
    setMergeReviewLoading(true);
    try {
      const res = await apiService.client.get(`${CONNECT_BASE}/connections/${conn.id}/merge-conflicts`);
      const pending = res.data?.merge_pending || [];
      setConnections((prev) =>
        prev.map((row) => (row.id === conn.id ? { ...row, merge_pending: pending } : row)),
      );
      setMergeReviewFor((prev) => (prev && prev.id === conn.id ? { ...prev, merge_pending: pending } : prev));
    } catch (err: any) {
      showToast(errMessage(err, 'Could not load the files with different copies'), 'error');
    } finally {
      setMergeReviewLoading(false);
    }
  };

  const confirmMerge = async (
    conn: Connection,
    action: MergeAction = 'keep_both',
    fileActions: Record<string, MergeAction> = {},
  ) => {
    setBusy(true);
    try {
      await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/confirm-merge`, {
        action,
        file_actions: fileActions,
      });
      const keptBoth = action === 'keep_both' && Object.values(fileActions).every((value) => value === 'keep_both');
      showToast(
        keptBoth
          ? 'Two-way sync started. Drive copies stay; GrabDocs versions that differ are saved as conflicted copies.'
          : 'Two-way sync started with the reconcile choices you selected.',
      );
      markSyncStarted(conn.id);
      setMergeReviewFor(null);
      setMergeReviewQuery('');
      setMergeReviewActions({});
      await load();
    } catch (err: any) {
      showToast(errMessage(err, 'Could not confirm the first join'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const requestMerge = (
    conn: Connection,
    action: MergeAction,
    fileActions: Record<string, MergeAction> = {},
  ) => {
    const overrides = Object.values(fileActions);
    const replaces = action !== 'keep_both' || overrides.some((value) => value !== 'keep_both');
    if (!replaces) {
      void confirmMerge(conn, action, fileActions);
      return;
    }
    const count = mergeConflictCount(conn.merge_pending || []);
    const drive = conn.display_name;
    const mixed = overrides.length > 0;
    confirm(
      mixed ? 'Apply reconcile choices?' : action === 'replace_drive' ? `Replace ${drive} files?` : 'Replace GrabDocs files?',
      mixed
        ? 'Files set to replace will overwrite the other copy. GrabDocs will not keep the overwritten version as a conflicted copy.'
        : action === 'replace_drive'
          ? `Replace ${plural(count, `${drive} file`, `${drive} files`)} with the GrabDocs versions? The ${drive} copies will be overwritten.`
          : `Replace ${plural(count, 'GrabDocs file', 'GrabDocs files')} with the ${drive} versions? The GrabDocs copies will be overwritten.`,
      mixed ? 'Apply choices' : action === 'replace_drive' ? `Replace ${drive}` : 'Replace GrabDocs',
      () => void confirmMerge(conn, action, fileActions),
      true,
    );
  };

  const linkFolderToGrabdocs = (conn: Connection, it: BrowseItem) => {
    const gdFolderId = it.grabdocs_folder_id;
    if (!gdFolderId) {
      showToast('Sync this folder into GrabDocs before linking.', 'error');
      return;
    }
    confirm(
      'Link to GrabDocs?',
      `Turn on two-way sync for "${it.name}"? GrabDocs and ${conn.display_name} will stay in sync.`,
      'Link',
      () => {
        void run(async () => {
          const previewRes = await apiService.client.post(
            `${CONNECT_BASE}/folders/${gdFolderId}/link-preview`,
            { connection_id: conn.id, provider_item_id: it.id },
          );
          const previewToken = previewRes.data?.preview_token as string | undefined;
          const counts = previewRes.data?.counts || {};
          if ((counts.ambiguous || 0) > 0) {
            throw new Error(
              `${counts.ambiguous} name collision(s) need a unique match. Rename duplicates on the drive, then try again.`,
            );
          }
          if ((counts.unresolved || 0) > 0) {
            throw new Error(
              `${counts.unresolved} file(s) could not be compared yet. Retry when they are available.`,
            );
          }
          const needsMerge = (counts.conflict || 0) > 0;
          const body: Record<string, unknown> = {
            provider_item_id: it.id,
            folder_id: gdFolderId,
            workspace_id: conn.workspace_id,
          };
          if (previewToken && needsMerge) body.preview_token = previewToken;
          await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/links`, body);
          showToast('Two-way sync started for this folder.');
          await loadFolder(conn, folderStack[folderStack.length - 1]?.id || 'root');
          await load();
        }, 'Could not link folder');
      },
    );
  };

  const removeFolder = (conn: Connection, it: BrowseItem) => {
    confirm(
      'Remove folder from GrabDocs?',
      `Remove "${it.name}" from GrabDocs? GrabDocs deletes its copies and stops syncing this folder. ` +
        'Nothing is deleted on the drive. You can Add back later.',
      'Remove folder',
      () => {
        void run(async () => {
          await apiService.client.post(`${CONNECT_BASE}/connections/${conn.id}/folders/remove`, {
            folder_id: it.id,
            name: it.name,
            path: it.path,
          });
          showToast('Removing folder from GrabDocs. This runs in the background.');
          const next = new Set(pickedRoots);
          next.delete(it.id);
          setPickedRoots(next);
          await loadFolder(conn, folderStack[folderStack.length - 1]?.id || 'root');
        }, 'Could not remove folder');
      },
      true,
    );
  };

  const toggleFolder = (it: BrowseItem, on: boolean) => {
    const next = new Set(pickedRoots);
    const labels = { ...rootLabels };
    const backs = new Set(addBackFolders);
    if (on) {
      next.add(it.id);
      labels[it.id] = it.name;
      if (it.excluded) backs.add(it.id);
    } else {
      next.delete(it.id);
      delete labels[it.id];
      backs.delete(it.id);
      const ro = new Set(pickedReadOnly);
      ro.delete(it.id);
      setPickedReadOnly(ro);
    }
    setPickedRoots(next);
    setRootLabels(labels);
    setAddBackFolders(backs);
  };

  const toggleFile = (it: BrowseItem, on: boolean) => {
    const next = new Set(pickedFiles);
    const roots = new Set(pickedRoots);
    if (on) next.add(it.id);
    else {
      next.delete(it.id);
      roots.delete(it.id);
      const ro = new Set(pickedReadOnly);
      ro.delete(it.id);
      setPickedReadOnly(ro);
    }
    setPickedFiles(next);
    setPickedRoots(roots);
  };

  // ---------- Render ----------

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <Stack.Screen options={headerOptions} />
        <ActivityIndicator color="#2563EB" />
      </View>
    );
  }

  if (!enabled && connections.length === 0) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background, padding: 24 }]}>
        <Stack.Screen options={headerOptions} />
        <Text style={[styles.title, { color: colors.text }]}>Drive Connect</Text>
        <Text style={[styles.body, { color: muted }]}>
          This feature is not enabled for your account.
        </Text>
        {isOnboarding ? (
          <TouchableOpacity
            style={styles.primaryBtn}
            disabled={onboardingSaving}
            onPress={() => void finishOnboarding(true)}
          >
            <Text style={styles.primaryBtnText}>{onboardingSaving ? 'Saving...' : 'Continue'}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  const workspaceName = (id?: number) => workspaces.find((w) => w.id === id)?.name || 'this workspace';

  // Intro only names providers that are enabled (or already connected), so it does not
  // promise Google Drive (etc.) when the card says "not enabled yet".
  const introProviderNames = PROVIDER_ORDER.filter((p) => {
    const flag = providers[p.platform];
    const conn = connectionFor(p.platform);
    return Boolean(flag?.enabled) || Boolean(conn);
  }).map((p) => p.name);

  // Credits are account/workspace-scoped — same for every drive — so show once above the cards.
  const sharedCreditsRemaining = connections.find((c) => c.credits)?.credits?.remaining;

  const cardStyle = [styles.card, { borderColor: colors.border, backgroundColor: colors.card }];

  const renderWorkspaceLinks = (conn: Connection, providerName: string) => {
    // One external drive per workspace: hide workspaces already assigned elsewhere.
    const visible = workspaces.filter((w) => !workspaceClaimedElsewhere(w.id, conn));
    return (
      <View style={[styles.panel, { borderColor: colors.border }]}>
        <Text style={[styles.panelTitle, { color: colors.text }]}>Save new files for this drive</Text>
        {visible.length === 0 ? (
          <Text style={[styles.meta, { color: muted }]}>
            All workspaces are already saving new files on another connected drive. Set one back to
            GrabDocs there to move it here.
          </Text>
        ) : (
          visible.map((w) => {
            const onDrive = conn.preferred_destinations?.[String(w.id)] === conn.storage_backend;
            const wsLabel = (w.name || '').trim() || `Workspace ${w.id}`;
            const options: { key: string; label: string; selected: boolean; toDrive: boolean }[] = [
              { key: 'grabdocs', label: 'GrabDocs', selected: !onDrive, toDrive: false },
              {
                key: 'drive',
                label: `${providerName} (GrabDocs/${wsLabel})`,
                selected: onDrive,
                toDrive: true,
              },
            ];
            return (
              <View key={w.id} style={styles.wsRow}>
                <Text style={[styles.wsName, { color: colors.text }]} numberOfLines={1}>
                  {wsLabel}
                </Text>
                {options.map((o) => (
                  <TouchableOpacity
                    key={o.key}
                    disabled={busy}
                    onPress={() => {
                      if (!o.selected) void setDestination(conn, w.id, o.toDrive);
                    }}
                    style={[
                      styles.destOption,
                      {
                        borderColor: o.selected ? '#2563EB' : colors.border,
                        backgroundColor: o.selected
                          ? colors.isDark
                            ? 'rgba(37, 99, 235, 0.18)'
                            : '#EFF6FF'
                          : 'transparent',
                      },
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: o.selected, disabled: busy }}
                  >
                    <Ionicons
                      name={o.selected ? 'radio-button-on' : 'radio-button-off'}
                      size={20}
                      color={o.selected ? '#2563EB' : muted}
                    />
                    <Text style={[styles.destLabel, { color: colors.text }]} numberOfLines={2}>
                      {o.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            );
          })
        )}
      </View>
    );
  };

  const renderCard = (p: (typeof PROVIDER_ORDER)[number]) => {
    const flag = providers[p.platform];
    const conn = connectionFor(p.platform);
    const available = Boolean(flag?.enabled) && !p.comingSoon;
    // A leftover connection with the provider flag off is not a live connected drive.
    const liveConn = conn && available ? conn : null;
    if (!p.comingSoon && !conn && !available && !enabled) return null;
    const rateLimited = Boolean(
      liveConn?.rate_limited_until && new Date(liveConn.rate_limited_until) > new Date(),
    );
    const skipped = importFailureSkipCount(liveConn?.skip_counts);
    const selectedCount = liveConn?.sync_selection_count || liveConn?.selected_roots?.length || 0;

    return (
      <View key={p.platform} style={cardStyle}>
        <View style={styles.cardHead}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.titleRow}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{p.name}</Text>
              {liveConn && isSyncing(liveConn) ? (
                <View style={[styles.badge, { backgroundColor: colors.isDark ? 'rgba(34,197,94,0.18)' : '#F0FDF4' }]}>
                  <View style={styles.dot} />
                  <Text style={[styles.badgeText, { color: colors.isDark ? '#86EFAC' : '#15803D' }]}>
                    Syncing
                  </Text>
                </View>
              ) : null}
              {liveConn && showJustSynced(liveConn) ? (
                <View style={[styles.badge, { backgroundColor: colors.surface }]}>
                  <Text style={[styles.badgeText, { color: colors.text }]}>Synced</Text>
                </View>
              ) : null}
            </View>
            {liveConn ? (
              <View style={{ marginTop: 4 }}>
                <Text style={[styles.meta, { color: muted, marginBottom: 0 }]}>
                  {liveConn.account_name || 'Connected'}
                  {!liveConn.is_active
                    ? ' · Disconnected'
                    : liveConn.reconnect_required
                      ? ' · Needs reconnect'
                      : ''}
                </Text>
                {liveConn.is_active ? (
                  <Text style={[styles.meta, { color: muted, marginBottom: 0, marginTop: 2 }]}>
                    {selectedCount
                      ? `${plural(selectedCount, 'item', 'items')} selected`
                      : 'Choose folders or files to start syncing'}
                    {liveConn.linked_folders_count
                      ? ` · ${plural(liveConn.linked_folders_count, 'folder', 'folders')} sync both ways`
                      : ''}
                    {liveConn.last_synced_at ? ` · Last sync ${formatDate(liveConn.last_synced_at)}` : ''}
                  </Text>
                ) : null}
              </View>
            ) : (
              <Text style={[styles.meta, { color: muted, marginBottom: 0, marginTop: 4 }]}>
                {p.comingSoon ? 'Coming soon' : 'Not connected'}
              </Text>
            )}
          </View>
        </View>

        {!conn && available ? (
          <View style={{ marginTop: 10 }}>
            <TouchableOpacity
              style={styles.primaryBtn}
              disabled={busy}
              onPress={() => void startOAuth(p.slug)}
            >
              <Text style={styles.primaryBtnText}>Connect</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {conn?.reconnect_required && !conn.reconnect_blocked && available ? (
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: '#D97706' }]}
            disabled={busy}
            onPress={() => void startOAuth(p.slug, conn.workspace_id)}
          >
            <Text style={styles.primaryBtnText}>Reconnect</Text>
          </TouchableOpacity>
        ) : null}

        {liveConn ? (
          <View style={{ marginTop: 8, gap: 4 }}>
            {liveConn.reconnect_blocked ? (
              <Text style={[styles.note, { color: amber }]}>
                Deletion has started and cannot be undone. You cannot reconnect this drive until it
                finishes.
              </Text>
            ) : null}
            {liveConn.is_active && selectedCount > 0 && !liveConn.first_pass_complete ? (
              <Text style={[styles.note, { color: muted }]}>
                {firstPassProgressCopy(liveConn.first_pass_folders_left)} Recent files appear first; each
                file shows up once it is indexed.
              </Text>
            ) : null}
            {liveConn.credit_shortfall_message ? (
              <Text style={[styles.note, { color: amber }]}>{liveConn.credit_shortfall_message}</Text>
            ) : null}
            {liveConn.credits_paused ? (
              <Text style={[styles.note, { color: amber }]}>
                Sync paused: you are out of platform credits. It resumes automatically when credits are
                available.
              </Text>
            ) : null}
            {(liveConn.merge_pending || []).length > 0 ? (
              <View style={{ marginTop: 8 }}>
                <Text style={[styles.note, { color: amber }]}>
                  {mergeConflictBanner(liveConn.display_name, liveConn.merge_pending || [])}
                </Text>
                <View style={styles.row}>
                  <TouchableOpacity disabled={busy} onPress={() => void confirmMerge(liveConn)}>
                    <Text style={styles.linkText}>Confirm first join</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => void openMergeReview(liveConn)}>
                    <Text style={styles.linkText}>Review files</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
            {liveConn.credits_spent_last_sync ? (
              <Text style={[styles.noteSmall, { color: muted }]}>
                Last sync used {liveConn.credits_spent_last_sync.toLocaleString()} platform credits
              </Text>
            ) : null}
            {rateLimited ? (
              <Text style={[styles.note, { color: muted }]}>
                {p.name} asked GrabDocs to slow down. Sync resumes at{' '}
                {formatDate(liveConn.rate_limited_until)}.
              </Text>
            ) : null}
            {liveConn.last_error && !liveConn.reconnect_required ? (
              <Text style={[styles.note, { color: amber }]}>
                The last sync did not finish. GrabDocs retries automatically.
              </Text>
            ) : null}
            {skipped > 0 ? (
              <Text style={[styles.noteSmall, { color: muted }]}>{skippedItemsCopy(skipped)}</Text>
            ) : null}
            {liveConn.write_root_name_conflict ? (
              <Text style={[styles.note, { color: amber }]}>
                {FALLBACK_COPY.grabdocs_folder_name_taken}
              </Text>
            ) : liveConn.fallback_active ? (
              <Text style={[styles.note, { color: amber }]}>
                Some new files could not be saved on {p.name}, so GrabDocs kept them in GrabDocs
                storage.
                {liveConn.fallback_reason && FALLBACK_COPY[liveConn.fallback_reason]
                  ? ` ${FALLBACK_COPY[liveConn.fallback_reason]}`
                  : ''}
              </Text>
            ) : null}
            {liveConn.purge?.state === 'pending' ? (
              <View>
                <Text style={[styles.note, { color: colors.text }]}>
                  Imported data deletion is scheduled
                  {liveConn.purge.complete_by ? ` (completes by ${formatDate(liveConn.purge.complete_by)})` : ''}.
                </Text>
                {liveConn.purge.cancellable ? (
                  <TouchableOpacity disabled={busy} onPress={() => void cancelPurge(liveConn)}>
                    <Text style={[styles.linkText, { color: link, marginTop: 4 }]}>Cancel deletion</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {liveConn.purge?.state === 'running' ? (
              <Text style={[styles.note, { color: amber }]}>
                Deleting imported GrabDocs data
                {liveConn.purge.progress?.deleted != null
                  ? ` (${liveConn.purge.progress.deleted}/${liveConn.purge.progress.total || '?'})`
                  : ''}
                . This cannot be cancelled.
              </Text>
            ) : null}
            {liveConn.purge?.state === 'completed' ? (
              <Text style={[styles.note, { color: muted }]}>
                Imported data was deleted. You can reconnect and sync those folders again.
              </Text>
            ) : null}
          </View>
        ) : null}

        {liveConn && liveConn.is_active && workspaces.length > 0 ? renderWorkspaceLinks(liveConn, p.name) : null}

        {conn ? (
          <View style={styles.actionList}>
            {liveConn && liveConn.is_active ? (
              <>
                <TouchableOpacity
                  style={[styles.actionRow, { borderColor: colors.border }]}
                  onPress={() => void openBrowse(liveConn)}
                >
                  <Text style={[styles.actionRowText, { color: colors.text }]}>
                    {selectedCount ? 'Change selection' : 'Sync folders or files'}
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={muted} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionRow, { borderColor: colors.border }, busy ? { opacity: 0.5 } : null]}
                  disabled={busy}
                  onPress={() => void syncNow(liveConn)}
                >
                  <Text style={[styles.actionRowText, { color: colors.text }]}>Sync now</Text>
                </TouchableOpacity>
              </>
            ) : null}
            <TouchableOpacity
              style={[styles.actionRow, { borderColor: colors.border }]}
              onPress={() => void openViewFiles(conn)}
            >
              <Text style={[styles.actionRowText, { color: colors.text }]}>View files</Text>
              <Ionicons name="chevron-forward" size={18} color={muted} />
            </TouchableOpacity>
            {!conn.is_active ? (
              <TouchableOpacity
                style={[styles.actionRow, { borderColor: colors.border }, busy ? { opacity: 0.5 } : null]}
                disabled={busy}
                onPress={() => void toggleHideSearch(conn)}
              >
                <Text style={[styles.actionRowText, { color: colors.text }]}>
                  {conn.search_hidden_until_reconnect ? 'Show in search' : 'Hide from search'}
                </Text>
              </TouchableOpacity>
            ) : null}
            {conn.is_active ? (
              <TouchableOpacity
                style={[styles.actionRow, { borderColor: colors.border }]}
                onPress={() => {
                  setDisconnectFor(conn);
                  setHideSearch(false);
                  setDeleteImported(false);
                }}
              >
                <Text style={[styles.actionRowText, { color: danger }]}>Disconnect</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {p.comingSoon ? (
          <Text style={[styles.noteSmall, { color: muted, marginTop: 8 }]}>
            {p.name} will be available in Drive Connect soon.
          </Text>
        ) : !available ? (
          <Text style={[styles.noteSmall, { color: muted, marginTop: 8 }]}>
            {p.name} is not enabled yet.
          </Text>
        ) : null}
        {liveConn && liveConn.workspace_id ? (
          <Text style={[styles.noteSmall, { color: muted, marginTop: 8 }]}>
            Synced files go to {workspaceName(liveConn.workspace_id)}.
          </Text>
        ) : null}
      </View>
    );
  };

  // ----- picker rows -----

  const renderBrowseRow = (it: BrowseItem) => {
    const disabled = Boolean((it.grabdocs_write_tree && !it.provider_link_active) || it.skip_label);
    const checked = it.is_folder
      ? pickedRoots.has(it.id) && (!it.excluded || addBackFolders.has(it.id))
      : (pickedFiles.has(it.id) || pickedRoots.has(it.id)) && (!it.excluded || pickedFiles.has(it.id));
    const annotation = it.grabdocs_write_tree && it.provider_link_active
      ? 'GrabDocs folder, syncs both ways'
      : it.grabdocs_write_tree
        ? 'GrabDocs folder'
          : it.provider_link_active
          ? 'Syncs both ways'
          : it.read_only
            ? 'Read only'
            : it.skip_label
              ? it.skip_label
              : it.excluded
                ? 'Removed. Select to add back'
                : it.in_grabdocs
                  ? 'Already in GrabDocs'
                  : '';
    const canEnter = it.is_folder && !it.grabdocs_write_tree;
    const size = !it.is_folder ? formatSize(it.size) : '';

    const body = (
      <View style={styles.pickBody}>
        <Ionicons
          name={it.is_folder ? 'folder' : 'document-text-outline'}
          size={it.is_folder ? 28 : 24}
          color={it.is_folder ? folderColor : muted}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={{
              color: colors.text,
              fontSize: 15,
              fontWeight: it.is_folder ? '700' : '400',
            }}
            numberOfLines={2}
          >
            {it.name}
          </Text>
          {annotation || size ? (
            <Text style={[styles.noteSmall, { color: muted }]} numberOfLines={2}>
              {[size, annotation].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>
        {canEnter ? <Ionicons name="chevron-forward" size={22} color={muted} /> : null}
      </View>
    );

    return (
      <View
        key={it.id}
        style={[
          styles.pickRow,
          it.is_folder
            ? { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }
            : { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
        ]}
      >
        <Checkbox
          checked={checked}
          disabled={disabled}
          label={`Select ${it.name}`}
          muted={muted}
          onPress={() => (it.is_folder ? toggleFolder(it, !checked) : toggleFile(it, !checked))}
        />
        {canEnter ? (
          <TouchableOpacity
            style={{ flex: 1 }}
            onPress={() => void enterFolder(it.id, it.name)}
            accessibilityRole="button"
            accessibilityLabel={`Open folder ${it.name}`}
          >
            {body}
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={{ flex: 1 }}
            disabled={disabled || it.is_folder}
            onPress={() => toggleFile(it, !checked)}
            accessibilityRole="button"
            accessibilityLabel={`${checked ? 'Deselect' : 'Select'} ${it.name}`}
          >
            {body}
          </TouchableOpacity>
        )}
        {checked && !disabled ? (
          <TouchableOpacity
            onPress={() => {
              const next = new Set(pickedReadOnly);
              if (next.has(it.id)) next.delete(it.id);
              else next.add(it.id);
              setPickedReadOnly(next);
            }}
            hitSlop={8}
            style={[
              styles.readOnlyChip,
              {
                borderColor: pickedReadOnly.has(it.id) ? '#2563EB' : colors.border,
                backgroundColor: pickedReadOnly.has(it.id)
                  ? colors.isDark ? 'rgba(37, 99, 235, 0.18)' : '#EFF6FF'
                  : 'transparent',
              },
            ]}
          >
            <Text style={[styles.readOnlyChipText, { color: pickedReadOnly.has(it.id) ? link : colors.text }]}>
              {pickedReadOnly.has(it.id) ? 'Read only on' : 'Read only'}
            </Text>
          </TouchableOpacity>
        ) : null}
        {it.is_folder && it.in_grabdocs && !it.excluded && browseFor ? (
          <TouchableOpacity onPress={() => removeFolder(browseFor, it)} hitSlop={8}>
            <Text style={[styles.linkText, { color: danger }]}>Remove folder</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  };

  const browseFolders = browseItems.filter((i) => i.is_folder);
  const browseFiles = browseItems.filter((i) => !i.is_folder);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={headerOptions} />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
          />
        }
      >
        {isOnboarding ? (
          <View style={[styles.onboardingCard, { borderColor: colors.border }]}>
            <Text style={[styles.title, { color: colors.text }]}>Connect your cloud storage</Text>
            <Text style={[styles.body, { color: muted }]}>
              Connect Google Drive, Dropbox, or OneDrive to work with your existing documents directly
              in GrabDocs. You can do this later from Drive Connect.
            </Text>
            <View style={styles.row}>
              <TouchableOpacity
                style={[styles.primaryBtn, styles.flexBtn]}
                disabled={onboardingSaving || busy}
                onPress={() => void finishOnboarding(false)}
              >
                <Text style={styles.primaryBtnText}>{onboardingSaving ? 'Saving...' : 'Done'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryBtn, styles.flexBtn, { borderColor: colors.border }]}
                disabled={onboardingSaving || busy}
                onPress={() => void finishOnboarding(true)}
              >
                <Text style={[styles.secondaryBtnText, { color: colors.text }]}>Skip for now</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        <View style={{ marginBottom: 16 }}>
          <Text style={[styles.body, { color: muted, marginBottom: 8 }]}>
            Use files from {listProvidersPlain(introProviderNames)} in GrabDocs. New files can also be
            saved to a GrabDocs folder on the drive you choose.
          </Text>
          {sharedCreditsRemaining != null ? (
            <Text style={[styles.noteSmall, { color: muted }]}>
              Platform credits remaining: {sharedCreditsRemaining.toLocaleString()}
            </Text>
          ) : null}
        </View>

        {PROVIDER_ORDER.map((p) => renderCard(p))}
      </ScrollView>

      <ToastBanner toast={toast} bottom={insets.bottom + 16} />

      {/* Disconnect dialog */}
      <Modal
        visible={!!disconnectFor}
        transparent
        animationType="fade"
        onRequestClose={() => setDisconnectFor(null)}
      >
        <View style={styles.backdrop}>
          <View style={[styles.dialog, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <ScrollView>
              <Text style={[styles.dialogTitle, { color: colors.text }]}>
                Disconnect {disconnectFor?.display_name}?
              </Text>
              <Text style={[styles.body, { color: muted, marginBottom: 12 }]}>
                This disconnects the drive. You can reconnect later. Imported files stay in GrabDocs
                unless you choose to delete them. Open, preview, and download will fail until you
                reconnect. Search stays available unless you hide or delete those files. Nothing on the
                drive is deleted.
              </Text>
              <View style={styles.checkRow}>
                <Checkbox
                  checked={hideSearch}
                  label="Also hide imported files from search until reconnect"
                  muted={muted}
                  onPress={() => setHideSearch((v) => !v)}
                />
                <Text style={[styles.checkLabel, { color: colors.text }]}>
                  Also hide imported files from search until reconnect
                </Text>
              </View>
              <View style={styles.checkRow}>
                <Checkbox
                  checked={deleteImported}
                  label="Also delete imported GrabDocs data?"
                  muted={muted}
                  onPress={() => setDeleteImported((v) => !v)}
                />
                <Text style={[styles.checkLabel, { color: danger }]}>
                  Also delete imported GrabDocs data?
                </Text>
              </View>
              {deleteImported ? (
                <Text style={[styles.note, { color: amber, marginTop: 4 }]}>
                  Only imported/synced files are deleted from GrabDocs — not files GrabDocs created in
                  the GrabDocs folder, not files you already saved to GrabDocs storage, and not the
                  folder on the drive itself. Deletion runs over 30 days. Once it starts, it cannot be
                  cancelled and you cannot reconnect until it finishes. After it finishes you can
                  reconnect and sync those folders again.
                </Text>
              ) : null}
            </ScrollView>
            <View style={styles.dialogActions}>
              <TouchableOpacity style={styles.textBtn} onPress={() => setDisconnectFor(null)}>
                <Text style={[styles.textBtnLabel, { color: colors.text }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.dangerFill, busy ? { opacity: 0.5 } : null]}
                disabled={busy}
                onPress={() => void confirmDisconnect()}
              >
                <Text style={styles.dangerFillText}>Disconnect</Text>
              </TouchableOpacity>
            </View>
          </View>
          <ToastBanner toast={toast} bottom={insets.bottom + 16} />
        </View>
      </Modal>

      {/* Review first-join conflicts */}
      <Modal
        visible={!!mergeReviewFor}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setMergeReviewFor(null);
          setMergeReviewQuery('');
          setMergeReviewActions({});
        }}
      >
        <View style={styles.backdrop}>
          <View style={[styles.dialog, { backgroundColor: colors.card, borderColor: colors.border, maxHeight: '80%' }]}>
            {(() => {
              const reviewConn =
                connections.find((c) => c.id === mergeReviewFor?.id) || mergeReviewFor;
              const pending = reviewConn?.merge_pending || [];
              const allFiles = mergeConflictFiles(pending);
              const visibleFiles = filterMergeConflictFiles(allFiles, mergeReviewQuery);
              const conflictCount = mergeConflictCount(pending);
              const hiddenCount = Math.max(0, conflictCount - allFiles.length);
              const groups = mergeConflictGroups(visibleFiles);
              const grouped = !mergeReviewQuery.trim() && visibleFiles.length > 12 && groups.length > 1;
              const closeReview = () => {
                setMergeReviewFor(null);
                setMergeReviewQuery('');
                setMergeReviewActions({});
              };
              const driveName = reviewConn?.display_name || 'Drive';
              const applyMerge = (action: MergeAction) => {
                if (reviewConn) requestMerge(reviewConn, action, mergeReviewActions);
              };
              const actionOptions: { id: '' | MergeAction; label: string }[] = [
                { id: '', label: 'Use choice below' },
                { id: 'keep_both', label: 'Keep both' },
                { id: 'replace_drive', label: `Replace ${driveName}` },
                { id: 'replace_grabdocs', label: 'Replace GrabDocs' },
              ];
              const renderConflictFile = (file: MergeConflictFile, idx: number) => {
                const key = conflictFileKey(file, idx);
                const copyLine = conflictCopyLine(file, driveName);
                const selected = mergeReviewActions[key] || '';
                return (
                  <View key={key} style={[styles.reviewConflict, { borderBottomColor: colors.border }]}>
                    <View style={styles.reviewRow}>
                      <Text style={{ color: colors.text, fontSize: 13, flex: 1 }} numberOfLines={1}>
                        {file.name || 'file'}
                      </Text>
                      {file.path ? (
                        <Text style={[styles.noteSmall, { color: muted, maxWidth: '45%' }]} numberOfLines={1}>
                          {file.path}
                        </Text>
                      ) : null}
                    </View>
                    {copyLine ? (
                      <Text style={[styles.noteSmall, { color: muted, marginTop: 2 }]}>{copyLine}</Text>
                    ) : null}
                    <View style={styles.reviewChoices}>
                      {actionOptions.map((option) => (
                        <TouchableOpacity
                          key={option.id || 'default'}
                          onPress={() => {
                            setMergeReviewActions((prev) => {
                              const copy = { ...prev };
                              if (!option.id) delete copy[key];
                              else copy[key] = option.id;
                              return copy;
                            });
                          }}
                        >
                          <Text
                            style={[
                              styles.noteSmall,
                              { color: selected === option.id ? colors.text : muted, fontWeight: selected === option.id ? '700' : '500' },
                            ]}
                          >
                            {option.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                );
              };
              return (
                <>
                  <Text style={[styles.dialogTitle, { color: colors.text, marginBottom: 2 }]}>
                    Files with different copies
                  </Text>
                  <Text style={[styles.noteSmall, { color: muted, marginBottom: 8 }]}>
                    {plural(conflictCount, 'file', 'files')} · newer is a hint only
                  </Text>
                  {allFiles.length >= 12 ? (
                    <TextInput
                      value={mergeReviewQuery}
                      onChangeText={setMergeReviewQuery}
                      placeholder="Budget, NDA, roadmap"
                      placeholderTextColor={muted}
                      style={[styles.reviewSearch, { color: colors.text, borderColor: colors.border }]}
                    />
                  ) : null}
                  <ScrollView style={{ maxHeight: 360 }}>
                    {mergeReviewLoading ? (
                      <Text style={[styles.noteSmall, { color: muted }]}>Loading files</Text>
                    ) : visibleFiles.length === 0 ? (
                      <Text style={[styles.noteSmall, { color: muted }]}>
                        No files match that search. Try a different name.
                      </Text>
                    ) : grouped ? (
                      groups.map((group) => (
                        <View key={group.folder} style={{ marginBottom: 8 }}>
                          <Text style={[styles.noteSmall, { color: muted, fontWeight: '700' }]}>
                            {group.folder} · {plural(group.files.length, 'file', 'files')}
                          </Text>
                          {group.files.map((file, idx) => renderConflictFile(file, idx))}
                        </View>
                      ))
                    ) : (
                      visibleFiles.map((file, idx) => renderConflictFile(file, idx))
                    )}
                    {hiddenCount > 0 && !mergeReviewQuery.trim() ? (
                      <Text style={[styles.noteSmall, { color: muted, marginTop: 6 }]}>
                        {plural(hiddenCount, 'more file', 'more files')} use the choice below
                      </Text>
                    ) : null}
                  </ScrollView>
                  <View style={[styles.dialogActions, { flexWrap: 'wrap' }]}>
                    <TouchableOpacity style={styles.textBtn} onPress={closeReview}>
                      <Text style={[styles.textBtnLabel, { color: colors.text }]}>Close</Text>
                    </TouchableOpacity>
                    <TouchableOpacity disabled={busy || !reviewConn} onPress={() => applyMerge('replace_drive')}>
                      <Text style={styles.linkText}>Replace {driveName}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity disabled={busy || !reviewConn} onPress={() => applyMerge('replace_grabdocs')}>
                      <Text style={styles.linkText}>Replace GrabDocs</Text>
                    </TouchableOpacity>
                    <TouchableOpacity disabled={busy || !reviewConn} onPress={() => applyMerge('keep_both')}>
                      <Text style={styles.linkText}>Keep both</Text>
                    </TouchableOpacity>
                  </View>
                </>
              );
            })()}
          </View>
        </View>
      </Modal>

      {/* View files */}
      <Modal
        visible={!!viewFilesFor}
        animationType="slide"
        onRequestClose={() => setViewFilesFor(null)}
      >
        <View style={[styles.modal, { backgroundColor: colors.background, paddingTop: insets.top }]}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <Text style={[styles.dialogTitle, { color: colors.text, marginBottom: 0, flex: 1 }]}>
              Imported files · {viewFilesFor?.display_name}
            </Text>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
            {imported.length === 0 && removed.length === 0 ? (
              <Text style={[styles.body, { color: muted }]}>No imported files yet.</Text>
            ) : null}
            {viewFilesFor
              ? imported.map((f) => (
                  <View key={f.id} style={[styles.fileRow, { borderBottomColor: colors.border }]}>
                    <Checkbox
                      checked={selectedIds.has(f.id)}
                      disabled={!f.can_save_to_grabdocs}
                      label={`Select ${f.filename}`}
                      muted={muted}
                      onPress={() => {
                        const next = new Set(selectedIds);
                        if (next.has(f.id)) next.delete(f.id);
                        else next.add(f.id);
                        setSelectedIds(next);
                      }}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>
                        {f.filename}
                      </Text>
                      <Text style={[styles.noteSmall, { color: muted }]}>
                        {STATUS_LABEL[f.status] || f.status}
                      </Text>
                      {f.external_path ? (
                        <Text style={[styles.noteSmall, { color: muted }]} numberOfLines={1}>
                          {f.external_path}
                        </Text>
                      ) : null}
                      {f.note ? (
                        <Text
                          style={[
                            styles.noteSmall,
                            {
                              color:
                                f.status === 'provider_missing' ||
                                f.status === 'out_of_sync_scope' ||
                                f.status === 'import_failed'
                                  ? amber
                                  : muted,
                            },
                          ]}
                        >
                          {f.note}
                        </Text>
                      ) : null}
                      <View style={styles.fileActions}>
                        {viewFilesFor.is_active &&
                        f.status !== 'saved_to_grabdocs' &&
                        f.status !== 'provider_missing' ? (
                          <TouchableOpacity
                            disabled={busy}
                            onPress={() => void openInProvider(viewFilesFor, f)}
                          >
                            <Text style={[styles.linkText, { color: link }]}>
                              Open in {viewFilesFor.display_name}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                        {f.can_save_to_grabdocs ? (
                          <TouchableOpacity
                            disabled={busy}
                            onPress={() => saveFilesToGrabdocs(viewFilesFor, [f.id], f)}
                          >
                            <Text style={[styles.linkText, { color: link }]}>Save to GrabDocs</Text>
                          </TouchableOpacity>
                        ) : null}
                        {f.can_remove ? (
                          <TouchableOpacity disabled={busy} onPress={() => removeFile(viewFilesFor, f)}>
                            <Text style={[styles.linkText, { color: danger }]}>Remove from GrabDocs</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                  </View>
                ))
              : null}
            {viewFilesFor && removed.length > 0 ? (
              <View style={{ marginTop: 16 }}>
                <Text style={[styles.panelTitle, { color: colors.text }]}>Removed</Text>
                <Text style={[styles.noteSmall, { color: muted, marginBottom: 6 }]}>
                  Not re-imported until you add them back.
                </Text>
                {removed.map((r) => (
                  <View key={r.id} style={[styles.removedRow, { borderBottomColor: colors.border }]}>
                    <View style={styles.removedHead}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <View style={styles.titleRow}>
                          {r.item_type === 'folder' ? (
                            <Ionicons name="folder" size={18} color={folderColor} />
                          ) : null}
                          <Text style={{ color: colors.text, flexShrink: 1 }}>
                            {r.name}
                            {r.item_type === 'folder' && r.file_count ? ` · ${r.file_count} file(s)` : ''}
                          </Text>
                        </View>
                        {r.path ? (
                          <Text style={[styles.noteSmall, { color: muted }]} numberOfLines={1}>
                            {r.path}
                          </Text>
                        ) : null}
                      </View>
                      <TouchableOpacity
                        disabled={busy}
                        onPress={() => void addBack(viewFilesFor, r.item_id, r.item_type)}
                      >
                        <Text style={[styles.linkText, { color: link }]}>Add back to GrabDocs</Text>
                      </TouchableOpacity>
                    </View>
                    {r.files && r.files.length > 0 ? (
                      <View style={{ marginLeft: 16, marginTop: 4, gap: 4 }}>
                        {r.files.map((c) => (
                          <View key={c.item_id} style={styles.removedHead}>
                            <Text style={[styles.noteSmall, { color: colors.text, flex: 1 }]} numberOfLines={1}>
                              {c.name}
                            </Text>
                            <TouchableOpacity
                              disabled={busy}
                              onPress={() => void addBack(viewFilesFor, c.item_id, 'file')}
                            >
                              <Text style={[styles.linkText, { color: link }]}>Add back</Text>
                            </TouchableOpacity>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}
          </ScrollView>
          <View
            style={[
              styles.modalFooterRow,
              { borderTopColor: colors.border, paddingBottom: insets.bottom + 12 },
            ]}
          >
            <TouchableOpacity
              style={[
                styles.primaryBtn,
                { marginTop: 0 },
                selectedIds.size === 0 || busy ? { opacity: 0.5 } : null,
              ]}
              disabled={selectedIds.size === 0 || busy}
              onPress={() =>
                viewFilesFor && saveFilesToGrabdocs(viewFilesFor, Array.from(selectedIds))
              }
            >
              <Text style={styles.primaryBtnText}>Save to GrabDocs ({selectedIds.size})</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.textBtn} onPress={() => setViewFilesFor(null)}>
              <Text style={[styles.textBtnLabel, { color: colors.text }]}>Close</Text>
            </TouchableOpacity>
          </View>
          <ToastBanner toast={toast} bottom={insets.bottom + 80} />
        </View>
      </Modal>

      {/* Select folders and files to sync */}
      <Modal visible={!!browseFor} animationType="slide" onRequestClose={closeBrowse}>
        <View style={[styles.modal, { backgroundColor: colors.background, paddingTop: insets.top }]}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.border, flexDirection: 'column', alignItems: 'stretch' }]}>
            <Text style={[styles.dialogTitle, { color: colors.text, marginBottom: 2 }]}>
              Select folders and files to sync
            </Text>
            <Text style={[styles.noteSmall, { color: muted }]}>
              Open a folder to look inside. Use the checkbox to select it. Read only follows the drive
              without writing changes back.
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.crumbs}
            >
              {folderStack.map((c, i) => {
                const last = i === folderStack.length - 1;
                return (
                  <View key={`${c.id}-${i}`} style={styles.crumb}>
                    {i > 0 ? <Text style={{ color: muted }}> / </Text> : null}
                    <TouchableOpacity disabled={last} onPress={() => void goToCrumb(i)}>
                      <Text
                        style={{
                          color: last ? colors.text : link,
                          fontWeight: last ? '700' : '400',
                          textDecorationLine: last ? 'none' : 'underline',
                        }}
                      >
                        {c.name}
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </ScrollView>
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
            {folderStack.length === 1 ? (
              <View
                style={[
                  styles.pickRow,
                  { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 8 },
                ]}
              >
                <Checkbox
                  checked={pickedRoots.has('root') || pickedRoots.has('')}
                  label={`Entire ${folderStack[0]?.name}`}
                  muted={muted}
                  onPress={() => {
                    const checked = pickedRoots.has('root') || pickedRoots.has('');
                    const next = new Set(pickedRoots);
                    next.delete('');
                    if (!checked) next.add('root');
                    else {
                      next.delete('root');
                      const ro = new Set(pickedReadOnly);
                      ro.delete('root');
                      ro.delete('');
                      setPickedReadOnly(ro);
                    }
                    setPickedRoots(next);
                  }}
                />
                <View style={styles.pickBody}>
                  <Ionicons name="cloud-outline" size={24} color={muted} />
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                    Entire {folderStack[0]?.name}
                  </Text>
                </View>
                {(pickedRoots.has('root') || pickedRoots.has('')) ? (
                  <TouchableOpacity
                    onPress={() => {
                      const next = new Set(pickedReadOnly);
                      next.delete('');
                      if (next.has('root')) next.delete('root');
                      else next.add('root');
                      setPickedReadOnly(next);
                    }}
                    style={[
                      styles.readOnlyChip,
                      {
                        borderColor: pickedReadOnly.has('root') || pickedReadOnly.has('') ? '#2563EB' : colors.border,
                        backgroundColor: pickedReadOnly.has('root') || pickedReadOnly.has('')
                          ? colors.isDark ? 'rgba(37, 99, 235, 0.18)' : '#EFF6FF'
                          : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.readOnlyChipText,
                        { color: pickedReadOnly.has('root') || pickedReadOnly.has('') ? link : colors.text },
                      ]}
                    >
                      {pickedReadOnly.has('root') || pickedReadOnly.has('') ? 'Read only on' : 'Read only'}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {browseError ? <Text style={[styles.note, { color: amber, paddingVertical: 8 }]}>{browseError}</Text> : null}

            {browseLoading && browseItems.length === 0 ? (
              <ActivityIndicator style={{ marginVertical: 24 }} color="#2563EB" />
            ) : null}

            {browseFolders.length > 0 ? (
              <>
                <Text style={[styles.groupLabel, { color: muted }]}>
                  Folders ({browseFolders.length})
                </Text>
                {browseFolders.map(renderBrowseRow)}
              </>
            ) : null}
            {browseFiles.length > 0 ? (
              <>
                <Text style={[styles.groupLabel, { color: muted, marginTop: 14 }]}>
                  Files ({browseFiles.length})
                </Text>
                {browseFiles.map(renderBrowseRow)}
              </>
            ) : null}
            {!browseLoading && !browseError && browseItems.length === 0 ? (
              <Text style={[styles.body, { color: muted }]}>This folder is empty.</Text>
            ) : null}

            {browseCursor && browseFor ? (
              <TouchableOpacity
                style={{ marginTop: 12 }}
                disabled={browseLoading}
                onPress={() =>
                  void loadFolder(
                    browseFor,
                    folderStack[folderStack.length - 1]?.id || 'root',
                    browseCursor,
                  )
                }
              >
                <Text style={[styles.linkText, { color: link }]}>
                  {browseLoading ? 'Loading…' : 'Load more'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>

          {creditShortfall ? (
            <View
              style={[
                styles.estimate,
                {
                  backgroundColor: colors.isDark ? 'rgba(120, 53, 15, 0.45)' : '#FFFBEB',
                  borderTopColor: colors.border,
                },
              ]}
            >
              <Text style={{ color: colors.isDark ? '#FDE68A' : '#92400E', fontSize: 13 }}>
                {creditShortfall}
              </Text>
            </View>
          ) : null}

          <View
            style={[
              styles.modalFooterRow,
              { borderTopColor: colors.border, paddingBottom: insets.bottom + 12 },
            ]}
          >
            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 0 }, busy ? { opacity: 0.5 } : null]}
              disabled={busy}
              onPress={() => void saveSelection()}
            >
              <Text style={styles.primaryBtnText}>Save and sync</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.textBtn} onPress={closeBrowse}>
              <Text style={[styles.textBtnLabel, { color: colors.text }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
          <ToastBanner toast={toast} bottom={insets.bottom + 80} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 8 },
  body: { fontSize: 14, lineHeight: 20, marginBottom: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  onboardingCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  cardTitle: { fontSize: 17, fontWeight: '700' },
  meta: { fontSize: 13, marginBottom: 8 },
  note: { fontSize: 13, lineHeight: 18 },
  noteSmall: { fontSize: 12, lineHeight: 17 },
  linkText: { fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: { fontSize: 12, fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#22C55E' },
  primaryBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  secondaryBtnText: { fontWeight: '600', fontSize: 15 },
  flexBtn: { flex: 1 },
  actionList: { marginTop: 8 },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
  actionRowText: { fontSize: 15, fontWeight: '600' },
  readOnlyChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  readOnlyChipText: { fontSize: 13, fontWeight: '600' },
  panel: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginTop: 12,
  },
  panelTitle: { fontSize: 14, fontWeight: '700', marginBottom: 6 },
  wsRow: { marginTop: 8, gap: 6 },
  wsName: { fontSize: 14, fontWeight: '600' },
  destOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  destLabel: { flex: 1, fontSize: 14 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  dialog: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 18,
    maxHeight: '85%',
  },
  dialogTitle: { fontSize: 18, fontWeight: '700', marginBottom: 8 },
  dialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
    marginTop: 16,
  },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 10 },
  checkLabel: { flex: 1, fontSize: 14, fontWeight: '600', lineHeight: 20, paddingTop: 2 },
  textBtn: { paddingVertical: 10, paddingHorizontal: 12 },
  textBtnLabel: { fontSize: 15, fontWeight: '600' },
  dangerFill: {
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  dangerFillText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  modal: { flex: 1 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  crumbs: { alignItems: 'center', paddingTop: 10, paddingRight: 8 },
  crumb: { flexDirection: 'row', alignItems: 'center' },
  groupLabel: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    marginBottom: 6,
    borderRadius: 10,
  },
  pickBody: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  reviewSearch: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 13,
    marginBottom: 8,
  },
  reviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  reviewConflict: {
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  reviewChoices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  fileActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 6 },
  removedRow: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  removedHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  estimate: { paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
  toastWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: '100%',
  },
  toastText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});
