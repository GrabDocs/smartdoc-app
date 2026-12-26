/**
 * Initials + color for profile avatars.
 * The circle never shows an email address — only letters from a name, username,
 * or (as a last resort) the local-part of an email.
 */

export const USER_AVATAR_COLORS = [
  '#e85d4c',
  '#3b6fd8',
  '#1f8a8a',
  '#1f7a4d',
  '#c2410c',
  '#7c5cbf',
  '#0f766e',
  '#b45309',
  '#be185d',
  '#4338ca',
];

const PLACEHOLDER_NAMES = new Set([
  'none',
  'none none',
  'user',
  'unknown',
  'unknown user',
  'viewer',
  'guest',
  'participant',
]);

export type AvatarPerson = {
  id?: number | string | null;
  user_id?: number | string | null;
  firstName?: string | null;
  lastName?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  username?: string | null;
  email?: string | null;
  display_name?: string | null;
  user?: AvatarPerson | null;
} | null | undefined;

function clean(value?: string | null): string {
  const s = (value || '').trim();
  if (!s) return '';
  if (PLACEHOLDER_NAMES.has(s.toLowerCase())) return '';
  return s;
}

function looksLikeEmail(value: string): boolean {
  return value.includes('@');
}

function emailLocalPart(value: string): string {
  const raw = value.trim();
  const angle = raw.match(/<([^>]+)>/);
  const email = (angle ? angle[1] : raw).trim();
  if (!email.includes('@')) return email;
  return email.split('@')[0] || '';
}

/** Parse `Name <email>` / bare email into a label that is never the full address. */
export function avatarLabelFromEmailHeader(raw?: string | null): string {
  const s = (raw || '').trim();
  if (!s) return '';
  const angle = s.match(/^(?:"?([^"<]+)"?\s*)?<([^>]+)>$/);
  if (angle) {
    const name = clean(angle[1]);
    if (name && !looksLikeEmail(name)) return name;
    return emailLocalPart(angle[2] || '').replace(/[._]+/g, ' ');
  }
  if (looksLikeEmail(s) && !s.includes(' ')) {
    return emailLocalPart(s).replace(/[._]+/g, ' ');
  }
  return s;
}

function unwrap(person: AvatarPerson): NonNullable<AvatarPerson> | null {
  if (!person) return null;
  if (person.user) {
    return {
      ...person.user,
      id: person.user.id ?? person.user_id ?? person.id,
    };
  }
  return person;
}

function lettersFromLabel(label: string): string {
  const source = looksLikeEmail(label) ? emailLocalPart(label) : label;
  const cleaned = source.replace(/[#<>]/g, ' ').trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/[\s._+-]+/).filter(Boolean);
  if (parts.length >= 2) {
    const a = parts[0].replace(/[^A-Za-z0-9]/g, '').charAt(0);
    const b = parts[parts.length - 1].replace(/[^A-Za-z0-9]/g, '').charAt(0);
    const pair = `${a}${b}`.toUpperCase();
    return pair || '?';
  }
  const letters = (parts[0] || cleaned).replace(/[^A-Za-z0-9]/g, '');
  return (letters.slice(0, 2) || '?').toUpperCase();
}

export function avatarInitials(person?: AvatarPerson | string | null): string {
  if (person == null) return '?';
  if (typeof person === 'string') {
    const label = avatarLabelFromEmailHeader(person) || person;
    return lettersFromLabel(label);
  }
  const p = unwrap(person);
  if (!p) return '?';

  const first = clean(p.firstName || p.first_name);
  const last = clean(p.lastName || p.last_name);
  if (first && last) {
    return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
  }
  if (first) return lettersFromLabel(first);
  if (last) return lettersFromLabel(last);

  const name = clean(p.name || p.display_name);
  if (name && !looksLikeEmail(name)) return lettersFromLabel(name);

  const username = clean(p.username);
  if (username && !looksLikeEmail(username)) return lettersFromLabel(username);

  const email = clean(p.email) || (name && looksLikeEmail(name) ? name : '') || (username && looksLikeEmail(username) ? username : '');
  if (email) return lettersFromLabel(email);
  if (name) return lettersFromLabel(name);
  return '?';
}

export function avatarColorKey(person?: AvatarPerson | string | null): string {
  if (person == null) return '?';
  if (typeof person === 'string') {
    return avatarLabelFromEmailHeader(person) || person || '?';
  }
  const p = unwrap(person);
  if (!p) return '?';
  if (p.id != null && String(p.id).trim() !== '') return `id:${p.id}`;
  const first = clean(p.firstName || p.first_name);
  const last = clean(p.lastName || p.last_name);
  const fromParts = `${first} ${last}`.trim();
  if (fromParts) return fromParts;
  const name = clean(p.name || p.display_name);
  if (name) return name;
  const username = clean(p.username);
  if (username) return username;
  const email = clean(p.email);
  if (email) return emailLocalPart(email) || email;
  return '?';
}

export function avatarColor(key: string | number | null | undefined): string {
  const s = String(key ?? '?');
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash + s.charCodeAt(i) * (i + 1)) % USER_AVATAR_COLORS.length;
  }
  return USER_AVATAR_COLORS[hash];
}

export function avatarColorFor(person?: AvatarPerson | string | null): string {
  return avatarColor(avatarColorKey(person));
}

export function personFromEmailHeader(raw?: string | null): AvatarPerson {
  const label = avatarLabelFromEmailHeader(raw);
  const emailMatch = (raw || '').match(/<([^>]+)>/);
  const email = emailMatch ? emailMatch[1].trim() : looksLikeEmail((raw || '').trim()) ? (raw || '').trim() : '';
  return {
    name: label,
    email: email || undefined,
  };
}

export function chatAvatarPerson(
  chat: {
    type?: string | null;
    display_name?: string | null;
    title?: string | null;
    workspace_id?: number | null;
    workspace?: { id?: number | null; name?: string | null } | null;
    participants?: AvatarPerson[] | null;
    invitee_label?: string | null;
  } | null | undefined,
  currentUserId?: number | string | null,
): AvatarPerson {
  if (!chat) return { name: '?' };
  const isGroup = chat.type === 'workspace' || Boolean(chat.workspace_id || chat.workspace);
  if (isGroup) {
    const name = (chat.workspace?.name || chat.display_name || chat.title || 'Group').replace(/^#/, '');
    return { id: chat.workspace_id ?? chat.workspace?.id ?? undefined, name };
  }
  const other = otherChatParticipant(chat.participants, currentUserId);
  if (other) return other;
  const fallback = (chat.display_name || chat.title || chat.invitee_label || '?').replace(/^#/, '');
  return { name: fallback };
}

export function otherChatParticipant(
  participants: AvatarPerson[] | null | undefined,
  currentUserId?: number | string | null,
): AvatarPerson {
  const list = participants || [];
  const other = list.find((p) => {
    if (!p) return false;
    const id = p.user?.id ?? p.user_id ?? p.id;
    if (currentUserId == null || id == null) return true;
    return String(id) !== String(currentUserId);
  });
  return other || list[0] || null;
}
