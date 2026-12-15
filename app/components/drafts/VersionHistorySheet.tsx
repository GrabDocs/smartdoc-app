import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { apiClient } from '../../../services/api';
import { toAlertMessage } from '../../../utils/alertUtils';
import { noteFidelityCss } from '../../../utils/draftNoteFormat';
import { floatingDialogSurfaceStyle, modalScrimOverlayStyle } from '../../../utils/dialogSurfaceStyles';
import {
  applyNoteImageFiles,
  ensureNoteImageFiles,
  noteImageWebViewProps,
  noteImagesDirectory,
} from '../../../utils/noteImageHtml';

export type FileVersionMeta = {
  version: number;
  created_at: string | null;
  created_by: number | null;
  created_by_name?: string | null;
};

function htmlFromVersionSnapshot(snapshot: unknown): string {
  if (!snapshot || typeof snapshot !== 'object') return '<p></p>';
  const root = snapshot as Record<string, unknown>;
  const jsonData =
    root.json_data && typeof root.json_data === 'object'
      ? (root.json_data as Record<string, unknown>)
      : root;
  const html = jsonData.content_html;
  return typeof html === 'string' && html.trim() ? html : '<p></p>';
}

function formatVersionWhen(iso: string | null): string {
  if (!iso) return 'Unknown time';
  try {
    const d = new Date(iso.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

type Props = {
  visible: boolean;
  fileId: number;
  canRestore: boolean;
  onClose: () => void;
  /** Called after a successful restore with the new note HTML. */
  onRestored: (html: string, currentVersion?: number) => void;
};

export default function VersionHistorySheet({
  visible,
  fileId,
  canRestore,
  onClose,
  onRestored,
}: Props) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const [versions, setVersions] = useState<FileVersionMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewImages, setPreviewImages] = useState<Record<string, string>>({});
  const [loadingVersion, setLoadingVersion] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const loadList = useCallback(async () => {
    if (!fileId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listFileVersions(fileId);
      if ((res as any)?.success && Array.isArray((res as any).versions)) {
        setVersions((res as any).versions);
      } else {
        setVersions([]);
        setError(toAlertMessage((res as any)?.message, 'Failed to load versions'));
      }
    } catch (e: any) {
      setVersions([]);
      setError(toAlertMessage(e?.message ?? e?.response?.data?.message, 'Failed to load versions'));
    } finally {
      setLoading(false);
    }
  }, [fileId]);

  useEffect(() => {
    if (!visible) {
      setSelectedVersion(null);
      setPreviewHtml(null);
      setError(null);
      return;
    }
    void loadList();
  }, [visible, loadList]);

  const handleSelect = async (version: number) => {
    if (loadingVersion || restoring) return;
    setLoadingVersion(true);
    setError(null);
    try {
      const res = await apiClient.getFileVersion(fileId, version);
      if (!(res as any)?.success) {
        setError(toAlertMessage((res as any)?.message, 'Failed to load version'));
        return;
      }
      setSelectedVersion(version);
      setPreviewImages({});
      setPreviewHtml(htmlFromVersionSnapshot((res as any).snapshot));
    } catch (e: any) {
      setError(toAlertMessage(e?.message ?? e?.response?.data?.message, 'Failed to load version'));
    } finally {
      setLoadingVersion(false);
    }
  };

  const handleRestore = async () => {
    if (selectedVersion == null || !canRestore || restoring) return;
    setRestoring(true);
    setError(null);
    try {
      const res = await apiClient.restoreFileVersion(fileId, selectedVersion);
      if (!(res as any)?.success) {
        setError(toAlertMessage((res as any)?.message, 'Failed to restore'));
        return;
      }
      const content = await apiClient.getDraftContent(fileId);
      const html =
        (content as any)?.content_html ??
        (content as any)?.data?.content_html ??
        previewHtml ??
        '<p></p>';
      const currentVersion =
        (content as any)?.version ??
        (content as any)?.data?.version ??
        (res as any)?.current_version;
      onRestored(typeof html === 'string' ? html : '<p></p>', currentVersion != null ? Number(currentVersion) : undefined);
      onClose();
    } catch (e: any) {
      setError(toAlertMessage(e?.message ?? e?.response?.data?.message, 'Failed to restore'));
    } finally {
      setRestoring(false);
    }
  };

  useEffect(() => {
    if (!previewHtml || !fileId) {
      setPreviewImages({});
      return;
    }
    let cancelled = false;
    void ensureNoteImageFiles(previewHtml, fileId).then((files) => {
      if (!cancelled) setPreviewImages(files);
    });
    return () => {
      cancelled = true;
    };
  }, [fileId, previewHtml]);

  const imageBaseUrl = noteImagesDirectory();
  const previewSource = useMemo(() => {
    if (!previewHtml) return null;
    const body = applyNoteImageFiles(previewHtml, previewImages);
    return {
      baseUrl: imageBaseUrl || undefined,
      html: `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:16px;line-height:1.5;color:#111;background:#fff;padding:12px;margin:0;}
  h1{font-size:2em;line-height:1.25;} h2{font-size:1.5em;} h3{font-size:1.17em;}
  table{border-collapse:collapse;width:100%;} td,th{border:1px solid #ccc;padding:4px 6px;vertical-align:top;}
  ${noteFidelityCss()}
</style>
</head><body>${body}</body></html>`,
    };
  }, [imageBaseUrl, previewHtml, previewImages]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.scrim, modalScrimOverlayStyle]}>
        <View
          style={[
            styles.sheet,
            floatingDialogSurfaceStyle,
            {
              backgroundColor: colors.card || colors.background,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <Ionicons name="time-outline" size={18} color={colors.textSecondary} />
              <Text style={[styles.title, { color: colors.text }]}>Version history</Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={10} accessibilityLabel="Close version history">
              <Ionicons name="close" size={22} color={colors.text} />
            </TouchableOpacity>
          </View>

          {selectedVersion != null && canRestore ? (
            <TouchableOpacity
              style={[styles.restoreBtn, { backgroundColor: colors.primary || '#007AFF', opacity: restoring ? 0.6 : 1 }]}
              onPress={() => void handleRestore()}
              disabled={restoring || loadingVersion}
            >
              <Text style={styles.restoreBtnText}>
                {restoring ? 'Restoring…' : `Restore version ${selectedVersion}`}
              </Text>
            </TouchableOpacity>
          ) : null}

          {previewSource ? (
            <View style={[styles.preview, { borderColor: colors.border }]}>
              <WebView
                originWhitelist={['*']}
                source={previewSource}
                {...(noteImageWebViewProps(imageBaseUrl) as {
                  allowingReadAccessToURL?: string;
                  allowFileAccess?: boolean;
                  allowFileAccessFromFileURLs?: boolean;
                  allowUniversalAccessFromFileURLs?: boolean;
                })}
                style={styles.previewWeb}
                scrollEnabled
              />
            </View>
          ) : null}

          <ScrollView style={styles.list} contentContainerStyle={{ paddingBottom: 8 }}>
            {loading ? (
              <ActivityIndicator style={{ marginTop: 24 }} color={colors.primary} />
            ) : error && versions.length === 0 ? (
              <Text style={[styles.empty, { color: '#d00' }]}>{error}</Text>
            ) : versions.length === 0 ? (
              <Text style={[styles.empty, { color: colors.textSecondary }]}>
                No saved versions yet. Versions appear after the note is saved.
              </Text>
            ) : (
              versions.map((v, idx) => {
                const active = selectedVersion === v.version;
                return (
                  <TouchableOpacity
                    key={v.version}
                    style={[
                      styles.row,
                      {
                        backgroundColor: active ? (colors.primary || '#007AFF') + '22' : 'transparent',
                        borderBottomColor: colors.border,
                      },
                    ]}
                    onPress={() => void handleSelect(v.version)}
                    disabled={loadingVersion || restoring}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
                        {formatVersionWhen(v.created_at)}
                      </Text>
                      <Text style={[styles.rowSub, { color: colors.textSecondary }]} numberOfLines={1}>
                        {v.created_by_name || (v.created_by ? `User ${v.created_by}` : 'Unknown')} · v{v.version}
                      </Text>
                    </View>
                    {idx === 0 ? (
                      <Text style={[styles.badge, { color: colors.primary || '#007AFF' }]}>Current</Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })
            )}
            {error && versions.length > 0 ? (
              <Text style={[styles.empty, { color: '#d00' }]}>{error}</Text>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: 12,
    paddingHorizontal: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 17, fontWeight: '600' },
  restoreBtn: {
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginBottom: 10,
  },
  restoreBtnText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  preview: {
    height: 160,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    overflow: 'hidden',
    marginBottom: 8,
  },
  previewWeb: { flex: 1, backgroundColor: '#fff' },
  list: { flexGrow: 0 },
  empty: { paddingVertical: 20, textAlign: 'center', fontSize: 14 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 15, fontWeight: '500' },
  rowSub: { fontSize: 12, marginTop: 2 },
  badge: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
});
