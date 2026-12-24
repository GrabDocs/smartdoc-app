import { apiClient } from './api';

const BASE = '/api/v1/tasks';
const client = () => apiClient.client;

export type TaskItemType =
  | 'assist_brief_item'
  | 'assist_call'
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
