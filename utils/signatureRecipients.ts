/**
 * Signing steps for the mobile Recipients screen.
 * Signers who share an order_index sign in the same step, in any order.
 * Matches the web recipient list: steps are numbered from 1, CCs use 999.
 */

import type { RecipientInput } from '../types/signature';

export const CC_ORDER_INDEX = 999;

export interface SignerStep {
  orderIndex: number;
  /** Position in the recipients array, which field edits use. */
  indexes: number[];
}

function isSigner(r: RecipientInput): boolean {
  return (r.role ?? 'signer') === 'signer';
}

function orderOf(r: RecipientInput): number {
  return Number.isFinite(r.order_index) ? (r.order_index as number) : 0;
}

/** Renumber signer steps to 1..N, keeping signers who share a step together. */
export function reindexSigners(recipients: RecipientInput[]): RecipientInput[] {
  const signers = recipients
    .map((r, index) => ({ r, index }))
    .filter(({ r }) => isSigner(r))
    .sort((a, b) => orderOf(a.r) - orderOf(b.r) || a.index - b.index);
  const step = new Map<number, number>();
  for (const { r } of signers) {
    if (!step.has(orderOf(r))) step.set(orderOf(r), step.size + 1);
  }
  return [
    ...signers.map(({ r }) => ({ ...r, role: 'signer' as const, order_index: step.get(orderOf(r))! })),
    ...recipients
      .filter((r) => !isSigner(r))
      .map((r) => ({ ...r, role: 'cc' as const, order_index: CC_ORDER_INDEX })),
  ];
}

export function signerSteps(recipients: RecipientInput[]): SignerStep[] {
  const steps: SignerStep[] = [];
  recipients.forEach((r, index) => {
    if (!isSigner(r)) return;
    const last = steps[steps.length - 1];
    if (last && last.orderIndex === orderOf(r)) last.indexes.push(index);
    else steps.push({ orderIndex: orderOf(r), indexes: [index] });
  });
  return steps;
}

function stepPosition(recipients: RecipientInput[], index: number) {
  const steps = signerSteps(recipients);
  const stepIndex = steps.findIndex((s) => s.indexes.includes(index));
  return { steps, stepIndex };
}

export function addSigner(recipients: RecipientInput[]): RecipientInput[] {
  const last = signerSteps(recipients).at(-1)?.orderIndex ?? 0;
  return reindexSigners([
    ...recipients,
    { email: '', name: '', role: 'signer', order_index: last + 1 },
  ]);
}

export function addCc(recipients: RecipientInput[]): RecipientInput[] {
  return [...recipients, { email: '', name: '', role: 'cc', order_index: CC_ORDER_INDEX }];
}

export function removeRecipient(recipients: RecipientInput[], index: number): RecipientInput[] {
  return reindexSigners(recipients.filter((_, i) => i !== index));
}

export function canMoveSigner(recipients: RecipientInput[], index: number, direction: 1 | -1): boolean {
  const { steps, stepIndex } = stepPosition(recipients, index);
  if (stepIndex < 0) return false;
  const at = steps[stepIndex].indexes.indexOf(index);
  if (direction === -1) return at > 0 || stepIndex > 0;
  return at < steps[stepIndex].indexes.length - 1 || stepIndex < steps.length - 1;
}

/**
 * Move a signer one place. Inside a shared step this swaps with a neighbour.
 * A signer alone in a step swaps that whole step with the neighbouring step.
 * At the edge of a shared step the signer steps out into a step of their own.
 */
export function moveSigner(
  recipients: RecipientInput[],
  index: number,
  direction: 1 | -1,
): RecipientInput[] {
  if (!canMoveSigner(recipients, index, direction)) return recipients;
  const { steps, stepIndex } = stepPosition(recipients, index);
  const step = steps[stepIndex];
  const at = step.indexes.indexOf(index);
  const neighbourAt = at + direction;

  if (neighbourAt >= 0 && neighbourAt < step.indexes.length) {
    const next = [...recipients];
    const other = step.indexes[neighbourAt];
    [next[index], next[other]] = [next[other], next[index]];
    return next;
  }

  // Alone in a step: swap that step with the neighbouring one.
  if (step.indexes.length === 1) {
    const neighbour = steps[stepIndex + direction];
    const mine = orderOf(recipients[index]);
    return reindexSigners(
      recipients.map((r, i) => {
        if (i === index) return { ...r, order_index: neighbour.orderIndex };
        if (neighbour.indexes.includes(i)) return { ...r, order_index: mine };
        return r;
      }),
    );
  }

  // In a shared step: step out of it, into a step of their own beside it.
  const own = orderOf(recipients[index]) + direction * 0.5;
  return reindexSigners(recipients.map((r, i) => (i === index ? { ...r, order_index: own } : r)));
}

/** Anyone below the first step can join the step before theirs. */
export function canGroupWithPrevious(recipients: RecipientInput[], index: number): boolean {
  return stepPosition(recipients, index).stepIndex > 0;
}

export function groupWithPrevious(recipients: RecipientInput[], index: number): RecipientInput[] {
  const { steps, stepIndex } = stepPosition(recipients, index);
  if (stepIndex <= 0) return recipients;
  const previous = steps[stepIndex - 1].orderIndex;
  return reindexSigners(
    recipients.map((r, i) => (i === index ? { ...r, order_index: previous } : r)),
  );
}

export function canUngroup(recipients: RecipientInput[], index: number): boolean {
  const { steps, stepIndex } = stepPosition(recipients, index);
  return stepIndex >= 0 && steps[stepIndex].indexes.length > 1;
}

/** Take a signer out of a shared step and give them their own step at the end, as on web. */
export function ungroup(recipients: RecipientInput[], index: number): RecipientInput[] {
  if (!canUngroup(recipients, index)) return recipients;
  const own = (signerSteps(recipients).at(-1)?.orderIndex ?? 0) + 1;
  return reindexSigners(recipients.map((r, i) => (i === index ? { ...r, order_index: own } : r)));
}
