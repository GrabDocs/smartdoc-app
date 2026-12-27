import type { RecipientInput } from '../../types/signature';
import {
  addSigner,
  canMoveSigner,
  canUngroup,
  canGroupWithPrevious,
  moveSigner,
  reindexSigners,
  removeRecipient,
  ungroup,
  signerSteps,
  groupWithPrevious,
} from '../signatureRecipients';

const signer = (email: string, order_index: number): RecipientInput => ({
  email,
  role: 'signer',
  order_index,
});

/** Emails per step, for readable expectations. */
const layout = (rs: RecipientInput[]) =>
  signerSteps(rs).map((s) => s.indexes.map((i) => rs[i].email));

const at = (rs: RecipientInput[], email: string) => rs.findIndex((r) => r.email === email);

describe('reindexSigners', () => {
  it('numbers steps from 1 and keeps shared steps', () => {
    const out = reindexSigners([signer('b', 4), signer('a', 4), signer('c', 9)]);
    expect(layout(out)).toEqual([['b', 'a'], ['c']]);
    expect(out.map((r) => r.order_index)).toEqual([1, 1, 2]);
  });

  it('moves signers numbered from 0, as older mobile drafts were, to step 1', () => {
    const out = reindexSigners([signer('a', 0), signer('b', 1)]);
    expect(out.map((r) => r.order_index)).toEqual([1, 2]);
  });

  it('puts CCs last at 999', () => {
    const out = reindexSigners([{ email: 'cc', role: 'cc' }, signer('a', 1)]);
    expect(out.map((r) => [r.email, r.order_index])).toEqual([
      ['a', 1],
      ['cc', 999],
    ]);
  });
});

describe('steps', () => {
  const three = reindexSigners([signer('a', 1), signer('b', 2), signer('c', 3)]);

  it('adds each new signer as the last step', () => {
    expect(layout(addSigner(three))).toEqual([['a'], ['b'], ['c'], ['']]);
  });

  it('joins the step before and closes the gap left behind', () => {
    const out = groupWithPrevious(three, at(three, 'b'));
    expect(layout(out)).toEqual([['a', 'b'], ['c']]);
    expect(canGroupWithPrevious(out, at(out, 'a'))).toBe(false);
  });

  it('ungroups a signer into their own step at the end, as on web', () => {
    const shared = reindexSigners([signer('a', 1), signer('b', 1), signer('c', 2)]);
    expect(canUngroup(shared, at(shared, 'c'))).toBe(false);
    expect(layout(ungroup(shared, at(shared, 'a')))).toEqual([['b'], ['c'], ['a']]);
  });

  it('reorders within a step and moves out of it at the edges', () => {
    let rs = reindexSigners([signer('a', 1), signer('b', 1), signer('c', 2)]);
    rs = moveSigner(rs, at(rs, 'b'), -1);
    expect(layout(rs)).toEqual([['b', 'a'], ['c']]);
    rs = moveSigner(rs, at(rs, 'c'), -1);
    expect(layout(rs)).toEqual([['c'], ['b', 'a']]);
    // a is last in the shared step, and a later step exists: later steps out.
    rs = reindexSigners([signer('b', 1), signer('a', 1), signer('c', 2)]);
    rs = moveSigner(rs, at(rs, 'a'), 1);
    expect(layout(rs)).toEqual([['b'], ['a'], ['c']]);
    expect(canMoveSigner(rs, at(rs, 'b'), -1)).toBe(false);
    expect(canMoveSigner(rs, at(rs, 'c'), 1)).toBe(false);
  });

  it('renumbers after a removal', () => {
    const rs = reindexSigners([signer('a', 1), signer('b', 2), signer('c', 3)]);
    expect(layout(removeRecipient(rs, at(rs, 'b')))).toEqual([['a'], ['c']]);
  });
});
