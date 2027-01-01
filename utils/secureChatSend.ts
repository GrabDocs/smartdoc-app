export type SecureChatReceiptStatus = 'sent' | 'delivered' | 'read';

export type SecureChatReceiptCounts = { read: number; delivered: number; total: number };

interface SecureChatRow {
  id: number;
  is_own_message?: boolean;
  receipt_status?: SecureChatReceiptStatus | null;
  receipt_counts?: SecureChatReceiptCounts | null;
}

/** "Seen by N" while only some members of a group have read the message. */
export function secureChatSeenByLabel(row: {
  receipt_status?: SecureChatReceiptStatus | null;
  receipt_counts?: SecureChatReceiptCounts | null;
}): string | null {
  const counts = row.receipt_counts;
  if (!counts || counts.total <= 1 || counts.read <= 0 || row.receipt_status === 'read') return null;
  return `Seen by ${counts.read}`;
}

const RECEIPT_RANK: Record<SecureChatReceiptStatus, number> = { sent: 1, delivered: 2, read: 3 };

export function isSecureChatType(type: string | null | undefined): boolean {
  return type === 'user_direct' || type === 'workspace';
}

export function normalizeSecureChatReceipt(status: unknown): SecureChatReceiptStatus {
  return status === 'delivered' || status === 'read' ? status : 'sent';
}

/** Receipts only move forward, so a late response cannot turn "Read" back into "Sent". */
export function furthestSecureChatReceipt(
  a: SecureChatReceiptStatus | null | undefined,
  b: SecureChatReceiptStatus | null | undefined,
): SecureChatReceiptStatus | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return RECEIPT_RANK[b] > RECEIPT_RANK[a] ? b : a;
}

export function secureChatStatusLabel(row: {
  is_sending?: boolean;
  receipt_status?: SecureChatReceiptStatus | null;
}): string | null {
  if (row.is_sending) return 'Sending…';
  switch (row.receipt_status) {
    case 'sent':
      return 'Sent';
    case 'delivered':
      return 'Delivered';
    case 'read':
      return 'Read';
    default:
      return null;
  }
}

/**
 * Add a message the server confirmed. Only the server id identifies a duplicate,
 * so sending the same text twice still shows both messages.
 */
export function upsertSentSecureMessage<T extends SecureChatRow>(messages: T[], sent: T): T[] {
  const index = messages.findIndex((m) => Number(m.id) === Number(sent.id));
  if (index === -1) return [...messages, sent];
  const next = [...messages];
  next[index] = {
    ...messages[index],
    ...sent,
    is_own_message: true,
    receipt_status: furthestSecureChatReceipt(messages[index].receipt_status, sent.receipt_status),
  };
  return next;
}

/** Keep messages confirmed while a reload was in flight; that response may predate them. */
export function keepRecentlySentSecureMessages<T extends SecureChatRow>(loaded: T[], sent: T[]): T[] {
  if (!sent.length) return loaded;
  const ids = new Set(loaded.map((m) => Number(m.id)));
  const missing = sent.filter((m) => !ids.has(Number(m.id)));
  return missing.length ? [...loaded, ...missing] : loaded;
}

export function applySecureChatReceipts<T extends SecureChatRow>(
  messages: T[],
  fresh: { id: number; receipt_status?: string | null; receipt_counts?: SecureChatReceiptCounts | null }[],
): T[] {
  const byId = new Map<number, SecureChatReceiptStatus>();
  const countsById = new Map<number, SecureChatReceiptCounts>();
  for (const m of fresh) {
    if (m?.receipt_status) byId.set(Number(m.id), normalizeSecureChatReceipt(m.receipt_status));
    if (m?.receipt_counts) countsById.set(Number(m.id), m.receipt_counts);
  }
  let changed = false;
  const next = messages.map((m) => {
    const status = byId.get(Number(m.id));
    if (!status || !m.is_own_message) return m;
    const merged = furthestSecureChatReceipt(m.receipt_status, status);
    const counts = countsById.get(Number(m.id));
    const prev = m.receipt_counts;
    const countsChanged =
      !!counts &&
      (!prev || counts.read !== prev.read || counts.delivered !== prev.delivered || counts.total !== prev.total);
    if (merged === m.receipt_status && !countsChanged) return m;
    changed = true;
    return { ...m, receipt_status: merged, ...(countsChanged ? { receipt_counts: counts } : {}) };
  });
  return changed ? next : messages;
}

/** Chat-list preview. A message with only files has empty content. */
export function secureChatPreview(message: any): string {
  if (!message) return '';
  if (message.is_deleted) return 'Deleted';
  const content = typeof message.content === 'string' ? message.content : '';
  if (content.trim()) return content;
  const raw = [message.metadata?.attachments, message.attachments].find((list) => Array.isArray(list) && list.length);
  const attachments = raw ? raw.filter(Boolean) : [];
  if (attachments.length) {
    const name = String(attachments[0].name || attachments[0].filename || 'Attachment');
    return attachments.length > 1 ? `📎 ${name} +${attachments.length - 1}` : `📎 ${name}`;
  }
  return message.message_type === 'file' ? '📎 Attachment' : content;
}

/** Put a failed message back in the composer ahead of anything typed meanwhile. */
export function restoreFailedSecureDraft(failed: string, current: string): string {
  return current.trim() ? `${failed}\n${current}` : failed;
}
