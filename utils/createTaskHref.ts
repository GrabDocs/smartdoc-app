export function createTaskHref(opts: {
  title?: string;
  description?: string;
  due_at?: string | null;
  board?: number | null;
  client_id?: number | null;
  source_type?: string;
  source_id?: number;
}): string {
  const params = new URLSearchParams();
  if (opts.title) params.set('title', opts.title);
  if (opts.description) params.set('description', opts.description);
  if (opts.due_at) params.set('due_at', opts.due_at);
  if (opts.board) params.set('board', String(opts.board));
  if (opts.client_id) params.set('client_id', String(opts.client_id));
  if (opts.source_type) params.set('source_type', opts.source_type);
  if (opts.source_id != null) params.set('source_id', String(opts.source_id));
  const qs = params.toString();
  return qs ? `/tasks/create?${qs}` : '/tasks/create';
}
