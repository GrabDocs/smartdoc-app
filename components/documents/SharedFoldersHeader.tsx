import { MaterialCommunityIcons } from '@expo/vector-icons';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { SHARED_FOLDER_ICON_COLOR } from '../../constants/folderTheme';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiClient } from '../../services/api';
import {
  getFoldersSharedWithMe,
  respondToFolderShare,
  type PendingFolderInvite,
  type SharedFolderSummary,
} from '../../services/folderApi';

export type SharedFoldersHeaderHandle = { reload: () => Promise<void> };

interface Props {
  search: string;
  /** Open an accepted shared folder in My Files. */
  onOpenFolder?: (folderId: number) => void;
}

const permissionLabel = (p?: string | null) => {
  if (p === 'edit' || p === 'editor') return 'Can edit';
  if (p === 'download' || p === 'viewer') return 'Can view & download';
  return 'Can view';
};

/** Folder invites (accept / decline) and accepted shared folders, shown above shared files. */
const SharedFoldersHeader = forwardRef<SharedFoldersHeaderHandle, Props>(function SharedFoldersHeader(
  { search, onOpenFolder },
  ref
) {
  const colors = useThemeColors();
  const [folders, setFolders] = useState<SharedFolderSummary[]>([]);
  const [pending, setPending] = useState<PendingFolderInvite[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const data = await getFoldersSharedWithMe(apiClient.client);
      setFolders(data.folders);
      setPending(data.pending);
    } catch {
      // Shared files still render; folder shares simply stay empty.
    }
  }, []);

  useImperativeHandle(ref, () => ({ reload }), [reload]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const respond = async (invite: PendingFolderInvite, action: 'accept' | 'reject') => {
    const key = `${invite.kind}-${invite.share_id}`;
    setBusy(key);
    try {
      await respondToFolderShare(apiClient.client, invite.kind, invite.share_id, action);
      Toast.show({
        type: 'success',
        text1: action === 'accept' ? `"${invite.folder_name}" added to My Files` : 'Invite declined',
      });
      await reload();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: e?.response?.data?.error || 'Something went wrong' });
    } finally {
      setBusy(null);
    }
  };

  const q = search.trim().toLowerCase();
  const visiblePending = q ? pending.filter((p) => p.folder_name.toLowerCase().includes(q)) : pending;
  const visibleFolders = q
    ? folders.filter((f) => f.name.toLowerCase().includes(q) || (f.owner?.name || '').toLowerCase().includes(q))
    : folders;

  if (!visiblePending.length && !visibleFolders.length) return null;

  return (
    <View style={styles.root}>
      {visiblePending.length > 0 && (
        <>
          <Text style={[styles.heading, { color: colors.text }]}>Folder invites</Text>
          {visiblePending.map((p) => {
            const key = `${p.kind}-${p.share_id}`;
            return (
              <View key={key} style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <MaterialCommunityIcons name="folder-account-outline" size={26} color={SHARED_FOLDER_ICON_COLOR} />
                <View style={styles.rowText}>
                  <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                    {p.folder_name}
                  </Text>
                  <Text style={[styles.detail, { color: colors.textSecondary }]} numberOfLines={1}>
                    {p.sender?.name || 'Someone'} · {permissionLabel(p.permission)}
                  </Text>
                </View>
                {busy === key ? (
                  <ActivityIndicator color={colors.primary} />
                ) : (
                  <View style={styles.actions}>
                    <TouchableOpacity
                      onPress={() => void respond(p, 'reject')}
                      style={[styles.btn, { borderColor: colors.border }]}
                      accessibilityLabel={`Decline ${p.folder_name}`}
                    >
                      <Text style={[styles.btnText, { color: colors.text }]}>Decline</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => void respond(p, 'accept')}
                      style={[styles.btn, styles.btnPrimary, { backgroundColor: colors.primary }]}
                      accessibilityLabel={`Accept ${p.folder_name}`}
                    >
                      <Text style={[styles.btnText, { color: '#fff' }]}>Accept</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })}
        </>
      )}
      {visibleFolders.length > 0 && (
        <>
          <Text style={[styles.heading, { color: colors.text }]}>Folders</Text>
          {visibleFolders.map((f) => (
            <TouchableOpacity
              key={f.id}
              disabled={!onOpenFolder}
              onPress={() => onOpenFolder?.(f.id)}
              style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <MaterialCommunityIcons name="folder-account-outline" size={26} color={SHARED_FOLDER_ICON_COLOR} />
              <View style={styles.rowText}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                  {f.name}
                </Text>
                <Text style={[styles.detail, { color: colors.textSecondary }]} numberOfLines={1}>
                  {f.owner?.name || 'Owner'} · {permissionLabel(f.share_permission)}
                </Text>
              </View>
            </TouchableOpacity>
          ))}
        </>
      )}
      <Text style={[styles.heading, { color: colors.text }]}>Files</Text>
    </View>
  );
});

export default SharedFoldersHeader;

const styles = StyleSheet.create({
  root: { gap: 8, marginBottom: 8 },
  heading: { fontSize: 14, fontWeight: '600', marginTop: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowText: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '600' },
  detail: { fontSize: 12, marginTop: 2 },
  actions: { flexDirection: 'row', gap: 8 },
  btn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  btnPrimary: { borderWidth: 0 },
  btnText: { fontSize: 13, fontWeight: '600' },
});
