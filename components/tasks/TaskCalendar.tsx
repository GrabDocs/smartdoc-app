import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { localDayKeyFromIso, pickerDateFromIso, type Task } from '../../services/tasksApi';
import { dayKey, monthGrid } from '../../utils/taskSchedule';
import { Card, SectionHeader, TASK_ACCENT, type TaskPalette } from './taskUi';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** Month grid with dots on busy days, and the selected day's tasks underneath. */
export default function TaskCalendar({
  tasks,
  timeZone,
  palette,
  renderTasks,
}: {
  tasks: Task[];
  timeZone: string;
  palette: TaskPalette;
  renderTasks: (items: Task[]) => React.ReactNode;
}) {
  const [month, setMonth] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const task of tasks) {
      const key = localDayKeyFromIso(task.due_at, timeZone);
      if (key) map.set(key, [...(map.get(key) || []), task]);
    }
    return map;
  }, [tasks, timeZone]);

  const today = pickerDateFromIso(null, timeZone);
  const activeDay = selectedDay ?? today;
  const activeTasks = tasksByDay.get(dayKey(activeDay)) || [];

  const changeMonth = (delta: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    setMonth(next);
    const isCurrent = next.getFullYear() === today.getFullYear() && next.getMonth() === today.getMonth();
    setSelectedDay(isCurrent ? null : next);
  };

  return (
    <>
      <View style={styles.section}>
        <Card palette={palette}>
          <View style={styles.monthBar}>
            <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.monthButton} accessibilityRole="button" accessibilityLabel="Previous month">
              <Ionicons name="chevron-back" size={20} color={palette.text} />
            </TouchableOpacity>
            <Text style={[styles.monthTitle, { color: palette.text }]}>
              {month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
            </Text>
            <TouchableOpacity onPress={() => changeMonth(1)} style={styles.monthButton} accessibilityRole="button" accessibilityLabel="Next month">
              <Ionicons name="chevron-forward" size={20} color={palette.text} />
            </TouchableOpacity>
          </View>
          <View style={styles.grid}>
            {WEEKDAYS.map((label, index) => (
              <Text key={index} style={[styles.weekday, { color: palette.muted }]}>{label}</Text>
            ))}
            {monthGrid(month).map((day) => {
              const key = dayKey(day);
              const count = tasksByDay.get(key)?.length || 0;
              const selected = key === dayKey(activeDay);
              const isToday = key === dayKey(today);
              const inMonth = day.getMonth() === month.getMonth();
              return (
                <TouchableOpacity
                  key={key}
                  onPress={() => setSelectedDay(day)}
                  style={styles.dayCell}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${day.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}, ${count} ${count === 1 ? 'task' : 'tasks'}`}
                >
                  <View style={[styles.dayCircle, selected && { backgroundColor: TASK_ACCENT }]}>
                    <Text
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.dayText,
                        { color: selected ? '#FFFFFF' : isToday ? palette.accent : palette.text },
                        (isToday || selected) && styles.dayTextStrong,
                        !inMonth && !selected && styles.outsideMonth,
                      ]}
                    >
                      {day.getDate()}
                    </Text>
                  </View>
                  <View style={[styles.dayDot, count > 0 && { backgroundColor: palette.accent }]} />
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>
      </View>
      <View style={styles.section}>
        <SectionHeader
          label={activeDay.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          count={activeTasks.length || undefined}
          palette={palette}
        />
        {activeTasks.length > 0 ? renderTasks(activeTasks) : (
          <Text style={[styles.dayEmpty, { color: palette.muted }]}>Nothing due this day.</Text>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: 24 },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, paddingTop: 4 },
  monthButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthTitle: { fontSize: 16, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8, paddingBottom: 8 },
  weekday: { width: '14.28%', textAlign: 'center', fontSize: 12, fontWeight: '500', paddingVertical: 6 },
  dayCell: { width: '14.28%', height: 48, alignItems: 'center', justifyContent: 'center' },
  dayCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  dayText: { fontSize: 15 },
  dayTextStrong: { fontWeight: '700' },
  outsideMonth: { opacity: 0.35 },
  dayDot: { width: 5, height: 5, borderRadius: 3, marginTop: 3 },
  dayEmpty: { fontSize: 14, paddingHorizontal: 4 },
});
