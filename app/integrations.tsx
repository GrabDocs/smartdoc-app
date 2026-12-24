import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { Stack, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import FolderMovePicker from '../components/folders/FolderMovePicker';
import { apiService } from '../services/api';

type Connection = {
  id: number;
  user_id?: number;
  workspace_id?: number | null;
  status: string;
  last_error?: string | null;
  needs_admin_review?: boolean;
  can_use?: boolean;
  can_manage?: boolean;
};

type AppCard = {
  id: string;
  name: string;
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

export default function IntegrationsScreen() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [apps, setApps] = useState<AppCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [taxdomeSlug, setTaxdomeSlug] = useState('');
  const [karbonAuth, setKarbonAuth] = useState('');
  const [karbonAccessKey, setKarbonAccessKey] = useState('');
  const [active, setActive] = useState<AppCard | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [items, setItems] = useState<any[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [jobs, setJobs] = useState<any[]>([]);
  const [jobItems, setJobItems] = useState<any[]>([]);
  const [activeJobId, setActiveJobId] = useState<number | null>(null);
  const [libraryFiles, setLibraryFiles] = useState<Array<{ id: number; original_filename?: string; filename?: string }>>([]);
  const [saveFileId, setSaveFileId] = useState<number | null>(null);
  const [destFolderId, setDestFolderId] = useState<number | null>(null);
  const [destFolderLabel, setDestFolderLabel] = useState('My Files');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [importWorkspaceId, setImportWorkspaceId] = useState<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const res = await apiService.client.get('/api/v1/integrations');
      setApps(res.data?.apps || []);
    } catch (err: any) {
      Alert.alert('Integrations', err?.response?.data?.error || 'Could not load Integrations');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async (app: AppCard, reconnect = false) => {
    if (app.drive_connect) {
      router.push('/grabdocs-connect' as any);
      return;
    }
    try {
      const payload: Record<string, string> = {};
      if (app.auth === 'api_key_subdomain') payload.subdomain = taxdomeSlug;
      if (app.auth === 'dual_secret') {
        payload.authorization = karbonAuth;
        payload.access_key = karbonAccessKey;
      }
      const canReconnect = Boolean(reconnect && app.connection && (app.connection.status === 'active' || app.connection.status === 'error'));
      const res = canReconnect
        ? await apiService.client.post(`/api/v1/integrations/${app.connection!.id}/reconnect`, payload)
        : await apiService.client.post(`/api/v1/integrations/${app.id}/connect-session`, payload);
      if (res.data?.connected) {
        setKarbonAuth('');
        setKarbonAccessKey('');
        await load();
        return;
      }
      const link = res.data?.connect_link;
      if (!link) {
        Alert.alert('Integrations', 'Could not start connect');
        return;
      }
      await WebBrowser.openAuthSessionAsync(link, 'grabdocs://integrations');
      await apiService.client.post('/api/v1/integrations/sync');
      await load();
    } catch (err: any) {
      Alert.alert('Integrations', err?.response?.data?.error || 'Connect failed');
    }
  };

  const disconnect = async (conn?: Connection | null) => {
    if (!conn?.id) return;
    try {
      await apiService.client.delete(`/api/v1/integrations/${conn.id}`);
      await load();
    } catch (err: any) {
      Alert.alert('Integrations', err?.response?.data?.error || 'Disconnect failed');
    }
  };

  const runLiveTest = async (app: AppCard) => {
    if (!app.connection?.id) return;
    try {
      const res = await apiService.client.post(`/api/v1/integrations/${app.connection.id}/live-test`);
      const count = res.data?.result?.sample_count;
      Alert.alert('Integrations', typeof count === 'number' ? `Live test passed (${count} sample records)` : 'Live test passed');
      await load();
    } catch (err: any) {
      Alert.alert('Integrations', err?.response?.data?.error || 'Live test failed');
      await load();
    }
  };

  const openPanel = async (app: AppCard, next: Panel) => {
    if (!app.connection?.id) return;
    setActive(app);
    setPanel(next);
    setSelected({});
    setItems([]);
    setCursor(null);
    setJobItems([]);
    setDestFolderId(null);
    setDestFolderLabel('My Files');
    setFolderPickerOpen(false);
    try {
      if (next === 'files' || next === 'receipts') {
        const ws = app.connection?.workspace_id
          ?? (await apiService.resolveEffectiveWorkspaceId());
        setImportWorkspaceId(ws ?? undefined);
      }
      if (next === 'jobs') {
        const res = await apiService.client.get(`/api/v1/integrations/${app.connection.id}/jobs`);
        setJobs(res.data?.jobs || []);
        return;
      }
      if (next === 'save') {
        const filesRes = await apiService.getFiles(1, 50);
        const files = Array.isArray(filesRes?.files) ? filesRes.files : (filesRes?.data?.files || []);
        setLibraryFiles(files);
      }
      const path =
        next === 'clients' ? 'clients' :
        next === 'receipts' ? 'receipts' :
        next === 'save' ? 'save-targets' : 'files';
      const res = await apiService.client.get(`/api/v1/integrations/${app.connection.id}/${path}`);
      setItems(res.data?.items || []);
      setCursor(res.data?.next_cursor || null);
    } catch (err: any) {
      Alert.alert('Integrations', err?.response?.data?.error || 'Could not load records');
    }
  };

  const loadMore = async () => {
    if (!active?.connection?.id || !cursor || !panel || panel === 'jobs') return;
    const path =
      panel === 'clients' ? 'clients' :
      panel === 'receipts' ? 'receipts' :
      panel === 'save' ? 'save-targets' : 'files';
    const res = await apiService.client.get(`/api/v1/integrations/${active.connection.id}/${path}`, { params: { cursor } });
    setItems((prev) => [...prev, ...(res.data?.items || [])]);
    setCursor(res.data?.next_cursor || null);
  };

  const importSelected = async () => {
    if (!active?.connection?.id || !panel || panel === 'save' || panel === 'jobs') return;
    const chosen = items.filter((item) => selected[item.external_id || item.external_file_id || item.external_record_id]);
    try {
      const endpoint = panel === 'clients' ? 'import-clients' : panel === 'receipts' ? 'import-receipts' : 'import-files';
      const payload: { items: any[]; folder_id?: number | null } = { items: chosen };
      if (panel === 'files' || panel === 'receipts') payload.folder_id = destFolderId;
      const res = await apiService.client.post(`/api/v1/integrations/${active.connection.id}/${endpoint}`, payload);
      Alert.alert('Integrations', 'Import started');
      setPanel('jobs');
      const jobsRes = await apiService.client.get(`/api/v1/integrations/${active.connection.id}/jobs`);
      setJobs(jobsRes.data?.jobs || []);
      if (res.data?.job?.id) {
        setActiveJobId(res.data.job.id);
        const itemsRes = await apiService.client.get(`/api/v1/integrations/jobs/${res.data.job.id}/items`);
        setJobItems(itemsRes.data?.items || []);
      }
    } catch (err: any) {
      Alert.alert('Integrations', err?.response?.data?.error || 'Import failed');
    }
  };

  const runSave = async (target: any) => {
    if (!active?.connection?.id || !saveFileId) {
      Alert.alert('Integrations', 'Select a GrabDocs file');
      return;
    }
    try {
      await apiService.client.post(`/api/v1/integrations/${active.connection.id}/save-file`, {
        file_id: saveFileId,
        external_object_type: target.external_object_type,
        external_record_id: target.external_record_id,
      });
      Alert.alert('Integrations', 'Save started');
    } catch (err: any) {
      Alert.alert('Integrations', err?.response?.data?.error || 'Save failed');
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.text }]}>Integrations</Text>
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 24 }} />
      ) : (
        <ScrollView
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}
        >
          <Text style={{ color: colors.text, marginBottom: 12 }}>
            Connect accounting and CRM apps. Drive folder sync stays in Drive Connect.
          </Text>
          {apps.map((app) => {
            const conn = app.connection;
            const ready = app.ready !== false;
            return (
              <View key={app.id} style={[styles.card, { borderColor: colors.border || '#ddd' }]}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>{app.name}</Text>
                <Text style={{ color: colors.text, opacity: 0.7, marginBottom: 8 }}>
                  {app.coming_soon ? 'Coming soon' : conn?.status === 'active' ? 'Connected' : (conn?.status || 'Not connected')}
                  {app.coming_soon ? ' · Drive Connect' : app.capability_test_status ? ` · ${app.capability_test_status}` : ''}
                </Text>
                {app.auth === 'api_key_subdomain' && !conn && (
                  <TextInput
                    value={taxdomeSlug}
                    onChangeText={setTaxdomeSlug}
                    placeholder="TaxDome subdomain only"
                    placeholderTextColor="#888"
                    style={[styles.input, { color: colors.text, borderColor: colors.border || '#ccc' }]}
                  />
                )}
                {app.auth === 'dual_secret' && (
                  <>
                    <TextInput
                      value={karbonAuth}
                      onChangeText={setKarbonAuth}
                      placeholder="Karbon Authorization"
                      placeholderTextColor="#888"
                      style={[styles.input, { color: colors.text, borderColor: colors.border || '#ccc' }]}
                    />
                    <TextInput
                      value={karbonAccessKey}
                      onChangeText={setKarbonAccessKey}
                      placeholder="Karbon AccessKey"
                      placeholderTextColor="#888"
                      secureTextEntry
                      style={[styles.input, { color: colors.text, borderColor: colors.border || '#ccc' }]}
                    />
                  </>
                )}
                {app.oauth_ready === false && (
                  <Text style={{ color: '#b45309', marginBottom: 8 }}>This app still needs OAuth client credentials in Nango.</Text>
                )}
                {conn?.can_use && app.ready === false && (
                  <Text style={{ color: '#b45309', marginBottom: 8 }}>Run a live API test before importing or saving files.</Text>
                )}
                {!!conn?.last_error && (
                  <Text style={{ color: '#dc2626', marginBottom: 8 }}>{conn.last_error}</Text>
                )}
                <View style={styles.row}>
                  {app.drive_connect ? (
                    <TouchableOpacity style={styles.button} onPress={() => router.push('/grabdocs-connect' as any)}>
                      <Text style={styles.buttonText}>{app.coming_soon ? 'View in Drive Connect' : 'Drive Connect'}</Text>
                    </TouchableOpacity>
                  ) : conn?.status === 'active' ? (
                    <>
                      {conn.can_use && ready && app.import_clients && (
                        <TouchableOpacity style={styles.button} onPress={() => openPanel(app, 'clients')}>
                          <Text style={styles.buttonText}>Clients</Text>
                        </TouchableOpacity>
                      )}
                      {conn.can_use && ready && app.import_files && (
                        <TouchableOpacity style={styles.button} onPress={() => openPanel(app, 'files')}>
                          <Text style={styles.buttonText}>Files</Text>
                        </TouchableOpacity>
                      )}
                      {conn.can_use && ready && (app.id === 'quickbooks' || app.id === 'freshbooks') && (
                        <TouchableOpacity style={styles.button} onPress={() => openPanel(app, 'receipts')}>
                          <Text style={styles.buttonText}>Receipts</Text>
                        </TouchableOpacity>
                      )}
                      {conn.can_use && ready && app.save_files && (
                        <TouchableOpacity style={styles.button} onPress={() => openPanel(app, 'save')}>
                          <Text style={styles.buttonText}>Save to</Text>
                        </TouchableOpacity>
                      )}
                      {conn.can_use && (
                        <TouchableOpacity style={styles.secondary} onPress={() => openPanel(app, 'jobs')}>
                          <Text style={{ color: colors.text }}>History</Text>
                        </TouchableOpacity>
                      )}
                      {conn.can_use && (
                        <TouchableOpacity style={styles.secondary} onPress={() => runLiveTest(app)}>
                          <Text style={{ color: colors.text }}>Live test</Text>
                        </TouchableOpacity>
                      )}
                      {conn.can_use && (
                        <TouchableOpacity style={styles.secondary} onPress={() => connect(app, true)}>
                          <Text style={{ color: colors.text }}>Reconnect</Text>
                        </TouchableOpacity>
                      )}
                      {conn.can_manage && (
                        <TouchableOpacity style={styles.secondary} onPress={() => disconnect(conn)}>
                          <Text style={{ color: colors.text }}>Disconnect</Text>
                        </TouchableOpacity>
                      )}
                    </>
                  ) : conn?.status === 'error' || conn?.last_error ? (
                    <TouchableOpacity style={styles.button} onPress={() => connect(app, true)}>
                      <Text style={styles.buttonText}>Reconnect</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={[styles.button, app.oauth_ready === false ? { opacity: 0.5 } : null]}
                      disabled={app.oauth_ready === false}
                      onPress={() => connect(app)}
                    >
                      <Text style={styles.buttonText}>Connect</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {(app.admin_connections || []).map((adminConn) => (
                  <View key={adminConn.id} style={{ marginTop: 8 }}>
                    <Text style={{ color: colors.text, opacity: 0.7 }}>
                      Company connection owned by user {adminConn.user_id}. {adminConn.needs_admin_review ? 'Needs admin review.' : ''}
                    </Text>
                    {adminConn.can_manage && (
                      <View style={styles.row}>
                        <TouchableOpacity style={styles.secondary} onPress={() => disconnect(adminConn)}>
                          <Text style={{ color: colors.text }}>Disconnect</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.secondary}
                          onPress={async () => {
                            await apiService.client.post(`/api/v1/integrations/${adminConn.id}/flag-review`);
                            await load();
                          }}
                        >
                          <Text style={{ color: colors.text }}>Flag review</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                ))}
              </View>
            );
          })}
          {panel && active && (
            <View style={[styles.card, { borderColor: colors.border || '#ddd' }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{active.name}: {panel}</Text>
              {panel === 'jobs' ? (
                <>
                  {jobs.map((job) => (
                    <TouchableOpacity
                      key={job.id}
                      onPress={async () => {
                        setActiveJobId(job.id);
                        const res = await apiService.client.get(`/api/v1/integrations/jobs/${job.id}/items`);
                        setJobItems(res.data?.items || []);
                      }}
                      style={{ paddingVertical: 8 }}
                    >
                      <Text style={{ color: colors.text }}>
                        Job {job.id} · {job.import_type} · {job.status} · {job.successful_records}/{job.total_records}
                      </Text>
                    </TouchableOpacity>
                  ))}
                  {jobItems.map((item) => (
                    <Text key={item.id} style={{ color: colors.text, opacity: 0.7 }}>
                      {item.external_id}: {item.status} {item.error_message || ''}
                    </Text>
                  ))}
                  {(jobs.find((job) => job.id === activeJobId) || jobs[0])?.failed_records > 0 && (
                    <TouchableOpacity
                      style={styles.button}
                      onPress={async () => {
                        const jobId = activeJobId || jobs[0].id;
                        await apiService.client.post(`/api/v1/integrations/jobs/${jobId}/retry-failed`);
                        Alert.alert('Integrations', 'Retry started');
                      }}
                    >
                      <Text style={styles.buttonText}>Retry failed items</Text>
                    </TouchableOpacity>
                  )}
                </>
              ) : (
                <>
                  {(panel === 'files' || panel === 'receipts') && (
                    <TouchableOpacity style={styles.secondary} onPress={() => setFolderPickerOpen(true)}>
                      <Text style={{ color: colors.text }}>Store in {destFolderLabel}</Text>
                    </TouchableOpacity>
                  )}
                  {panel === 'save' && libraryFiles.map((file) => (
                    <TouchableOpacity key={file.id} onPress={() => setSaveFileId(file.id)} style={{ paddingVertical: 6 }}>
                      <Text style={{ color: colors.text }}>
                        {saveFileId === file.id ? '☑' : '☐'} {file.original_filename || file.filename || `File ${file.id}`}
                      </Text>
                    </TouchableOpacity>
                  ))}
                  {items.map((item) => {
                    const key = item.external_id || item.external_file_id || item.external_record_id;
                    return (
                      <TouchableOpacity
                        key={key}
                        onPress={() => panel !== 'save' && setSelected((prev) => ({ ...prev, [key]: !prev[key] }))}
                        style={{ paddingVertical: 8 }}
                      >
                        <Text style={{ color: colors.text }}>
                          {panel !== 'save' ? `${selected[key] ? '☑' : '☐'} ` : ''}
                          {item.display_name || item.filename || item.label || key}
                        </Text>
                        {panel === 'save' && (
                          <TouchableOpacity style={styles.secondary} onPress={() => runSave(item)}>
                            <Text style={{ color: colors.text }}>Save here</Text>
                          </TouchableOpacity>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                  {cursor && (
                    <TouchableOpacity style={styles.secondary} onPress={() => void loadMore()}>
                      <Text style={{ color: colors.text }}>Load more</Text>
                    </TouchableOpacity>
                  )}
                  {panel !== 'save' && (
                    <TouchableOpacity style={styles.button} onPress={() => void importSelected()}>
                      <Text style={styles.buttonText}>Import selected</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
              <TouchableOpacity style={[styles.secondary, { marginTop: 8 }]} onPress={() => setPanel(null)}>
                <Text style={{ color: colors.text }}>Close</Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      )}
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
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  title: { fontSize: 20, fontWeight: '600' },
  card: { borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 12 },
  cardTitle: { fontSize: 16, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { backgroundColor: '#2563eb', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  buttonText: { color: '#fff', fontWeight: '600' },
  secondary: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8 },
});
