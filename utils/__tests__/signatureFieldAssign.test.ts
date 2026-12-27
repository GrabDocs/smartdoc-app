import type { EnvelopeFieldAssignment, WizardField } from '../../types/signature';
import { validateSignerFieldCoverage } from '../signatureAssignmentCoverage';
import {
  applySavedAssignments,
  assignRemaining,
  countUnassigned,
  nextUnassigned,
  plainFormFields,
  signerTags,
  toAssignableFields,
  toAssignmentInputs,
  toggleAssignment,
  type AssignDocument,
} from '../signatureFieldAssign';

const field = (id: string, extra: Partial<WizardField> = {}): WizardField => ({
  id,
  rev: 1,
  type: 'signature',
  label: 'Signature',
  required: true,
  page: 0,
  x: 0.1,
  y: 0.1,
  w: 0.3,
  h: 0.05,
  ...extra,
});

const doc = (id: number, fields: WizardField[]): AssignDocument => ({
  id,
  name: `Doc ${id}`,
  pageImages: ['data:image/jpeg;base64,x'],
  fields: toAssignableFields(id, fields),
});

const saved = (
  documentId: number,
  fieldKey: string,
  recipientId: number,
  extra: Partial<EnvelopeFieldAssignment> = {},
) =>
  ({
    id: 1,
    envelope_id: 1,
    document_id: documentId,
    recipient_id: recipientId,
    field_key: fieldKey,
    field_type: 'signature',
    required: true,
    ...extra,
  }) as EnvelopeFieldAssignment;

describe('applySavedAssignments', () => {
  it('leaves fields unassigned when there are several signers', () => {
    const { assignments } = applySavedAssignments([doc(1, [field('a'), field('b')])], [], [10, 20]);
    expect(assignments).toEqual({ '1|a:1': null, '1|b:1': null });
  });

  it('gives everything to a sole signer', () => {
    const { assignments } = applySavedAssignments([doc(1, [field('a')])], [], [10]);
    expect(assignments).toEqual({ '1|a:1': 10 });
  });

  it('keeps the same field key in two documents apart', () => {
    const { assignments } = applySavedAssignments(
      [doc(1, [field('a')]), doc(2, [field('a')])],
      [saved(1, 'a:1', 10), saved(2, 'a:1', 20)],
      [10, 20],
    );
    expect(assignments).toEqual({ '1|a:1': 10, '2|a:1': 20 });
  });

  it('reads old rows saved without a revision and drops removed signers', () => {
    const { assignments } = applySavedAssignments(
      [doc(1, [field('a'), field('b')])],
      [saved(1, 'a', 10), saved(1, 'b:1', 99)],
      [10, 20],
    );
    expect(assignments).toEqual({ '1|a:1': 10, '1|b:1': null });
  });

  it('keeps prefilled values and ignores quick-send rows when saving again', () => {
    const result = applySavedAssignments(
      [doc(1, [field('a')])],
      [saved(1, 'a:1', 10, { prefill_value: 'Hi' }), saved(1, '_canvas', 20)],
      [10, 20],
    );
    const inputs = toAssignmentInputs(result.documents, result.assignments);
    expect(inputs).toHaveLength(1);
    expect(inputs[0].prefill_value).toBe('Hi');
  });

  it('lists saved rows when the document has no field list on mobile', () => {
    const result = applySavedAssignments([doc(1, [])], [saved(1, 'sig:1', 10)], [10, 20]);
    expect(result.documents[0].fields).toHaveLength(1);
    expect(result.assignments).toEqual({ '1|sig:1': 10 });
  });
});

describe('assigning', () => {
  const documents = [
    doc(1, [field('low', { y: 0.8 }), field('high', { y: 0.2 })]),
    doc(2, [field('other')]),
  ];
  const { assignments: empty } = applySavedAssignments(documents, [], [10, 20]);

  it('toggles, and moves a field between signers', () => {
    const one = toggleAssignment(empty, '1|low:1', 10);
    expect(one['1|low:1']).toBe(10);
    expect(toggleAssignment(one, '1|low:1', 20)['1|low:1']).toBe(20);
    expect(toggleAssignment(one, '1|low:1', 10)['1|low:1']).toBeNull();
  });

  it('fills only the unassigned fields it is given', () => {
    const one = toggleAssignment(empty, '1|low:1', 10);
    const all = assignRemaining(one, documents[0].fields, 20);
    expect(all).toEqual({ '1|low:1': 10, '1|high:1': 20, '2|other:1': null });
    expect(countUnassigned(documents[1].fields, all)).toBe(1);
  });

  it('walks unassigned fields in reading order and wraps', () => {
    expect(nextUnassigned(documents, empty, null)?.key).toBe('1|high:1');
    expect(nextUnassigned(documents, empty, '1|high:1')?.key).toBe('1|low:1');
    expect(nextUnassigned(documents, empty, '2|other:1')?.key).toBe('1|high:1');
  });

  it('does not send unassigned fields', () => {
    expect(toAssignmentInputs(documents, toggleAssignment(empty, '2|other:1', 20))).toHaveLength(1);
  });
});

describe('field sources', () => {
  it('skips deleted fields', () => {
    expect(toAssignableFields(1, [field('a', { deleted: true }), field('b')])).toHaveLength(1);
  });

  it('reads plain form fields and flags structured forms', () => {
    const plain = plainFormFields([
      { id: 'n', type: 'textbox', title: 'Full name' },
      { id: 'h', type: 'heading' },
    ]);
    expect(plain.fields.map((f) => f.label)).toEqual(['Full name']);
    expect(plainFormFields([{ id: '_structured_placeholder' }]).structured).toBe(true);
  });

  it('gives clashing initials different tags', () => {
    const s = (name: string) => ({ name, email: 'x@y.com' });
    expect(signerTags([s('Francis Izuchukwu Onodueze'), s('Joel Antwi')])).toEqual(['FO', 'JA']);
    expect(signerTags([s('Joel Antwi'), s('Jane Adams')])).toEqual(['J1', 'J2']);
  });
});

describe('validateSignerFieldCoverage', () => {
  const signers = [
    { id: 10, email: 'a@x.com' },
    { id: 20, email: 'b@x.com' },
  ];

  it('lets signers sign different documents, as the send route does', () => {
    const rows = [
      { recipient_id: 10, document_id: 1 },
      { recipient_id: 20, document_id: 2 },
    ];
    expect(validateSignerFieldCoverage(signers, rows).ok).toBe(true);
  });

  it('still blocks a signer with nothing to do', () => {
    expect(validateSignerFieldCoverage(signers, [{ recipient_id: 10 }]).ok).toBe(false);
  });
});
