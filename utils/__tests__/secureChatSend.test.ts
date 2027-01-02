import {
  applySecureChatReceipts,
  chatListKey,
  favoriteKeyForChat,
  isChatGDPersistedContext,
  isFavoriteChat,
  isSecureChatType,
  isSecureUserChat,
  migrateLegacyFavoriteKeys,
  resolvePersistedChatContextKey,
  shouldPreserveLocalChatType,
  parseStoredFavoriteKeys,
  sanitizeCachedChatIdentity,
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

  it('treats ChatGD histories as ChatGD even when typed as user chats', () => {
    expect(isSecureUserChat({ type: 'user_direct', source: 'user' })).toBe(true);
    expect(isSecureUserChat({ type: 'workspace', source: undefined })).toBe(true);
    expect(isSecureUserChat({ type: 'user_direct', source: 'llm' })).toBe(false);
    expect(isSecureUserChat({ type: 'ai_assistant', source: 'llm' })).toBe(false);
  });

  it('keys ChatGD histories and user chats separately when ids collide', () => {
    expect(chatListKey({ id: 12, type: 'user_direct', source: 'user' })).toBe('user_12');
    expect(chatListKey({ id: 12, type: 'user_direct', source: 'llm' })).toBe('ai_12');
    expect(chatListKey({ id: 12, type: 'ai_assistant', source: 'llm' })).toBe('ai_12');
  });

  it('rewrites stale ChatGD cache rows that were typed as user chats', () => {
    expect(sanitizeCachedChatIdentity({ id: 12, type: 'user_direct', source: 'llm' })).toEqual({
      id: 12,
      type: 'ai_assistant',
      source: 'llm',
    });
    expect(sanitizeCachedChatIdentity({ id: 12, type: 'user_direct', source: 'user' }).type).toBe('user_direct');
    expect(sanitizeCachedChatIdentity({
      id: 12,
      type: 'user_direct',
      participants: [{ email: 'ai@grabdocs.com', username: 'ChatGD Assistant' }],
    })).toEqual({
      id: 12,
      type: 'ai_assistant',
      source: 'llm',
      participants: [{ email: 'ai@grabdocs.com', username: 'ChatGD Assistant' }],
    });
    expect(sanitizeCachedChatIdentity({ id: 12, type: 'user_direct' })).toEqual({
      id: 12,
      type: 'user_direct',
      source: 'user',
    });
  });

  it('keeps ChatGD and user-chat favorites separate when ids collide', () => {
    expect(parseStoredFavoriteKeys([12, '12', 'ai_12', 'user_13'])).toEqual([
      'legacy_12',
      'legacy_12',
      'ai_12',
      'user_13',
    ]);
    const favorites = new Set(['ai_12']);
    expect(isFavoriteChat({ id: 12, type: 'ai_assistant', source: 'llm' }, favorites)).toBe(true);
    expect(isFavoriteChat({ id: 12, type: 'user_direct', source: 'user' }, favorites)).toBe(false);
    expect(isFavoriteChat({ id: 12, type: 'ai_assistant', source: 'llm' }, new Set(['legacy_12']))).toBe(false);
    expect(isFavoriteChat({ id: 12, type: 'user_direct', source: 'user' }, new Set(['legacy_12']))).toBe(false);
    expect(isFavoriteChat(
      { id: 12, type: 'ai_assistant', source: 'llm' },
      new Set(['legacy_12']),
      [{ id: 12, type: 'ai_assistant', source: 'llm' }],
    )).toBe(false);
    expect(isFavoriteChat(
      { id: 12, type: 'ai_assistant', source: 'llm' },
      new Set(['legacy_12']),
      [{ id: 12, type: 'ai_assistant', source: 'llm' }],
      { userCatalogComplete: true },
    )).toBe(true);
    expect(isFavoriteChat(
      { id: 12, type: 'ai_assistant', source: 'llm' },
      new Set(['legacy_12']),
      [
        { id: 12, type: 'ai_assistant', source: 'llm' },
        { id: 12, type: 'user_direct', source: 'user' },
      ],
      { historyCatalogComplete: true, userCatalogComplete: true },
    )).toBe(true);
    expect(isFavoriteChat(
      { id: 12, type: 'user_direct', source: 'user' },
      new Set(['legacy_12']),
      [
        { id: 12, type: 'ai_assistant', source: 'llm' },
        { id: 12, type: 'user_direct', source: 'user' },
      ],
      { historyCatalogComplete: true, userCatalogComplete: true },
    )).toBe(false);
    expect(isFavoriteChat(
      { id: 12, type: 'user_direct', source: 'user' },
      new Set(['legacy_12']),
      [
        { id: 12, type: 'ai_assistant', source: 'llm' },
        { id: 12, type: 'user_direct', source: 'user' },
      ],
      { userChatFavoriteIds: [12] },
    )).toBe(true);
    expect(isFavoriteChat(
      { id: 12, type: 'ai_assistant', source: 'llm' },
      new Set(['legacy_12']),
      [{ id: 12, type: 'ai_assistant', source: 'llm' }],
      { confirmedMissingUserChatIds: [12] },
    )).toBe(true);
    expect(isFavoriteChat(
      { id: 12, type: 'user_direct', source: 'user' },
      new Set(['legacy_12']),
      [{ id: 12, type: 'user_direct', source: 'user' }],
      { confirmedMissingHistoryIds: [12] },
    )).toBe(true);
    expect(isFavoriteChat(
      { id: 12, type: 'user_direct', source: 'user', is_favorite: true },
      new Set(['legacy_12']),
      [
        { id: 12, type: 'ai_assistant', source: 'llm' },
        { id: 12, type: 'user_direct', source: 'user', is_favorite: true },
      ],
      { historyCatalogComplete: true, userCatalogComplete: true },
    )).toBe(true);
    expect(isFavoriteChat(
      { id: 12, type: 'ai_assistant', source: 'llm' },
      new Set(['legacy_12']),
      [
        { id: 12, type: 'ai_assistant', source: 'llm' },
        { id: 12, type: 'user_direct', source: 'user', is_favorite: true },
      ],
      { historyCatalogComplete: true, userCatalogComplete: true },
    )).toBe(false);
    expect(isFavoriteChat(
      { id: 12, type: 'user_direct', source: 'user' },
      new Set(['legacy_12']),
      [{ id: 12, type: 'user_direct', source: 'user' }],
      { historyCatalogComplete: true },
    )).toBe(true);
    expect(shouldPreserveLocalChatType(
      { type: 'user_direct', source: 'llm' },
      { type: 'ai_assistant', source: 'llm' },
    )).toBe(false);
    expect(shouldPreserveLocalChatType(
      { type: 'user_direct', source: 'user' },
      { type: 'user_direct', source: 'user' },
    )).toBe(true);
    expect(shouldPreserveLocalChatType(
      { type: 'document_focused', source: 'llm' },
      { type: 'ai_assistant', source: 'llm' },
    )).toBe(true);
    expect(favoriteKeyForChat({ id: 12, type: 'user_direct', source: 'user' })).toBe('user_12');
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
    ])]).toEqual(['ai_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12', 'ai_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
      { id: 12, type: 'user_direct', source: 'user' },
    ], { dropUnresolvedLegacy: true })].sort()).toEqual(['ai_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
      { id: 12, type: 'user_direct', source: 'user' },
    ], { dropUnresolvedLegacy: true })]).toEqual(['ai_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
      { id: 12, type: 'user_direct', source: 'user' },
    ], { dropUnresolvedLegacy: true, userChatFavoriteIds: [12] })]).toEqual(['user_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
      { id: 12, type: 'user_direct', source: 'user' },
    ], {
      dropUnresolvedLegacy: true,
      historyCatalogComplete: false,
      userCatalogComplete: false,
      unflaggedCollisionReady: false,
    })]).toEqual(['legacy_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
    ], { dropUnresolvedLegacy: true, userCatalogComplete: false, confirmedMissingUserChatIds: [12] })]).toEqual(['ai_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
      { id: 12, type: 'user_direct', source: 'user', is_favorite: true },
    ], { dropUnresolvedLegacy: true })].sort()).toEqual(['user_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
    ], { dropUnresolvedLegacy: true, userCatalogComplete: false })]).toEqual(['legacy_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'ai_assistant', source: 'llm' },
    ], { dropUnresolvedLegacy: true, userCatalogComplete: true })]).toEqual(['ai_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [
      { id: 12, type: 'user_direct', source: 'user' },
    ], { dropUnresolvedLegacy: true, historyCatalogComplete: false })]).toEqual(['legacy_12']);
    expect([...migrateLegacyFavoriteKeys(['legacy_12'], [], {
      dropUnresolvedLegacy: true,
      serverHistoryFavoriteIds: [12],
    })]).toEqual(['ai_12']);
    expect(resolvePersistedChatContextKey(12, { type: 'workspace', workspace: { id: 1 } })).toBe('user_12');
    expect(resolvePersistedChatContextKey(12, { type: 'document_focused', document_context: { id: 1 } })).toBe('ai_12');
    expect(resolvePersistedChatContextKey('user_12', { type: 'ai_assistant', source: 'llm' })).toBe('ai_12');
    expect(isChatGDPersistedContext({ type: 'workspace', workspace: { id: 1 } })).toBe(false);
    expect(shouldPreserveLocalChatType(
      { type: 'workspace', source: 'llm' },
      { type: 'ai_assistant', source: 'llm' },
    )).toBe(false);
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
