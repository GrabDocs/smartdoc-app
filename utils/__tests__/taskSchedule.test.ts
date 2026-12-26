jest.mock('../../services/api', () => ({ apiClient: { client: {} } }));

import type { Task } from '../../services/tasksApi';
import { bucketTasks, monthGrid, shortDueLabel } from '../taskSchedule';

const TZ = 'America/New_York';
// Wednesday, Jan 14 2026, 10:00 PM in New York (already Thursday in UTC).
const NOW = new Date('2026-01-15T03:00:00Z');

function task(id: number, due_at: string | null, extra: Partial<Task> = {}): Task {
  return { id, title: `Task ${id}`, due_at, completed_at: null, assignees: [], ...extra };
}

describe('bucketTasks', () => {
  it('uses day boundaries from the preferred timezone', () => {
    const buckets = bucketTasks(
      [
        task(1, '2026-01-14T04:00:00Z'), // Tue 11 PM
        task(2, '2026-01-15T04:00:00Z'), // Wed 11 PM
        task(3, '2026-01-15T15:00:00Z'), // Thu 10 AM
        task(4, '2026-01-18T15:00:00Z'), // Sun
        task(5, '2026-02-10T15:00:00Z'),
        task(6, null),
      ],
      TZ,
      NOW,
    );
    expect(buckets.map((b) => [b.key, b.items.map((t) => t.id)])).toEqual([
      ['overdue', [1]],
      ['today', [2]],
      ['week', [3]],
      ['next', [4]],
      ['later', [5]],
      ['none', [6]],
    ]);
  });

  it('omits empty buckets', () => {
    expect(bucketTasks([], TZ, NOW)).toEqual([]);
  });
});

describe('shortDueLabel', () => {
  it('names nearby days in the preferred timezone', () => {
    expect(shortDueLabel('2026-01-15T04:00:00Z', TZ, NOW)).toMatch(/^Today, /);
    expect(shortDueLabel('2026-01-15T15:00:00Z', TZ, NOW)).toMatch(/^Tomorrow, /);
    expect(shortDueLabel('2026-01-14T04:00:00Z', TZ, NOW)).toMatch(/^Yesterday, /);
  });

  it('is empty without a valid date', () => {
    expect(shortDueLabel(null, TZ, NOW)).toBe('');
    expect(shortDueLabel('nope', TZ, NOW)).toBe('');
  });
});

describe('monthGrid', () => {
  it('returns whole weeks starting on Sunday', () => {
    const january = monthGrid(new Date(2026, 0, 20));
    expect(january).toHaveLength(35);
    expect(january[0].getDay()).toBe(0);
    expect(monthGrid(new Date(2026, 1, 1))).toHaveLength(28);
  });
});
