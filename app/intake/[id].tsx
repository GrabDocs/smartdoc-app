import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ActionMenuModal, { type ActionMenuItem } from '../../components/ActionMenuModal';
import AdaptiveListPickerModal from '../../components/AdaptiveListPickerModal';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon, { appHeaderActionsStyle, appHeaderButtonStyle } from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import ClientsButton from '../../components/clients/ClientsButton';
import DocumentViewer from '../../components/DocumentViewer';
import { FeedbackTouchable } from '../../components/FeedbackTouchable';
import IntakeEditSheet from '../../components/intake/IntakeEditSheet';
import { useIntakeFormStyles } from '../../components/intake/IntakeFormParts';
import SaveIntakeTemplateSheet from '../../components/intake/SaveIntakeTemplateSheet';
import { ExportSyncStatus } from '../../components/SaveToDestinationPicker';
import ShareAccessSheet from '../../components/share/ShareAccessSheet';
import { createIntakeShareAdapter } from '../../components/share/resourceAdapters';
import {
  pickDocumentsLikeFilesScreen,
  pickGalleryImagesLikeFilesScreen,
} from '../../components/signatures/DocumentSourcePicker';
import { useMinimizableSheet } from '../../hooks/useMinimizableSheet';
import { resendCooldownKey, useResendCooldown } from '../../hooks/useResendCooldown';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService } from '../../services/api';
import { intakeDetailScreenKey, intakesListScreenKey } from '../../services/userScopedCache';
import { useFileStore } from '../../stores/fileStore';
import {
  INTAKE_ACTIVE_POLL_STATUSES,
  INTAKE_DUE_BADGE_LABELS,
  INTAKE_ITEM_STATUS_LABELS,
  INTAKE_SOURCE_LABELS,
  INTAKE_STATUS_LABELS,
  type Intake,
  type IntakeFileRow,
  type IntakeItem,
  type IntakeItemStatus,
} from '../../types/intake';
import { sanitizeDisplayFilename } from '../../utils/displayFilename';
import { formatIntakeProgressLabel } from '../../utils/intakeProgress';
import { filesToPlace, formatYmd, intakePrimaryAction, orderChecklist } from '../../utils/intakeView';
import { screenCache } from '../../utils/screenCache';
import { formatRemainingCountdown, parseAsUTC, parseUtcMs } from '../../utils/timeFormatting';
import { checklistFileStillClassifying, getUploadToBaseUrl } from '../../utils/uploadLinkHelpers';
import { UploadOptionsModal } from '../components/UploadOptionsModal';
import { useAuth } from '../context/auth';

const INTAKE_DETAIL_CACHE_MS = 30_000;

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  draft: { bg: '#E5E7EB', text: '#374151' },
  waiting_for_client: { bg: '#DBEAFE', text: '#1D4ED8' },
  in_review: { bg: '#FEF3C7', text: '#92400E' },
  completed: { bg: '#D1FAE5', text: '#065F46' },
  archived: { bg: '#E5E7EB', text: '#4B5563' },
};

const ITEM_ICONS: Record<IntakeItemStatus, keyof typeof Ionicons.glyphMap> = {
  matched: 'document-text',
  pending: 'ellipse-outline',
  confirmed: 'checkmark-circle',
  not_applicable: 'remove-circle-outline',
};

function parseUtc(dateString: string | undefined | null): Date {
  return parseAsUTC(dateString);
}

function formatDate(dateString: string | undefined | null): string {
  if (!dateString) return '';
  const date = parseUtc(dateString);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function intakeFileLabel(name: string | null | undefined, fileId?: number | null): string {
  if (name?.trim()) return sanitizeDisplayFilename(name);
  return fileId != null ? `File #${fileId}` : 'Document';
}

function getFileTypeFromFilename(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const imageExts = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'heic', 'heif'];
  const docExts = ['doc', 'docx'];
  const xlsExts = ['xls', 'xlsx', 'csv'];
  const pptExts = ['ppt', 'pptx'];
  const textExts = ['txt', 'md', 'rtf'];

  if (ext === 'pdf') return 'application/pdf';
  if (imageExts.includes(ext)) return 'image';
  if (docExts.includes(ext)) return 'application/msword';
  if (xlsExts.includes(ext)) return 'application/vnd.ms-excel';
  if (pptExts.includes(ext)) return 'application/vnd.ms-powerpoint';
  if (textExts.includes(ext)) return 'text/plain';
  return '';
}

export default function IntakeDetailScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const colors = useThemeColors();
  const form = useIntakeFormStyles();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [intake, setIntake] = useState<Intake | null>(null);
  const [accessOpen, setAccessOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [savingAsTemplate, setSavingAsTemplate] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'send' | 'remind' | 'archive' | 'restore' | null>(null);
  const [itemBusy, setItemBusy] = useState<{ id: number; action: 'confirm' | 'reject' | 'na' } | null>(
    null,
  );
  const [assignBusyItemId, setAssignBusyItemId] = useState<number | null>(null);

  const [viewerFileId, setViewerFileId] = useState<number | null>(null);
  const [viewerFileName, setViewerFileName] = useState<string>('');

  const [assigningFile, setAssigningFile] = useState<IntakeFileRow | null>(null);

  const [uploadingItemId, setUploadingItemId] = useState<number | null>(null);
  const [classifyingFileIds, setClassifyingFileIds] = useState<Record<number, true>>({});
  const [regeneratingCode, setRegeneratingCode] = useState(false);
  const uploadSheet = useMinimizableSheet();
  const [uploadTargetItemId, setUploadTargetItemId] = useState<number | null>(null);

  const intakeId = Number(id);
  const detailCacheKey = intakeDetailScreenKey(user?.id, intakeId);

  const clientPingCooldownKey = intakeId ? resendCooldownKey('intake', intakeId) : null;
  const clientPingServerAt = useMemo(() => {
    if (!intake) return null;
    const candidates = [intake.sent_at, intake.last_reminder_sent_at]
      .filter((v): v is string => !!v)
      .map((v) => parseUtcMs(v))
      .filter((t) => !Number.isNaN(t));
    if (candidates.length === 0) return null;
    return new Date(Math.max(...candidates)).toISOString();
  }, [intake?.sent_at, intake?.last_reminder_sent_at]);
  const {
    remainingSec: clientPingCooldownSec,
    isCoolingDown: clientPingCoolingDown,
    markSent: markClientPingSent,
  } = useResendCooldown(clientPingCooldownKey, { serverSentAt: clientPingServerAt });

  const invalidateIntakeCaches = useCallback(() => {
    if (!user?.id) return;
    if (detailCacheKey) screenCache.invalidate(detailCacheKey);
    const activeKey = intakesListScreenKey(user.id, false);
    const archivedKey = intakesListScreenKey(user.id, true);
    if (activeKey) screenCache.invalidate(activeKey);
    if (archivedKey) screenCache.invalidate(archivedKey);
  }, [user?.id, detailCacheKey]);

  const loadIntake = useCallback(async (forceRefresh = false) => {
    if (!user || !intakeId) {
      setLoading(false);
      return;
    }
    if (!forceRefresh && detailCacheKey) {
      const cached = screenCache.get<Intake>(detailCacheKey, INTAKE_DETAIL_CACHE_MS);
      if (cached) {
        setIntake(cached);
        setLoading(false);
        setRefreshing(false);
        return;
      }
    }
    try {
      if (!forceRefresh && !intake) setLoading(true);
      const response = await apiService.getIntake(intakeId);
      if (response.success) {
        setIntake(response.intake);
        if (detailCacheKey) screenCache.set(detailCacheKey, response.intake);
      } else {
        Alert.alert('Error', response.message || 'Failed to load Intake');
        router.back();
      }
    } catch (error: any) {
      console.error('Load intake error:', error);
      Alert.alert('Error', error.message || 'Failed to load Intake');
      router.back();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, intakeId, router, detailCacheKey, intake]);

  const lastLoadTimeRef = useRef<number>(0);
  const RELOAD_DEBOUNCE_MS = 2000;

  useFocusEffect(
    useCallback(() => {
      if (!user || !intakeId) return;
      const now = Date.now();
      if (now - lastLoadTimeRef.current > RELOAD_DEBOUNCE_MS) {
        lastLoadTimeRef.current = now;
        loadIntake();
      }
    }, [user, intakeId, loadIntake])
  );

  useEffect(() => {
    if (!intake || !INTAKE_ACTIVE_POLL_STATUSES.includes(intake.status)) return;
    const interval = setInterval(() => {
      loadIntake(true);
    }, 10_000);
    return () => clearInterval(interval);
  }, [intake?.status, intake?.id, loadIntake]);

  useEffect(() => {
    const fileIds = Object.keys(classifyingFileIds).map(Number);
    if (fileIds.length === 0) return;

    let cancelled = false;
    const poll = async () => {
      for (const fileId of fileIds) {
        if (cancelled) return;
        try {
          const response = await apiService.getFileById(fileId);
          const file = response.file;
          if (file && !checklistFileStillClassifying(file.file_kind, file.processing_status)) {
            setClassifyingFileIds((prev) => {
              const next = { ...prev };
              delete next[fileId];
              return next;
            });
            loadIntake(true);
          }
        } catch {
          // keep polling
        }
      }
    };

    const interval = setInterval(poll, 2000);
    poll();
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [classifyingFileIds, loadIntake]);

  const handleRefresh = () => {
    if (!user) return;
    setRefreshing(true);
    if (detailCacheKey) screenCache.invalidate(detailCacheKey);
    loadIntake(true);
  };

  const reloadAfterMutation = useCallback(() => {
    invalidateIntakeCaches();
    loadIntake(true);
  }, [invalidateIntakeCaches, loadIntake]);

  const copyUploadCode = async (code: string) => {
    await Clipboard.setStringAsync(code);
    Alert.alert('Copied', 'Upload code copied');
  };

  const handleShareLink = () => {
    if (!intake?.id) return;
    setAccessOpen(true);
  };

  const handleSend = async () => {
    if (!intake || busy) return;
    if (intake.sent_at && clientPingCoolingDown) {
      Alert.alert('Please wait', `You can resend in ${clientPingCooldownSec}s`);
      return;
    }
    setBusy(true);
    setBusyAction('send');
    try {
      const response = await apiService.sendIntake(intake.id);
      if (response.success) {
        markClientPingSent();
        Alert.alert('Sent', response.resent ? 'Upload link resent to client' : 'Intake sent to client');
        reloadAfterMutation();
      } else {
        Alert.alert('Error', response.message || 'Failed to send Intake');
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to send Intake');
    } finally {
      setBusy(false);
      setBusyAction(null);
    }
  };

  const handleRegenerateCode = () => {
    const linkId = intake?.upload_link?.id;
    if (!linkId) return;
    Alert.alert(
      'Regenerate upload code',
      'Generate a new upload code? The old code will stop working.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Regenerate',
          style: 'destructive',
          onPress: async () => {
            setRegeneratingCode(true);
            try {
              const response = await apiService.regenerateUploadLinkCode(linkId);
              if (response.success) {
                reloadAfterMutation();
                const newCode = response.upload_code || response.upload_link?.upload_code;
                Alert.alert('Done', newCode ? `New code: ${newCode}` : 'Upload code regenerated');
              } else {
                Alert.alert('Error', response.message || 'Failed to regenerate code');
              }
            } catch (error: any) {
              Alert.alert('Error', error.message || 'Failed to regenerate code');
            } finally {
              setRegeneratingCode(false);
            }
          },
        },
      ],
    );
  };

  const uploadFileToItem = async (itemId: number, asset: { uri: string; name: string; type?: string }) => {
    if (!intake) return;
    setUploadingItemId(itemId);
    try {
      const response = await apiService.uploadIntakeItem(intake.id, itemId, {
        uri: asset.uri,
        name: asset.name,
        type: asset.type || 'application/octet-stream',
      });
      if (response.success) {
        if (response.file?.id) {
          setClassifyingFileIds((prev) => ({ ...prev, [response.file.id]: true }));
        }
        reloadAfterMutation();
      } else {
        Alert.alert('Error', response.message || 'Failed to upload file');
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to upload file');
    } finally {
      setUploadingItemId(null);
      setUploadTargetItemId(null);
    }
  };

  const openUploadOptions = (item: IntakeItem) => {
    if (!intake || item.status !== 'pending' || intake.status === 'archived') return;
    setUploadTargetItemId(item.id);
    uploadSheet.open();
  };

  const dismissUploadModal = () => {
    uploadSheet.close();
    setUploadTargetItemId(null);
  };

  const handleUploadFromFiles = async () => {
    if (!uploadTargetItemId || uploadingItemId != null) return;
    uploadSheet.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      await useFileStore.getState().forceResetDocumentPicker();
      const assets = await pickDocumentsLikeFilesScreen();
      const asset = assets?.[0];
      if (!asset) return;
      await uploadFileToItem(uploadTargetItemId, {
        uri: asset.uri,
        name: asset.name || 'upload',
        type: asset.mimeType || 'application/octet-stream',
      });
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to upload file');
      setUploadTargetItemId(null);
    }
  };

  const handleUploadFromGallery = async () => {
    if (!uploadTargetItemId || uploadingItemId != null) return;
    uploadSheet.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const assets = await pickGalleryImagesLikeFilesScreen();
      const asset = assets?.[0];
      if (!asset) return;
      await uploadFileToItem(uploadTargetItemId, {
        uri: asset.uri,
        name: asset.name || 'upload',
        type: asset.mimeType || 'image/jpeg',
      });
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to upload file');
      setUploadTargetItemId(null);
    }
  };

  const handleUploadFromCamera = async () => {
    if (!uploadTargetItemId || uploadingItemId != null) return;
    uploadSheet.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const permissionResult = await ImagePicker.requestCameraPermissionsAsync();
      if (!permissionResult.granted) {
        Alert.alert('Permission required', 'Camera permission is required to take photos.');
        setUploadTargetItemId(null);
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.[0]) {
        setUploadTargetItemId(null);
        return;
      }
      const asset = result.assets[0];
      await uploadFileToItem(uploadTargetItemId, {
        uri: asset.uri,
        name: `photo_${Date.now()}.${asset.type?.includes('heic') ? 'heic' : 'jpg'}`,
        type: asset.mimeType || asset.type || 'image/jpeg',
      });
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to upload photo');
      setUploadTargetItemId(null);
    }
  };

  const handleUploadByLink = () => {
    uploadSheet.close();
    setUploadTargetItemId(null);
    router.push('/upload-by-link-code');
  };

  const handleRemindNow = async () => {
    if (!intake || busy) return;
    if (clientPingCoolingDown) {
      Alert.alert('Please wait', `You can send another reminder in ${clientPingCooldownSec}s`);
      return;
    }
    setBusy(true);
    setBusyAction('remind');
    try {
      const response = await apiService.remindIntake(intake.id);
      if (response.success) {
        markClientPingSent();
        Alert.alert('Sent', 'Reminder sent');
        reloadAfterMutation();
      } else {
        Alert.alert('Error', response.message || 'Failed to send reminder');
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to send reminder');
    } finally {
      setBusy(false);
      setBusyAction(null);
    }
  };

  const handleArchive = () => {
    if (!intake) return;
    Alert.alert(
      'Archive Intake',
      'Archive this Intake? You can find it later under the Archived tab.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Archive',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            setBusyAction('archive');
            try {
              await apiService.archiveIntake(intake.id);
              invalidateIntakeCaches();
              router.replace('/intake');
            } catch (error: any) {
              Alert.alert('Error', error.message || 'Failed to archive Intake');
              setBusy(false);
              setBusyAction(null);
            }
          },
        },
      ]
    );
  };

  const handleUnarchive = () => {
    if (!intake) return;
    Alert.alert(
      'Restore Intake',
      'Restore this Intake? It will return to the Active list with its previous workflow status.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          onPress: async () => {
            setBusy(true);
            setBusyAction('restore');
            try {
              const response = await apiService.unarchiveIntake(intake.id);
              if (response.success) {
                invalidateIntakeCaches();
                if (response.intake) {
                  // Merge so a lean mutation payload can't wipe detail-only fields.
                  const next = response.intake as Intake;
                  const merged: Intake = {
                    ...intake,
                    ...next,
                    items: next.items ?? intake.items,
                    progress: next.progress ?? intake.progress,
                    needs_attention: next.needs_attention ?? intake.needs_attention,
                    unmatched: next.unmatched ?? intake.unmatched,
                  };
                  setIntake(merged);
                  if (detailCacheKey) screenCache.set(detailCacheKey, merged);
                } else {
                  reloadAfterMutation();
                }
                Alert.alert('Restored', 'Intake restored to Active');
              } else {
                Alert.alert('Error', response.message || 'Failed to restore Intake');
              }
            } catch (error: any) {
              Alert.alert('Error', error.message || 'Failed to restore Intake');
            } finally {
              setBusy(false);
              setBusyAction(null);
            }
          },
        },
      ]
    );
  };

  const handleConfirmItem = async (itemId: number) => {
    if (!intake || itemBusy != null) return;
    setItemBusy({ id: itemId, action: 'confirm' });
    try {
      const response = await apiService.confirmIntakeItem(intake.id, itemId);
      if (response.success) {
        reloadAfterMutation();
      } else {
        Alert.alert('Error', response.message || 'Failed to verify item');
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to verify item');
    } finally {
      setItemBusy(null);
    }
  };

  const handleRejectMatch = (itemId: number) => {
    if (!intake || itemBusy != null) return;
    const current = intake.items?.find((i) => i.id === itemId);
    if (!current || (current.status !== 'matched' && current.status !== 'confirmed')) {
      reloadAfterMutation();
      return;
    }

    Alert.alert(
      'Reject match',
      'Reject this match? The item will go back to Missing and the file will move to Unmatched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reject',
          style: 'destructive',
          onPress: async () => {
            setItemBusy({ id: itemId, action: 'reject' });
            try {
              // Re-fetch so we don't reject against a stale checklist (polling / prior action).
              const latest = await apiService.getIntake(intake.id);
              const latestItem = latest.success
                ? latest.intake?.items?.find((i: { id: number }) => i.id === itemId)
                : null;
              if (
                !latestItem ||
                (latestItem.status !== 'matched' && latestItem.status !== 'confirmed')
              ) {
                if (latest.success && latest.intake) {
                  setIntake(latest.intake);
                  if (detailCacheKey) screenCache.set(detailCacheKey, latest.intake);
                } else {
                  reloadAfterMutation();
                }
                Alert.alert(
                  'Already updated',
                  'This item no longer has a match to reject. The checklist was refreshed.',
                );
                return;
              }

              const response = await apiService.rejectIntakeItem(intake.id, itemId);
              if (response.success) {
                reloadAfterMutation();
              } else {
                const msg = response.message || 'Failed to reject match';
                if (/received or verified|no longer|already/i.test(msg)) {
                  reloadAfterMutation();
                  Alert.alert('Already updated', 'This match is no longer active. The checklist was refreshed.');
                } else {
                  Alert.alert('Error', msg);
                }
              }
            } catch (error: any) {
              const msg = error.message || 'Failed to reject match';
              if (/received or verified|no longer|already/i.test(msg)) {
                reloadAfterMutation();
                Alert.alert('Already updated', 'This match is no longer active. The checklist was refreshed.');
              } else {
                Alert.alert('Error', msg);
              }
            } finally {
              setItemBusy(null);
            }
          },
        },
      ],
    );
  };

  const handleNotApplicable = async (itemId: number) => {
    if (!intake || itemBusy != null) return;
    setItemBusy({ id: itemId, action: 'na' });
    try {
      const response = await apiService.markIntakeItemNotApplicable(intake.id, itemId);
      if (response.success) {
        reloadAfterMutation();
      } else {
        Alert.alert('Error', response.message || 'Failed to update item');
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to update item');
    } finally {
      setItemBusy(null);
    }
  };

  const openAssignPicker = (file: IntakeFileRow) => setAssigningFile(file);

  const handleAssignFile = async (itemId: number) => {
    if (!intake || !assigningFile || assignBusyItemId != null) return;
    setAssignBusyItemId(itemId);
    try {
      const response = await apiService.assignIntakeFile(intake.id, itemId, assigningFile.file_id, assigningFile.match_confidence ?? undefined);
      setAssigningFile(null);
      if (response.success) {
        reloadAfterMutation();
      } else {
        Alert.alert('Error', response.message || 'Failed to assign file');
      }
    } catch (error: any) {
      setAssigningFile(null);
      Alert.alert('Error', error.message || 'Failed to assign file');
    } finally {
      setAssignBusyItemId(null);
    }
  };

  const openFileViewer = (fileId: number | null | undefined, fileName?: string | null) => {
    if (!fileId) return;
    setViewerFileId(fileId);
    setViewerFileName(intakeFileLabel(fileName, fileId));
  };

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 16,
      backgroundColor: colors.headerBackground,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    editButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    editText: { fontSize: 16, fontWeight: '600', color: colors.tint },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    content: { padding: 16, paddingBottom: 40 },
    pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
    pillText: { fontSize: 13, fontWeight: '600' },
    title: { fontSize: 20, fontWeight: '700', color: colors.text, marginTop: 12 },
    client: { fontSize: 16, color: colors.text, marginTop: 4 },
    meta: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
    late: { color: colors.isDark ? '#FCA5A5' : '#B91C1C', fontWeight: '600' },
    soon: { color: colors.isDark ? '#FCD34D' : '#B45309', fontWeight: '600' },
    track: {
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.border,
      overflow: 'hidden',
      marginTop: 14,
      marginBottom: 6,
    },
    trackFill: { height: 8, borderRadius: 4, backgroundColor: colors.primary },
    block: { paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    itemTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
    fileButton: { minHeight: 44, justifyContent: 'center' },
    fileLink: { fontSize: 15, lineHeight: 21, color: colors.tint },
    actions: { flexDirection: 'row', gap: 10, marginTop: 10 },
    button: {
      flex: 1,
      minHeight: 44,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 12,
    },
    buttonFilled: { backgroundColor: colors.primary, borderColor: colors.primary },
    buttonText: { fontSize: 15, fontWeight: '600', color: colors.text },
    code: { fontSize: 20, fontWeight: '700', letterSpacing: 1, color: colors.text },
    linkRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 },
    pickerRow: {
      minHeight: 52,
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
  }), [colors]);

  if (loading || !intake) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <AppBackButton />
          <AppHeaderTitle>Intake</AppHeaderTitle>
        </View>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.tint} />
        </View>
      </SafeAreaView>
    );
  }

  const archived = intake.status === 'archived';
  const items = orderChecklist(intake.items || []);
  const toPlace = filesToPlace(intake);
  const history = intake.arrival_history || [];
  const statusColor = STATUS_COLORS[intake.status] || STATUS_COLORS.draft;
  const primary = intakePrimaryAction(intake);
  const progress = intake.progress ?? { received: 0, total: 0, percent: 0 };
  const scheduleId = intake.schedule_id || intake.schedule?.id;
  const uploadLink = archived ? null : intake.upload_link;
  const dueText = intake.due_at
    ? [
        `Due ${formatYmd(intake.due_at)}`,
        intake.due_badge && intake.due_badge !== 'on_track' ? INTAKE_DUE_BADGE_LABELS[intake.due_badge] : null,
      ].filter(Boolean).join(' · ')
    : null;

  const menuItems: ActionMenuItem[] = [
    { id: 'refresh', label: 'Refresh', icon: 'refresh', onPress: handleRefresh },
  ];
  if (!archived) {
    if (primary !== 'send') {
      menuItems.push({
        id: 'send',
        label: intake.sent_at ? 'Resend to client' : 'Send to client',
        icon: 'paper-plane-outline',
        // Not returned: the menu would wait for it, and the header already shows progress.
        onPress: () => void handleSend(),
      });
    }
    if (items.length > 0) {
      menuItems.push({
        id: 'template',
        label: 'Save as template',
        icon: 'bookmark-outline',
        onPress: () => setSavingAsTemplate(true),
      });
    }
    menuItems.push({ id: 'archive', label: 'Archive', icon: 'archive-outline', onPress: handleArchive });
  }

  const primaryButton = {
    send: { label: 'Send to client', icon: 'paper-plane', onPress: handleSend, off: false },
    remind: {
      label: clientPingCoolingDown
        ? `Remind again in ${formatRemainingCountdown(clientPingCooldownSec)}`
        : 'Send reminder',
      icon: 'notifications',
      onPress: handleRemindNow,
      off: clientPingCoolingDown,
    },
    restore: { label: 'Restore', icon: 'arrow-undo', onPress: handleUnarchive, off: false },
  } as const;
  const main = primary ? primaryButton[primary] : null;

  const renderItem = (item: IntakeItem) => {
    const uploading = uploadingItemId === item.id;
    const checking = item.matched_file_id != null && classifyingFileIds[item.matched_file_id];
    const locked = itemBusy != null || busy;
    const running = itemBusy?.id === item.id ? itemBusy.action : null;
    const done = item.status === 'confirmed' || item.status === 'not_applicable';
    const iconColor =
      item.status === 'confirmed' ? '#16A34A' : item.status === 'matched' ? colors.tint : colors.textSecondary;
    const fileName = item.matched_file_name
      ? intakeFileLabel(item.matched_file_name, item.matched_file_id)
      : null;
    return (
      <View key={item.id} style={[styles.block, { flexDirection: 'row', gap: 12 }]}>
        <Ionicons name={ITEM_ICONS[item.status]} size={24} color={iconColor} />
        <View style={form.flex}>
          <View style={form.row}>
            <Text style={[styles.itemTitle, form.flex, done && { fontWeight: '500' }]}>{item.label}</Text>
            {checking ? <ActivityIndicator size="small" color={colors.tint} /> : null}
          </View>
          <Text style={styles.meta}>
            {[
              item.auto_verified ? 'Auto-verified' : INTAKE_ITEM_STATUS_LABELS[item.status],
              item.required ? null : 'Optional',
              item.match_confidence != null && fileName
                ? `${Math.round(item.match_confidence * 100)}% match`
                : null,
            ].filter(Boolean).join(' · ')}
          </Text>
          {item.description && !done ? <Text style={styles.meta}>{item.description}</Text> : null}
          {fileName ? (
            item.matched_file_id ? (
              <TouchableOpacity
                onPress={() => openFileViewer(item.matched_file_id, item.matched_file_name)}
                style={styles.fileButton}
                accessibilityRole="button"
                accessibilityLabel={`Open ${fileName}`}
              >
                <Text style={styles.fileLink}>{fileName}</Text>
              </TouchableOpacity>
            ) : (
              <Text style={styles.meta}>{fileName}</Text>
            )
          ) : null}

          {item.status === 'pending' && !archived ? (
            <View style={styles.actions}>
              <FeedbackTouchable
                style={styles.button}
                onPress={() => openUploadOptions(item)}
                disabled={uploading || locked}
                loading={uploading}
                spinnerColor={colors.tint}
              >
                <Ionicons name="cloud-upload-outline" size={18} color={colors.tint} />
                <Text style={[styles.buttonText, { color: colors.tint }]}>Upload</Text>
              </FeedbackTouchable>
              <FeedbackTouchable
                style={styles.button}
                onPress={() => handleNotApplicable(item.id)}
                disabled={locked}
                loading={running === 'na'}
                spinnerColor={colors.text}
              >
                <Text style={styles.buttonText}>Mark N/A</Text>
              </FeedbackTouchable>
            </View>
          ) : null}

          {item.status === 'matched' ? (
            <View style={styles.actions}>
              <FeedbackTouchable
                style={[styles.button, styles.buttonFilled]}
                onPress={() => handleConfirmItem(item.id)}
                disabled={locked}
                loading={running === 'confirm'}
                spinnerColor="#fff"
              >
                <Ionicons name="checkmark" size={18} color="#fff" />
                <Text style={[styles.buttonText, { color: '#fff' }]}>Verify</Text>
              </FeedbackTouchable>
              <FeedbackTouchable
                style={styles.button}
                onPress={() => handleRejectMatch(item.id)}
                disabled={locked}
                loading={running === 'reject'}
                spinnerColor={colors.text}
              >
                <Text style={styles.buttonText}>Reject</Text>
              </FeedbackTouchable>
            </View>
          ) : null}
        </View>

        {item.status === 'confirmed' ? (
          <FeedbackTouchable
            style={form.textButton}
            onPress={() => handleRejectMatch(item.id)}
            disabled={locked}
            loading={running === 'reject'}
            spinnerColor={colors.text}
            accessibilityLabel={`Reject the file for ${item.label}`}
          >
            <Text style={[styles.buttonText, { color: colors.textSecondary }]}>Reject</Text>
          </FeedbackTouchable>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>Intake</AppHeaderTitle>
        <View style={appHeaderActionsStyle}>
          {archived ? null : (
            <TouchableOpacity
              style={[styles.editButton, busy && { opacity: 0.5 }]}
              onPress={() => setEditing(true)}
              disabled={busy}
              accessibilityRole="button"
            >
              <Text style={styles.editText}>Edit</Text>
            </TouchableOpacity>
          )}
          {busy && busyAction !== primary ? (
            <ActivityIndicator size="small" color={colors.tint} style={{ width: 44 }} />
          ) : (
            <TouchableOpacity
              style={appHeaderButtonStyle}
              onPress={() => setMenuOpen(true)}
              disabled={busy}
              accessibilityLabel="More options"
              accessibilityRole="button"
            >
              <AppHeaderIcon name="ellipsis-horizontal-circle" color={colors.tint} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.tint} />}
      >
        <View style={form.card}>
          <View style={[form.row, { justifyContent: 'space-between' }]}>
            <View style={[styles.pill, { backgroundColor: statusColor.bg }]}>
              <Text style={[styles.pillText, { color: statusColor.text }]}>{INTAKE_STATUS_LABELS[intake.status]}</Text>
            </View>
            <ClientsButton itemType="intake" itemId={intake.id} compact allowCreate />
          </View>
          <Text style={styles.title}>{intake.title}</Text>
          {intake.client_name || intake.client_primary_email ? (
            <Text style={styles.client}>{intake.client_name || intake.client_primary_email}</Text>
          ) : null}
          {dueText ? (
            <Text
              style={[
                styles.meta,
                { fontSize: 15, marginTop: 4 },
                intake.due_badge === 'overdue' && styles.late,
                intake.due_badge === 'due_tomorrow' && styles.soon,
              ]}
            >
              {dueText}
            </Text>
          ) : null}
          <View style={styles.track}>
            <View style={[styles.trackFill, { width: `${progress.percent}%` }]} />
          </View>
          <Text style={styles.meta}>{formatIntakeProgressLabel(progress)}</Text>
          {main ? (
            <FeedbackTouchable
              style={[form.primaryButton, { marginTop: 16 }, main.off && { opacity: 0.55 }]}
              onPress={main.onPress}
              disabled={busy || main.off}
              loading={busyAction === primary}
              spinnerColor="#fff"
            >
              <Ionicons name={main.icon} size={18} color="#fff" />
              <Text style={form.primaryButtonText}>{main.label}</Text>
            </FeedbackTouchable>
          ) : null}
        </View>

        {toPlace.length > 0 ? (
          <View style={form.card}>
            <Text style={form.cardTitle}>Needs attention ({toPlace.length})</Text>
            <Text style={[form.help, { marginTop: 4, marginBottom: 12 }]}>
              Choose the checklist item each file belongs to.
            </Text>
            {toPlace.map((f) => (
              <View key={f.id} style={styles.block}>
                <TouchableOpacity
                  onPress={() => openFileViewer(f.file_id, f.filename)}
                  style={styles.fileButton}
                  accessibilityRole="button"
                >
                  <Text style={[styles.fileLink, { fontWeight: '600' }]}>{intakeFileLabel(f.filename, f.file_id)}</Text>
                </TouchableOpacity>
                <Text style={styles.meta}>
                  {f.matched_item_label
                    ? `Might be: ${f.matched_item_label}${
                        f.match_confidence != null ? ` (${Math.round(f.match_confidence * 100)}%)` : ''
                      }`
                    : 'No match on the checklist'}
                  {` · ${INTAKE_SOURCE_LABELS[f.source] || f.source}`}
                </Text>
                <View style={styles.actions}>
                  <TouchableOpacity
                    style={[styles.button, styles.buttonFilled]}
                    onPress={() => openAssignPicker(f)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.buttonText, { color: '#fff' }]}>Choose checklist item</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        ) : null}

        <View style={form.card}>
          <Text style={[form.cardTitle, { marginBottom: 12 }]}>Checklist</Text>
          {items.map(renderItem)}
        </View>

        {uploadLink ? (
          <View style={form.card}>
            <Text style={form.cardTitle}>Share with client</Text>
            <View style={styles.actions}>
              <TouchableOpacity style={styles.button} onPress={handleShareLink} accessibilityRole="button">
                <Ionicons name="share-outline" size={18} color={colors.tint} />
                <Text style={[styles.buttonText, { color: colors.tint }]}>Share upload link</Text>
              </TouchableOpacity>
            </View>
            {uploadLink.upload_code ? (
              <View style={{ marginTop: 16 }}>
                <Text style={styles.meta}>Or give them this code to enter at {getUploadToBaseUrl()}</Text>
                <View style={form.row}>
                  <TouchableOpacity
                    style={[form.textButton, form.flex]}
                    onPress={() => copyUploadCode(uploadLink.upload_code!)}
                    accessibilityRole="button"
                    accessibilityLabel={`Copy upload code ${uploadLink.upload_code}`}
                  >
                    <Text style={styles.code}>{uploadLink.upload_code}</Text>
                    <Ionicons name="copy-outline" size={20} color={colors.tint} />
                  </TouchableOpacity>
                  {uploadLink.id ? (
                    <FeedbackTouchable
                      style={form.textButton}
                      onPress={handleRegenerateCode}
                      loading={regeneratingCode}
                      spinnerColor={colors.tint}
                    >
                      <Text style={form.textButtonLabel}>Regenerate</Text>
                    </FeedbackTouchable>
                  ) : null}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={[form.card, { paddingVertical: 4 }]}>
          {intake.schedule?.cadence_summary ? (
            <TouchableOpacity
              style={styles.linkRow}
              onPress={() => router.push(`/intake/schedules/${scheduleId}` as any)}
              disabled={!scheduleId}
              accessibilityRole="button"
              accessibilityLabel="View schedule"
            >
              <Ionicons name="repeat" size={22} color={colors.textSecondary} />
              <View style={form.flex}>
                <Text style={form.optionTitle}>Schedule</Text>
                <Text style={styles.meta}>
                  {intake.schedule.cadence_summary}
                  {intake.schedule.status === 'completed' ? ' (ended)' : ''}
                </Text>
              </View>
              {scheduleId ? <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} /> : null}
            </TouchableOpacity>
          ) : null}
          <View style={styles.linkRow}>
            <Ionicons name="folder-outline" size={22} color={colors.textSecondary} />
            <View style={form.flex}>
              <Text style={form.optionTitle}>Save to</Text>
              <Text style={styles.meta}>
                {intake.save_to_type === 'external'
                  ? intake.save_to_external_folder_path || intake.save_to_external_folder_id || 'External drive'
                  : 'GrabDocs'}
              </Text>
            </View>
          </View>
          {history.length > 0 ? (
            <TouchableOpacity
              style={styles.linkRow}
              onPress={() => setHistoryOpen(!historyOpen)}
              accessibilityRole="button"
              accessibilityState={{ expanded: historyOpen }}
            >
              <Ionicons name="time-outline" size={22} color={colors.textSecondary} />
              <Text style={[form.optionTitle, form.flex]}>Arrival history ({history.length})</Text>
              <Ionicons name={historyOpen ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          ) : null}
          {historyOpen
            ? history.map((f) => (
                <View key={f.id} style={styles.block}>
                  <TouchableOpacity
                    onPress={() => openFileViewer(f.file_id, f.filename)}
                    style={styles.fileButton}
                    accessibilityRole="button"
                  >
                    <Text style={styles.fileLink}>{intakeFileLabel(f.filename, f.file_id)}</Text>
                  </TouchableOpacity>
                  <Text style={styles.meta}>
                    {INTAKE_SOURCE_LABELS[f.source] || f.source} · {f.match_status.replace(/_/g, ' ')}
                  </Text>
                  <Text style={styles.meta}>{formatDate(f.created_at)}</Text>
                  <ExportSyncStatus
                    fileId={f.file_id}
                    statusLabel={f.export_status_label}
                    canRetry={f.export_can_retry}
                    sourceKind="intake"
                    sourceId={intake.id}
                    onRetried={() => reloadAfterMutation()}
                  />
                </View>
              ))
            : null}
        </View>
      </ScrollView>

      <ActionMenuModal
        visible={menuOpen}
        title={intake.title}
        items={menuItems}
        onClose={() => setMenuOpen(false)}
      />

      <AdaptiveListPickerModal
        visible={!!assigningFile}
        onClose={() => setAssigningFile(null)}
        title={`Assign "${intakeFileLabel(assigningFile?.filename, assigningFile?.file_id)}"`}
        itemCount={items.length}
      >
        {items.map((item) => (
          <FeedbackTouchable
            key={item.id}
            style={styles.pickerRow}
            onPress={() => handleAssignFile(item.id)}
            disabled={assignBusyItemId != null}
            loading={assignBusyItemId === item.id}
            spinnerColor={colors.tint}
          >
            <Text style={form.optionTitle}>{item.label}</Text>
            <Text style={styles.meta}>{INTAKE_ITEM_STATUS_LABELS[item.status]}</Text>
          </FeedbackTouchable>
        ))}
      </AdaptiveListPickerModal>

      {viewerFileId != null && (
        <DocumentViewer
          fileId={String(viewerFileId)}
          fileName={viewerFileName}
          fileType={getFileTypeFromFilename(viewerFileName)}
          onClose={() => {
            setViewerFileId(null);
            setViewerFileName('');
          }}
        />
      )}

      {editing ? (
        <IntakeEditSheet
          intake={intake}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reloadAfterMutation();
          }}
        />
      ) : null}

      {savingAsTemplate ? (
        <SaveIntakeTemplateSheet
          defaultName={intake.title}
          items={intake.items || []}
          onClose={() => setSavingAsTemplate(false)}
        />
      ) : null}

      <UploadOptionsModal
        visible={uploadSheet.visible}
        expandNonce={uploadSheet.expandNonce}
        isUploading={uploadingItemId != null}
        onDismiss={dismissUploadModal}
        onFiles={handleUploadFromFiles}
        onCamera={handleUploadFromCamera}
        onGallery={handleUploadFromGallery}
        onLink={handleUploadByLink}
      />
      <ShareAccessSheet
        visible={accessOpen}
        adapter={createIntakeShareAdapter(intake.id)}
        onClose={() => setAccessOpen(false)}
      />
    </SafeAreaView>
  );
}
