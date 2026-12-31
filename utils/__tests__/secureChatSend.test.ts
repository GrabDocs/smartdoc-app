import {
  applySecureChatReceipts,
  isSecureChatType,
  keepRecentlySentSecureMessages,
  normalizeSecureChatReceipt,
  restoreFailedSecureDraft,
  secureChatSeenByLabel,
  secureChatStatusLabel,
  upsertSentSecureMessage,
  type SecureChatReceiptStatus,
} from '../secureChatSend';

type Row = { id: number; content: string; is_own_message: boolean; receipt_status?: SecureChatReceiptStatus | null };

const own = (id: number, content = 'hi', receipt_status: SecureChatReceiptStatus = 'sent'): Row => ({
  id,
  content,
  is_own_message: true,
  receipt_status,
});

describe('secure chat send', () => {
  it('recognizes secure chat types', () => {
    expect(isSecureChatType('user_direct')).toBe(true);
    expect(isSecureChatType('workspace')).toBe(true);
    expect(isSecureChatType('ai_assistant')).toBe(false);
    expect(isSecureChatType(undefined)).toBe(false);
  });

  it('adds a confirmed message to the conversation', () => {
    expect(upsertSentSecureMessage<Row>([], own(10))).toEqual([own(10)]);
  });

  it('keeps repeated text sent as separate messages', () => {
    expect(upsertSentSecureMessage([own(10)], own(11)).map((m) => m.id)).toEqual([10, 11]);
  });

  it('does not duplicate a message that is already shown', () => {
    const echoed: Row = { id: 10, content: 'hi', is_own_message: false };
    expect(upsertSentSecureMessage([echoed], own(10))).toEqual([own(10)]);
    expect(upsertSentSecureMessage([own(10, 'hi', 'read')], own(10))[0].receipt_status).toBe('read');
  });

  it('keeps messages sent during a reload', () => {
    expect(keepRecentlySentSecureMessages([own(9)], [own(10)]).map((m) => m.id)).toEqual([9, 10]);
    const loaded = [own(10)];
    expect(keepRecentlySentSecureMessages(loaded, [own(10)])).toBe(loaded);
  });

  it('labels each delivery state', () => {
    expect(secureChatStatusLabel({ is_sending: true })).toBe('Sending…');
    expect(secureChatStatusLabel({ receipt_status: normalizeSecureChatReceipt(undefined) })).toBe('Sent');
    expect(secureChatStatusLabel({ receipt_status: 'delivered' })).toBe('Delivered');
    expect(secureChatStatusLabel({ receipt_status: 'read' })).toBe('Read');
    expect(secureChatStatusLabel({})).toBeNull();
  });

  it('advances receipts on own messages only', () => {
    const other: Row = { id: 9, content: 'yo', is_own_message: false };
    const rows = [other, own(10)];
    const next = applySecureChatReceipts(rows, [
      { id: 9, receipt_status: 'read' },
      { id: 10, receipt_status: 'read' },
    ]);
    expect(next[0]).toBe(other);
    expect(next[1].receipt_status).toBe('read');
    expect(applySecureChatReceipts(next, [{ id: 10, receipt_status: 'sent' }])).toBe(next);
  });

  it('tracks partial reads in group chats', () => {
    const rows = [own(10, 'hi', 'delivered')];
    const counts = { read: 1, delivered: 3, total: 3 };
    const next = applySecureChatReceipts<Row & { receipt_counts?: typeof counts | null }>(rows, [
      { id: 10, receipt_status: 'delivered', receipt_counts: counts },
    ]);
    expect(secureChatSeenByLabel(next[0])).toBe('Seen by 1');
    expect(applySecureChatReceipts(next, [{ id: 10, receipt_status: 'delivered', receipt_counts: { ...counts } }])).toBe(next);
    expect(secureChatSeenByLabel({ receipt_status: 'read', receipt_counts: counts })).toBeNull();
    expect(secureChatSeenByLabel({ receipt_status: 'delivered', receipt_counts: { read: 0, delivered: 1, total: 1 } })).toBeNull();
  });

  it('restores a failed draft without losing newer text', () => {
    expect(restoreFailedSecureDraft('one', '')).toBe('one');
    expect(restoreFailedSecureDraft('one', 'two')).toBe('one\ntwo');
  });
});
