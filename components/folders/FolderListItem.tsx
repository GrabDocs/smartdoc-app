import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import { folderIconColors, SHARED_FOLDER_ICON_COLOR } from '../../constants/folderTheme';
import type { FolderRowModel } from '../../types/folder';

interface Props {
  folder: FolderRowModel;
  onPress: () => void;
  onLongPress?: () => void;
  onMenuPress?: () => void;
  /** Horizontal tile for folder carousel; default is full-width list row */
  variant?: 'list' | 'tile';
}

export default function FolderListItem({
  folder,
  onPress,
  onLongPress,
  onMenuPress,
  variant = 'list',
}: Props) {
  const colors = useThemeColors();
  const incoming = !!folder.is_shared;
  const sharedOut = !!folder.has_shares && !incoming;
  const icon = folderIconColors(incoming || sharedOut);
  const shareHint = folder.is_shared
    ? folder.share_permission === 'edit'
      ? 'Shared with you · can edit'
      : 'Shared with you'
    : null;
  const sub =
    shareHint ||
    (folder.subfolder_count != null || folder.file_count != null
      ? `${folder.subfolder_count ?? 0} · ${folder.file_count ?? 0}`
      : undefined);

  if (variant === 'tile') {
    return (
      <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {onMenuPress ? (
          <TouchableOpacity
            style={styles.tileKebab}
            onPress={onMenuPress}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel={`Actions for folder ${folder.name}`}
            accessibilityRole="button"
          >
            <Ionicons name="ellipsis-vertical" size={14} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={styles.tileBody}
          onPress={onPress}
          onLongPress={onMenuPress ?? onLongPress}
          delayLongPress={400}
          accessibilityRole="button"
          accessibilityLabel={
            incoming
              ? `Open shared folder ${folder.name}`
              : sharedOut
                ? `Open folder you shared ${folder.name}`
                : `Open folder ${folder.name}`
          }
        >
          <View style={[styles.tileIconWrap, { backgroundColor: icon.backgroundColor }]}>
            <MaterialCommunityIcons name="folder" size={24} color={icon.color} />
            {incoming ? <ShareDent foldColor={SHARED_FOLDER_ICON_COLOR} cutColor={colors.card} /> : null}
          </View>
          <Text
            style={[styles.tileName, { color: colors.text }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {folder.name}
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <TouchableOpacity
        style={styles.rowPressable}
        onPress={onPress}
        onLongPress={onMenuPress ?? onLongPress}
        delayLongPress={400}
        accessibilityRole="button"
        accessibilityLabel={
          incoming
            ? `Open shared folder ${folder.name}`
            : sharedOut
              ? `Open folder you shared ${folder.name}`
              : `Open folder ${folder.name}`
        }
      >
        <View style={[styles.iconWrap, { backgroundColor: icon.backgroundColor }]}>
          <MaterialCommunityIcons name="folder" size={22} color={icon.color} />
          {incoming ? <ShareDent foldColor={SHARED_FOLDER_ICON_COLOR} cutColor={colors.card} /> : null}
        </View>
        <View style={styles.body}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1} ellipsizeMode="tail">
            {folder.name}
          </Text>
          {sub ? (
            <Text style={[styles.sub, { color: colors.textSecondary }]} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
      </TouchableOpacity>
      {onMenuPress ? (
        <ListKebab onPress={onMenuPress} />
      ) : (
        <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
      )}
    </View>
  );
}

/** Folded corner on the icon box. The card color bites the corner; a thin edge stays visible. */
function ShareDent({ foldColor, cutColor }: { foldColor: string; cutColor: string }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={StyleSheet.absoluteFill}
    >
      <View style={[styles.dentFold, { borderTopColor: foldColor }]} />
      <View style={[styles.dentCut, { borderTopColor: cutColor }]} />
    </View>
  );
}

function ListKebab({ onPress }: { onPress: () => void }) {
  const colors = useThemeColors();
  return (
    <TouchableOpacity
      onPress={onPress}
      style={styles.listKebab}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel="Folder actions"
    >
      <Ionicons name="ellipsis-vertical" size={18} color={colors.textSecondary} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginBottom: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    minWidth: 0,
  },
  listKebab: {
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    overflow: 'hidden',
  },
  dentFold: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 0,
    height: 0,
    borderStyle: 'solid',
    borderTopWidth: 14,
    borderLeftWidth: 14,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftColor: 'transparent',
  },
  dentCut: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 0,
    height: 0,
    borderStyle: 'solid',
    borderTopWidth: 9,
    borderLeftWidth: 9,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftColor: 'transparent',
  },
  body: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '500' },
  sub: { fontSize: 12, marginTop: 2 },
  tile: {
    width: 96,
    paddingVertical: 10,
    paddingHorizontal: 9,
    marginRight: 9,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    position: 'relative',
  },
  tileKebab: {
    position: 'absolute',
    top: 3,
    right: 3,
    zIndex: 1,
    padding: 4,
  },
  tileBody: {
    alignItems: 'center',
    width: '100%',
  },
  tileIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
    overflow: 'hidden',
  },
  tileName: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    width: '100%',
  },
  tileSub: {
    fontSize: 10,
    marginTop: 2,
    textAlign: 'center',
    width: '100%',
  },
});
