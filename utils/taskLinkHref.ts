function metaNumber(meta: Record<string, unknown> | null | undefined, key: string): number | null {
  const value = meta?.[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

/** Mobile route for a linked GrabDocs item, or null when it has no screen. */
export function taskLinkHref(
  itemType: string | null | undefined,
  itemId: number | null | undefined,
  meta?: Record<string, unknown> | null,
): string | null {
  if (!itemType || itemId == null) return null;
  const chatId = metaNumber(meta, 'chat_id');
  switch (itemType) {
    case 'client':
      return `/clients/${itemId}`;
    case 'email_thread':
      return `/email-sync/thread/${itemId}`;
    case 'chat':
      return `/user-chat?chatId=${itemId}`;
    case 'chat_message':
      return chatId ? `/user-chat?chatId=${chatId}` : '/user-chat';
    case 'meeting':
      return `/quick-reach/meeting-details?meetingId=${itemId}&open_recap=1`;
    case 'calendar_event':
      return `/calendar/${itemId}`;
    case 'assist_call':
      return `/assist/calls/${itemId}`;
    case 'office_call':
      return `/assist/office/calls/${itemId}`;
    case 'assist_brief_item':
      return '/assist';
    case 'file':
      return `/drafts/edit/${itemId}`;
    case 'note': {
      const sourceType = meta && typeof meta.source_type === 'string' ? meta.source_type : null;
      const sourceId = metaNumber(meta, 'source_id');
      if (sourceType === 'calendar_event' && sourceId) return `/calendar/${sourceId}`;
      if (sourceType === 'file' && sourceId) return `/drafts/edit/${sourceId}`;
      return '/calendar';
    }
    default:
      return null;
  }
}
