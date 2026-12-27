/**
 * Header and page bar for placing fields on a document.
 *
 * Uses RNGH TouchableOpacity so taps stay reliable after field gestures
 * (RN touchables inside GestureHandlerRootView can intermittently ignore presses).
 */

import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TouchableOpacity } from 'react-native-gesture-handler';
import type { PrepareEditorActions, PrepareEditorState } from '../../../hooks/usePrepareEditor';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { MAX_ZOOM } from '../../../utils/fillable';
import AppBackButton from '../../AppBackButton';
import AppHeaderTitle from '../../AppHeaderTitle';
import { FeedbackTouchable } from '../../FeedbackTouchable';
import FileNameText from '../../FileNameText';

interface Props {
  editor: PrepareEditorState & PrepareEditorActions;
  onBack: () => void;
  onDone: () => void;
}

function fieldCount(n: number): string {
  return n === 1 ? '1 field' : `${n} fields`;
}

export default function PrepareTopBar({ editor, onBack, onDone }: Props) {
  const colors = useThemeColors();
  const {
    canUndo, canRedo, undo, redo,
    currentPage, totalPages, goToPage, setScrollPos,
    zoomLevel, setZoomLevel,
    currentPageFields, fields, isSaving, templateName,
  } = editor;

  const openPage = (page: number) => {
    goToPage(page);
    setScrollPos({ x: 0, y: 0 });
  };

  const iconButton = (
    icon: React.ComponentProps<typeof Ionicons>['name'],
    label: string,
    enabled: boolean,
    onPress: () => void,
  ) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={!enabled || isSaving}
      style={styles.iconButton}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled || isSaving }}
    >
      {/* RNGH touchables keep their first opacity, so dim the icon instead. */}
      <View style={{ opacity: enabled && !isSaving ? 1 : 0.3 }}>
        <Ionicons name={icon} size={22} color={colors.text} />
      </View>
    </TouchableOpacity>
  );

  const countText = !fields.length
    ? 'No fields yet'
    : totalPages > 1
      ? `${fieldCount(currentPageFields.length)} here, ${fields.length} in total`
      : fieldCount(fields.length);

  return (
    <View style={{ backgroundColor: colors.headerBackground }}>
      <View style={styles.header}>
        <AppBackButton onPress={onBack} />
        <View style={styles.titleWrap}>
          <AppHeaderTitle size={20} fill={false}>
            Place fields
          </AppHeaderTitle>
          <FileNameText
            name={templateName}
            style={[styles.small, { color: colors.textSecondary }]}
          />
        </View>
        {iconButton('arrow-undo-outline', 'Undo', canUndo, undo)}
        {iconButton('arrow-redo-outline', 'Redo', canRedo, redo)}
        <FeedbackTouchable
          style={[styles.done, { backgroundColor: colors.primary }]}
          onPress={onDone}
          loading={isSaving}
          spinnerColor="#fff"
          accessibilityRole="button"
          accessibilityLabel="Done, save fields"
        >
          <Text style={styles.doneText}>Done</Text>
        </FeedbackTouchable>
      </View>

      <View style={[styles.pageBar, { borderColor: colors.border }]}>
        <View style={styles.group}>
          {totalPages > 1
            ? iconButton('chevron-back', 'Previous page', currentPage > 0, () =>
                openPage(currentPage - 1),
              )
            : null}
          <View style={styles.pageText}>
            <Text style={[styles.page, { color: colors.text }]}>
              Page {currentPage + 1} of {totalPages || 1}
            </Text>
            <Text style={[styles.small, { color: colors.textSecondary }]}>{countText}</Text>
          </View>
          {totalPages > 1
            ? iconButton('chevron-forward', 'Next page', currentPage < totalPages - 1, () =>
                openPage(currentPage + 1),
              )
            : null}
        </View>
        <View style={styles.group}>
          {iconButton('remove', 'Zoom out', zoomLevel > 1, () =>
            setZoomLevel(Math.max(1, zoomLevel - 0.5)),
          )}
          {iconButton('add', 'Zoom in', zoomLevel < MAX_ZOOM, () => setZoomLevel(zoomLevel + 0.5))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, minHeight: 56 },
  titleWrap: { flex: 1, minWidth: 0, marginLeft: 4 },
  small: { fontSize: 13 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  done: {
    minHeight: 40,
    minWidth: 68,
    marginLeft: 4,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  pageBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    minHeight: 48,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  group: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  pageText: { paddingHorizontal: 6, flexShrink: 1 },
  page: { fontSize: 14, fontWeight: '600' },
});
