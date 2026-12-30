/**
 * GrabDocs Assist API helpers — /api/v1/assist
 */

import { apiClient } from './api';

const BASE = '/api/v1/assist';
const client = () => apiClient.client;

export type AssistBriefItem = {
  id: number;
  item_type: string;
  title: string;
  detail?: string | null;
  status: string;
  first_seen_date?: string | null;
  due_at?: string | null;
  source_refs?: { kind?: string; id?: number; filename?: string }[];
};

export const ASSIST_USAGE_LABELS: Record<string, string> = {
  archive: 'Archive indexing',
  attachments: 'Attachments / OCR / filing',
  calls: 'Calls',
  ask: 'Ask',
  explain: 'Explain',
  daily_brief: 'Daily Brief',
};

export async function getAssistStatus(ownerUserId?: number, opts?: { light?: boolean }) {
  const res = await client().get(`${BASE}/status`, {
    params: {
      ...(ownerUserId ? { owner_user_id: ownerUserId } : {}),
      ...(opts?.light ? { light: 1 } : {}),
    },
  });
  return res.data;
}

export async function completeAssistSetup(body: Record<string, unknown>) {
  const res = await client().post(`${BASE}/setup`, body);
  return res.data;
}

export async function getAssistTaxonomy() {
  const res = await client().get(`${BASE}/taxonomy`);
  return res.data;
}

export async function getSetupEstimate(lookbackMode: string, lookbackFrom?: string, timezone?: string) {
  const res = await client().get(`${BASE}/setup/estimate`, {
    params: {
      lookback_mode: lookbackMode,
      ...(lookbackFrom ? { lookback_from: lookbackFrom } : {}),
      ...(timezone ? { timezone } : {}),
    },
  });
  return res.data;
}

export async function getTodayBrief(ownerUserId?: number) {
  const res = await client().get(`${BASE}/brief/today`, {
    params: ownerUserId ? { owner_user_id: ownerUserId } : undefined,
  });
  return res.data;
}

export async function generateTodayBrief() {
  const res = await client().post(`${BASE}/brief/generate`);
  return res.data;
}

export async function patchBriefItem(
  itemId: number,
  body: Record<string, unknown>,
  ownerUserId?: number,
) {
  const res = await client().patch(`${BASE}/brief/items/${itemId}`, {
    ...body,
    owner_user_id: ownerUserId,
  });
  return res.data;
}

export async function addBriefItemToCalendar(
  itemId: number,
  ownerUserId?: number,
  when?: { start_time: string; end_time?: string; all_day?: boolean },
) {
  const res = await client().post(`${BASE}/brief/items/${itemId}/add-to-calendar`, {
    owner_user_id: ownerUserId,
    ...(when || {}),
  });
  return res.data;
}

export async function getBriefItemSource(itemId: number, ownerUserId?: number) {
  const res = await client().get(`${BASE}/brief/items/${itemId}/source`, {
    params: ownerUserId ? { owner_user_id: ownerUserId } : undefined,
  });
  return res.data;
}

export async function askAssist(question: string, ownerUserId?: number, chatHistoryId?: number | null) {
  const res = await client().post(
    `${BASE}/ask`,
    {
      question,
      owner_user_id: ownerUserId,
      ...(chatHistoryId ? { chat_history_id: chatHistoryId } : {}),
    },
    { timeout: 90000 },
  );
  return res.data;
}

export type AssistAskThread = {
  id: number;
  title: string;
  last_message_preview?: string | null;
  message_count?: number | null;
  updated_at?: string | null;
};

export async function listAssistAskThreads(ownerUserId?: number) {
  const res = await client().get(`${BASE}/ask/history`, {
    params: ownerUserId ? { owner_user_id: ownerUserId } : undefined,
  });
  return res.data as { threads: AssistAskThread[] };
}

export async function getAssistAskThread(threadId: number, ownerUserId?: number) {
  const res = await client().get(`${BASE}/ask/history/${threadId}`, {
    params: ownerUserId ? { owner_user_id: ownerUserId } : undefined,
  });
  return res.data as {
    thread: AssistAskThread;
    messages: {
      role: 'user' | 'assistant';
      content: string;
      timestamp?: string;
      citations?: any[];
      note?: string;
    }[];
  };
}

export async function listAssistCalls(ownerUserId?: number) {
  const res = await client().get(`${BASE}/calls`, {
    params: ownerUserId ? { owner_user_id: ownerUserId } : undefined,
  });
  return res.data;
}

export async function getAssistCall(callId: number, ownerUserId?: number) {
  const res = await client().get(`${BASE}/calls/${callId}`, {
    params: ownerUserId ? { owner_user_id: ownerUserId } : undefined,
  });
  return res.data;
}

export async function getAssistScheduleSettings() {
  const res = await client().get(`${BASE}/schedule/settings`);
  return res.data;
}

export async function saveAssistScheduleSettings(body: Record<string, unknown>) {
  const res = await client().post(`${BASE}/schedule/settings`, body);
  return res.data;
}

export async function setupAssistCalls(body: Record<string, unknown>) {
  const res = await client().post(`${BASE}/calls/setup`, body);
  return res.data;
}

export async function searchAssistNumbers(areaCode?: string) {
  const res = await client().get(`${BASE}/numbers/available`, {
    params: areaCode ? { area_code: areaCode } : undefined,
  });
  return res.data;
}

export async function purchaseAssistNumber(phoneNumber: string) {
  const res = await client().post(`${BASE}/numbers/purchase`, { phone_number: phoneNumber });
  return res.data;
}

export async function retryAssistNumberSetup() {
  const res = await client().post(`${BASE}/numbers/setup-retry`);
  return res.data;
}

export async function startAssistTestCall() {
  const res = await client().post(`${BASE}/calls/test`);
  return res.data;
}

export async function startAssistOutboundCall(to: string) {
  const res = await client().post(`${BASE}/calls/outbound`, { to });
  return res.data;
}

export async function listAssistPeople() {
  const res = await client().get(`${BASE}/people`);
  return res.data;
}

export async function resumeAssistArchive() {
  const res = await client().post(`${BASE}/archive/resume`);
  return res.data;
}

export async function getAssistArchiveMessage(messageId: number, ownerUserId?: number) {
  const res = await client().get(`${BASE}/archive/${messageId}`, {
    params: ownerUserId ? { owner_user_id: ownerUserId } : undefined,
  });
  return res.data;
}

export async function explainAssistDocument(payload: { file_id?: number; text?: string }) {
  const res = await client().post(`${BASE}/explain`, payload);
  return res.data;
}

export type AssistArchiveCursor = {
  id?: number;
  connection_id?: number;
  cursor_kind?: string;
  status?: string;
  messages_imported?: number;
  mailbox_label?: string;
  platform?: string;
  account_name?: string | null;
  last_error?: string | null;
  updated_at?: string | null;
  stalled?: boolean;
  usage_by_category?: Record<string, unknown> | null;
};

const ARCHIVE_BACKFILL_STALL_MS = 15 * 60 * 1000;

export function archiveCursorStalled(cursor: AssistArchiveCursor | undefined | null): boolean {
  if (!cursor) return false;
  if (cursor.stalled) return true;
  if (String(cursor.cursor_kind || '') !== 'backfill' || String(cursor.status || '') !== 'running') {
    return false;
  }
  const err = String(cursor.last_error || '').toLowerCase();
  if (err.includes('not making progress') || err.includes('stuck')) return true;
  const updated = Date.parse(String(cursor.updated_at || ''));
  if (!Number.isFinite(updated)) return false;
  return Date.now() - updated >= ARCHIVE_BACKFILL_STALL_MS;
}

export function archiveCursorKindLabel(kind?: string): string {
  if (kind === 'backfill') return 'Historical import';
  if (kind === 'incremental') return 'New mail';
  return kind || 'Sync';
}

export function archiveCursorStatusLabel(cursor: AssistArchiveCursor): string {
  const status = String(cursor?.status || '');
  if (status === 'done') return 'Finished';
  if (status === 'synced') {
    return cursor?.cursor_kind === 'incremental' ? 'Up to date' : 'Finished';
  }
  if (status === 'running') {
    if (cursor?.cursor_kind === 'backfill' && archiveCursorStalled(cursor)) return 'Stuck';
    return cursor?.cursor_kind === 'incremental' ? 'Syncing' : 'Importing';
  }
  if (status === 'paused_credits') return 'Paused — out of credits';
  if (status === 'paused_quota') return 'Paused — quota';
  if (status === 'paused_disconnected') return 'Paused — mailbox disconnected';
  if (status === 'error_auth') return 'Needs reconnect';
  if (status === 'cancelled') return 'Stopped until resume';
  // Never surface raw snake_case codes in the UI.
  return status.replace(/_/g, ' ') || 'unknown';
}

export function formatArchiveCursorLine(cursor: AssistArchiveCursor): string {
  const mailbox = String(cursor?.mailbox_label || cursor?.account_name || '').trim();
  const kind = archiveCursorKindLabel(cursor?.cursor_kind);
  const status = archiveCursorStatusLabel(cursor);
  const imported = Number(cursor?.messages_imported || 0);
  const count =
    cursor?.cursor_kind === 'incremental' && (status === 'Up to date' || status === 'Syncing')
      ? imported > 0
        ? ` · ${imported} messages`
        : ''
      : ` · ${imported} messages`;
  const line = `${kind} · ${status}${count}`;
  return mailbox ? `${mailbox} · ${line}` : line;
}

export type AssistConnectionPill = {
  key: string;
  label: string;
  tone: 'ok' | 'warn';
};

/** Status pills for Assist settings (Connected / Syncing / Paused / Needs reconnect). */
export function assistConnectionStatusPills(
  cursors: AssistArchiveCursor[] | undefined | null,
  setupCompleted: boolean,
): AssistConnectionPill[] {
  if (!setupCompleted) return [];
  const list = cursors || [];
  const needsReconnect = list.some((c) =>
    ['paused_disconnected', 'error_auth'].includes(String(c?.status || '')),
  );
  if (needsReconnect) {
    return [{ key: 'reconnect', label: 'Needs reconnect', tone: 'warn' }];
  }
  const syncing = list.some((c) => String(c?.status || '') === 'running');
  const paused = list.some((c) =>
    ['paused_credits', 'paused_quota', 'cancelled'].includes(String(c?.status || '')),
  );
  if (syncing) {
    return [
      { key: 'connected', label: 'Connected', tone: 'ok' },
      { key: 'syncing', label: 'Syncing', tone: 'ok' },
    ];
  }
  if (paused) {
    return [{ key: 'paused', label: 'Paused', tone: 'warn' }];
  }
  return [{ key: 'connected', label: 'Connected', tone: 'ok' }];
}

/** Group deduped cursors under each mailbox for the Archive progress section. */
export function groupArchiveCursorsByMailbox(
  cursors: AssistArchiveCursor[] | undefined | null,
): { label: string; cursors: AssistArchiveCursor[] }[] {
  const list = dedupeArchiveCursorsForDisplay(cursors);
  const order: string[] = [];
  const map = new Map<string, AssistArchiveCursor[]>();
  for (const c of list) {
    const key = String(c.connection_id || c.mailbox_label || c.account_name || 'Mailbox');
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key)!.push(c);
  }
  return order.map((key) => {
    const rows = map.get(key) || [];
    const label = rows[0]?.mailbox_label || rows[0]?.account_name || 'Mailbox';
    return { label: String(label), cursors: rows };
  });
}

/** Client-side safety net: one row per mailbox + kind. */
export function dedupeArchiveCursorsForDisplay(
  cursors: AssistArchiveCursor[] | undefined | null,
): AssistArchiveCursor[] {
  const list = cursors || [];
  const best = new Map<string, AssistArchiveCursor>();
  const rank = (status?: string) => {
    const s = String(status || '');
    if (s === 'running') return 0;
    if (s.startsWith('paused') || s === 'error_auth') return 1;
    if (s === 'synced' || s === 'done') return 2;
    return 3;
  };
  for (const c of list) {
    const key = `${c.connection_id || 0}:${c.cursor_kind || ''}`;
    const prev = best.get(key);
    if (!prev || rank(c.status) < rank(prev.status) || (rank(c.status) === rank(prev.status) && Number(c.id || 0) > Number(prev.id || 0))) {
      best.set(key, c);
    }
  }
  return Array.from(best.values()).sort((a, b) => {
    const ko = (k?: string) => (k === 'backfill' ? 0 : k === 'incremental' ? 1 : 9);
    return (
      ko(a.cursor_kind) - ko(b.cursor_kind) ||
      String(a.mailbox_label || '').localeCompare(String(b.mailbox_label || '')) ||
      Number(a.id || 0) - Number(b.id || 0)
    );
  });
}

/** True when Stop archive until resume should be offered for this job. */
export function archiveCursorStoppable(cursor: AssistArchiveCursor | undefined | null): boolean {
  const status = String(cursor?.status || '');
  if (['running', 'paused_quota', 'paused_credits', 'paused_disconnected'].includes(status)) return true;
  // Caught-up new mail would sync again on the next pass unless the owner stops it.
  return cursor?.cursor_kind === 'incremental' && status === 'synced';
}

export function archiveCursorsActive(cursors: AssistArchiveCursor[] | undefined | null): boolean {
  return (cursors || []).some((c) => ['running', 'paused_quota'].includes(String(c?.status || '')));
}

/** True when archive can be resumed (credits/quota/disconnect/cancel). */
export function archiveCursorsResumable(cursors: AssistArchiveCursor[] | undefined | null): boolean {
  return (cursors || []).some((c) =>
    ['paused_credits', 'paused_quota', 'cancelled', 'paused_disconnected'].includes(
      String(c?.status || ''),
    ),
  );
}

export function summarizeArchiveSync(cursors: AssistArchiveCursor[] | undefined | null): string | null {
  const list = cursors || [];
  if (!list.length) return null;
  const backfills = list.filter((c) => c.cursor_kind === 'backfill');
  const pausedBackfill = backfills.find((c) =>
    ['paused_credits', 'paused_quota', 'paused_disconnected', 'cancelled'].includes(
      String(c?.status || ''),
    ),
  );
  if (pausedBackfill) {
    const mailbox = pausedBackfill.mailbox_label || 'Mailbox';
    const status = archiveCursorStatusLabel(pausedBackfill).toLowerCase();
    return `${mailbox} archive is ${status} · imported ${Number(pausedBackfill.messages_imported || 0)}. Resume from Settings when ready.`;
  }
  const stalledBackfill = backfills.find((c) => c.status === 'running' && archiveCursorStalled(c));
  if (stalledBackfill) {
    const mailbox = stalledBackfill.mailbox_label || 'Mailbox';
    return `${mailbox} historical import looks stuck at ${Number(stalledBackfill.messages_imported || 0)}. Open Settings to retry or stop.`;
  }
  const activeBackfill = backfills.find((c) => c.status === 'running');
  if (activeBackfill) {
    const mailbox = activeBackfill.mailbox_label || 'Mailbox';
    return `${mailbox} historical import is running (${Number(activeBackfill.messages_imported || 0)} so far). Mail becomes searchable as it lands.`;
  }
  const live = list.find((c) => c.cursor_kind === 'incremental' && c.status === 'running');
  if (live) {
    return `${live.mailbox_label || 'Mailbox'} is syncing new mail.`;
  }
  const finished = backfills.filter((c) => c.status === 'done' || c.status === 'synced');
  const syncedLive = list.find((c) => c.cursor_kind === 'incremental' && c.status === 'synced');
  if (finished.length || syncedLive) {
    const label = (syncedLive || finished[finished.length - 1])?.mailbox_label || 'Mailbox';
    return `${label} is connected. Historical import finished; new mail keeps syncing in the background.`;
  }
  return null;
}

/** Prefer readable citation dates; never leave raw ISO in the Sources list. */
export function formatAssistCitationDate(raw?: string | null): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (/[A-Za-z]{3,}/.test(text) && !/^\d{4}-\d{2}-\d{2}/.test(text)) {
    return text;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  try {
    return parsed.toLocaleString(undefined, {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return text;
  }
}

const OFFICE = `${BASE}/office`;

export async function getOfficeConversations() {
  const res = await client().get(`${OFFICE}/conversations`);
  return res.data;
}

export async function getOfficeCalls() {
  const res = await client().get(`${OFFICE}/calls`);
  return res.data;
}

export async function getOfficeCall(callId: number) {
  const res = await client().get(`${OFFICE}/calls/${callId}`);
  return res.data;
}

export async function getOfficeSmsThread(threadId: number) {
  const res = await client().get(`${OFFICE}/sms-threads/${threadId}`);
  return res.data;
}

export async function getOfficeEmailThread(threadId: number) {
  const res = await client().get(`${OFFICE}/email-threads/${threadId}`);
  return res.data;
}

export async function getArchiveProgress() {
  const res = await client().get(`${BASE}/archive/progress`);
  return res.data;
}

export async function cancelAssistArchive() {
  const res = await client().post(`${BASE}/archive/cancel`);
  return res.data;
}
