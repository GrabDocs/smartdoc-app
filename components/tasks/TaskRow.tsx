import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { originChipLabel, taskIsDone, type Task } from '../../services/tasksApi';
import { shortDueLabel } from '../../utils/taskSchedule';
import type { TaskPalette } from './taskUi';

export function PriorityFlag({ priority, palette }: { priority?: string | null; palette: TaskPalette }) {
  if (priority !== 'urgent' && priority !== 'high') return null;
  const color = priority === 'urgent' ? palette.danger : palette.warning;
  return (
    <View style={styles.priority}>
      <Ionicons name="flag" size={12} color={color} />
      <Text style={[styles.priorityText, { color }]}>{priority === 'urgent' ? 'Urgent' : 'High'}</Text>
    </View>
  );
}

/** One task in a list card: checkbox, title, due date and context. */
export default function TaskRow({
  task,
  first,
  busy,
  readOnly,
  hideBoard,
  timeZone,
  palette,
  onOpen,
  onToggle,
  onStatusPress,
}: {
  task: Task;
  first: boolean;
  busy: boolean;
  readOnly?: boolean;
  hideBoard?: boolean;
  timeZone: string;
  palette: TaskPalette;
  onOpen: () => void;
  onToggle: () => void;
  /** Shows the status as a button at the right edge. */
  onStatusPress?: () => void;
}) {
  const done = taskIsDone(task);
  const due = shortDueLabel(task.due_at, timeZone);
  const context = [
    task.client?.display_name,
    hideBoard ? null : task.board?.name,
    originChipLabel(task.origin_type || task.source_type),
  ].filter(Boolean).join(' · ');

  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }]}>
      <TouchableOpacity
        onPress={onToggle}
        disabled={busy || readOnly}
        style={styles.check}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done, busy, disabled: readOnly }}
        accessibilityLabel={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
      >
        {busy ? (
          <ActivityIndicator size="small" color={palette.accent} />
        ) : (
          <Ionicons name={done ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={done ? palette.accent : palette.muted} />
        )}
      </TouchableOpacity>
      <View style={styles.body}>
        <TouchableOpacity onPress={onOpen} accessibilityRole="button">
          <View style={styles.titleLine}>
            <Text numberOfLines={2} style={[styles.title, { color: done ? palette.muted : palette.text }, done && styles.struck]}>
              {task.title}
            </Text>
            <PriorityFlag priority={task.priority} palette={palette} />
          </View>
          {due ? <Text style={[styles.meta, { color: task.is_overdue ? palette.danger : palette.muted }]}>{due}</Text> : null}
          {context ? <Text numberOfLines={1} style={[styles.meta, { color: palette.muted }]}>{context}</Text> : null}
          {task.waiting_on_client ? <Text style={[styles.meta, { color: palette.warning }]}>Waiting on client</Text> : null}
        </TouchableOpacity>
        {onStatusPress ? (
          <TouchableOpacity
            onPress={onStatusPress}
            disabled={busy || readOnly}
            hitSlop={{ top: 6, bottom: 8, left: 8, right: 8 }}
            style={[styles.status, { borderColor: palette.border }]}
            accessibilityRole="button"
            accessibilityLabel={`Status, ${task.status?.label || 'No status'}`}
          >
            <View style={[styles.dot, { backgroundColor: task.status?.color || palette.muted }]} />
            <Text numberOfLines={1} style={[styles.statusText, { color: palette.text }]}>{task.status?.label || 'No status'}</Text>
            {readOnly ? null : <Ionicons name="chevron-down" size={12} color={palette.muted} />}
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  check: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, paddingVertical: 13, paddingRight: 14 },
  titleLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  title: { flexShrink: 1, flexGrow: 1, fontSize: 16, lineHeight: 21, fontWeight: '500' },
  struck: { textDecorationLine: 'line-through' },
  meta: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  priority: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 2 },
  priorityText: { fontSize: 12, fontWeight: '600' },
  status: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, maxWidth: '100%', minHeight: 30, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, marginTop: 8 },
  statusText: { flexShrink: 1, fontSize: 13, fontWeight: '500' },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
