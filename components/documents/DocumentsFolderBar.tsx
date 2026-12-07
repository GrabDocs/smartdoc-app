import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { BreadcrumbItem, FolderRowModel } from '../../types/folder';
import ActionMenuModal from '../ActionMenuModal';
import FolderBreadcrumb from '../folders/FolderBreadcrumb';
import FolderListItem from '../folders/FolderListItem';

interface Props {
  breadcrumb: BreadcrumbItem[];
  folders: FolderRowModel[];
  loading?: boolean;
  sortBy?: string;
  onSortPress?: () => void;
  selecting?: boolean;
  selectedCount?: number;
  onSelectPress?: () => void;
  onShareSelected?: () => void;
  onBreadcrumbPress: (index: number) => void;
  onOpenFolder: (folderId: number) => void;
  onFolderMenuPress?: (folder: FolderRowModel) => void;
  onNewFolder: () => void;
  onFileUpload?: () => void;
  onFolderUpload?: () => void;
  /** New folder and uploads. Hidden when the open folder is view only. */
  canAdd?: boolean;
  /** Download the folder currently open (hidden at My Files root). */
  onDownloadFolder?: () => void;
}

export default function DocumentsFolderBar({
  breadcrumb,
  folders,
  loading,
  sortBy,
  onSortPress,
  selecting,
  selectedCount = 0,
  onSelectPress,
  onShareSelected,
  onBreadcrumbPress,
  onOpenFolder,
  onFolderMenuPress,
  onNewFolder,
  onFileUpload,
  onFolderUpload,
  canAdd = true,
  onDownloadFolder,
}: Props) {
  const colors = useThemeColors();
  const [actionsOpen, setActionsOpen] = useState(false);
  const iconColor = colors.text;

  return (
    <View style={styles.wrap}>
      <View style={styles.toolbar}>
        <View style={styles.breadcrumbWrap}>
          <FolderBreadcrumb items={breadcrumb} onPress={onBreadcrumbPress} />
        </View>
        <TouchableOpacity
          onPress={() => setActionsOpen(true)}
          style={styles.newBtn}
          accessibilityLabel="Actions"
          accessibilityRole="button"
        >
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />
        </TouchableOpacity>
      </View>
      <ActionMenuModal
        visible={actionsOpen}
        title="Actions"
        onClose={() => setActionsOpen(false)}
        items={[
          ...(onSelectPress
            ? [{
                id: 'select',
                label: selecting ? 'Done' : 'Select',
                icon: 'checkmark-circle-outline' as const,
                iconColor,
                onPress: onSelectPress,
              }]
            : []),
          ...(sortBy && onSortPress
            ? [{
                id: 'sort',
                label: `Sort · ${sortBy.charAt(0).toUpperCase()}${sortBy.slice(1)}`,
                icon: 'swap-vertical-outline' as const,
                iconColor,
                onPress: onSortPress,
              }]
            : []),
          ...(onDownloadFolder
            ? [{
                id: 'download',
                label: 'Download',
                icon: 'download-outline' as const,
                iconColor,
                onPress: onDownloadFolder,
              }]
            : []),
          ...(canAdd
            ? [
                {
                  id: 'new-folder',
                  label: 'New folder',
                  icon: 'folder-outline' as const,
                  iconColor,
                  onPress: onNewFolder,
                },
                ...(onFileUpload
                  ? [{
                      id: 'file-upload',
                      label: 'File upload',
                      icon: 'document-outline' as const,
                      iconColor,
                      onPress: onFileUpload,
                    }]
                  : []),
                ...(onFolderUpload
                  ? [{
                      id: 'folder-upload',
                      label: 'Folder upload',
                      icon: 'folder-open-outline' as const,
                      iconColor,
                      onPress: onFolderUpload,
                    }]
                  : []),
              ]
            : []),
        ]}
      />
      {selecting ? (
        <View style={styles.selectionBar}>
          <Text style={[styles.selectionCount, { color: colors.text }]}>
            {selectedCount} selected
          </Text>
          <View style={styles.selectionActions}>
            {onSelectPress ? (
              <TouchableOpacity
                onPress={onSelectPress}
                accessibilityLabel="Done selecting"
                accessibilityRole="button"
              >
                <Text style={[styles.selectionShare, { color: colors.primary || '#007AFF' }]}>Done</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              onPress={onShareSelected}
              disabled={selectedCount === 0}
              accessibilityLabel="Share selected files"
              accessibilityRole="button"
            >
              <Text
                style={[
                  styles.selectionShare,
                  { color: selectedCount === 0 ? '#999' : colors.primary || '#007AFF' },
                ]}
              >
                Share
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {loading && folders.length === 0 ? (
        <ActivityIndicator style={{ marginVertical: 12 }} color={colors.primary} />
      ) : folders.length > 0 ? (
        <View style={styles.foldersSection}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.foldersScrollContent}
            nestedScrollEnabled
          >
            {folders.map((folder) => (
              <FolderListItem
                key={folder.id}
                folder={folder}
                variant="tile"
                onPress={() => onOpenFolder(folder.id)}
                onMenuPress={onFolderMenuPress ? () => onFolderMenuPress(folder) : undefined}
              />
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingBottom: 6 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 8,
  },
  breadcrumbWrap: {
    flex: 1,
    minWidth: 0,
  },
  selectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 2,
  },
  selectionCount: {
    fontWeight: '600',
    fontSize: 13,
  },
  selectionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  selectionShare: {
    fontWeight: '600',
    fontSize: 13,
  },
  newBtn: { padding: 6 },
  foldersSection: { marginTop: 3 },
  foldersScrollContent: {
    paddingHorizontal: 14,
    paddingBottom: 4,
  },
});
