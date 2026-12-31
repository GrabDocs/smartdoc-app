export type ChatTextPart = { text: string; url?: string };

const URL_RE = /https?:\/\/[^\s<>"]+/gi;

/** Link color for a chat bubble. Incoming bubbles are light or dark depending on the theme. */
export function chatLinkColor(own: boolean, isDark: boolean): string {
  if (own) return '#FFFFFF';
  return isDark ? '#7DD3FC' : '#0369A1';
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/** Separate sentence punctuation that follows a URL from the URL itself. */
export function trimUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  for (;;) {
    const last = url.slice(-1);
    if (/[.,;:!?'”’]/.test(last) && last) {
      url = url.slice(0, -1);
    } else if (last === ')' && count(url, ')') > count(url, '(')) {
      url = url.slice(0, -1);
    } else if (last === ']' && count(url, ']') > count(url, '[')) {
      url = url.slice(0, -1);
    } else {
      break;
    }
  }
  return { url, trailing: raw.slice(url.length) };
}

/** Split chat text so https links can be tapped without changing the rest of the message. */
export function splitChatLinks(text: string): ChatTextPart[] {
  const source = text || '';
  const parts: ChatTextPart[] = [];
  let lastIndex = 0;
  const re = new RegExp(URL_RE.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: source.slice(lastIndex, match.index) });
    }
    const { url, trailing } = trimUrlPunctuation(match[0]);
    if (url) parts.push({ text: url, url });
    if (trailing) parts.push({ text: trailing });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < source.length) parts.push({ text: source.slice(lastIndex) });
  return parts.length ? parts : [{ text: source }];
}
