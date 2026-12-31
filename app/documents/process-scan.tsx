import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImageManipulator from 'expo-image-manipulator';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ExplainDocumentButton from '../../components/assist/ExplainDocumentButton';
import ScanCropOverlay, { CROP_PAD } from '../../components/scanner/ScanCropOverlay';
import ScanProcessor, { normalizeScan, writeScanFile, type ScanProcessorHandle } from '../../components/scanner/ScanProcessor';
import { useLimitError } from '../../contexts/LimitErrorContext';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';
import { hasPlanFeature } from '../../utils/planFeatures';
import { extractLimitErrorData, getErrorResponseData } from '../../utils/limitErrorUtils';
import { base64ToBytes, buildScanPdf, bytesToBase64 } from '../../utils/scanPdf';
import {
  createScanPage,
  cropToPixels,
  defaultScanName,
  fitInside,
  MAX_SCAN_PAGES,
  SCAN_FILTERS,
  scanFileName,
  useScanSession,
  type CropRect,
  type ScanPage,
} from '../../utils/scanSession';

const ACCENT = '#2563eb';
const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
const PREVIEW_EDGE = 1100;
const EXPORT_EDGE = 1800;

type UploadFile = { uri: string; name: string; type: string };

function Tool({
  icon,
  label,
  onPress,
  disabled,
  danger,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const color = danger ? '#f87171' : '#e5e7eb';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.tool, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={21} color={color} />
      <Text style={[styles.toolLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

function formFor(file: UploadFile) {
  const formData = new FormData();
  formData.append('file', { uri: file.uri, type: file.type, name: file.name } as any);
  return formData;
}

export default function ProcessScanScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { showLimitError } = useLimitError();
  const { isHomeAppVisible, planLockCtx } = useVisibleApps();
  const assistExplainEnabled = isHomeAppVisible('assist') && hasPlanFeature(planLockCtx, 'feature_assist');
  const { imageUri, returnTo } = useLocalSearchParams<{ imageUri?: string; returnTo?: string | string[] }>();
  const guestReturn = returnTo === 'scheduling-guest'
    || (Array.isArray(returnTo) && returnTo[0] === 'scheduling-guest');

  const pages = useScanSession((s) => s.pages);
  const activeId = useScanSession((s) => s.activeId);
  const mode = useScanSession((s) => s.mode);
  const batch = useScanSession((s) => s.batch);
  const session = useScanSession.getState();

  const index = Math.max(0, pages.findIndex((p) => p.id === activeId));
  const page: ScanPage | undefined = pages[index];

  const processor = useRef<ScanProcessorHandle>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [previewing, setPreviewing] = useState(false);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [editing, setEditing] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState(() => defaultScanName(mode));
  const [format, setFormat] = useState<'pdf' | 'jpg' | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const busy = !!progress;

  useEffect(() => {
    if (imageUri && !useScanSession.getState().pages.length) {
      normalizeScan(imageUri, 0, 0, EXPORT_EDGE)
        .then((r) => useScanSession.getState().addPages([createScanPage(r.uri, r.width, r.height, 'document')]))
        .catch(() => Alert.alert('Error', 'Failed to load image. Please try scanning again.'));
    }
  }, [imageUri]);

  // Leaving review in single-page mode discards the shot so the next capture is a retake.
  const lockRef = useRef(false);
  useEffect(() => {
    return navigation.addListener('beforeRemove', (e) => {
      if (lockRef.current) {
        e.preventDefault();
        return;
      }
      const s = useScanSession.getState();
      if (!s.batch) s.pages.forEach((p) => s.removePage(p.id));
    });
  }, [navigation]);

  const previewKey = page ? `${page.uri}|${page.filter}` : '';
  const previewUri = page ? (page.filter === 'original' ? page.uri : previews[previewKey]) : undefined;

  useEffect(() => {
    if (!page || page.filter === 'original' || previews[previewKey]) {
      setPreviewing(false);
      return;
    }
    let cancelled = false;
    setPreviewing(true);
    processor.current
      ?.process(page, PREVIEW_EDGE, 0.85)
      .then((r) => setPreviews((p) => ({ ...p, [previewKey]: r.uri })))
      .catch((err) => {
        console.warn('Scan preview failed:', err);
        setPreviews((p) => ({ ...p, [previewKey]: page.uri }));
      })
      .finally(() => {
        if (!cancelled) setPreviewing(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  const exportFormat = guestReturn && pages.length > 1 ? 'pdf' : format ?? (pages.length > 1 ? 'pdf' : 'jpg');

  const edit = useCallback(async (target: ScanPage, action: 'rotate' | CropRect) => {
    setEditing(true);
    try {
      // Bake orientation into a JPEG first so crop coordinates line up with the preview.
      const base = await normalizeScan(target.uri, target.width, target.height, 2400, { quality: 0.95 });
      const op: ImageManipulator.Action =
        action === 'rotate' ? { rotate: 90 } : { crop: cropToPixels(action, base.width, base.height) };
      const result = await ImageManipulator.manipulateAsync(base.uri, [op], {
        format: ImageManipulator.SaveFormat.JPEG,
        compress: 0.95,
      });
      useScanSession.getState().updatePage(target.id, { uri: result.uri, width: result.width, height: result.height });
    } catch (err) {
      console.warn('Scan edit failed:', err);
      Alert.alert('Error', 'Could not edit this page. Please try again.');
    } finally {
      setEditing(false);
    }
  }, []);

  const addPage = () => {
    session.setBatch(true);
    router.back();
  };

  const deletePage = () => {
    if (!page) return;
    Alert.alert('Delete page?', 'This page will be removed from the scan.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          session.removePage(page.id);
          if (!useScanSession.getState().pages.length) router.back();
        },
      },
    ]);
  };

  const buildFiles = async (): Promise<UploadFile[]> => {
    const list = useScanSession.getState().pages;
    const rendered: { uri: string; base64: string }[] = [];
    for (let i = 0; i < list.length; i++) {
      setProgress(list.length > 1 ? `Preparing page ${i + 1} of ${list.length}…` : 'Preparing scan…');
      const p = list[i];
      try {
        rendered.push(await processor.current!.process(p, EXPORT_EDGE, 0.85));
      } catch (err) {
        console.warn('Scan filter failed, using original image:', err);
        const r = await normalizeScan(p.uri, p.width, p.height, EXPORT_EDGE, { quality: 0.85, base64: true });
        rendered.push({ uri: r.uri, base64: r.base64 || '' });
      }
    }
    if (exportFormat === 'pdf') {
      setProgress('Creating PDF…');
      const pdf = buildScanPdf(rendered.map((r) => base64ToBytes(r.base64)));
      const uri = await writeScanFile(bytesToBase64(pdf), `scan-${Date.now()}.pdf`, 'application/pdf');
      return [{ uri, name: scanFileName(name, 'pdf'), type: 'application/pdf' }];
    }
    return rendered.map((r, i) => ({
      uri: r.uri,
      name: scanFileName(name, 'jpg', rendered.length > 1 ? ` (${i + 1})` : ''),
      type: 'image/jpeg',
    }));
  };

  const saveDocument = async () => {
    if (busy || !pages.length) return;
    setSaveOpen(false);
    setProgress('Preparing scan…');
    lockRef.current = true;
    try {
      const files = await buildFiles();

      if (guestReturn) {
        const file = files[0];
        setProgress('Uploading…');
        try {
          const { getInfoAsync } = await import('expo-file-system/legacy');
          const info = await getInfoAsync(file.uri);
          if (info.exists && typeof info.size === 'number' && info.size > 10 * 1024 * 1024) {
            Alert.alert('File too large', 'Each file must be 10 MB or smaller.');
            return;
          }
          const { apiClient } = await import('../../services/api');
          const response = await apiClient.uploadFileWithProgressPolling(formFor(file), undefined, {
            filename: file.name,
          });
          const fileId = (response as { file?: { id?: number } }).file?.id;
          if (!fileId) {
            Alert.alert('Upload Failed', 'Upload finished without a file.');
            return;
          }
          const { queueGuestFile } = await import('../../utils/schedulingGuestFiles');
          queueGuestFile({ fileId, name: file.name });
          lockRef.current = false;
          if (router.canDismiss()) router.dismiss(2);
          else router.back();
        } catch (error: any) {
          const limitData = extractLimitErrorData(getErrorResponseData(error));
          if (limitData) {
            showLimitError(limitData);
            return;
          }
          Alert.alert('Upload Failed', error?.message || 'Failed to upload document. Please try again.');
        }
        return;
      }

      // Navigate immediately — upload runs in background.
      // Pop scanner (+ this review screen) off the stack first so Back from
      // Files returns to the homepage, not the camera.
      lockRef.current = false;
      try {
        if (router.canDismiss()) {
          router.dismissAll();
        }
      } catch {
        // dismissAll throws when there is nothing to dismiss
      }
      router.replace('/(tabs)/documents');

      (async () => {
        try {
          const { apiClient } = await import('../../services/api');
          for (const file of files) {
            await apiClient.uploadFile(formFor(file), (p) => {
              console.log('Upload progress:', p);
            });
          }
          const { useFileStore } = await import('../../stores/fileStore');
          const fileStore = useFileStore.getState();
          fileStore.setLastUploadTime(Date.now());
          setTimeout(() => fileStore.fetchFiles(1), 500);
        } catch (error: any) {
          const limitData = extractLimitErrorData(getErrorResponseData(error));
          if (limitData) {
            showLimitError(limitData);
            return;
          }
          Alert.alert('Upload Failed', error?.message || 'Failed to upload document. Please try again.');
        }
      })();
    } catch (error) {
      console.error('Save error:', error);
      Alert.alert('Error', 'Failed to prepare document. Please try again.');
    } finally {
      lockRef.current = false;
      setProgress(null);
    }
  };

  if (!page) {
    return (
      <View style={[styles.container, styles.centered]}>
        <StatusBar style="light" />
        {imageUri ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <>
            <Text style={styles.muted}>No pages to review.</Text>
            <Pressable style={[styles.primary, { marginTop: 16 }]} onPress={() => router.back()}>
              <Text style={styles.primaryText}>Back to camera</Text>
            </Pressable>
          </>
        )}
      </View>
    );
  }

  const fitted = fitInside(page.width || 3, page.height || 4, stage.width - CROP_PAD * 2, stage.height - CROP_PAD * 2);
  const edited = page.uri !== page.originalUri;
  const multi = pages.length > 1;

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <StatusBar style="light" />
      <ScanProcessor ref={processor} />

      <View style={styles.header}>
        <Pressable
          style={styles.iconButton}
          onPress={() => (crop ? setCrop(null) : router.back())}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={crop ? 'Cancel crop' : batch ? 'Back to camera' : 'Retake'}
        >
          <Ionicons name={crop ? 'close' : 'chevron-back'} size={22} color="#fff" />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{crop ? 'Crop page' : 'Review scan'}</Text>
          <Text style={styles.headerSub}>{multi ? `Page ${index + 1} of ${pages.length}` : '1 page'}</Text>
        </View>
        {crop ? (
          <Pressable
            style={styles.doneButton}
            onPress={() => {
              const rect = crop;
              setCrop(null);
              void edit(page, rect);
            }}
          >
            <Text style={styles.primaryText}>Apply</Text>
          </Pressable>
        ) : (
          <ExplainDocumentButton text={`Scanned document ${page.uri}`} enabled={assistExplainEnabled} />
        )}
      </View>

      <View
        style={styles.stage}
        onLayout={(e) => setStage({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      >
        {fitted.width > 0 ? (
          <View style={{ width: fitted.width + CROP_PAD * 2, height: fitted.height + CROP_PAD * 2 }}>
            <ExpoImage
              source={{ uri: crop ? page.uri : previewUri || page.uri }}
              style={[{ position: 'absolute', left: CROP_PAD, top: CROP_PAD, width: fitted.width, height: fitted.height }, !crop && styles.pageImage]}
              contentFit="fill"
              transition={120}
              onLoad={({ source }) => {
                const shown = crop ? page.uri : previewUri || page.uri;
                if (shown !== page.uri || !source.width || !source.height) return;
                const ratio = source.width / source.height;
                if (!page.width || !page.height || Math.abs(ratio - page.width / page.height) > 0.02) {
                  session.updatePage(page.id, { width: source.width, height: source.height });
                }
              }}
            />
            {crop ? <ScanCropOverlay width={fitted.width} height={fitted.height} rect={crop} onChange={setCrop} /> : null}
            {(previewing || editing) && !crop ? (
              <View style={styles.previewBusy}>
                <ActivityIndicator size="small" color="#fff" />
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {crop ? (
        <View style={styles.cropBar}>
          <Text style={styles.muted}>Drag the corners to trim the page</Text>
          <Pressable onPress={() => setCrop(FULL)} hitSlop={8}>
            <Text style={styles.link}>Reset</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.panel}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
            {pages.map((p, i) => (
              <Pressable
                key={p.id}
                onPress={() => session.setActive(p.id)}
                accessibilityRole="button"
                accessibilityLabel={`Page ${i + 1}`}
                accessibilityState={{ selected: i === index }}
                style={[styles.thumb, i === index && styles.thumbActive]}
              >
                <ExpoImage source={{ uri: previews[`${p.uri}|${p.filter}`] || p.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                <View style={styles.thumbNum}>
                  <Text style={styles.thumbNumText}>{i + 1}</Text>
                </View>
              </Pressable>
            ))}
            {pages.length < MAX_SCAN_PAGES ? (
              <Pressable style={[styles.thumb, styles.addThumb]} onPress={addPage} accessibilityRole="button" accessibilityLabel="Add page">
                <Ionicons name="add" size={22} color="#93c5fd" />
              </Pressable>
            ) : null}
          </ScrollView>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            {SCAN_FILTERS.map((f) => {
              const active = page.filter === f.key;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => session.updatePage(page.id, { filter: f.key })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  style={[styles.filter, active && styles.filterActive]}
                >
                  <Ionicons name={f.icon as any} size={16} color={active ? '#fff' : '#9ca3af'} />
                  <Text style={[styles.filterText, active && { color: '#fff' }]}>{f.label}</Text>
                </Pressable>
              );
            })}
            {multi && pages.some((p) => p.filter !== page.filter) ? (
              <Pressable onPress={() => session.applyFilterToAll(page.filter)} style={styles.filter}>
                <Text style={[styles.filterText, { color: '#93c5fd' }]}>Apply to all</Text>
              </Pressable>
            ) : null}
          </ScrollView>

          <View style={styles.tools}>
            <Tool icon="crop-outline" label="Crop" disabled={editing} onPress={() => setCrop(FULL)} />
            <Tool icon="refresh-outline" label="Rotate" disabled={editing} onPress={() => void edit(page, 'rotate')} />
            {edited ? (
              <Tool
                icon="arrow-undo-outline"
                label="Reset"
                disabled={editing}
                onPress={() =>
                  session.updatePage(page.id, { uri: page.originalUri, width: page.originalWidth, height: page.originalHeight })
                }
              />
            ) : null}
            {multi ? (
              <>
                <Tool icon="chevron-back-circle-outline" label="Earlier" disabled={index === 0} onPress={() => session.movePage(page.id, -1)} />
                <Tool
                  icon="chevron-forward-circle-outline"
                  label="Later"
                  disabled={index === pages.length - 1}
                  onPress={() => session.movePage(page.id, 1)}
                />
              </>
            ) : null}
            {batch ? (
              <Tool icon="trash-outline" label="Delete" danger onPress={deletePage} />
            ) : (
              <Tool icon="camera-outline" label="Retake" onPress={() => router.back()} />
            )}
          </View>

          <Pressable
            style={({ pressed }) => [styles.primary, (busy || editing) && styles.disabled, pressed && styles.pressed]}
            disabled={busy || editing}
            onPress={() => setSaveOpen(true)}
            accessibilityRole="button"
          >
            <Ionicons name="cloud-upload-outline" size={18} color="#fff" />
            <Text style={styles.primaryText}>{multi ? `Save ${pages.length} pages` : 'Save scan'}</Text>
          </Pressable>
        </View>
      )}

      <Modal visible={saveOpen} transparent animationType="slide" onRequestClose={() => setSaveOpen(false)}>
        <KeyboardAvoidingView style={styles.sheetWrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSaveOpen(false)} />
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>Save scan</Text>
            <Text style={styles.fieldLabel}>Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              style={styles.input}
              placeholder="Scan"
              placeholderTextColor="#6b7280"
              selectTextOnFocus
              maxLength={80}
              returnKeyType="done"
            />
            <Text style={styles.fieldLabel}>Format</Text>
            <View style={styles.formats}>
              {(['pdf', 'jpg'] as const).map((f) => {
                const active = exportFormat === f;
                const locked = f === 'jpg' && guestReturn && multi;
                return (
                  <Pressable
                    key={f}
                    disabled={locked}
                    onPress={() => setFormat(f)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active, disabled: locked }}
                    style={[styles.format, active && styles.formatActive, locked && styles.disabled]}
                  >
                    <Ionicons name={f === 'pdf' ? 'document-text-outline' : 'image-outline'} size={20} color={active ? '#93c5fd' : '#9ca3af'} />
                    <Text style={styles.formatTitle}>{f.toUpperCase()}</Text>
                    <Text style={styles.formatSub}>
                      {f === 'pdf' ? (multi ? `One file, ${pages.length} pages` : 'Single document') : multi ? `${pages.length} separate images` : 'Image file'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable style={[styles.primary, { marginTop: 20 }]} onPress={saveDocument} accessibilityRole="button">
              <Ionicons name="cloud-upload-outline" size={18} color="#fff" />
              <Text style={styles.primaryText}>Upload</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {busy ? (
        <View style={styles.busy}>
          <View style={styles.busyCard}>
            <ActivityIndicator size="large" color="#93c5fd" />
            <Text style={styles.busyText}>{progress}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#05070b' },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  muted: { color: '#9ca3af', fontSize: 13 },
  link: { color: '#93c5fd', fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.35 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  iconButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)' },
  headerCenter: { flex: 1 },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  headerSub: { color: '#9ca3af', fontSize: 12, marginTop: 1 },
  doneButton: { backgroundColor: ACCENT, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 9 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pageImage: { borderRadius: 6 },
  previewBusy: {
    position: 'absolute',
    top: CROP_PAD + 10,
    right: CROP_PAD + 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(5,7,11,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cropBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20 },
  panel: { backgroundColor: '#0d111a', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 14, paddingBottom: 12, paddingHorizontal: 16, gap: 12 },
  strip: { gap: 8 },
  thumb: { width: 44, height: 56, borderRadius: 8, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent', backgroundColor: '#1f2937' },
  thumbActive: { borderColor: '#60a5fa' },
  addThumb: { alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', borderColor: 'rgba(147,197,253,0.5)', backgroundColor: 'transparent' },
  thumbNum: { position: 'absolute', left: 2, bottom: 2, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: 'rgba(5,7,11,0.8)', alignItems: 'center', justifyContent: 'center' },
  thumbNumText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  filters: { gap: 8 },
  filter: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.07)' },
  filterActive: { backgroundColor: ACCENT },
  filterText: { color: '#d1d5db', fontSize: 13, fontWeight: '600' },
  tools: { flexDirection: 'row', justifyContent: 'space-around' },
  tool: { alignItems: 'center', gap: 4, minWidth: 52, paddingVertical: 4 },
  toolLabel: { fontSize: 11, fontWeight: '600' },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: ACCENT, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 20 },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: '#111827', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 10 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#374151', marginBottom: 14 },
  sheetTitle: { color: '#fff', fontSize: 18, fontWeight: '700' },
  fieldLabel: { color: '#9ca3af', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 16, marginBottom: 8 },
  input: { color: '#fff', fontSize: 16, backgroundColor: '#1f2937', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  formats: { flexDirection: 'row', gap: 10 },
  format: { flex: 1, gap: 4, padding: 14, borderRadius: 14, borderWidth: 1.5, borderColor: '#1f2937', backgroundColor: '#1f2937' },
  formatActive: { borderColor: '#60a5fa', backgroundColor: 'rgba(37,99,235,0.18)' },
  formatTitle: { color: '#fff', fontSize: 15, fontWeight: '700' },
  formatSub: { color: '#9ca3af', fontSize: 12 },
  busy: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center' },
  busyCard: { backgroundColor: '#111827', borderRadius: 20, paddingVertical: 24, paddingHorizontal: 32, alignItems: 'center', gap: 14 },
  busyText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});
