import { chatLinkColor, splitChatLinks, trimUrlPunctuation } from '../chatMessageLinks';

test('link color follows the theme on incoming bubbles', () => {
  expect(chatLinkColor(true, true)).toBe('#FFFFFF');
  expect(chatLinkColor(false, true)).not.toBe(chatLinkColor(false, false));
});

test('balanced parentheses stay in the link', () => {
  expect(trimUrlPunctuation('https://a.com/A_(b))')).toEqual({ url: 'https://a.com/A_(b)', trailing: ')' });
});

describe('splitChatLinks', () => {
  test('keeps plain text unchanged', () => {
    expect(splitChatLinks('see you soon')).toEqual([{ text: 'see you soon' }]);
  });

  test('marks an https link and drops trailing punctuation from the tap target', () => {
    expect(splitChatLinks('Book here: https://app.grabdocs.com/book/9837/meeting-with-francis.')).toEqual([
      { text: 'Book here: ' },
      {
        text: 'https://app.grabdocs.com/book/9837/meeting-with-francis',
        url: 'https://app.grabdocs.com/book/9837/meeting-with-francis',
      },
      { text: '.' },
    ]);
  });
});
