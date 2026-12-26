import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';

export const TASK_ACCENT = '#7C3AED';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function useTaskPalette() {
  const colors = useThemeColors();
  return useMemo(
    () => ({
      isDark: colors.isDark,
      text: colors.text,
      muted: colors.textSecondary,
      border: colors.border,
      card: colors.card,
      screen: colors.isDark ? colors.background : colors.surface,
      track: colors.isDark ? colors.surface : '#ECEDF0',
      segment: colors.isDark ? '#48484A' : '#FFFFFF',
      // Lighter tints in dark mode keep small text readable.
      accent: colors.isDark ? '#A78BFA' : TASK_ACCENT,
      danger: colors.isDark ? '#F87171' : '#DC2626',
      warning: colors.isDark ? '#FBBF24' : '#B45309',
    }),
    [colors],
  );
}

export type TaskPalette = ReturnType<typeof useTaskPalette>;

export function SectionHeader({
  label,
  count,
  color,
  palette,
  children,
}: {
  label: string;
  count?: number;
  color?: string;
  palette: TaskPalette;
  /** Actions shown at the right edge. */
  children?: React.ReactNode;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: color ?? palette.text }]}>{label}</Text>
      {count != null ? <Text style={[styles.sectionCount, { color: palette.muted }]}>{count}</Text> : null}
      {children ? <View style={styles.sectionActions}>{children}</View> : null}
    </View>
  );
}

export function TextAction({
  label,
  onPress,
  color,
  disabled,
  palette,
}: {
  label: string;
  onPress: () => void;
  color?: string;
  disabled?: boolean;
  palette: TaskPalette;
}) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} hitSlop={12} accessibilityRole="button">
      <Text style={[styles.textAction, { color: disabled ? palette.muted : color ?? palette.accent }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function Card({ children, palette }: { children: React.ReactNode; palette: TaskPalette }) {
  return <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>{children}</View>;
}

export function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={[styles.primaryButton, disabled && styles.disabled]}
    >
      <Text style={styles.primaryButtonText}>{label}</Text>
    </TouchableOpacity>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  palette,
}: {
  icon: IconName;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  palette: TaskPalette;
}) {
  return (
    <View style={styles.empty}>
      <Ionicons name={icon} size={36} color={palette.muted} />
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.emptyBody, { color: palette.muted }]}>{body}</Text>
      {actionLabel && onAction ? (
        <View style={styles.emptyAction}>
          <PrimaryButton label={actionLabel} onPress={onAction} />
        </View>
      ) : null}
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  palette,
}: {
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
  palette: TaskPalette;
}) {
  return (
    <View style={[styles.segments, { backgroundColor: palette.track }]}>
      {options.map((option) => {
        const selected = option.key === value;
        return (
          <TouchableOpacity
            key={option.key}
            onPress={() => onChange(option.key)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            style={[styles.segment, selected && { backgroundColor: palette.segment }]}
          >
            <Text numberOfLines={1} style={[styles.segmentText, { color: selected ? palette.text : palette.muted }]}>{option.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/** Bottom sheet used for every picker on the task page. */
export function TaskSheet({
  visible,
  title,
  onClose,
  footer,
  palette,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  footer?: React.ReactNode;
  palette: TaskPalette;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.sheetRoot}>
        <TouchableOpacity
          style={[StyleSheet.absoluteFill, styles.scrim]}
          activeOpacity={1}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View style={[styles.sheet, { backgroundColor: palette.card, paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.sheetHeader}>
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.sheetTitle, { color: palette.text }]}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={styles.sheetClose} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={palette.muted} />
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetContent}>
            {children}
          </ScrollView>
          {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function SheetOption({
  label,
  detail,
  selected,
  onPress,
  leading,
  color,
  palette,
}: {
  label: string;
  detail?: string | null;
  selected?: boolean;
  onPress: () => void;
  leading?: React.ReactNode;
  color?: string;
  palette: TaskPalette;
}) {
  return (
    <TouchableOpacity onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }} style={styles.option}>
      {leading}
      <View style={styles.optionBody}>
        <Text numberOfLines={2} style={[styles.optionText, { color: color ?? palette.text }, selected && styles.optionSelected]}>{label}</Text>
        {detail ? <Text numberOfLines={1} style={[styles.optionDetail, { color: palette.muted }]}>{detail}</Text> : null}
      </View>
      {selected ? <Ionicons name="checkmark" size={20} color={palette.accent} /> : null}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 8, paddingHorizontal: 4 },
  sectionTitle: { flexShrink: 1, fontSize: 16, fontWeight: '700' },
  sectionCount: { fontSize: 14, fontWeight: '500' },
  sectionActions: { flexDirection: 'row', gap: 20, marginLeft: 'auto' },
  textAction: { fontSize: 14, fontWeight: '600' },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: 'hidden' },
  disabled: { opacity: 0.45 },

  primaryButton: { backgroundColor: TASK_ACCENT, borderRadius: 10, minHeight: 46, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },

  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 17, fontWeight: '600', marginTop: 12, textAlign: 'center' },
  emptyBody: { fontSize: 14, lineHeight: 20, marginTop: 4, textAlign: 'center' },
  emptyAction: { marginTop: 20 },

  segments: { flexDirection: 'row', padding: 3, borderRadius: 10 },
  segment: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 8, paddingHorizontal: 6 },
  segmentText: { fontSize: 14, fontWeight: '600' },

  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  scrim: { backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { maxHeight: '85%', borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, paddingTop: 8 },
  sheetTitle: { flex: 1, fontSize: 18, fontWeight: '700' },
  sheetClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { paddingHorizontal: 20, paddingBottom: 8 },
  sheetFooter: { paddingHorizontal: 20, paddingTop: 12 },

  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 8 },
  optionBody: { flex: 1, minWidth: 0 },
  optionText: { fontSize: 16 },
  optionSelected: { fontWeight: '600' },
  optionDetail: { fontSize: 13, marginTop: 1 },
});
