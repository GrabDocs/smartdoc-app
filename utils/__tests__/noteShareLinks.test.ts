import { noteShareStatus, parseShareDate, splitNoteShares } from '../noteShareLinks';

const now = Date.parse('2026-12-27T12:00:00Z');

test('splits active and past note links', () => {
  const { active, inactive } = splitNoteShares(
    [
      { id: 1, share_type: 'link', is_active: true, share_url: 'https://x/share/link?token=abc' },
      { id: 2, share_type: 'link', is_active: false, revoked_at: '2026-12-01T00:00:00', share_url: 'u' },
      { id: 3, share_type: 'link', is_active: true, expires_at: '2026-12-26T00:00:00', share_url: 'u' },
      { id: 4, share_type: 'email', is_active: true },
    ],
    now,
  );
  expect(active.map((s) => s.id)).toEqual([1]);
  expect(inactive.map((s) => s.id)).toEqual([2, 3]);
});

test('treats naive timestamps as UTC', () => {
  expect(parseShareDate('2026-12-27T12:00:00')?.getTime()).toBe(now);
  expect(noteShareStatus({ id: 1, share_type: 'link', is_active: true, expires_at: '2026-12-28T00:00:00+00:00' }, now)).toBe('active');
});
