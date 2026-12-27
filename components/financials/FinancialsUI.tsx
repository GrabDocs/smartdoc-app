import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import { compactMoney, formatMoney, initialsOf } from '../../utils/financialsAnalytics';

type IconName = keyof typeof Ionicons.glyphMap;

export const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#64748b'];

export const STATUS_COLORS: Record<string, string> = {
  Paid: '#10b981',
  Partial: '#f59e0b',
  Unpaid: '#ef4444',
  Overdue: '#ef4444',
};

function usePalette() {
  const colors = useThemeColors();
  return {
    ...colors,
    track: colors.isDark ? 'rgba(255,255,255,0.08)' : '#eef2f7',
    soft: colors.isDark ? 'rgba(59,130,246,0.18)' : colors.primaryLight,
  };
}

export function FinancialCard({
  title,
  subtitle,
  action,
  children,
  flush,
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  flush?: boolean;
}) {
  const c = usePalette();
  return (
    <View style={[s.card, { backgroundColor: c.card, borderColor: c.border }, flush && s.cardFlush]}>
      {title ? (
        <View style={[s.cardHeader, flush && s.cardHeaderFlush]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.cardTitle, { color: c.text }]}>{title}</Text>
            {subtitle ? <Text style={[s.cardSubtitle, { color: c.textSecondary }]}>{subtitle}</Text> : null}
          </View>
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  compact,
}: {
  options: { value: T; label: string; icon?: IconName }[];
  value: T | null;
  onChange: (value: T) => void;
  compact?: boolean;
}) {
  const c = usePalette();
  return (
    <View style={[s.segmented, { backgroundColor: c.track }]} accessibilityRole="tablist">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <TouchableOpacity
            key={o.value}
            style={[s.segment, compact && s.segmentCompact, active && [s.segmentActive, { backgroundColor: c.isDark ? 'rgba(255,255,255,0.14)' : c.card }]]}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            activeOpacity={0.8}
          >
            {o.icon ? <Ionicons name={o.icon} size={16} color={active ? c.tint : c.textSecondary} /> : null}
            <Text
              style={[s.segmentText, compact && { fontSize: 13 }, { color: active ? c.text : c.textSecondary }]}
              numberOfLines={1}
            >
              {o.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function FilterChip({
  label,
  icon,
  active,
  onPress,
  onClear,
}: {
  label: string;
  icon?: IconName;
  active?: boolean;
  onPress: () => void;
  onClear?: () => void;
}) {
  const c = usePalette();
  const fg = active ? c.tint : c.textSecondary;
  return (
    <TouchableOpacity
      style={[s.chip, { backgroundColor: active ? c.soft : c.card, borderColor: active ? c.tint : c.border }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {icon ? <Ionicons name={icon} size={14} color={fg} /> : null}
      <Text style={[s.chipText, { color: active ? c.tint : c.text }]} numberOfLines={1}>
        {label}
      </Text>
      {onClear ? (
        <TouchableOpacity onPress={onClear} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Clear ${label}`}>
          <Ionicons name="close-circle" size={16} color={fg} />
        </TouchableOpacity>
      ) : (
        <Ionicons name="chevron-down" size={13} color={fg} />
      )}
    </TouchableOpacity>
  );
}

export function SummaryHero({
  label,
  amount,
  caption,
  stats,
}: {
  label: string;
  amount: number;
  caption: string;
  stats: { label: string; value: string; detail?: string; tone?: string }[];
}) {
  const c = usePalette();
  return (
    <View style={[s.hero, { backgroundColor: c.isDark ? '#172554' : c.primary }]}>
      <Text style={s.heroLabel}>{label}</Text>
      <Text style={s.heroAmount} numberOfLines={1} adjustsFontSizeToFit>
        {formatMoney(amount)}
      </Text>
      <Text style={s.heroCaption}>{caption}</Text>
      <View style={s.heroStats}>
        {stats.map((st, i) => (
          <View key={st.label} style={[s.heroStat, i > 0 && s.heroStatDivider]}>
            <View style={s.heroStatLabelRow}>
              {st.tone ? <View style={[s.dot, { backgroundColor: st.tone }]} /> : null}
              <Text style={s.heroStatLabel} numberOfLines={1}>
                {st.label}
              </Text>
            </View>
            <Text style={s.heroStatValue} numberOfLines={1} adjustsFontSizeToFit>
              {st.value}
            </Text>
            {st.detail ? (
              <Text style={s.heroStatDetail} numberOfLines={1}>
                {st.detail}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

export type BreakdownItem = { key: string; label: string; amount: number; count: number; color: string };

export function BreakdownList({
  items,
  onSelect,
  noun,
  initialCount = 5,
}: {
  items: BreakdownItem[];
  onSelect?: (item: BreakdownItem) => void;
  noun: string;
  initialCount?: number;
}) {
  const c = usePalette();
  const [expanded, setExpanded] = useState(false);
  const total = items.reduce((sum, i) => sum + Math.max(0, i.amount), 0);
  const visible = expanded ? items : items.slice(0, initialCount);
  return (
    <View>
      <View style={[s.stack, { backgroundColor: c.track }]}>
        {items.map((i) =>
          i.amount > 0 ? <View key={i.key} style={{ flex: i.amount, backgroundColor: i.color }} /> : null
        )}
      </View>
      {visible.map((i) => {
        const pct = total > 0 ? (i.amount / total) * 100 : 0;
        return (
          <TouchableOpacity
            key={i.key}
            style={s.breakdownRow}
            disabled={!onSelect}
            onPress={() => onSelect?.(i)}
            accessibilityRole={onSelect ? 'button' : undefined}
            accessibilityLabel={`${i.label}, ${formatMoney(i.amount)}`}
            accessibilityHint={onSelect ? 'Filter by this category' : undefined}
          >
            <View style={[s.swatch, { backgroundColor: i.color }]} />
            <View style={{ flex: 1 }}>
              <Text style={[s.rowTitle, { color: c.text }]} numberOfLines={1}>
                {i.label}
              </Text>
              <Text style={[s.rowMeta, { color: c.textSecondary }]}>
                {i.count} {noun}
                {i.count === 1 ? '' : 's'} · {pct.toFixed(pct < 10 ? 1 : 0)}%
              </Text>
            </View>
            <Text style={[s.rowAmount, { color: c.text }]}>{formatMoney(i.amount)}</Text>
            {onSelect ? <Ionicons name="chevron-forward" size={15} color={c.textLight} /> : null}
          </TouchableOpacity>
        );
      })}
      {items.length > initialCount ? (
        <TouchableOpacity style={s.inlineLink} onPress={() => setExpanded((v) => !v)} accessibilityRole="button">
          <Text style={[s.inlineLinkText, { color: c.tint }]}>
            {expanded ? 'Show less' : `Show all ${items.length}`}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

export function TrendChart({
  data,
  noun,
}: {
  data: { month: string; month_key?: string; total_amount: number; count: number }[];
  noun: string;
}) {
  const c = usePalette();
  const [selected, setSelected] = useState(data.length - 1);
  const scrollRef = useRef<ScrollView>(null);
  const signature = data.map((d) => `${d.month_key ?? d.month}:${d.total_amount}`).join('|');
  useEffect(() => {
    setSelected(data.length - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  if (data.length === 0) return null;

  const index = Math.min(Math.max(selected, 0), data.length - 1);
  const current = data[index];
  const max = Math.max(...data.map((d) => d.total_amount), 0);
  const scrollable = data.length > 13;
  const dense = !scrollable && data.length > 7;

  const bars = data.map((d, i) => {
    const active = i === index;
    const h = max > 0 ? Math.max(4, (d.total_amount / max) * 120) : 4;
    return (
      <TouchableOpacity
        key={d.month_key ?? d.month}
        style={[s.trendCol, scrollable ? { width: 40 } : { flex: 1 }]}
        onPress={() => setSelected(i)}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={`${d.month}, ${formatMoney(d.total_amount)}`}
        activeOpacity={0.7}
      >
        <View style={s.trendTrack}>
          <View
            style={[
              s.trendBar,
              { height: h, backgroundColor: active ? c.primary : c.isDark ? 'rgba(96,165,250,0.35)' : '#bfdbfe' },
            ]}
          />
        </View>
        <Text
          style={[
            s.trendLabel,
            dense && { fontSize: 9 },
            { color: active ? c.text : c.textSecondary, fontWeight: active ? '700' : '500' },
          ]}
          numberOfLines={1}
        >
          {d.month.split(' ')[0]}
        </Text>
      </TouchableOpacity>
    );
  });

  return (
    <View>
      <View style={s.trendReadout}>
        <Text style={[s.trendValue, { color: c.text }]}>{formatMoney(current.total_amount)}</Text>
        <Text style={[s.rowMeta, { color: c.textSecondary }]}>
          {current.month} · {current.count} {noun}
          {current.count === 1 ? '' : 's'}
        </Text>
      </View>
      <Text style={[s.trendMax, { color: c.textLight }]}>Peak {compactMoney(max)}</Text>
      {scrollable ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          ref={scrollRef}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          {bars}
        </ScrollView>
      ) : (
        <View style={s.trendRow}>{bars}</View>
      )}
    </View>
  );
}

export function RankedList({
  items,
  noun,
}: {
  items: { name: string; amount: number; count: number }[];
  noun: string;
}) {
  const c = usePalette();
  const top = items.slice(0, 5);
  const max = Math.max(...top.map((i) => i.amount), 0);
  return (
    <View style={{ gap: 14 }}>
      {top.map((i, idx) => (
        <View key={`${i.name}-${idx}`}>
          <View style={s.rankHeader}>
            <Text style={[s.rowTitle, { color: c.text, flex: 1 }]} numberOfLines={1}>
              {i.name}
            </Text>
            <Text style={[s.rowAmount, { color: c.text }]}>{formatMoney(i.amount)}</Text>
          </View>
          <View style={[s.meter, { backgroundColor: c.track }]}>
            <View
              style={[s.meterFill, { width: `${max > 0 ? Math.max(2, (i.amount / max) * 100) : 0}%`, backgroundColor: c.tint }]}
            />
          </View>
          <Text style={[s.rowMeta, { color: c.textSecondary }]}>
            {i.count} {noun}
            {i.count === 1 ? '' : 's'}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function BucketGrid({ items }: { items: { label: string; amount: number; count: number; color?: string }[] }) {
  const c = usePalette();
  return (
    <View style={s.bucketGrid}>
      {items.map((b) => (
        <View
          key={b.label}
          style={[
            s.bucket,
            { backgroundColor: c.surface, borderColor: c.border },
            items.length === 4 && { flexBasis: '45%' },
          ]}
        >
          <View style={s.heroStatLabelRow}>
            {b.color ? <View style={[s.dot, { backgroundColor: b.color }]} /> : null}
            <Text style={[s.bucketLabel, { color: c.textSecondary }]} numberOfLines={1}>
              {b.label}
            </Text>
          </View>
          <Text style={[s.bucketValue, { color: c.text }]} numberOfLines={1} adjustsFontSizeToFit>
            {formatMoney(b.amount)}
          </Text>
          <Text style={[s.rowMeta, { color: c.textLight }]}>
            {b.count} {b.count === 1 ? 'item' : 'items'}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function FinancialRow({
  title,
  meta,
  amount,
  badge,
  color,
  last,
  onPress,
  onMore,
}: {
  title: string;
  meta: string;
  amount: number;
  badge?: { label: string; color: string };
  color: string;
  last?: boolean;
  onPress: () => void;
  onMore: () => void;
}) {
  const c = usePalette();
  return (
    <TouchableOpacity
      style={[s.listRow, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border }]}
      onPress={onPress}
      onLongPress={onMore}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${formatMoney(amount)}, ${meta}`}
    >
      <View style={[s.avatar, { backgroundColor: `${color}22` }]}>
        <Text style={[s.avatarText, { color }]}>{initialsOf(title)}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.listTitle, { color: c.text }]} numberOfLines={1}>
          {title}
        </Text>
        <Text style={[s.rowMeta, { color: c.textSecondary }]} numberOfLines={1}>
          {meta}
        </Text>
      </View>
      <View style={s.listRight}>
        <Text style={[s.listAmount, { color: c.text }]}>{formatMoney(amount)}</Text>
        {badge ? (
          <View style={[s.badge, { backgroundColor: `${badge.color}1f` }]}>
            <Text style={[s.badgeText, { color: badge.color }]}>{badge.label}</Text>
          </View>
        ) : null}
      </View>
      <TouchableOpacity
        onPress={onMore}
        hitSlop={10}
        style={s.moreButton}
        accessibilityRole="button"
        accessibilityLabel={`More actions for ${title}`}
      >
        <Ionicons name="ellipsis-vertical" size={18} color={c.textSecondary} />
      </TouchableOpacity>
    </TouchableOpacity>
  );
}

export function LoadMoreRow({ remaining, loading, onPress }: { remaining: number; loading: boolean; onPress: () => void }) {
  const c = usePalette();
  return (
    <TouchableOpacity
      style={[s.loadMore, { borderTopColor: c.border }]}
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
    >
      {loading ? (
        <ActivityIndicator size="small" color={c.tint} />
      ) : (
        <Text style={[s.inlineLinkText, { color: c.tint }]}>Show more ({remaining} left)</Text>
      )}
    </TouchableOpacity>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
}: {
  icon: IconName;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const c = usePalette();
  return (
    <View style={s.empty}>
      <View style={[s.emptyIcon, { backgroundColor: c.soft }]}>
        <Ionicons name={icon} size={28} color={c.tint} />
      </View>
      <Text style={[s.emptyTitle, { color: c.text }]}>{title}</Text>
      <Text style={[s.emptyBody, { color: c.textSecondary }]}>{body}</Text>
      {actionLabel && onAction ? (
        <TouchableOpacity style={[s.emptyAction, { backgroundColor: c.primary }]} onPress={onAction} accessibilityRole="button">
          <Text style={s.emptyActionText}>{actionLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

export function ActionItem({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const c = usePalette();
  return (
    <TouchableOpacity
      style={[s.actionItem, { borderBottomColor: c.border }]}
      onPress={onPress}
      accessibilityRole="button"
    >
      <View style={[s.actionIcon, { backgroundColor: c.soft }]}>
        <Ionicons name={icon} size={18} color={c.tint} />
      </View>
      <Text style={[s.actionLabel, { color: c.text }]}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 16, marginBottom: 12 },
  cardFlush: { padding: 0, overflow: 'hidden' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, gap: 8 },
  cardHeaderFlush: { paddingHorizontal: 16, paddingTop: 16, marginBottom: 6 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  cardSubtitle: { fontSize: 12, marginTop: 2 },
  segmented: { flexDirection: 'row', borderRadius: 12, padding: 3 },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 9,
  },
  segmentCompact: { paddingVertical: 8 },
  segmentActive: {
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  segmentText: { fontSize: 14, fontWeight: '600' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 7,
    maxWidth: 240,
  },
  chipText: { fontSize: 13, fontWeight: '600', flexShrink: 1 },
  hero: { borderRadius: 20, padding: 18, marginBottom: 12 },
  heroLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 13, fontWeight: '600' },
  heroAmount: { color: '#fff', fontSize: 34, fontWeight: '800', marginTop: 4, letterSpacing: -0.5 },
  heroCaption: { color: 'rgba(255,255,255,0.75)', fontSize: 13, marginTop: 2 },
  heroStats: {
    flexDirection: 'row',
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.25)',
  },
  heroStat: { flex: 1, minWidth: 0 },
  heroStatDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: 'rgba(255,255,255,0.25)', paddingLeft: 12 },
  heroStatLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heroStatLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '500' },
  heroStatValue: { color: '#fff', fontSize: 17, fontWeight: '700', marginTop: 4, marginRight: 8 },
  heroStatDetail: { color: 'rgba(255,255,255,0.7)', fontSize: 11, marginTop: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  stack: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', marginBottom: 8, gap: 2 },
  breakdownRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  rowTitle: { fontSize: 14, fontWeight: '600' },
  rowMeta: { fontSize: 12, marginTop: 2 },
  rowAmount: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  inlineLink: { alignItems: 'center', paddingTop: 10 },
  inlineLinkText: { fontSize: 14, fontWeight: '600' },
  trendReadout: { marginBottom: 8 },
  trendValue: { fontSize: 22, fontWeight: '800' },
  trendMax: { fontSize: 11, textAlign: 'right', marginBottom: 4 },
  trendRow: { flexDirection: 'row' },
  trendCol: { alignItems: 'center' },
  trendTrack: { height: 120, justifyContent: 'flex-end', width: '100%', alignItems: 'center' },
  trendBar: { width: '62%', maxWidth: 28, borderTopLeftRadius: 6, borderTopRightRadius: 6, borderRadius: 2 },
  trendLabel: { fontSize: 11, marginTop: 6 },
  rankHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  meter: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 6, marginBottom: 2 },
  meterFill: { height: '100%', borderRadius: 3 },
  bucketGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  bucket: { flexGrow: 1, flexBasis: '28%', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 10 },
  bucketLabel: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  bucketValue: { fontSize: 15, fontWeight: '700', marginTop: 6 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingLeft: 16, paddingRight: 8 },
  avatar: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 14, fontWeight: '700' },
  listTitle: { fontSize: 15, fontWeight: '600' },
  listRight: { alignItems: 'flex-end', gap: 4 },
  listAmount: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  moreButton: { padding: 6 },
  loadMore: { alignItems: 'center', paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth },
  empty: { alignItems: 'center', paddingVertical: 28, paddingHorizontal: 16 },
  emptyIcon: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyBody: { fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 19 },
  emptyAction: { marginTop: 16, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 10 },
  emptyActionText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  actionIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontSize: 15, fontWeight: '600' },
});
