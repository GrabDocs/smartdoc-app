import {
  MAX_FORWARD_MESSAGES,
  MAX_FORWARD_TARGETS,
  UNAVAILABLE_QUOTE_TEXT,
  availableActions,
  blockedReasonText,
  buildCopyText,
  canDeleteMessage,
  canEditMessage,
  chatSupportsMessageActions,
  createForwardSession,
  deleteErrorMessage,
  destinationFromTarget,
  errorCodeOf,
  executeForward,
  findFetchedMessage,
  forwardSelectionKey,
  generateRequestId,
  hasCopyableText,
  isActionableMessage,
  isNearBottom,
  newDestinationsFromSearch,
  parseBlockedFiles,
  capabilitiesFromHistory,
  parseCapabilities,
  parseDeletedEvent,
  parseForwardTargets,
  parseHasMore,
  parseReplyTo,
  parseSecureMessage,
  prependOlderMessages,
  quoteDisplay,
  removeDeletedMessage,
  resolveReplies,
  retainOlderMessages,
  sourceChatExclusions,
  toSecureChatApiError,
  toggleDestination,
  toggleSelection,
  uniqueBlockedFiles,
  unresolvedReplyIds,
  withoutBlockedMessages,
  type ActionableMessage,
  type ForwardApi,
  type ForwardDestination,
} from '../secureChatActions';

const alice = { id: 2, firstName: 'Alice', lastName: 'Ng', name: 'Alice Ng' };
const me = { id: 1, username: 'frank', name: 'frank' };

const msg = (id: number, extra: Partial<ActionableMessage> = {}): ActionableMessage => ({
  id,
  content: `text ${id}`,
  sender_id: 2,
  sender: alice,
  message_type: 'text',
  created_at: `2026-12-30T10:00:${String(id % 60).padStart(2, '0')}`,
  secure_chat_id: 7,
  ...extra,
});

const caps = { reply: true, forward: true, delete: true, supported: true };

const dest = (id: number): ForwardDestination =>
  destinationFromTarget({
    id,
    type: 'direct',
    display_name: `Chat ${id}`,
    workspace_id: null,
    other_user_id: id + 100,
    participant_count: 2,
  });

describe('secure chat actions', () => {
  it('excludes LLM rows and meeting chats', () => {
    expect(chatSupportsMessageActions({ id: 7, type: 'direct' })).toBe(true);
    expect(chatSupportsMessageActions({ id: 7, type: 'user_direct' })).toBe(true);
    expect(chatSupportsMessageActions({ id: 7, type: 'workspace' })).toBe(true);
    expect(chatSupportsMessageActions({ id: 7, type: 'direct', source: 'llm' })).toBe(false);
    expect(chatSupportsMessageActions({ id: 7, type: 'workspace', raw_type: 'meeting' })).toBe(false);
    expect(chatSupportsMessageActions({ id: 7, type: 'ai_assistant' })).toBe(false);
  });

  it('parses quotes, attachments, and ignores delete hints from sockets', () => {
    const parsed = parseSecureMessage(
      {
        id: 4,
        content: 'hi',
        sender_id: 1,
        reply_to_message_id: 2,
        reply_to: { id: 2 },
        can_delete: true,
        is_forwarded: true,
        metadata: { attachments: [{ file_id: 9, name: 'notes.pdf', mimeType: 'application/pdf' }] },
      },
      { chatId: 7, currentUserId: 1, fromSocket: true },
    );
    expect(parsed.reply_to).toEqual({ id: 2 });
    expect(parsed.can_delete).toBeUndefined();
    expect(parsed.is_forwarded).toBe(true);
    expect(parsed.message_type).toBe('file');
    expect(parsed.attachments).toEqual([{ file_id: 9, name: 'notes.pdf', mimeType: 'application/pdf' }]);
    expect(parseReplyTo({ id: 2, available: false, preview: 'secret' })).toEqual({ id: 2, available: false });
    expect(
      parseReplyTo({
        id: 2,
        available: true,
        sender_id: 2,
        sender_name: 'Alice',
        preview: 'hello',
        attachment_name: null,
        attachment_count: 0,
      }),
    ).toMatchObject({ id: 2, available: true, preview: 'hello' });
  });

  it('keeps a delete hint from history and send responses', () => {
    const parsed = parseSecureMessage(
      { id: 4, content: 'hi', sender_id: 1, can_delete: true },
      { chatId: 7, currentUserId: 1 },
    );
    expect(parsed.can_delete).toBe(true);
  });

  it('hides reply and forward when the backend sends no capabilities', () => {
    expect(parseCapabilities(undefined)).toEqual({ reply: false, forward: false, delete: false, supported: false });
    expect(parseCapabilities({ reply: true, forward: false, delete: true })).toEqual({
      reply: true,
      forward: false,
      delete: true,
      supported: true,
    });
    expect(parseHasMore({ pagination: { has_more: true } })).toBe(true);
    expect(parseHasMore({})).toBe(false);
  });

  it('keeps reply available when a history payload omitted capabilities', () => {
    expect(capabilitiesFromHistory({ success: true, messages: [] })).toEqual({
      reply: true,
      forward: true,
      delete: true,
      supported: true,
    });
    expect(capabilitiesFromHistory({ success: true, messages: [], capabilities: { reply: false, forward: true, delete: true } })).toEqual({
      reply: false,
      forward: true,
      delete: true,
      supported: true,
    });
    expect(capabilitiesFromHistory({ success: false })).toEqual({
      reply: false,
      forward: false,
      delete: false,
      supported: false,
    });
  });

  it('resolves unresolved websocket quotes from loaded messages', () => {
    const original = msg(2, { content: 'original text' });
    const reply = msg(5, { reply_to_message_id: 2, reply_to: { id: 2 } });
    const resolved = resolveReplies([original, reply]);
    expect(resolved[1].reply_to).toMatchObject({ id: 2, available: true, preview: 'original text' });
    expect(unresolvedReplyIds([original, reply])).toEqual([]);
    expect(resolveReplies([msg(2, { is_deleted: true, content: '' }), reply])[1].reply_to).toEqual({
      id: 2,
      available: false,
    });
    expect(unresolvedReplyIds([reply])).toEqual([2]);
    expect(quoteDisplay({ id: 2 }, 1).state).toBe('loading');
    expect(quoteDisplay({ id: 2, available: false }, 1)).toMatchObject({
      state: 'unavailable',
      text: UNAVAILABLE_QUOTE_TEXT,
    });
    expect(quoteDisplay({
      id: 2,
      available: true,
      sender_id: 1,
      sender_name: 'Frank',
      preview: 'mine',
      attachment_name: null,
      attachment_count: 0,
    }, 1).sender).toBe('You');
    expect(findFetchedMessage({ messages: [{ id: 2, content: 'x' }] }, 2)).toEqual({ id: 2, content: 'x' });
    expect(findFetchedMessage({ messages: [] }, 2)).toBeNull();
  });

  it('copies one message as text and several with sender and time', () => {
    expect(buildCopyText([msg(1, { content: '  hello ' })])).toBe('hello');
    const onlyFile = msg(2, { content: '', message_type: 'file', attachments: [{ file_id: 9, name: 'a.pdf' }] });
    expect(buildCopyText([onlyFile])).toBe('');
    expect(hasCopyableText([onlyFile])).toBe(false);
    const list = [
      msg(5, { content: 'caption', attachments: [{ file_id: 1, name: 'a.pdf' }], sender_id: 1, sender: me }),
      onlyFile,
      msg(1, { content: 'first' }),
    ];
    expect(buildCopyText(list, { currentUserId: 1, formatTime: (t) => String(t).slice(-2) })).toBe(
      '[01] Alice Ng: first\n[05] frank: caption',
    );
    expect(hasCopyableText(list)).toBe(true);
  });

  it('hides copy for attachment-only messages and delete unless the server allows it', () => {
    const fileOnly = msg(3, { content: '', message_type: 'file' });
    expect(availableActions(fileOnly, { chatId: 7, capabilities: caps, currentUserId: 1 })).not.toContain('copy');
    expect(availableActions(fileOnly, { chatId: 7, capabilities: parseCapabilities(undefined), currentUserId: 1 })).toEqual([]);
    expect(availableActions(msg(3), { chatId: 7, capabilities: parseCapabilities(undefined), currentUserId: 1 })).toEqual([
      'copy',
      'select',
    ]);
    const own = msg(10, { sender_id: 1, sender: me, is_own_message: true, can_delete: true });
    const now = Date.parse('2026-12-30T10:01:10Z');
    expect(canDeleteMessage(own, [msg(1), own], { capabilities: caps, currentUserId: 1, now })).toBe(true);
    expect(canDeleteMessage(own, [own, msg(11)], { capabilities: caps, currentUserId: 1, now })).toBe(false);
    expect(canEditMessage({ ...own, receipt_status: 'delivered' }, [own], { currentUserId: 1, now })).toBe(true);
    expect(canEditMessage({ ...own, receipt_status: 'read' }, [own], { currentUserId: 1, now })).toBe(false);
    expect(canDeleteMessage({ ...own, can_delete: false }, [own], { capabilities: caps, currentUserId: 1, now })).toBe(false);
    expect(isActionableMessage(msg(1, { message_type: 'system' }), 7)).toBe(false);
    expect(isActionableMessage(msg(1, { is_sending: true }), 7)).toBe(false);
  });

  it('caps multi-select and reports when the limit is reached', () => {
    const selected = Array.from({ length: MAX_FORWARD_MESSAGES }, (_, i) => i + 1);
    expect(toggleSelection(selected, 99)).toEqual({ selected, limitReached: true });
    expect(toggleSelection(selected, 1).selected).toHaveLength(MAX_FORWARD_MESSAGES - 1);
    const targets = Array.from({ length: MAX_FORWARD_TARGETS }, (_, i) => dest(i + 10));
    expect(toggleDestination(targets, dest(99)).limitReached).toBe(true);
  });

  it('tombstones deleted messages, blanks their quotes, and pages older rows', () => {
    const list = [
      msg(1),
      msg(2, {
        reply_to_message_id: 1,
        reply_to: { id: 1, available: true, sender_id: 2, sender_name: 'Alice', preview: 'text 1', attachment_name: null, attachment_count: 0 },
      }),
      msg(3),
    ];
    const after = removeDeletedMessage(list, 1);
    expect(after.map((m) => m.id)).toEqual([1, 2, 3]);
    expect(after[0].is_deleted).toBe(true);
    expect(after[0].content).toBe('');
    expect(after[1].reply_to).toEqual({ id: 1, available: false });
    expect(prependOlderMessages([list[1], list[2]], [list[0], list[1]]).map((m) => m.id)).toEqual([1, 2, 3]);
    expect(retainOlderMessages(list, [list[1], list[2]])?.map((m) => m.id)).toEqual([1, 2, 3]);
    expect(retainOlderMessages([list[2]], [list[0], list[1]])).toBeNull();
  });

  it('maps delete rejections to clear wording', () => {
    expect(deleteErrorMessage('MESSAGE_ALREADY_READ')).toBe('Someone has already read this message.');
    expect(deleteErrorMessage('MESSAGE_NOT_LATEST')).toBe('Only the latest message can be deleted.');
    expect(deleteErrorMessage('DELETE_WINDOW_EXPIRED')).toBe('Messages can only be deleted within 15 minutes.');
    expect(deleteErrorMessage(null)).toBe("Couldn't delete this message.");
  });

  it('keeps server error codes on thrown API errors', () => {
    const err = toSecureChatApiError(
      { response: { status: 409, data: { error: 'gone', error_code: 'REPLY_TARGET_UNAVAILABLE' } } },
      'gone',
    );
    expect(err.message).toBe('gone');
    expect(err.status).toBe(409);
    expect(errorCodeOf(err)).toBe('REPLY_TARGET_UNAVAILABLE');
  });

  it('parses deleted events and nearby-bottom scrolling', () => {
    expect(parseDeletedEvent({ chat_id: 7, message_id: 12, deleted: true, actor_user_id: 1 })).toEqual({
      chatId: 7,
      messageId: 12,
      actorId: 1,
    });
    expect(parseDeletedEvent({ chat_id: 7, message_id: 12, deleted: false })).toBeNull();
    expect(isNearBottom(700, 200, 900)).toBe(true);
    expect(isNearBottom(100, 200, 900)).toBe(false);
  });

  it('filters forward targets and hides people already in a chat', () => {
    const page = parseForwardTargets(
      {
        targets: [
          { id: 7, type: 'direct', display_name: 'Self', workspace_id: null, other_user_id: 2, participant_count: 2 },
          { id: 8, type: 'direct', display_name: 'Alex', workspace_id: null, other_user_id: 4, participant_count: 2 },
          { id: 9, type: 'meeting', display_name: 'Standup', workspace_id: null, other_user_id: null, participant_count: 4 },
        ],
        can_start_new: true,
        max_targets: 5,
        max_messages: 20,
      },
      7,
    );
    expect(page.targets.map((t) => t.id)).toEqual([8]);
    expect(page.canStartNew).toBe(true);
    const extras = newDestinationsFromSearch(
      {
        users: [
          { id: 4, username: 'alex', firstName: 'Alex' },
          { id: 1, username: 'frank' },
          { id: 5, username: 'sam', email: 'sam@example.com' },
        ],
        workspaces: [{ id: 3, name: 'Ops' }],
      },
      page.targets,
      { currentUserId: 1, excludeUserId: 2 },
    );
    expect(extras.map((d) => d.key)).toEqual(['user:5', 'workspace:3']);
    expect(sourceChatExclusions({ type: 'user_direct', participants: [{ id: 1 }, { id: 2 }] }, 1)).toEqual({
      sourceUserId: 2,
      sourceWorkspaceId: null,
    });
  });

  it('reuses request ids for retries and changes them when the selection changes', async () => {
    const session = createForwardSession();
    const requests: string[] = [];
    const api: ForwardApi = {
      startChat: async () => ({ success: true, chat: { id: 40 } }),
      forward: async (_chatId, body) => {
        requests.push(body.request_id);
        if (requests.length === 1) {
          throw toSecureChatApiError(
            { response: { status: 500, data: { error_code: 'FORWARD_FAILED' } } },
            'fail',
          );
        }
        return { success: true, replayed: requests.length > 2, results: [{ chat_id: 8, messages: [] }] };
      },
    };
    let n = 0;
    const ids = () => `fwd-test-${String(++n).padStart(4, '0')}`;
    const first = await executeForward(api, session, 7, [3, 1], [dest(8)], ids);
    expect(first.ok).toBe(false);
    const retry = await executeForward(api, session, 7, [1, 3], [dest(8)], ids);
    expect(retry.ok).toBe(true);
    expect(requests[0]).toBe(requests[1]);
    expect(forwardSelectionKey(7, [3, 1], [8])).toBe(forwardSelectionKey(7, [1, 3], [8]));
    const changed = await executeForward(api, session, 7, [1, 4], [dest(8)], ids);
    expect(changed.ok).toBe(true);
    expect(requests[2]).not.toBe(requests[1]);
    expect(generateRequestId()).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it('resolves new destinations once and reuses those chat ids on retry', async () => {
    const session = createForwardSession();
    let starts = 0;
    let forwards = 0;
    const api: ForwardApi = {
      startChat: async (body) => {
        starts += 1;
        expect(body).toEqual({ type: 'direct', user_id: 5 });
        return { success: true, chat: { id: 44 } };
      },
      forward: async (_chatId, body) => {
        forwards += 1;
        expect(body.target_chat_ids).toEqual([44]);
        if (forwards === 1) {
          throw toSecureChatApiError(
            { response: { status: 429, data: { error_code: 'FORWARD_RATE_LIMITED' } } },
            'slow',
          );
        }
        return { success: true, results: [{ chat_id: 44, messages: [{ id: 90 }] }] };
      },
    };
    const person: ForwardDestination = {
      key: 'user:5',
      kind: 'user',
      id: 5,
      chatType: 'direct',
      name: 'Sam',
      userId: 5,
    };
    const failed = await executeForward(api, session, 7, [1], [person]);
    expect(failed.ok).toBe(false);
    if (failed.ok) throw new Error('expected forward failure');
    expect(failed.code).toBe('FORWARD_RATE_LIMITED');
    const ok = await executeForward(api, session, 7, [1], [person]);
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error('expected forward success');
    expect(starts).toBe(1);
    expect(ok.chats[0].chatId).toBe(44);
  });

  it('returns blocked files so the picker can drop those messages', async () => {
    const session = createForwardSession();
    const api: ForwardApi = {
      startChat: async () => ({ success: true, chat: { id: 1 } }),
      forward: async () => {
        throw toSecureChatApiError(
          {
            response: {
              status: 409,
              data: {
                error_code: 'FORWARD_ATTACHMENT_BLOCKED',
                blocked: [
                  { message_id: 2, file_id: 9, file_name: 'secret.pdf', chat_id: 8, reason: 'file_unsafe' },
                  { message_id: 2, file_id: 9, file_name: 'secret.pdf', chat_id: 11, reason: 'file_unsafe' },
                ],
              },
            },
          },
          'blocked',
        );
      },
    };
    const outcome = await executeForward(api, session, 7, [1, 2], [dest(8)]);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe('FORWARD_ATTACHMENT_BLOCKED');
    expect(uniqueBlockedFiles(outcome.blocked)).toHaveLength(1);
    expect(withoutBlockedMessages([1, 2], outcome.blocked)).toEqual([1]);
    expect(blockedReasonText('file_unsafe')).toMatch(/security/i);
    expect(parseBlockedFiles([{ message_id: 2, file_name: 'x' }])[0].message_id).toBe(2);
  });

  it('starts a new request id after a mismatch', async () => {
    const session = createForwardSession();
    const requests: string[] = [];
    const api: ForwardApi = {
      startChat: async () => ({ success: true, chat: { id: 1 } }),
      forward: async (_id, body) => {
        requests.push(body.request_id);
        throw toSecureChatApiError(
          { response: { status: 409, data: { error_code: 'FORWARD_REQUEST_MISMATCH' } } },
          'mismatch',
        );
      },
    };
    let n = 0;
    const ids = () => `fwd-mis-${String(++n).padStart(4, '0')}`;
    await executeForward(api, session, 7, [1], [dest(8)], ids);
    await executeForward(api, session, 7, [1], [dest(8)], ids);
    expect(requests[0]).not.toBe(requests[1]);
  });
});
