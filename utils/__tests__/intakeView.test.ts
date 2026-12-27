import type { IntakeFileRow, IntakeItem, IntakeItemStatus } from '../../types/intake';
import { filesToPlace, fromYmd, intakePrimaryAction, orderChecklist, toYmd } from '../intakeView';

const item = (id: number, status: IntakeItemStatus) => ({ id, status }) as IntakeItem;
const file = (id: number) => ({ id }) as IntakeFileRow;

describe('intake dates', () => {
  it('keeps the same calendar day in any time zone', () => {
    expect(toYmd(fromYmd('2027-01-05')!)).toBe('2027-01-05');
    expect(toYmd(fromYmd('2027-01-05T00:00:00Z')!)).toBe('2027-01-05');
  });

  it('returns null for missing or unreadable values', () => {
    expect(fromYmd('')).toBeNull();
    expect(fromYmd(null)).toBeNull();
    expect(fromYmd('soon')).toBeNull();
  });
});

describe('orderChecklist', () => {
  it('puts items to verify first and finished items last, keeping their order', () => {
    const out = orderChecklist([
      item(1, 'confirmed'),
      item(2, 'pending'),
      item(3, 'not_applicable'),
      item(4, 'matched'),
      item(5, 'pending'),
    ]);
    expect(out.map((i) => i.id)).toEqual([4, 2, 5, 1, 3]);
  });
});

describe('filesToPlace', () => {
  it('joins both lists without repeats', () => {
    const out = filesToPlace({ needs_attention: [file(1), file(2)], unmatched: [file(2), file(3)] });
    expect(out.map((f) => f.id)).toEqual([1, 2, 3]);
    expect(filesToPlace({})).toEqual([]);
  });
});

describe('intakePrimaryAction', () => {
  it('picks one action for each stage', () => {
    expect(intakePrimaryAction({ status: 'draft', sent_at: null })).toBe('send');
    expect(intakePrimaryAction({ status: 'waiting_for_client', sent_at: 'x' })).toBe('remind');
    expect(intakePrimaryAction({ status: 'in_review', sent_at: 'x' })).toBeNull();
    expect(intakePrimaryAction({ status: 'completed', sent_at: null })).toBeNull();
    expect(intakePrimaryAction({ status: 'archived', sent_at: 'x' })).toBe('restore');
  });
});
