import { apiClient } from './api';

const BASE = '/api/v1/tasks';
const client = () => apiClient.client;

export type TaskItemType =
  | 'assist_brief_item'
  | 'assist_call'
  | 'office_call'
  | 'meeting'
  | 'email_thread'
  | 'chat'
  | 'chat_message'
  | 'note'
  | 'calendar_event'
  | 'client'
  | 'file';

export interface TaskPerson {
  id: number;
  name: string;
  email?: string | null;
}

export interface TaskBoardSummary {
  id: number;
  name: string;
  role: string | null;
  can_manage?: boolean;
  is_personal_default?: boolean;
  open_count?: number;
  overdue_count?: number;
  color?: string;
}

export interface TaskStatus {
  id: number;
  label: string;
  color: string;
  is_done?: boolean;
  is_completed?: boolean;
}

export interface TaskGroup {
  id: number;
  name: string;
  color: string;
  position: number;
}

export interface TaskBoard extends TaskBoardSummary {
  can_edit: boolean;
  statuses: TaskStatus[];
  groups: TaskGroup[];
}

export interface TaskLink {
  id: number;
  item_type: string;
  item_id: number;
  label: string | null;
  meta?: Record<string, unknown> | null;
  position?: number;
  available?: boolean;
}

export interface TaskActivity {
  id: number;
  kind: string;
  body: string | null;
  deleted?: boolean;
  created_at?: string | null;
  user?: TaskPerson | null;
}

export interface Task {
  id: number;
  title: string;
  due_at: string | null;
  due_inherited?: boolean;
  parent_task_id?: number | null;
  source_type?: string | null;
  source_id?: number | null;
  origin_type?: string | null;
  source_available?: boolean;
  completed_at: string | null;
  completion_state?: string;
  is_overdue?: boolean;
  waiting_on_client?: boolean;
  client_id?: number | null;
  client?: { id: number; display_name: string } | null;
  assignees: TaskPerson[];
  board_id?: number;
  group_id?: number | null;
  board?: { id: number; name: string } | null;
  status?: TaskStatus | null;
  status_id?: number | null;
  description?: string | null;
  priority?: string | null;
}

export interface TaskCondition {
  id: number;
  task_id: number;
  kind: string;
  label: string | null;
  required: boolean;
  completion: string;
  state: string;
  match_resolution: string;
  candidate_client_ids: number[];
  candidate_clients?: { id: number; display_name: string }[];
  matched_at: string | null;
  match_reason?: string | null;
  match_email?: string | null;
  match_item_id?: number | null;
  match_item_type?: string | null;
  version?: number;
  task_title?: string;
}

export interface TaskDetail extends Task {
  can_edit: boolean;
  can_comment?: boolean;
  can_confirm?: boolean;
  requirements_met?: boolean;
  description: string | null;
  client_id: number | null;
  conditions?: TaskCondition[];
  condition_history?: { id: number; body: string | null; kind: string }[];
  event_activity?: { id: number; event_type: string; occurred_at: string | null }[];
  subtasks: Task[];
  activity: TaskActivity[];
  links?: TaskLink[];
  statuses?: TaskStatus[];
  groups?: TaskGroup[];
}

export interface TaskSourcePreview {
  title: string | null;
  description: string | null;
  due_at: string | null;
  client_id: number | null;
  label: string | null;
}

export async function listPeople(boardId?: number | null): Promise<TaskPerson[]> {
  const res = await client().get(`${BASE}/people`, { params: { board_id: boardId || undefined } });
  return res.data.people || [];
}

export async function listBoards(): Promise<TaskBoardSummary[]> {
  const res = await client().get(`${BASE}/boards`);
  return res.data.boards || [];
}

export async function getBoard(boardId: number): Promise<TaskBoard> {
  return (await client().get(`${BASE}/boards/${boardId}`)).data;
}

export async function createBoard(body: { name: string; visibility?: string }): Promise<TaskBoard> {
  return (await client().post(`${BASE}/boards`, body)).data;
}

export async function listBoardTasks(boardId: number): Promise<Task[]> {
  const res = await client().get(`${BASE}/boards/${boardId}/tasks`);
  return res.data.tasks || [];
}

export async function queryTasks(params: Record<string, string | number | undefined> = {}): Promise<Task[]> {
  const res = await client().get(BASE, { params });
  return res.data.tasks || [];
}

export async function getTask(taskId: number): Promise<TaskDetail> {
  return (await client().get(`${BASE}/${taskId}`)).data;
}

export async function createTask(body: Record<string, unknown>): Promise<TaskDetail> {
  return (await client().post(BASE, body)).data;
}

export async function updateTask(taskId: number, body: Record<string, unknown>): Promise<TaskDetail> {
  return (await client().patch(`${BASE}/${taskId}`, body)).data;
}

export async function addComment(taskId: number, body: string, mentionUserIds: number[] = []): Promise<TaskActivity> {
  return (await client().post(`${BASE}/${taskId}/comments`, { body, mention_user_ids: mentionUserIds })).data;
}

export async function listTaskActivity(taskId: number): Promise<TaskActivity[]> {
  const res = await client().get(`${BASE}/${taskId}/activity`);
  return res.data.activity || [];
}

export async function getSourcePreview(sourceType: string, sourceId: number): Promise<TaskSourcePreview> {
  return (await client().get(`${BASE}/source-preview`, { params: { source_type: sourceType, source_id: sourceId } })).data;
}

export async function addTaskLink(taskId: number, body: { item_type: string; item_id: number; label?: string }): Promise<TaskLink> {
  return (await client().post(`${BASE}/${taskId}/links`, body)).data;
}

export async function reorderTaskLinks(taskId: number, ids: number[]): Promise<TaskLink[]> {
  const res = await client().put(`${BASE}/${taskId}/links/order`, { ids });
  return res.data.links || [];
}

export async function reorderSubtasks(taskId: number, ids: number[]): Promise<Task[]> {
  const res = await client().put(`${BASE}/${taskId}/subtasks/order`, { ids });
  return res.data.subtasks || [];
}

export async function reorderBoardTasks(boardId: number, groupId: number | null, ids: number[]): Promise<Task[]> {
  const res = await client().put(`${BASE}/boards/${boardId}/tasks/order`, { group_id: groupId, ids });
  return res.data.tasks || [];
}

export function originChipLabel(type?: string | null): string | null {
  if (!type) return null;
  const labels: Record<string, string> = {
    email_thread: 'Email',
    chat: 'Chat',
    chat_message: 'Chat',
    assist_brief_item: 'Assist',
    assist_call: 'Assist',
    meeting: 'Meeting',
    file: 'File',
    calendar_event: 'Calendar',
    client: 'Client',
  };
  return labels[type] || 'Other';
}

export interface ConditionMatchItem {
  item_type: string;
  item_id: number;
  label: string;
  subtitle?: string | null;
}

export async function searchConditionItems(params: {
  taskId: number;
  kind: string;
  q?: string;
  itemType?: string | null;
  itemId?: number | null;
}): Promise<ConditionMatchItem[]> {
  const res = await client().get(`${BASE}/items/search`, {
    params: {
      task_id: params.taskId,
      kind: params.kind,
      q: params.q || undefined,
      item_type: params.itemType || undefined,
      item_id: params.itemId || undefined,
    },
  });
  return res.data.items || [];
}

export async function addCondition(taskId: number, body: Record<string, unknown>): Promise<TaskDetail> {
  return (await client().post(`${BASE}/${taskId}/conditions`, body)).data;
}

export async function updateCondition(conditionId: number, body: Record<string, unknown>): Promise<TaskDetail> {
  return (await client().patch(`${BASE}/conditions/${conditionId}`, body)).data;
}

export async function deleteCondition(conditionId: number): Promise<TaskDetail> {
  return (await client().delete(`${BASE}/conditions/${conditionId}`)).data;
}

export async function confirmCondition(conditionId: number, accept = true): Promise<TaskDetail> {
  return (await client().post(`${BASE}/conditions/${conditionId}/confirm`, { accept })).data;
}

export async function chooseConditionClient(conditionId: number, body: { client_id?: number; dismiss?: boolean }): Promise<TaskDetail> {
  return (await client().post(`${BASE}/conditions/${conditionId}/client`, body)).data;
}

export async function checkCondition(conditionId: number, done = true): Promise<TaskDetail> {
  return (await client().post(`${BASE}/conditions/${conditionId}/check`, { done })).data;
}

export async function getTaskQueues(): Promise<{ client_choice: TaskCondition[]; confirm: TaskCondition[] }> {
  return (await client().get(`${BASE}/queues`)).data;
}

export function taskIsDone(task: { completion_state?: string | null; completed_at?: string | null }): boolean {
  return task.completion_state === 'completed' || Boolean(task.completed_at);
}

export function preferredTaskTimezone(accountTimezone?: string | null): string {
  const account = (accountTimezone || '').trim();
  if (account) return account;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function timezoneFromMobileUser(payload: any): string | null {
  return payload?.data?.timezone || payload?.timezone || payload?.user?.timezone || payload?.data?.user?.timezone || null;
}

export async function loadPreferredTaskTimezone(): Promise<string> {
  try {
    const res = await client().get('/api/v1/mobile/user');
    return preferredTaskTimezone(timezoneFromMobileUser(res.data));
  } catch {
    return preferredTaskTimezone();
  }
}

export function formatDueInTimezone(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString(undefined, { timeZone: preferredTaskTimezone(timeZone) });
  } catch {
    return date.toLocaleString();
  }
}

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

function isoFromZonedParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): string {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const shown = zonedParts(new Date(utcGuess), timeZone);
  const shownAsUtc = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second);
  return new Date(utcGuess - (shownAsUtc - utcGuess)).toISOString();
}

/** Interpret a DateTimePicker Date's device-local wall clock in the preferred zone. */
export function dueIsoFromDate(date: Date, timeZone?: string | null): string {
  const tz = preferredTaskTimezone(timeZone);
  return isoFromZonedParts(
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    tz,
  );
}

/** Date whose device-local components match the stored instant in the preferred zone. */
export function pickerDateFromIso(iso: string | Date | null | undefined, timeZone?: string | null): Date {
  const instant = iso instanceof Date ? iso : iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(instant.getTime()) ? new Date() : instant;
  const parts = zonedParts(safe, preferredTaskTimezone(timeZone));
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0, 0);
}

export function localDayKeyFromIso(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '';
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return '';
  const parts = zonedParts(instant, preferredTaskTimezone(timeZone));
  return `${parts.year}-${parts.month - 1}-${parts.day}`;
}
