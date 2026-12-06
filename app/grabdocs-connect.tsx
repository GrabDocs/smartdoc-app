import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  DeviceEventEmitter,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../hooks/useThemeColors';
import { apiService } from '../services/api';

type ProviderSlug = 'dropbox' | 'google_drive' | 'onedrive';

const PROVIDER_ORDER: { platform: string; slug: ProviderSlug; name: string }[] = [
  { platform: 'dropbox_files', slug: 'dropbox', name: 'Dropbox' },
  { platform: 'google_drive_files', slug: 'google_drive', name: 'Google Drive' },
  { platform: 'onedrive_files', slug: 'onedrive', name: 'OneDrive' },
];

interface Connection {
  id: number;
  workspace_id?: number;
  platform: string;
  slug?: string;
  display_name: string;
  account_name?: string;
  is_active: boolean;
  reconnect_required?: boolean;
  reconnect_blocked?: boolean;
  syncing?: boolean;
  selected_roots?: string[];
  selected_root_labels?: Record<string, string>;
  first_pass_complete?: boolean;
  last_sync_status?: string | null;
  connection_error?: string | null;
  last_error?: string | null;
}

interface BrowseItem {
  id: string;
  name: string;
  path?: string;
  is_folder: boolean;
  skip_label?: string | null;
  in_grabdocs?: boolean;
  excluded?: boolean;
}

function errMessage(err: any, fallback: string): string {
  return (
    err?.response?.data?.error ||
    err?.response?.data?.message ||
    err?.message ||
    fallback
  );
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

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [onboardingSaving, setOnboardingSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [providers, setProviders] = useState<Record<string, { enabled?: boolean }>>({});
  const [connections, setConnections] = useState<Connection[]>([]);
  const [workspaces, setWorkspaces] = useState<{ id: number; name: string }[]>([]);
  const [browseFor, setBrowseFor] = useState<Connection | null>(null);
  const [browsePath, setBrowsePath] = useState<string | null>(null);
  const [browseItems, setBrowseItems] = useState<BrowseItem[]>([]);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastOAuthNotice = React.useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const status = await apiService.client.get('/api/v1/web/grabdocs-connect/status');
      setEnabled(Boolean(status.data?.enabled));
      setProviders(status.data?.providers || {});
      const conns = await apiService.client.get('/api/v1/web/grabdocs-connect/connections');
      setConnections(conns.data?.connections || []);
      setWorkspaces(conns.data?.workspaces || []);
    } catch (err: any) {
      Alert.alert('Drive Connect', errMessage(err, 'Could not load Drive Connect'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const announceOAuthReturn = useCallback((url: string | null | undefined) => {
    const returned = readConnectReturn(url);
    if (!returned) {
      void load();
      return;
    }
    if (returned.error) {
      const key = `error:${returned.error}:${returned.message || ''}`;
      if (lastOAuthNotice.current !== key) {
        lastOAuthNotice.current = key;
        Alert.alert(
          'Drive Connect',
          returned.message || 'Could not connect. Please try again.',
        );
      }
      return;
    }
    void load();
    if (returned.connected && lastOAuthNotice.current !== 'connected') {
      lastOAuthNotice.current = 'connected';
      Alert.alert('Drive Connect', 'Drive connected');
    }
  }, [load]);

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

  const connectionFor = (platform: string) =>
    connections.find((c) => c.platform === platform);

  const defaultWorkspaceId = useMemo(() => {
    if (workspaces.length > 0) return workspaces[0].id;
    return undefined;
  }, [workspaces]);

  const finishOnboarding = async (skipped: boolean) => {
    try {
      setOnboardingSaving(true);
      await apiService.completeDriveConnectSetup({ skipped });
      DeviceEventEmitter.emit('grabdocs:drive-connect-setup-done');
      if (router.canGoBack()) router.back();
      else router.replace('/(tabs)');
    } catch (err: any) {
      Alert.alert('Drive Connect', errMessage(err, 'Could not save'));
    } finally {
      setOnboardingSaving(false);
    }
  };

  const startOAuth = async (slug: ProviderSlug, workspaceId?: number) => {
    try {
      setBusy(true);
      const res = await apiService.client.post('/api/v1/web/grabdocs-connect/oauth/start', {
        provider: slug,
        workspace_id: workspaceId || defaultWorkspaceId,
        client: 'mobile',
        onboarding: isOnboarding,
      });
      const authUrl = res.data?.auth_url;
      if (!authUrl) {
        Alert.alert('Drive Connect', res.data?.error || 'Could not start connect');
        return;
      }
      const redirectUri = Linking.createURL('grabdocs-connect');
      lastOAuthNotice.current = null;
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (result.type === 'success') {
        announceOAuthReturn(result.url);
      } else if (result.type === 'cancel' || result.type === 'dismiss') {
        // Stay on this screen. Do not stamp setup complete.
        // Android often delivers the return URL before this resolves as dismiss;
        // the Linking listener surfaces provider errors from that URL.
      }
    } catch (err: any) {
      Alert.alert('Drive Connect', errMessage(err, 'Could not start connect'));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = (conn: Connection) => {
    Alert.alert(
      'Disconnect drive',
      `Disconnect ${conn.display_name}? You can reconnect later.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                setBusy(true);
                await apiService.client.post(
                  `/api/v1/web/grabdocs-connect/connections/${conn.id}/disconnect`,
                  { hide_from_search: false, delete_imported: false },
                );
                await load();
              } catch (err: any) {
                Alert.alert('Drive Connect', errMessage(err, 'Could not disconnect'));
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ],
    );
  };

  const syncNow = async (conn: Connection) => {
    try {
      setBusy(true);
      await apiService.client.post(
        `/api/v1/web/grabdocs-connect/connections/${conn.id}/sync-now`,
      );
      await load();
    } catch (err: any) {
      Alert.alert('Drive Connect', errMessage(err, 'Could not start sync'));
    } finally {
      setBusy(false);
    }
  };

  const openBrowse = async (conn: Connection) => {
    setBrowseFor(conn);
    setBrowsePath(null);
    setSelectedIds(new Set(conn.selected_roots || []));
    setBrowseLoading(true);
    try {
      const res = await apiService.client.get(
        `/api/v1/web/grabdocs-connect/connections/${conn.id}/browse`,
      );
      setBrowseItems(res.data?.items || []);
    } catch (err: any) {
      Alert.alert('Drive Connect', errMessage(err, 'Could not browse folders'));
      setBrowseFor(null);
    } finally {
      setBrowseLoading(false);
    }
  };

  const browseInto = async (item: BrowseItem) => {
    if (!browseFor || !item.is_folder) return;
    setBrowseLoading(true);
    setBrowsePath(item.id);
    try {
      const res = await apiService.client.get(
        `/api/v1/web/grabdocs-connect/connections/${browseFor.id}/browse`,
        { params: { folder_id: item.id } },
      );
      setBrowseItems(res.data?.items || []);
    } catch (err: any) {
      Alert.alert('Drive Connect', errMessage(err, 'Could not browse folders'));
    } finally {
      setBrowseLoading(false);
    }
  };

  const saveSelection = async () => {
    if (!browseFor) return;
    try {
      setBusy(true);
      await apiService.client.post(
        `/api/v1/web/grabdocs-connect/connections/${browseFor.id}/selection`,
        { selected_roots: Array.from(selectedIds) },
      );
      setBrowseFor(null);
      await load();
    } catch (err: any) {
      Alert.alert('Drive Connect', errMessage(err, 'Could not save selection'));
    } finally {
      setBusy(false);
    }
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ title: 'Drive Connect', headerShown: true }} />
        <ActivityIndicator color="#007AFF" />
      </View>
    );
  }

  if (!enabled && connections.length === 0) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background, padding: 24 }]}>
        <Stack.Screen options={{ title: 'Drive Connect', headerShown: true }} />
        <Text style={[styles.title, { color: colors.text }]}>Drive Connect</Text>
        <Text style={[styles.body, { color: colors.text }]}>
          This feature is not enabled for your account.
        </Text>
        {isOnboarding ? (
          <TouchableOpacity
            style={styles.primaryBtn}
            disabled={onboardingSaving}
            onPress={() => void finishOnboarding(true)}
          >
            <Text style={styles.primaryBtnText}>
              {onboardingSaving ? 'Saving...' : 'Continue'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ title: 'Drive Connect', headerShown: true }} />
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 32,
        }}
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
            <Text style={[styles.title, { color: colors.text }]}>
              Connect your cloud storage
            </Text>
            <Text style={[styles.body, { color: colors.text }]}>
              Connect Google Drive, Dropbox, or OneDrive to work with your existing documents
              directly in GrabDocs. You can do this later from Settings → Drive Connect.
            </Text>
            <View style={styles.row}>
              <TouchableOpacity
                style={[styles.primaryBtn, styles.flexBtn]}
                disabled={onboardingSaving || busy}
                onPress={() => void finishOnboarding(false)}
              >
                <Text style={styles.primaryBtnText}>
                  {onboardingSaving ? 'Saving...' : 'Done'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryBtn, styles.flexBtn, { borderColor: colors.border }]}
                disabled={onboardingSaving || busy}
                onPress={() => void finishOnboarding(true)}
              >
                <Text style={[styles.secondaryBtnText, { color: colors.text }]}>
                  Skip for now
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <>
            <Text style={[styles.title, { color: colors.text }]}>Drive Connect</Text>
            <Text style={[styles.body, { color: colors.text }]}>
              Keep files on your cloud drive and use them in GrabDocs. You can connect or skip —
              this is optional.
            </Text>
          </>
        )}

        {PROVIDER_ORDER.map((p) => {
          const flag = providers[p.platform];
          const conn = connectionFor(p.platform);
          const available = Boolean(flag?.enabled);
          if (!conn && !available && !enabled) return null;
          return (
            <View
              key={p.platform}
              style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>{p.name}</Text>
              {conn ? (
                <>
                  <Text style={[styles.meta, { color: colors.text }]}>
                    {conn.account_name || 'Connected'}
                    {conn.syncing ? ' · Syncing' : ''}
                    {conn.reconnect_required ? ' · Reconnect required' : ''}
                  </Text>
                  {conn.last_error || conn.connection_error ? (
                    <Text style={styles.errorText}>
                      {conn.last_error || conn.connection_error}
                    </Text>
                  ) : null}
                  <View style={styles.row}>
                    {conn.reconnect_required && !conn.reconnect_blocked ? (
                      <TouchableOpacity
                        style={styles.smallBtn}
                        disabled={busy}
                        onPress={() => void startOAuth(p.slug, conn.workspace_id)}
                      >
                        <Text style={styles.smallBtnText}>Reconnect</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      style={styles.smallBtn}
                      disabled={busy}
                      onPress={() => void openBrowse(conn)}
                    >
                      <Text style={styles.smallBtnText}>Folders</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.smallBtn}
                      disabled={busy}
                      onPress={() => void syncNow(conn)}
                    >
                      <Text style={styles.smallBtnText}>Sync</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.smallBtn, styles.dangerBtn]}
                      disabled={busy}
                      onPress={() => disconnect(conn)}
                    >
                      <Text style={styles.smallBtnText}>Disconnect</Text>
                    </TouchableOpacity>
                  </View>
                  {(conn.selected_roots?.length || 0) > 0 ? (
                    <Text style={[styles.meta, { color: colors.text }]}>
                      Selected: {(conn.selected_roots || [])
                        .map((id) => conn.selected_root_labels?.[id] || id)
                        .join(', ')}
                    </Text>
                  ) : (
                    <Text style={[styles.meta, { color: colors.text }]}>
                      Choose folders to sync into GrabDocs.
                    </Text>
                  )}
                </>
              ) : available ? (
                <TouchableOpacity
                  style={styles.primaryBtn}
                  disabled={busy}
                  onPress={() => void startOAuth(p.slug)}
                >
                  <Text style={styles.primaryBtnText}>Connect {p.name}</Text>
                </TouchableOpacity>
              ) : (
                <Text style={[styles.meta, { color: colors.text }]}>Not enabled yet</Text>
              )}
            </View>
          );
        })}
      </ScrollView>

      <Modal visible={!!browseFor} animationType="slide" onRequestClose={() => setBrowseFor(null)}>
        <View style={[styles.modal, { backgroundColor: colors.background, paddingTop: insets.top }]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              Select folders{browsePath ? '' : ''}
            </Text>
            <TouchableOpacity onPress={() => setBrowseFor(null)}>
              <Text style={{ color: '#007AFF', fontWeight: '600' }}>Close</Text>
            </TouchableOpacity>
          </View>
          {browseLoading ? (
            <ActivityIndicator style={{ marginTop: 24 }} color="#007AFF" />
          ) : (
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 80 }}>
              {browseItems.map((item) => (
                <Pressable
                  key={item.id}
                  style={styles.browseRow}
                  onPress={() => {
                    if (item.is_folder) void browseInto(item);
                  }}
                  onLongPress={() => toggleSelected(item.id)}
                >
                  <Pressable onPress={() => toggleSelected(item.id)} hitSlop={8}>
                    <View
                      style={[
                        styles.checkbox,
                        selectedIds.has(item.id) && styles.checkboxOn,
                      ]}
                    />
                  </Pressable>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontWeight: '600' }}>
                      {item.is_folder ? '📁 ' : '📄 '}
                      {item.name}
                    </Text>
                    {item.skip_label ? (
                      <Text style={styles.errorText}>{item.skip_label}</Text>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          )}
          <View style={[styles.modalFooter, { paddingBottom: insets.bottom + 12 }]}>
            <TouchableOpacity
              style={styles.primaryBtn}
              disabled={busy}
              onPress={() => void saveSelection()}
            >
              <Text style={styles.primaryBtnText}>Save selection</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 8 },
  body: { fontSize: 14, lineHeight: 20, opacity: 0.8, marginBottom: 16 },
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
  cardTitle: { fontSize: 17, fontWeight: '700', marginBottom: 6 },
  meta: { fontSize: 13, opacity: 0.75, marginBottom: 8 },
  errorText: { color: '#dc2626', fontSize: 13, marginBottom: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  primaryBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  secondaryBtnText: { fontWeight: '600', fontSize: 15 },
  flexBtn: { flex: 1 },
  smallBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  dangerBtn: { backgroundColor: '#dc2626' },
  smallBtnText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  modal: { flex: 1 },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  modalFooter: { paddingHorizontal: 16 },
  browseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#007AFF',
  },
  checkboxOn: { backgroundColor: '#007AFF' },
});
