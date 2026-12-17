import { apiClient } from './api';

const client = () => apiClient.client;

export async function bookingGetProfile() {
  const response = await client().get('/api/v1/booking/profile');
  return response.data;
}

export async function bookingUpdateProfile(body: Record<string, unknown>) {
  const response = await client().put('/api/v1/booking/profile', body);
  return response.data;
}

export async function bookingPeriodImpact(body: {
  availability_start_date?: string | null;
  availability_end_date?: string | null;
  availability_mode?: string;
  date_hours?: Record<string, unknown>;
  weekly_hours?: Record<string, unknown>;
}) {
  const response = await client().post('/api/v1/booking/profile/period-impact', body);
  return response.data;
}

export async function bookingSlotHealth() {
  const response = await client().get('/api/v1/booking/profile/slot-health');
  return response.data;
}

export async function bookingPreviewSlots(body: {
  event_type_id: number;
  start: string;
  end: string;
  settings: Record<string, unknown>;
}) {
  const response = await client().post('/api/v1/booking/profile/preview-slots', body);
  return response.data;
}

export async function bookingListEventTypes() {
  const response = await client().get('/api/v1/booking/event-types');
  return response.data;
}

export async function bookingCreateEventType(body: Record<string, unknown>) {
  const response = await client().post('/api/v1/booking/event-types', body);
  return response.data;
}

export async function bookingAttachEventFile(typeId: number, fileId: number) {
  const response = await client().post(`/api/v1/booking/event-types/${typeId}/attachments`, { file_id: fileId });
  return response.data;
}

export async function bookingListSignups(typeId: number) {
  const response = await client().get(`/api/v1/booking/event-types/${typeId}/signups`);
  return response.data;
}

export async function bookingListForms() {
  const response = await client().get('/api/v1/booking/forms');
  return response.data;
}

export async function bookingUpdateEventType(typeId: number, body: Record<string, unknown>) {
  const response = await client().put(`/api/v1/booking/event-types/${typeId}`, body);
  return response.data;
}

export async function bookingReorderEventTypes(ids: number[]) {
  const response = await client().put('/api/v1/booking/event-types/reorder', { ids });
  return response.data;
}

export async function bookingDeactivateEventType(typeId: number) {
  const response = await client().delete(`/api/v1/booking/event-types/${typeId}`);
  return response.data;
}

export async function bookingRequestReschedule(
  typeId: number,
  bookingId: number,
  reason: string,
  reminderAt?: string | null,
) {
  const response = await client().post(
    `/api/v1/booking/event-types/${typeId}/bookings/${bookingId}/request-reschedule`,
    {
      reason,
      ...(reminderAt ? { reminder_at: reminderAt } : {}),
    },
  );
  return response.data;
}

export async function bookingSendLinkEmail(typeId: number, emails: string[], message?: string) {
  const response = await client().post(`/api/v1/booking/event-types/${typeId}/send-email`, {
    recipient_emails: emails,
    message: message || '',
  });
  const failed = Array.isArray(response.data?.failed_emails) ? response.data.failed_emails : [];
  if (failed.length) {
    throw new Error(`Could not send to ${failed.join(', ')}`);
  }
  return response.data;
}

export async function bookingListForCalendarEvent(eventId: number) {
  const response = await client().get(`/api/v1/booking/calendar-events/${eventId}/bookings`);
  return response.data;
}
