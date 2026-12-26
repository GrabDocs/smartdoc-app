import { Ionicons } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../components/AppBackButton';
import AppHeaderTitle from '../components/AppHeaderTitle';
import FolderMovePicker from '../components/folders/FolderMovePicker';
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
  SectionHeader,
  Sheet,
  SheetAction,
  SheetOption,
  TextAction,
  useScreenPalette,
  type IconName,
} from '../components/ui/screenKit';
import { apiService } from '../services/api';

type Connection = {
  id: number;
  user_id?: number;
  workspace_id?: number | null;
  status: string;
  account_name?: string | null;
  last_error?: string | null;
  needs_admin_review?: boolean;
  can_use?: boolean;
  can_manage?: boolean;
};

type AppCard = {
  id: string;
  name: string;
  category?: string;
  drive_connect?: boolean;
  coming_soon?: boolean;
  import_clients?: boolean;
  import_files?: boolean;
  save_files?: boolean;
  auth?: string;
  ready?: boolean;
  oauth_ready?: boolean;
  capability_test_status?: string;
  connection?: Connection | null;
  admin_connections?: Connection[];
};

type Panel = 'clients' | 'files' | 'receipts' | 'save' | 'jobs';
type LibraryFile = { id: number; original_filename?: string; filename?: string };

const CATEGORY_ICONS: Record<string, IconName> = {
  accounting: 'calculator-outline',
  crm: 'people-outline',
  practice: 'briefcase-outline',
  work: 'albums-outline',
};

const PANEL_TITLES: Record<Panel, string> = {
  clients: 'Import clients',
  files: 'Import files',
  receipts: 'Import receipts',
  save: 'Save a file',
  jobs: 'Import history',
};

const PANEL_PATHS: Record<Exclude<Panel, 'jobs'>, string> = {
  clients: 'clients',
  files: 'files',
  receipts: 'receipts',
  save: 'save-targets',
};

const JOB_TITLES: Record<string, string> = { clients: 'Clients', files: 'Files', receipts: 'Receipts' };

/** Closing a sheet and opening an alert or browser in the same moment drops the second one on iOS. */
const SHEET_CLOSE_MS = 350;

function recordKey(item: any): string {
  return String(item.external_id || item.external_file_id || item.external_record_id);
}

function fileName(file: LibraryFile): string {
  return file.original_filename || file.filename || 'Untitled file';
}

function errorText(err: any): string {
  return err?.response?.data?.error || 'Check your connection and try again.';
}

function jobStatus(job: any): { label: string; tone: 'muted' | 'accent' | 'success' | 'danger' } {
  if (job.status === 'completed') return { label: 'Finished', tone: 'success' };
  if (job.status === 'failed') return { label: 'Failed', tone: 'danger' };
  if (job.status === 'cancelled') return { label: 'Canceled', tone: 'muted' };
  return { label: job.status === 'running' ? 'In progress' : 'Waiting', tone: 'accent' };
}

function jobDetail(job: any): string {
  return [
    `${job.successful_records} of ${job.total_records} imported`,
    job.failed_records ? `${job.failed_records} failed` : null,
    job.created_at ? new Date(job.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null,
  ].filter(Boolean).join(' · ');
}

const ITEM_STATUS: Record<string, string> = {
  pending: 'Waiting',
  processing: 'In progress',
  succeeded: 'Imported',
  skipped: 'Skipped',
  needs_review: 'Needs review',
  failed: 'Failed',
};

export default function IntegrationsScreen() {
  const palette = useScreenPalette();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [apps, setApps] = useState<AppCard[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyApp, setBusyApp] = useState<string | null>(null);
  const [sheetAppId, setSheetAppId] = useState<string | null>(null);
  const [taxdomeSlug, setTaxdomeSlug] = useState('');
  const [karbonAuth, setKarbonAuth] = useState('');
  const [karbonAccessKey, setKarbonAccessKey] = useState('');

  const [active, setActive] = useState<AppCard | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [items, setItems] = useState<any[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [jobs, setJobs] = useState<any[]>([]);
  const [activeJobId, setActiveJobId] = useState<number | null>(null);
  const [jobItems, setJobItems] = useState<any[] | null>(null);
  const [libraryFiles, setLibraryFiles] = useState<LibraryFile[]>([]);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [saveFile, setSaveFile] = useState<LibraryFile | null>(null);
  const [saveTargetKey, setSaveTargetKey] = useState<string | null>(null);
  const [destFolderId, setDestFolderId] = useState<number | null>(null);
  const [destFolderLabel, setDestFolderLabel] = useState('My Files');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [importWorkspaceId, setImportWorkspaceId] = useState<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const res = await apiService.client.get('/api/v1/integrations');
      setApps(res.data?.apps || []);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // The import views replace the list on this screen, so Android's back button should close them first.
  useEffect(() => {
    if (!panel) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPanel(null);
      return true;
    });
    return () => sub.remove();
  }, [panel]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const sheetApp = apps?.find((app) => app.id === sheetAppId) || null;

  const closeSheetThen = (action: () => void) => {
    setSheetAppId(null);
    setTimeout(action, SHEET_CLOSE_MS);
  };

  /** Run a change on one app, show it as busy, then reload the list. */
  const runForApp = async (appId: string, failTitle: string, action: () => Promise<unknown>) => {
    setBusyApp(appId);
    try {
      await action();
    } catch (err) {
      Alert.alert(failTitle, errorText(err));
    } finally {
      await load();
      setBusyApp(null);
    }
  };

  const connect = (app: AppCard, reconnect = false) => runForApp(app.id, `Couldn't connect ${app.name}`, async () => {
    const payload: Record<string, string> = {};
    if (app.auth === 'api_key_subdomain') payload.subdomain = taxdomeSlug.trim();
    if (app.auth === 'dual_secret') {
      payload.authorization = karbonAuth;
      payload.access_key = karbonAccessKey;
    }
    const conn = app.connection;
    const canReconnect = Boolean(reconnect && conn && (conn.status === 'active' || conn.status === 'error'));
    const res = canReconnect
      ? await apiService.client.post(`/api/v1/integrations/${conn!.id}/reconnect`, payload)
      : await apiService.client.post(`/api/v1/integrations/${app.id}/connect-session`, payload);
    if (res.data?.connected) {
      setKarbonAuth('');
      setKarbonAccessKey('');
      return;
    }
    const link = res.data?.connect_link;
    if (!link) {
      Alert.alert(`Couldn't connect ${app.name}`, 'The sign-in page was not available. Try again.');
      return;
    }
    await WebBrowser.openAuthSessionAsync(link, 'grabdocs://integrations');
    await apiService.client.post('/api/v1/integrations/sync');
  });

  const disconnect = (app: AppCard, conn: Connection) => {
    Alert.alert(`Disconnect ${app.name}?`, 'Imports and saving to this app will stop. Anything already imported stays in GrabDocs.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: () => void runForApp(app.id, `Couldn't disconnect ${app.name}`, () => apiService.client.delete(`/api/v1/integrations/${conn.id}`)),
      },
    ]);
  };

  const runLiveTest = (app: AppCard) => runForApp(app.id, 'Test failed', async () => {
    const res = await apiService.client.post(`/api/v1/integrations/${app.connection!.id}/live-test`);
    const count = res.data?.result?.sample_count;
    Alert.alert('Connection works', typeof count === 'number' ? `${app.name} returned ${count} sample ${count === 1 ? 'record' : 'records'}.` : `${app.name} is responding.`);
  });

  const flagReview = (app: AppCard, conn: Connection) => runForApp(app.id, 'Not flagged', () => (
    apiService.client.post(`/api/v1/integrations/${conn.id}/flag-review`)
  ));

  const loadJobs = async (app: AppCard) => {
    const res = await apiService.client.get(`/api/v1/integrations/${app.connection!.id}/jobs`);
    setJobs(res.data?.jobs || []);
  };

  const loadPanel = async (app: AppCard, next: Panel) => {
    if (!app.connection?.id) return;
    setPanelLoading(true);
    setPanelError(null);
    try {
      if (next === 'jobs') {
        await loadJobs(app);
        return;
      }
      if (next === 'files' || next === 'receipts') {
        const ws = app.connection.workspace_id ?? (await apiService.resolveEffectiveWorkspaceId());
        setImportWorkspaceId(ws ?? undefined);
      }
      if (next === 'save') {
        const filesRes = await apiService.getFiles(1, 50);
        setLibraryFiles(Array.isArray(filesRes?.files) ? filesRes.files : (filesRes?.data?.files || []));
      }
      const res = await apiService.client.get(`/api/v1/integrations/${app.connection.id}/${PANEL_PATHS[next]}`);
      setItems(res.data?.items || []);
      setCursor(res.data?.next_cursor || null);
    } catch (err) {
      setPanelError(errorText(err));
    } finally {
      setPanelLoading(false);
    }
  };

  const openPanel = (app: AppCard, next: Panel) => {
    setSheetAppId(null);
    setActive(app);
    setPanel(next);
    setSelected({});
    setItems([]);
    setCursor(null);
    setJobs([]);
    setJobItems(null);
    setActiveJobId(null);
    setSaveFile(null);
    setSaveTargetKey(null);
    setDestFolderId(null);
    setDestFolderLabel('My Files');
    void loadPanel(app, next);
  };

  const loadMore = async () => {
    if (!active?.connection?.id || !cursor || !panel || panel === 'jobs' || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await apiService.client.get(`/api/v1/integrations/${active.connection.id}/${PANEL_PATHS[panel]}`, { params: { cursor } });
      setItems((prev) => [...prev, ...(res.data?.items || [])]);
      setCursor(res.data?.next_cursor || null);
    } catch (err) {
      Alert.alert("Couldn't load more", errorText(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const openJob = async (jobId: number) => {
    if (activeJobId === jobId) {
      setActiveJobId(null);
      return;
    }
    setActiveJobId(jobId);
    setJobItems(null);
    try {
      const res = await apiService.client.get(`/api/v1/integrations/jobs/${jobId}/items`);
      setJobItems(res.data?.items || []);
    } catch (err) {
      setActiveJobId(null);
      Alert.alert("Couldn't load this import", errorText(err));
    }
  };

  const retryJob = async (jobId: number) => {
    if (!active) return;
    setSubmitting(true);
    try {
      await apiService.client.post(`/api/v1/integrations/jobs/${jobId}/retry-failed`);
      setActiveJobId(null);
      await loadJobs(active);
    } catch (err) {
      Alert.alert('Retry not started', errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const chosen = items.filter((item) => selected[recordKey(item)]);

  const importSelected = async () => {
    if (!active?.connection?.id || !panel || panel === 'save' || panel === 'jobs' || !chosen.length) return;
    setSubmitting(true);
    try {
      const endpoint = panel === 'clients' ? 'import-clients' : panel === 'receipts' ? 'import-receipts' : 'import-files';
      const payload: { items: any[]; folder_id?: number | null } = { items: chosen };
      if (panel !== 'clients') payload.folder_id = destFolderId;
      await apiService.client.post(`/api/v1/integrations/${active.connection.id}/${endpoint}`, payload);
      openPanel(active, 'jobs');
    } catch (err) {
      Alert.alert('Import not started', errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const runSave = async () => {
    const target = items.find((item) => recordKey(item) === saveTargetKey);
    if (!active?.connection?.id || !saveFile || !target) return;
    setSubmitting(true);
    try {
      await apiService.client.post(`/api/v1/integrations/${active.connection.id}/save-file`, {
        file_id: saveFile.id,
        external_object_type: target.external_object_type,
        external_record_id: target.external_record_id,
      });
      setPanel(null);
      Alert.alert('Saving', `${fileName(saveFile)} is being saved to ${active.name}.`);
    } catch (err) {
      Alert.alert('File not saved', errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const connected = (apps || []).filter((app) => !app.drive_connect && (app.connection || app.admin_connections?.length));
  const available = (apps || []).filter((app) => !app.drive_connect && !connected.includes(app));
  const driveApps = (apps || []).filter((app) => app.drive_connect);

  const describe = (app: AppCard): { detail: string; warn: boolean } => {
    const conn = app.connection;
    if (!conn) {
      if (app.admin_connections?.length) return { detail: 'Connected by someone on your team', warn: false };
      return app.oauth_ready === false ? { detail: 'Not available yet', warn: false } : { detail: 'Not connected', warn: false };
    }
    if (conn.status === 'active') {
      if (conn.can_use && app.ready === false) return { detail: 'Test the connection before using it', warn: true };
      return { detail: conn.account_name ? `Connected · ${conn.account_name}` : 'Connected', warn: false };
    }
    if (conn.status === 'error' || conn.last_error) return { detail: 'Needs to be reconnected', warn: true };
    return { detail: 'Setup not finished', warn: true };
  };

  const renderApp = (app: AppCard, index: number) => {
    const { detail, warn } = describe(app);
    return (
      <ListRow
        key={app.id}
        first={index === 0}
        icon={CATEGORY_ICONS[app.category || ''] || 'extension-puzzle-outline'}
        title={app.name}
        detail={detail}
        busy={busyApp === app.id}
        trailing={warn ? <Ionicons name="alert-circle" size={18} color={palette.warning} /> : undefined}
        onPress={() => setSheetAppId(app.id)}
        palette={palette}
      />
    );
  };

  const renderList = () => {
    if (!apps) {
      return loadFailed ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="Integrations didn't load"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => { setLoadFailed(false); void load(); }}
          palette={palette}
        />
      ) : <ActivityIndicator style={kitStyles.loading} color={palette.accent} />;
    }
    return (
      <>
        {loadFailed ? <Notice text="Couldn't refresh your integrations." actionLabel="Try again" onAction={() => void refresh()} palette={palette} /> : null}
        {connected.length > 0 ? (
          <View style={kitStyles.section}>
            <SectionHeader label="Connected" palette={palette} />
            <Card palette={palette}>{connected.map(renderApp)}</Card>
          </View>
        ) : null}
        {available.length > 0 ? (
          <View style={kitStyles.section}>
            <SectionHeader label="Available apps" palette={palette} />
            <Card palette={palette}>{available.map(renderApp)}</Card>
          </View>
        ) : null}
        {driveApps.length > 0 ? (
          <View style={kitStyles.section}>
            <SectionHeader label="Cloud drives" palette={palette} />
            <Card palette={palette}>
              {driveApps.map((app, index) => (
                <ListRow
                  key={app.id}
                  first={index === 0}
                  icon="cloud-outline"
                  title={app.name}
                  detail={app.coming_soon ? 'Coming soon' : 'Manage in Drive Connect'}
                  onPress={() => router.push('/grabdocs-connect' as any)}
                  palette={palette}
                />
              ))}
            </Card>
          </View>
        ) : null}
      </>
    );
  };

  const renderSheet = (app: AppCard) => {
    const conn = app.connection;
    const isActive = conn?.status === 'active';
    const canUse = Boolean(isActive && conn?.can_use);
    const usable = canUse && app.ready !== false;
    const needsSlug = app.auth === 'api_key_subdomain' && !conn;
    const needsKeys = app.auth === 'dual_secret';
    const missing = (needsSlug && !taxdomeSlug.trim()) || (needsKeys && (!karbonAuth.trim() || !karbonAccessKey.trim()));
    const unavailable = app.oauth_ready === false;

    return (
      <>
        {unavailable ? (
          <Text style={[styles.sheetNote, { color: palette.muted }]}>This app isn&apos;t set up on GrabDocs yet, so it can&apos;t be connected.</Text>
        ) : null}
        {conn?.last_error ? <Text style={[styles.sheetNote, { color: palette.danger }]}>{conn.last_error}</Text> : null}
        {canUse && app.ready === false && !unavailable ? (
          <Text style={[styles.sheetNote, { color: palette.muted }]}>Test the connection once to start importing and saving files.</Text>
        ) : null}

        {usable && app.import_clients ? (
          <SheetAction icon="people-outline" label="Import clients" onPress={() => openPanel(app, 'clients')} palette={palette} />
        ) : null}
        {usable && app.import_files ? (
          <SheetAction icon="document-outline" label="Import files" onPress={() => openPanel(app, 'files')} palette={palette} />
        ) : null}
        {usable && (app.id === 'quickbooks' || app.id === 'freshbooks') ? (
          <SheetAction icon="receipt-outline" label="Import receipts" onPress={() => openPanel(app, 'receipts')} palette={palette} />
        ) : null}
        {usable && app.save_files ? (
          <SheetAction icon="share-outline" label={`Save a file to ${app.name}`} onPress={() => openPanel(app, 'save')} palette={palette} />
        ) : null}
        {canUse ? (
          <>
            <SheetAction icon="time-outline" label="Import history" onPress={() => openPanel(app, 'jobs')} palette={palette} />
            <SheetAction icon="pulse-outline" label="Test connection" onPress={() => closeSheetThen(() => void runLiveTest(app))} palette={palette} />
          </>
        ) : null}

        {needsSlug ? (
          <View style={styles.field}>
            <Text style={[kitStyles.caption, { color: palette.muted }]}>TaxDome subdomain</Text>
            <TextInput
              value={taxdomeSlug}
              onChangeText={setTaxdomeSlug}
              placeholder="yourfirm"
              placeholderTextColor={palette.muted}
              accessibilityLabel="TaxDome subdomain"
              autoCapitalize="none"
              autoCorrect={false}
              style={fieldStyle(palette)}
            />
            <Text style={[kitStyles.help, { color: palette.muted }]}>The part before .taxdome.com in your web address.</Text>
          </View>
        ) : null}
        {needsKeys ? (
          <>
            <View style={styles.field}>
              <Text style={[kitStyles.caption, { color: palette.muted }]}>Authorization key</Text>
              <TextInput
                value={karbonAuth}
                onChangeText={setKarbonAuth}
                accessibilityLabel="Karbon authorization key"
                autoCapitalize="none"
                autoCorrect={false}
                style={fieldStyle(palette)}
              />
            </View>
            <View style={styles.field}>
              <Text style={[kitStyles.caption, { color: palette.muted }]}>Access key</Text>
              <TextInput
                value={karbonAccessKey}
                onChangeText={setKarbonAccessKey}
                accessibilityLabel="Karbon access key"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                style={fieldStyle(palette)}
              />
            </View>
          </>
        ) : null}

        {isActive ? (
          <>
            {conn?.can_use ? (
              <SheetAction icon="refresh-outline" label="Reconnect" disabled={missing} onPress={() => closeSheetThen(() => void connect(app, true))} palette={palette} />
            ) : null}
            {conn?.can_manage ? (
              <SheetAction icon="unlink-outline" label="Disconnect" color={palette.danger} onPress={() => closeSheetThen(() => disconnect(app, conn))} palette={palette} />
            ) : null}
          </>
        ) : (
          <View style={styles.connect}>
            <PrimaryButton
              label={conn?.status === 'error' || conn?.last_error ? 'Reconnect' : 'Connect'}
              disabled={missing || unavailable}
              onPress={() => closeSheetThen(() => void connect(app, Boolean(conn?.status === 'error' || conn?.last_error)))}
              palette={palette}
            />
          </View>
        )}

        {(app.admin_connections || []).map((row) => (
          <View key={row.id} style={[styles.teamConnection, dividerStyle(palette)]}>
            <Text style={[styles.teamTitle, { color: palette.text }]}>Team connection</Text>
            <Text style={[styles.teamDetail, { color: palette.muted }]}>
              {[row.account_name || 'Connected by someone on your team', row.needs_admin_review ? 'Flagged for review' : null].filter(Boolean).join(' · ')}
            </Text>
            {row.can_manage ? (
              <>
                {!row.needs_admin_review ? (
                  <SheetAction icon="flag-outline" label="Flag for review" onPress={() => closeSheetThen(() => void flagReview(app, row))} palette={palette} />
                ) : null}
                <SheetAction icon="unlink-outline" label="Disconnect" color={palette.danger} onPress={() => closeSheetThen(() => disconnect(app, row))} palette={palette} />
              </>
            ) : null}
          </View>
        ))}
      </>
    );
  };

  const renderJobs = () => (
    jobs.length === 0 ? (
      <EmptyState icon="time-outline" title="No imports yet" body="Imports you start will show up here." palette={palette} />
    ) : (
      <Card palette={palette}>
        {jobs.map((job, index) => {
          const status = jobStatus(job);
          const open = activeJobId === job.id;
          return (
            <View key={job.id} style={index > 0 && dividerStyle(palette)}>
              <ListRow
                first
                title={JOB_TITLES[job.import_type] || 'Import'}
                detail={jobDetail(job)}
                onPress={() => void openJob(job.id)}
                trailing={(
                  <View style={styles.jobEnd}>
                    <Badge label={status.label} tone={status.tone} palette={palette} />
                    <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={palette.muted} />
                  </View>
                )}
                palette={palette}
              />
              {open ? (
                <View style={styles.jobItems}>
                  {jobItems === null ? <ActivityIndicator color={palette.accent} /> : null}
                  {jobItems?.map((item) => {
                    const failed = item.status === 'failed';
                    return (
                      <View key={item.id} style={styles.jobItem}>
                        <Text numberOfLines={1} style={[styles.jobItemName, { color: palette.text }]}>
                          {item.payload?.display_name || item.payload?.filename || item.external_id}
                        </Text>
                        <Text style={[styles.jobItemStatus, { color: failed ? palette.danger : palette.muted }]}>
                          {ITEM_STATUS[item.status] || item.status}{item.error_message ? ` · ${item.error_message}` : ''}
                        </Text>
                      </View>
                    );
                  })}
                  {jobItems && job.failed_records > 0 ? (
                    <TextAction label={submitting ? 'Retrying…' : 'Retry failed items'} disabled={submitting} onPress={() => void retryJob(job.id)} palette={palette} />
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </Card>
    )
  );

  const renderRecords = () => {
    const allSelected = items.length > 0 && chosen.length === items.length;
    return (
      <>
        {panel === 'files' || panel === 'receipts' ? (
          <View style={kitStyles.section}>
            <Card palette={palette}>
              <DetailRow first icon="folder-outline" label="Save in" value={destFolderLabel} editable onPress={() => setFolderPickerOpen(true)} palette={palette} />
            </Card>
          </View>
        ) : null}
        {panel === 'save' ? (
          <View style={kitStyles.section}>
            <Card palette={palette}>
              <DetailRow
                first
                icon="document-outline"
                label="File"
                value={saveFile ? fileName(saveFile) : 'Choose a file'}
                valueColor={saveFile ? undefined : palette.muted}
                editable
                onPress={() => setFilePickerOpen(true)}
                palette={palette}
              />
            </Card>
          </View>
        ) : null}
        {items.length === 0 ? (
          <EmptyState
            icon="file-tray-outline"
            title={panel === 'save' ? 'Nowhere to save yet' : 'Nothing to import'}
            body={panel === 'save' ? `${active?.name} has no records that accept files.` : `${active?.name} didn't return anything.`}
            palette={palette}
          />
        ) : (
          <>
            <SectionHeader label={panel === 'save' ? 'Save to' : 'Select what to import'} palette={palette}>
              {panel !== 'save' ? (
                <TextAction
                  label={allSelected ? 'Clear' : 'Select all'}
                  onPress={() => setSelected(allSelected ? {} : Object.fromEntries(items.map((item) => [recordKey(item), true])))}
                  palette={palette}
                />
              ) : null}
            </SectionHeader>
            <Card palette={palette}>
              {items.map((item, index) => {
                const key = recordKey(item);
                const on = panel === 'save' ? saveTargetKey === key : Boolean(selected[key]);
                const icon: IconName = panel === 'save'
                  ? on ? 'radio-button-on' : 'radio-button-off'
                  : on ? 'checkbox' : 'square-outline';
                return (
                  <ListRow
                    key={key}
                    first={index === 0}
                    title={item.display_name || item.filename || item.label || key}
                    onPress={() => {
                      if (panel === 'save') setSaveTargetKey(key);
                      else setSelected((prev) => ({ ...prev, [key]: !prev[key] }));
                    }}
                    trailing={<Ionicons name={icon} size={22} color={on ? palette.accent : palette.muted} accessibilityLabel={on ? 'Selected' : 'Not selected'} />}
                    palette={palette}
                  />
                );
              })}
            </Card>
            {cursor ? (
              <View style={styles.more}>
                <TextAction label={loadingMore ? 'Loading…' : 'Load more'} disabled={loadingMore} onPress={() => void loadMore()} palette={palette} />
              </View>
            ) : null}
          </>
        )}
      </>
    );
  };

  const renderPanel = () => {
    if (panelLoading) return <ActivityIndicator style={kitStyles.loading} color={palette.accent} />;
    if (panelError) {
      return (
        <EmptyState
          icon="cloud-offline-outline"
          title="This didn't load"
          body={panelError}
          actionLabel="Try again"
          onAction={() => { if (active && panel) void loadPanel(active, panel); }}
          palette={palette}
        />
      );
    }
    return panel === 'jobs' ? renderJobs() : renderRecords();
  };

  const showFooter = panel && panel !== 'jobs' && !panelLoading && !panelError && items.length > 0;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[kitStyles.flex, { backgroundColor: palette.screen }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={kitStyles.header}>
        <AppBackButton onPress={panel ? () => setPanel(null) : undefined} />
        <AppHeaderTitle>{panel ? PANEL_TITLES[panel] : 'Integrations'}</AppHeaderTitle>
      </View>
      <ScrollView
        key={panel || 'list'}
        style={kitStyles.flex}
        refreshControl={panel && panel !== 'jobs' ? undefined : (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              if (panel === 'jobs' && active) {
                setRefreshing(true);
                loadJobs(active).catch((err) => Alert.alert("Couldn't refresh", errorText(err))).finally(() => setRefreshing(false));
              } else {
                void refresh();
              }
            }}
            tintColor={palette.accent}
            colors={[palette.fill]}
          />
        )}
        contentContainerStyle={[kitStyles.content, { paddingBottom: showFooter ? 24 : insets.bottom + 24 }]}
      >
        {panel && active ? <Text style={[kitStyles.note, styles.panelApp, { color: palette.muted }]}>{active.name}</Text> : null}
        {panel ? renderPanel() : renderList()}
      </ScrollView>

      {showFooter ? (
        <View style={[styles.footer, dividerStyle(palette), { backgroundColor: palette.card, paddingBottom: Math.max(insets.bottom, 12) }]}>
          {panel === 'save' ? (
            <PrimaryButton label={`Save to ${active?.name}`} busy={submitting} disabled={!saveFile || !saveTargetKey} onPress={() => void runSave()} palette={palette} />
          ) : (
            <PrimaryButton
              label={chosen.length ? `Import ${chosen.length} selected` : 'Import selected'}
              busy={submitting}
              disabled={!chosen.length}
              onPress={() => void importSelected()}
              palette={palette}
            />
          )}
        </View>
      ) : null}

      <Sheet visible={sheetApp !== null} title={sheetApp?.name || ''} onClose={() => setSheetAppId(null)} palette={palette}>
        {sheetApp ? renderSheet(sheetApp) : null}
      </Sheet>

      <Sheet visible={filePickerOpen} title="Choose a file" onClose={() => setFilePickerOpen(false)} palette={palette}>
        {libraryFiles.length === 0 ? <Text style={[styles.sheetNote, { color: palette.muted }]}>You have no files in GrabDocs yet.</Text> : null}
        {libraryFiles.map((file) => (
          <SheetOption
            key={file.id}
            label={fileName(file)}
            selected={saveFile?.id === file.id}
            onPress={() => { setSaveFile(file); setFilePickerOpen(false); }}
            palette={palette}
          />
        ))}
      </Sheet>

      <FolderMovePicker
        visible={folderPickerOpen}
        workspaceId={importWorkspaceId}
        title="Store imported files"
        onClose={() => setFolderPickerOpen(false)}
        onSelect={(folderId, destinationLabel) => {
          setDestFolderId(folderId);
          setDestFolderLabel(destinationLabel || (folderId == null ? 'My Files' : 'Selected folder'));
          setFolderPickerOpen(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  panelApp: { marginBottom: 12 },
  sheetNote: { fontSize: 14, lineHeight: 20, paddingVertical: 8 },
  field: { marginTop: 12 },
  connect: { marginTop: 16 },
  teamConnection: { marginTop: 16, paddingTop: 16 },
  teamTitle: { fontSize: 15, fontWeight: '600' },
  teamDetail: { fontSize: 14, lineHeight: 20, marginTop: 2 },
  more: { alignItems: 'center', paddingVertical: 16 },
  footer: { paddingHorizontal: 16, paddingTop: 12 },
  jobEnd: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  jobItems: { gap: 12, paddingHorizontal: 14, paddingBottom: 14 },
  jobItem: { gap: 2 },
  jobItemName: { fontSize: 15 },
  jobItemStatus: { fontSize: 13, lineHeight: 18 },
});
