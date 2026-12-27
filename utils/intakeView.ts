/** Display rules for the mobile Intake screens. */

import type { Intake, IntakeFileRow, IntakeItem, IntakeItemStatus } from '../types/intake';

/** Calendar date as YYYY-MM-DD in the device's own time zone. */
export function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Local midnight for a YYYY-MM-DD value (or the date part of an ISO string).
 * `new Date('2027-01-05')` is UTC, which is the day before in the Americas.
 */
export function fromYmd(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function formatYmd(value: string | null | undefined): string {
  const date = fromYmd(value);
  if (!date) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

const ITEM_ORDER: Record<IntakeItemStatus, number> = {
  matched: 0,
  pending: 1,
  confirmed: 2,
  not_applicable: 3,
};

/** Items to verify first, then missing ones, then finished ones. */
export function orderChecklist(items: IntakeItem[]): IntakeItem[] {
  return [...items].sort((a, b) => ITEM_ORDER[a.status] - ITEM_ORDER[b.status]);
}

/** Files somebody has to place on the checklist, without repeats. */
export function filesToPlace(
  intake: Pick<Intake, 'needs_attention' | 'unmatched'>,
): IntakeFileRow[] {
  const seen = new Set<number>();
  return [...(intake.needs_attention || []), ...(intake.unmatched || [])].filter((f) => {
    if (seen.has(f.id)) return false;
    seen.add(f.id);
    return true;
  });
}

export type IntakePrimaryAction = 'send' | 'remind' | 'restore' | null;

/** The one button worth showing at the top. Everything else goes in the menu. */
export function intakePrimaryAction(
  intake: Pick<Intake, 'status' | 'sent_at'>,
): IntakePrimaryAction {
  if (intake.status === 'archived') return 'restore';
  if (intake.status === 'completed') return null;
  if (!intake.sent_at) return 'send';
  return intake.status === 'waiting_for_client' ? 'remind' : null;
}
