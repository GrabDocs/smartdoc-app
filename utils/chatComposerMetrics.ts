/** Shared multiline chat composer sizing (5 visible lines). */
export const CHAT_COMPOSER_LINE_HEIGHT = 22;
export const CHAT_COMPOSER_FONT_SIZE = 16;
export const CHAT_COMPOSER_MIN_HEIGHT = 40;
/** Symmetric padding that centers a single line inside the minimum height. */
export const CHAT_COMPOSER_V_PAD = (CHAT_COMPOSER_MIN_HEIGHT - CHAT_COMPOSER_LINE_HEIGHT) / 2;
export const CHAT_COMPOSER_MAX_LINES = 5;
/** Exactly 5 lines of text plus symmetric vertical padding. */
export const CHAT_COMPOSER_MAX_HEIGHT =
  CHAT_COMPOSER_MAX_LINES * CHAT_COMPOSER_LINE_HEIGHT + 2 * CHAT_COMPOSER_V_PAD;

export function clampComposerHeight(height: number): number {
  if (!Number.isFinite(height) || height <= 0) return CHAT_COMPOSER_MIN_HEIGHT;
  return Math.max(
    CHAT_COMPOSER_MIN_HEIGHT,
    Math.min(CHAT_COMPOSER_MAX_HEIGHT, Math.ceil(height))
  );
}

export function composerShouldScroll(height: number): boolean {
  return clampComposerHeight(height) >= CHAT_COMPOSER_MAX_HEIGHT;
}

/** Text used to measure height; keeps a trailing newline counted as its own line. */
export function composerMeasureText(text: string): string {
  if (!text) return ' ';
  return text.endsWith('\n') ? `${text}\u200b` : text;
}

/** Empty composer still sizes to a wrapping placeholder so Android does not clip it. */
export function composerMeasureSource(value: string, placeholder?: string | null): string {
  if (String(value).length > 0) return composerMeasureText(value);
  const hint = String(placeholder ?? '').trim();
  return hint || ' ';
}

/** Insert an @ mention trigger at the cursor, adding a separating space when needed. */
export function insertMentionTrigger(text: string, cursor: number): { text: string; cursor: number } {
  const at = Math.max(0, Math.min(text.length, cursor));
  const before = text.slice(0, at);
  const after = text.slice(at);
  const prefix = before.length > 0 && !/\s$/.test(before) ? ' @' : '@';
  const suffix = after.length > 0 && !/^\s/.test(after) ? ' ' : '';
  return { text: `${before}${prefix}${suffix}${after}`, cursor: before.length + prefix.length };
}
