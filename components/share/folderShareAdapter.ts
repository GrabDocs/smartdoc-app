import { apiService } from '../../services/api';
import {
  createFolderShareLink,
  getFolderShares,
  revokeExternalFolderShare,
  revokeInternalFolderShare,
  sendFolderShareEmails,
  shareFolderWithPeople,
  updateExternalFolderShare,
  updateInternalFolderShare,
  type FolderLinkRole,
  type FolderSharePermission,
} from '../../services/folderApi';
import {
  shareErrorStatus,
  type ShareAccessAdapter,
  type ShareAccessSnapshot,
  type ShareRecipient,
  type ShareRole,
} from './types';

type ShareUser = { id?: number; email?: string; firstName?: string; lastName?: string; username?: string } | null;

type InternalRow = {
  id: number;
  permissions?: string;
  is_active?: boolean;
  accepted_at?: string | null;
  recipient?: ShareUser;
};

type ExternalRow = {
  id: number;
  row_kind?: 'link' | 'email' | 'materialized';
  role?: string;
  general_access?: string;
  invited_email?: string | null;
  accepted_at?: string | null;
  link?: string;
  recipient?: ShareUser;
};

type SharesResponse = {
  capabilities?: { can_manage_shares?: boolean; can_revoke_descendant_shares?: boolean };
  internal?: InternalRow[];
  links?: ExternalRow[];
  emails?: ExternalRow[];
  link_members?: ExternalRow[];
};

/** Folder people shares: view / download / edit. Workspace visibility stays on web. */
const PERSON_ROLES: ShareRole[] = [
  { id: 'view', label: 'Viewer' },
  { id: 'download', label: 'Can download' },
  { id: 'edit', label: 'Editor' },
];

/** Folder links and email invites only carry viewer / editor. Editing always requires sign-in. */
const LINK_ROLES: ShareRole[] = [
  { id: 'viewer', label: 'Viewer' },
  { id: 'editor', label: 'Editor' },
];

function personName(u?: ShareUser, fallback = 'Person'): string {
  if (!u) return fallback;
  const full = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
  return full || u.username || u.email || fallback;
}

function personRole(permissions?: string): ShareRole {
  return PERSON_ROLES.find((r) => r.id === permissions) || PERSON_ROLES[0];
}

function linkRole(role?: string): ShareRole {
  return LINK_ROLES.find((r) => r.id === role) || LINK_ROLES[0];
}

/**
 * Folder subtree access (folder + subfolders + files).
 * People ids are prefixed: `internal:<id>`, `email:<id>`, `member:<id>`.
 */
export function createFolderShareAdapter(folder: { id: number; name: string }): ShareAccessAdapter {
  const client = apiService.client;
  let peopleIndex: ShareRecipient[] | null = null;

  const load = async (): Promise<{ data: SharesResponse; canManage: boolean; canRevoke: boolean }> => {
    try {
      const data = (await getFolderShares(client, folder.id)) as SharesResponse;
      return {
        data,
        canManage: !!data.capabilities?.can_manage_shares,
        canRevoke: !!data.capabilities?.can_manage_shares || !!data.capabilities?.can_revoke_descendant_shares,
      };
    } catch (error) {
      const status = shareErrorStatus(error);
      if (status === 403 || status === 404) return { data: {}, canManage: false, canRevoke: false };
      throw error;
    }
  };

  const currentLink = async (): Promise<ExternalRow | null> => {
    const { data } = await load();
    return (data.links || [])[0] || null;
  };

  const adapter: ShareAccessAdapter = {
    async getState(): Promise<ShareAccessSnapshot> {
      const { data, canManage, canRevoke } = await load();
      const link = (data.links || [])[0] || null;
      const access = (link?.general_access || '').toLowerCase() === 'anyone' ? 'anyone' : 'restricted';
      const role = linkRole(link?.role);

      const people = canRevoke
        ? [
            ...(data.internal || []).map((s) => {
              const r = personRole(s.permissions);
              return {
                id: `internal:${s.id}`,
                name: personName(s.recipient),
                detail: [s.recipient?.email, s.is_active ? null : 'Invite pending'].filter(Boolean).join(' · ') || undefined,
                roleId: r.id,
                roleLabel: r.label,
                canChangeRole: canManage,
                canRemove: true,
              };
            }),
            ...(data.emails || []).map((s) => {
              const r = linkRole(s.role);
              return {
                id: `email:${s.id}`,
                name: personName(s.recipient, s.invited_email || 'Invited'),
                detail: [s.invited_email, s.accepted_at ? null : 'Invite pending'].filter(Boolean).join(' · ') || undefined,
                roleId: r.id,
                roleLabel: r.label,
                canChangeRole: canManage,
                canRemove: true,
              };
            }),
            ...(data.link_members || []).map((s) => {
              const r = linkRole(s.role);
              return {
                id: `member:${s.id}`,
                name: personName(s.recipient),
                detail: 'Joined with link',
                roleId: r.id,
                roleLabel: r.label,
                canChangeRole: false,
                canRemove: true,
              };
            }),
          ]
        : null;

      return {
        title: folder.name,
        readOnlyNote: canManage
          ? undefined
          : canRevoke
            ? 'You can remove access here. Only the folder owner can add people or change the link.'
            : 'Only the folder owner can change who has access.',
        people,
        choices: canManage
          ? [
              {
                id: 'general-access',
                label: 'General access',
                detail: link
                  ? access === 'anyone'
                    ? 'Anyone with this link can open the folder and everything inside it.'
                    : 'Only signed-in GrabDocs users with this link can open the folder.'
                  : 'No share link yet.',
                value: link ? access : 'none',
                options: [
                  {
                    id: 'restricted',
                    label: 'Restricted',
                    detail: 'People must sign in to open the link.',
                    confirm: link && access === 'anyone' ? 'Require sign-in for this link? People already added keep access.' : undefined,
                  },
                  { id: 'anyone', label: 'Anyone with the link', detail: 'Anyone with the link can view and download.' },
                ],
              },
              {
                id: 'link-role',
                label: 'Link role',
                detail: 'Editors must sign in before they can add, move, or remove items.',
                value: link ? role.id : '',
                options: LINK_ROLES.map((r) => ({ id: r.id, label: r.label })),
              },
            ]
          : null,
        shareUrl: link?.link || null,
        phoneVerification: canManage
          ? {
              required: Boolean((link as { phone_verification_required?: boolean } | null)?.phone_verification_required),
              phoneNumber: (link as { phone_number?: string | null } | null)?.phone_number || '',
            }
          : null,
      };
    },

    personRoles: () => PERSON_ROLES,

    async searchPeople(query: string) {
      const q = query.trim().toLowerCase();
      if (!peopleIndex) {
        const workspaceResponse = (await apiService.searchFileShareWorkspaces()) as { workspaces?: { id: number; name: string }[] };
        const workspaces = workspaceResponse.workspaces || [];
        const lists = await Promise.all(
          workspaces.map(async (workspace) => {
            const response = (await apiService.listFileShareWorkspaceUsers(workspace.id)) as {
              users?: { id: number; email?: string; displayName?: string; firstName?: string; lastName?: string }[];
            };
            return (response.users || []).map((user) => ({
              label: user.displayName || [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || 'Person',
              detail: user.email,
              email: user.email,
              userId: user.id,
              workspaceId: workspace.id,
            }));
          })
        );
        const seen = new Set<number>();
        peopleIndex = [];
        for (const list of lists) {
          for (const person of list) {
            if (person.userId == null || seen.has(person.userId)) continue;
            seen.add(person.userId);
            peopleIndex.push(person);
          }
        }
      }
      if (!q) return peopleIndex.slice(0, 8);
      return peopleIndex.filter((p) => `${p.label} ${p.detail || ''}`.toLowerCase().includes(q)).slice(0, 8);
    },

    async addPeople(people, roleId = 'view') {
      const permissions = (PERSON_ROLES.some((r) => r.id === roleId) ? roleId : 'view') as FolderSharePermission;
      const ids = people.map((p) => p.userId).filter((id): id is number => id != null);
      const emails = people.filter((p) => p.userId == null && p.email).map((p) => p.email as string);
      if (ids.length) {
        const res = (await shareFolderWithPeople(client, folder.id, { shared_with_ids: ids, permissions })) as {
          failed?: { id: number; reason: string }[];
        };
        const blocking = (res.failed || []).filter((f) => f.reason !== 'already_shared');
        if (blocking.length) throw new Error('Some people could not be added.');
      }
      if (emails.length) {
        await sendFolderShareEmails(client, folder.id, { emails, role: permissions === 'edit' ? 'editor' : 'viewer' });
      }
    },

    async updatePersonRole(personId, roleId) {
      const [kind, raw] = personId.split(':');
      const id = Number(raw);
      if (kind === 'internal') {
        await updateInternalFolderShare(client, id, roleId as FolderSharePermission);
      } else if (kind === 'email') {
        await updateExternalFolderShare(client, id, { role: roleId === 'editor' ? 'editor' : 'viewer' });
      }
    },

    async removePerson(personId) {
      const [kind, raw] = personId.split(':');
      const id = Number(raw);
      if (kind === 'internal') await revokeInternalFolderShare(client, id);
      else await revokeExternalFolderShare(client, id);
    },

    async setChoice(choiceId, optionId) {
      const link = await currentLink();
      if (choiceId === 'general-access') {
        const general = optionId === 'anyone' ? 'anyone' : 'restricted';
        if (!link) {
          await createFolderShareLink(client, folder.id, { role: 'viewer', general_access: general });
          return;
        }
        await updateExternalFolderShare(client, link.id, { general_access: general });
        return;
      }
      if (choiceId === 'link-role') {
        const role: FolderLinkRole = optionId === 'editor' ? 'editor' : 'viewer';
        if (!link) {
          await createFolderShareLink(client, folder.id, { role, general_access: 'restricted' });
          return;
        }
        await updateExternalFolderShare(client, link.id, { role });
      }
    },

    async setPhoneVerification(required, phoneNumber) {
      const link = await currentLink();
      const body = {
        phone_verification_required: required,
        phone_number: required ? phoneNumber : '',
      };
      if (!link) {
        await createFolderShareLink(client, folder.id, { role: 'viewer', general_access: 'restricted', ...body });
        return;
      }
      await updateExternalFolderShare(client, link.id, body);
    },

    async getShareUrl() {
      const link = await currentLink();
      if (link?.link) return link.link;
      const created = (await createFolderShareLink(client, folder.id, { role: 'viewer', general_access: 'restricted' })) as {
        link?: string;
        share?: { link?: string };
      };
      return created.link || created.share?.link || null;
    },

    async sendLinkEmail(emails, message) {
      const link = await currentLink();
      const role: FolderLinkRole = link?.role === 'editor' ? 'editor' : 'viewer';
      await sendFolderShareEmails(client, folder.id, { emails, role, message });
    },
  };

  return adapter;
}
