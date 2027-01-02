import {
  CHAT_COMPOSER_LINE_HEIGHT,
  CHAT_COMPOSER_MAX_HEIGHT,
  CHAT_COMPOSER_MIN_HEIGHT,
  CHAT_COMPOSER_V_PAD,
  clampComposerHeight,
  composerMeasureSource,
  composerMeasureText,
  composerShouldScroll,
  insertMentionTrigger,
} from '../chatComposerMetrics';

describe('chatComposerMetrics', () => {
  it('centers a single line and caps at five lines', () => {
    expect(CHAT_COMPOSER_LINE_HEIGHT + 2 * CHAT_COMPOSER_V_PAD).toBe(CHAT_COMPOSER_MIN_HEIGHT);
    expect(clampComposerHeight(10)).toBe(CHAT_COMPOSER_MIN_HEIGHT);
    expect(clampComposerHeight(1000)).toBe(CHAT_COMPOSER_MAX_HEIGHT);
    expect(composerShouldScroll(CHAT_COMPOSER_MAX_HEIGHT)).toBe(true);
  });

  it('counts a trailing newline', () => {
    expect(composerMeasureText('')).toBe(' ');
    expect(composerMeasureText('hi\n')).toBe('hi\n\u200b');
  });

  it('measures a wrapping placeholder while the composer is empty', () => {
    expect(composerMeasureSource('', 'Ask questions from your documents')).toBe(
      'Ask questions from your documents',
    );
    expect(composerMeasureSource('Hello', 'Ask questions from your documents')).toBe('Hello');
  });

  it('inserts a mention trigger at the cursor', () => {
    expect(insertMentionTrigger('', 0)).toEqual({ text: '@', cursor: 1 });
    expect(insertMentionTrigger('show', 4)).toEqual({ text: 'show @', cursor: 6 });
    expect(insertMentionTrigger('show ', 5)).toEqual({ text: 'show @', cursor: 6 });
    expect(insertMentionTrigger('a b', 2)).toEqual({ text: 'a @ b', cursor: 3 });
  });
});
