import { secureChatPreview } from '../secureChatSend';

test('chat list preview describes file-only messages', () => {
  expect(secureChatPreview({ content: 'hi', metadata: { attachments: [{ name: 'a.pdf' }] } })).toBe('hi');
  expect(secureChatPreview({ content: '', metadata: { attachments: [{ name: 'a.pdf' }] } })).toBe('📎 a.pdf');
  expect(secureChatPreview({ content: '', attachments: [{ name: 'a.pdf' }, { name: 'b.pdf' }] })).toBe('📎 a.pdf +1');
  expect(secureChatPreview({ content: '', message_type: 'file' })).toBe('📎 Attachment');
  expect(secureChatPreview(null)).toBe('');
  expect(secureChatPreview({ is_deleted: true, content: 'secret' })).toBe('Deleted');
});
