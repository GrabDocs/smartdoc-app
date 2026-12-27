export type NoteShareRole = 'viewer' | 'member' | 'admin';
export type NoteShareAccess = 'restricted' | 'anyone';

export interface NoteShare {
  id: number;
  share_type: string;
  role?: string;
  general_access?: string;
  is_active?: boolean;
  expires_at?: string | null;
  revoked_at?: string | null;
  created_at?: string | null;
  share_url?: string | null;
  phone_verification_required?: boolean;
  phone_number?: string | null;
}

/** Backend timestamps may omit the zone; treat those as UTC. */
export function parseShareDate(value?: string | null): Date | null {
  if (!value) return null;
  const zoned = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
  const d = new Date(zoned);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function noteShareStatus(share: NoteShare, now = Date.now()): 'active' | 'revoked' | 'expired' {
  if (share.revoked_at || share.is_active === false) return 'revoked';
  const expires = parseShareDate(share.expires_at);
  if (expires && expires.getTime() <= now) return 'expired';
  return 'active';
}

export function splitNoteShares(shares: NoteShare[], now = Date.now()) {
  const links = shares.filter((s) => s.share_type === 'link');
  const active = links.filter((s) => noteShareStatus(s, now) === 'active' && !!s.share_url);
  const inactive = links.filter((s) => noteShareStatus(s, now) !== 'active');
  return { active, inactive };
}

export function noteShareRoleLabel(role?: string): string {
  return role === 'member' || role === 'admin' ? 'Editor' : 'Viewer';
}

export function noteShareAccessLabel(access?: string): string {
  return access === 'restricted' ? 'Sign-in required' : 'Anyone with the link';
}

export function formatShareDate(value?: string | null): string {
  const d = parseShareDate(value);
  return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}
