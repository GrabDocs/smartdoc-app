import { pickerDateFromIso, taskIsDone, type Task } from '../services/tasksApi';

export type TaskBucketKey = 'overdue' | 'today' | 'week' | 'next' | 'later' | 'none';
export type TaskBucket = { key: TaskBucketKey; label: string; items: Task[] };

function startOfDay(date: Date, addDays = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + addDays);
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Whole weeks (Sunday first) covering the month of `anchor`. */
export function monthGrid(anchor: Date): Date[] {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const lead = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells = Math.ceil((lead + days) / 7) * 7;
  return Array.from({ length: cells }, (_, i) => new Date(year, month, 1 - lead + i));
}

/** Group tasks by due day, with day boundaries taken in the preferred timezone. */
export function bucketTasks(tasks: Task[], timeZone: string, now: Date = new Date()): TaskBucket[] {
  const today = startOfDay(pickerDateFromIso(now, timeZone));
  const tomorrow = startOfDay(today, 1);
  const endWeek = startOfDay(today, 7 - today.getDay());
  const endNextWeek = startOfDay(endWeek, 7);
  const items: Record<TaskBucketKey, Task[]> = { overdue: [], today: [], week: [], next: [], later: [], none: [] };

  for (const task of tasks) {
    if (!task.due_at) {
      items.none.push(task);
      continue;
    }
    const due = pickerDateFromIso(task.due_at, timeZone);
    if (due < today && !taskIsDone(task)) items.overdue.push(task);
    else if (due < tomorrow) items.today.push(task);
    else if (due < endWeek) items.week.push(task);
    else if (due < endNextWeek) items.next.push(task);
    else items.later.push(task);
  }

  const labels: [TaskBucketKey, string][] = [
    ['overdue', 'Overdue'],
    ['today', 'Today'],
    ['week', 'This week'],
    ['next', 'Next week'],
    ['later', 'Later'],
    ['none', 'No date'],
  ];
  return labels
    .map(([key, label]) => ({ key, label, items: items[key] }))
    .filter((bucket) => bucket.items.length > 0);
}

/** Compact due label, e.g. "Today, 3:00 PM" or "Jan 5, 3:00 PM". */
export function shortDueLabel(iso: string | null | undefined, timeZone: string, now: Date = new Date()): string {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return '';
  const due = pickerDateFromIso(iso, timeZone);
  const today = pickerDateFromIso(now, timeZone);
  const time = due.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const key = dayKey(due);
  if (key === dayKey(today)) return `Today, ${time}`;
  if (key === dayKey(startOfDay(today, 1))) return `Tomorrow, ${time}`;
  if (key === dayKey(startOfDay(today, -1))) return `Yesterday, ${time}`;
  const date = due.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(due.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const }),
  });
  return `${date}, ${time}`;
}
