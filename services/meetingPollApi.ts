import { apiClient } from './api';

const client = () => apiClient.client;

export async function meetingPollList(view: 'active' | 'archive' = 'active') {
  const { data } = await client().get('/api/v1/meeting-polls', { params: { view } });
  return data;
}

export async function meetingPollGet(id: number) {
  const { data } = await client().get(`/api/v1/meeting-polls/${id}`);
  return data;
}

export async function meetingPollCreate(body: Record<string, unknown>) {
  const { data } = await client().post('/api/v1/meeting-polls', body);
  return data;
}

export async function meetingPollConfirm(id: number, optionId: number) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/confirm`, { option_id: optionId });
  return data;
}

export async function meetingPollCancel(id: number) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/cancel`);
  return data;
}

export async function meetingPollExtendDeadline(id: number, closesAt: string) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/extend-deadline`, {
    closes_at: closesAt,
  });
  return data;
}

export async function meetingPollInvite(id: number, emails: string[]) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/invite`, { emails });
  return data;
}

export async function meetingPollRemoveInvitees(id: number, emails: string[]) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/invitees/remove`, { emails });
  return data;
}

export async function meetingPollResendInvitees(id: number, emails: string[]) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/invitees/resend`, { emails });
  return data;
}

export async function meetingPollRotateShareLink(id: number) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/rotate-share-link`);
  return data;
}

export async function meetingPollBulkReconsider(id: number, forceResend = false) {
  const { data } = await client().post(`/api/v1/meeting-polls/${id}/reconsider`, {
    force_resend: forceResend,
  });
  return data;
}

export async function meetingPollIndividualReconsider(
  id: number,
  inviteeId: number,
  forceResend = false,
) {
  const { data } = await client().post(
    `/api/v1/meeting-polls/${id}/invitees/${inviteeId}/reconsider`,
    { force_resend: forceResend },
  );
  return data;
}

export async function meetingPollPublishedForms() {
  const { data } = await client().get('/api/v1/web/forms');
  const list = (data.forms || data || []) as Array<Record<string, unknown>>;
  return list
    .filter((f) => f?.is_published)
    .map((f) => ({
      id: Number(f.id),
      title: String(f.title || f.name || `Form ${f.id}`),
    }))
    .filter((f) => Number.isFinite(f.id) && f.id > 0);
}
