export function createTaskHref(opts: {
  title?: string;
  description?: string;
  due_at?: string | null;
  board?: number | null;
  client_id?: number | null;
  source_type?: string;
  source_id?: number;
}): { pathname: '/tasks/create'; params: Record<string, string> } {
  const params: Record<string, string> = {};
  if (opts.title) params.title = opts.title;
  if (opts.description) params.description = opts.description;
  if (opts.due_at) params.due_at = opts.due_at;
  if (opts.board) params.board = String(opts.board);
  if (opts.client_id) params.client_id = String(opts.client_id);
  if (opts.source_type) params.source_type = opts.source_type;
  if (opts.source_id != null) params.source_id = String(opts.source_id);
  return { pathname: '/tasks/create', params };
}
