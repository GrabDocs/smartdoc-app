import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';

/** Shared building blocks so screens use the same cards, rows, buttons and sheets. */

export const APP_ACCENT = '#2563EB';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

type Accent = {
  /** Solid button color. Must stay readable under white text. */
  fill: string;
  light: string;
  /** Lighter tint, so small text stays readable on dark backgrounds. */
  dark: string;
  tintLight: string;
  tintDark: string;
};

const BLUE: Accent = { fill: APP_ACCENT, light: APP_ACCENT, dark: '#60A5FA', tintLight: '#EFF6FF', tintDark: '#1E2F4D' };

export function useScreenPalette(accent: Accent = BLUE) {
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
      fill: accent.fill,
      accent: colors.isDark ? accent.dark : accent.light,
      tint: colors.isDark ? accent.tintDark : accent.tintLight,
      danger: colors.isDark ? '#F87171' : '#DC2626',
      warning: colors.isDark ? '#FBBF24' : '#B45309',
      success: colors.isDark ? '#4ADE80' : '#15803D',
    }),
    [colors, accent],
  );
}

export type ScreenPalette = ReturnType<typeof useScreenPalette>;

export function dividerStyle(palette: ScreenPalette) {
  return { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border };
}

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
  palette: ScreenPalette;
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
  palette: ScreenPalette;
}) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} hitSlop={12} accessibilityRole="button" accessibilityState={{ disabled }}>
      <Text style={[styles.textAction, { color: disabled ? palette.muted : color ?? palette.accent }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function Card({ children, palette }: { children: React.ReactNode; palette: ScreenPalette }) {
  return <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>{children}</View>;
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  busy,
  palette,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Shows a spinner and blocks presses. */
  busy?: boolean;
  palette: ScreenPalette;
}) {
  const blocked = disabled || busy;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={blocked}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: blocked, busy }}
      style={[styles.button, { backgroundColor: palette.fill }, disabled && !busy && styles.disabled]}
    >
      {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.primaryText}>{label}</Text>}
    </TouchableOpacity>
  );
}

export function SecondaryButton({
  label,
  onPress,
  disabled,
  busy,
  selected,
  color,
  palette,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** Marks the current choice in a group of buttons. */
  selected?: boolean;
  color?: string;
  palette: ScreenPalette;
}) {
  const blocked = disabled || busy;
  const tone = color ?? (selected ? palette.accent : palette.text);
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={blocked}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: blocked, busy, selected }}
      style={[
        styles.button,
        styles.secondary,
        { borderColor: selected ? palette.accent : palette.border, backgroundColor: selected ? palette.tint : palette.card },
        disabled && !busy && styles.disabled,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={tone} /> : (
        <Text numberOfLines={1} style={[styles.secondaryText, { color: tone }]}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

/** Inline message with an optional action. Keeps older content on screen when a refresh fails. */
export function Notice({
  text,
  detail,
  tone = 'warning',
  actionLabel,
  onAction,
  palette,
}: {
  text: string;
  detail?: string | null;
  tone?: 'warning' | 'danger' | 'success' | 'info';
  actionLabel?: string;
  onAction?: () => void;
  palette: ScreenPalette;
}) {
  const color = tone === 'info' ? palette.accent : palette[tone];
  return (
    <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: palette.card, borderColor: palette.border }]}>
      <Ionicons
        name={tone === 'success' ? 'checkmark-circle-outline' : tone === 'info' ? 'information-circle-outline' : 'alert-circle-outline'}
        size={20}
        color={color}
      />
      <View style={styles.noticeBody}>
        <Text style={[styles.noticeText, { color: palette.text }]}>{text}</Text>
        {detail ? <Text style={[styles.noticeDetail, { color: palette.muted }]}>{detail}</Text> : null}
        {actionLabel && onAction ? (
          <View style={styles.noticeAction}><TextAction label={actionLabel} onPress={onAction} palette={palette} /></View>
        ) : null}
      </View>
    </View>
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
  palette: ScreenPalette;
}) {
  return (
    <View style={styles.empty}>
      <Ionicons name={icon} size={36} color={palette.muted} />
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.emptyBody, { color: palette.muted }]}>{body}</Text>
      {actionLabel && onAction ? (
        <View style={styles.emptyAction}>
          <PrimaryButton label={actionLabel} onPress={onAction} palette={palette} />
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
  palette: ScreenPalette;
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

/** Tappable "label … value" row inside a card. */
export function DetailRow({
  icon,
  label,
  value,
  valueColor,
  leading,
  first,
  editable,
  onPress,
  palette,
}: {
  icon: IconName;
  label: string;
  value: string;
  valueColor?: string;
  leading?: React.ReactNode;
  first?: boolean;
  editable: boolean;
  onPress: () => void;
  palette: ScreenPalette;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={!editable}
      accessibilityRole={editable ? 'button' : undefined}
      accessibilityLabel={`${label}, ${value}`}
      style={[styles.detailRow, !first && dividerStyle(palette)]}
    >
      <Ionicons name={icon} size={18} color={palette.muted} />
      <Text style={[styles.detailLabel, { color: palette.muted }]}>{label}</Text>
      <View style={styles.detailValue}>
        {leading}
        <Text numberOfLines={1} style={[styles.detailText, { color: valueColor ?? palette.text }]}>{value}</Text>
      </View>
      {editable ? <Ionicons name="chevron-forward" size={16} color={palette.muted} /> : null}
    </TouchableOpacity>
  );
}

/** Icon, title and optional second line. Shows a chevron when it opens something. */
export function ListRow({
  icon,
  title,
  detail,
  detailLines = 2,
  color,
  first,
  onPress,
  disabled,
  busy,
  trailing,
  palette,
}: {
  icon?: IconName;
  title: string;
  detail?: string | null;
  detailLines?: number;
  /** Tints the icon and title, e.g. for a destructive action. */
  color?: string;
  first?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** Replaces the chevron. */
  trailing?: React.ReactNode;
  palette: ScreenPalette;
}) {
  const blocked = disabled || busy;
  const end = busy ? <ActivityIndicator size="small" color={palette.muted} /> : trailing !== undefined ? trailing : onPress && !color ? (
    <Ionicons name="chevron-forward" size={16} color={palette.muted} />
  ) : null;
  const body = (
    <>
      {icon ? <Ionicons name={icon} size={20} color={color ?? palette.muted} /> : null}
      <View style={styles.listBody}>
        <Text numberOfLines={2} style={[styles.listTitle, { color: color ?? palette.text }]}>{title}</Text>
        {detail ? <Text numberOfLines={detailLines} style={[styles.listDetail, { color: palette.muted }]}>{detail}</Text> : null}
      </View>
    </>
  );
  // Buttons passed as `trailing` stay outside the row's own button so both can be reached.
  return (
    <View style={[styles.listRow, !first && dividerStyle(palette), disabled && styles.disabled]}>
      {onPress ? (
        <TouchableOpacity onPress={onPress} disabled={blocked} accessibilityRole="button" accessibilityState={{ disabled: blocked, busy }} style={styles.listMain}>
          {body}
        </TouchableOpacity>
      ) : <View style={styles.listMain}>{body}</View>}
      {end}
    </View>
  );
}

export function SwitchRow({
  title,
  detail,
  value,
  onChange,
  disabled,
  first,
  palette,
}: {
  title: string;
  detail?: string | null;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  first?: boolean;
  palette: ScreenPalette;
}) {
  const colors = useThemeColors();
  return (
    <ListRow
      first={first}
      title={title}
      detail={detail}
      detailLines={4}
      palette={palette}
      trailing={(
        <Switch
          value={value}
          onValueChange={onChange}
          disabled={disabled}
          accessibilityLabel={title}
          trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
          ios_backgroundColor={colors.switchTrackOff}
          thumbColor={colors.switchThumbAndroid(value)}
        />
      )}
    />
  );
}

/** Small status label. */
export function Badge({ label, tone = 'muted', palette }: { label: string; tone?: 'muted' | 'accent' | 'success' | 'warning' | 'danger'; palette: ScreenPalette }) {
  return (
    <View style={[styles.badge, { backgroundColor: palette.track }]}>
      <Text numberOfLines={1} style={[styles.badgeText, { color: palette[tone] }]}>{label}</Text>
    </View>
  );
}

/** Bottom sheet used for pickers, menus and short forms. */
export function Sheet({
  visible,
  title,
  onClose,
  onDismissed,
  footer,
  palette,
  presentation = 'modal',
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** iOS only: runs once the sheet has finished closing. */
  onDismissed?: () => void;
  footer?: React.ReactNode;
  palette: ScreenPalette;
  /** overlay stays in the parent sheet so an expanded list can remain visible. */
  presentation?: 'modal' | 'overlay';
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const body = (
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
  );
  if (presentation === 'overlay') {
    if (!visible) return null;
    return (
      <View style={styles.sheetOverlay} pointerEvents="auto">
        {body}
      </View>
    );
  }
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} onDismiss={onDismissed}>
      {body}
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
  disabled,
  palette,
}: {
  label: string;
  detail?: string | null;
  selected?: boolean;
  onPress: () => void;
  leading?: React.ReactNode;
  color?: string;
  disabled?: boolean;
  palette: ScreenPalette;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      style={[styles.option, disabled && styles.disabled]}
    >
      {leading}
      <View style={styles.optionBody}>
        <Text numberOfLines={2} style={[styles.optionText, { color: color ?? palette.text }, selected && styles.optionSelected]}>{label}</Text>
        {detail ? <Text numberOfLines={2} style={[styles.optionDetail, { color: palette.muted }]}>{detail}</Text> : null}
      </View>
      {selected ? <Ionicons name="checkmark" size={20} color={palette.accent} /> : null}
    </TouchableOpacity>
  );
}

/** Icon row for action menus inside a sheet. */
export function SheetAction({ icon, ...option }: { icon: IconName } & Omit<React.ComponentProps<typeof SheetOption>, 'leading' | 'selected'>) {
  return <SheetOption {...option} leading={<Ionicons name={icon} size={20} color={option.color ?? option.palette.muted} />} />;
}

export function fieldStyle(palette: ScreenPalette) {
  return [styles.field, { borderColor: palette.border, color: palette.text }];
}

export const kitStyles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 },
  content: { paddingHorizontal: 16, paddingTop: 8 },
  section: { marginBottom: 24 },
  loading: { marginTop: 48 },
  /** Supporting text under a section title or card. */
  note: { fontSize: 14, lineHeight: 20, paddingHorizontal: 4 },
  caption: { fontSize: 13, fontWeight: '500', marginBottom: 6 },
  help: { fontSize: 13, lineHeight: 18, marginTop: 8 },
  buttonRow: { flexDirection: 'row', gap: 8 },
});

const styles = StyleSheet.create({
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 8, paddingHorizontal: 4 },
  sectionTitle: { flexShrink: 1, fontSize: 16, fontWeight: '700' },
  sectionCount: { fontSize: 14, fontWeight: '500' },
  sectionActions: { flexDirection: 'row', gap: 20, marginLeft: 'auto' },
  textAction: { fontSize: 14, fontWeight: '600' },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: 'hidden' },
  disabled: { opacity: 0.45 },

  button: { borderRadius: 10, minHeight: 46, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  secondary: { borderWidth: 1, paddingHorizontal: 14 },
  secondaryText: { fontSize: 15, fontWeight: '600' },

  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 16 },
  noticeBody: { flex: 1, minWidth: 0 },
  noticeText: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  noticeDetail: { fontSize: 14, lineHeight: 19, marginTop: 2 },
  noticeAction: { alignItems: 'flex-start', marginTop: 8 },

  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 17, fontWeight: '600', marginTop: 12, textAlign: 'center' },
  emptyBody: { fontSize: 14, lineHeight: 20, marginTop: 4, textAlign: 'center' },
  emptyAction: { marginTop: 20 },

  segments: { flexDirection: 'row', padding: 3, borderRadius: 10 },
  segment: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 8, paddingHorizontal: 6 },
  segmentText: { fontSize: 14, fontWeight: '600' },

  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingHorizontal: 14, paddingVertical: 8 },
  detailLabel: { fontSize: 15 },
  detailValue: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  detailText: { flexShrink: 1, fontSize: 15, fontWeight: '500' },

  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 14 },
  listMain: { flex: 1, minWidth: 0, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 14, paddingVertical: 12 },
  listBody: { flex: 1, minWidth: 0 },
  listTitle: { fontSize: 16, lineHeight: 21, fontWeight: '500' },
  listDetail: { fontSize: 13, lineHeight: 18, marginTop: 2 },

  badge: { alignSelf: 'flex-start', maxWidth: '100%', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '600' },

  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  sheetOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 30 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { maxHeight: '85%', borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, paddingTop: 8 },
  sheetTitle: { flex: 1, fontSize: 18, fontWeight: '700' },
  sheetClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { paddingHorizontal: 20, paddingBottom: 8 },
  sheetFooter: { gap: 8, paddingHorizontal: 20, paddingTop: 12 },

  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 8 },
  optionBody: { flex: 1, minWidth: 0 },
  optionText: { fontSize: 16 },
  optionSelected: { fontWeight: '600' },
  optionDetail: { fontSize: 13, lineHeight: 18, marginTop: 1 },

  field: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
});
