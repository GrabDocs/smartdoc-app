import type {
  BreadcrumbItem,
  DeletedFolderGroup,
  FileListScope,
  FileRowModel,
  FolderRowModel,
  GetWebFilesParams,
} from '../types/folder';
import type { AxiosInstance } from 'axios';

const WEB = '/api/v1/web';

export async function resolveEffectiveWorkspaceId(
  client: AxiosInstance,
  options?: { folderId?: number | null; explicitWorkspaceId?: number }
): Promise<number | null> {
  if (options?.explicitWorkspaceId != null) return options.explicitWorkspaceId;
  if (options?.folderId != null) {
    try {
      const res = await client.get(`${WEB}/folders/${options.folderId}`);
      const ws = res.data?.folder?.workspace_id;
      if (typeof ws === 'number') return ws;
    } catch {
      /* fall through */
    }
  }
  try {
    const raw = await client.get('/api/v1/mobile/workspaces');
    const list = raw.data?.workspaces ?? raw.data?.data ?? raw.data;
    if (Array.isArray(list) && list.length > 0) {
      const first = list[0];
      const id = first?.id ?? first?.workspace_id;
      if (typeof id === 'number') return id;
    }
  } catch {
    /* fall through */
  }
  return null;
}

function buildWebFilesParams(params: GetWebFilesParams): Record<string, string | number> {
  const q: Record<string, string | number> = {
    page: params.page ?? 1,
    per_page: params.perPage ?? 20,
  };
  const scope = params.scope ?? 'current_folder';
  const folderId = params.folderId;

  if (params.search?.trim()) {
    q.search = params.search.trim();
    if (scope === 'global') {
      q.search_all_folders = '1';
    } else if (scope === 'workspace' && params.workspaceId != null) {
      q.workspace_id = params.workspaceId;
      q.search_all_folders = '1';
    } else if (folderId != null) {
      q.folder_id = folderId;
    } else {
      q.root_files = '1';
    }
  } else if (scope === 'global') {
    q.search_all_folders = '1';
    if (params.workspaceId != null) q.workspace_id = params.workspaceId;
  } else if (scope === 'workspace' && params.workspaceId != null) {
    q.workspace_id = params.workspaceId;
  } else if (folderId != null) {
    q.folder_id = folderId;
  } else {
    q.root_files = '1';
  }

  if (params.workspaceId != null) {
    q.workspace_id = params.workspaceId;
  }
  if (params.fileKind) q.file_kind = params.fileKind;
  if (params.listOnly) q.list_only = '1';
  return q;
}

export async function getWebFiles(client: AxiosInstance, params: GetWebFilesParams) {
  const response = await client.get(`${WEB}/files`, {
    params: buildWebFilesParams(params),
    signal: params.signal,
    timeout: params.signal ? 25000 : undefined,
  });
  const data = response.data ?? {};
  const files: FileRowModel[] = data.files ?? data.data ?? [];
  const pagination = data.pagination ?? {
    page: params.page ?? 1,
    per_page: params.perPage ?? 20,
    total: files.length,
    has_more: false,
  };
  return { success: data.success !== false, files, pagination, raw: data };
}

export async function listFolders(
  client: AxiosInstance,
  options?: {
    parentId?: number | null;
    workspaceId?: number;
    cursor?: string;
    limit?: number;
    signal?: AbortSignal;
  }
) {
  const params: Record<string, string | number> = { limit: options?.limit ?? 500 };
  if (options?.parentId != null) params.parent_id = options.parentId;
  if (options?.workspaceId != null) params.workspace_id = options.workspaceId;
  if (options?.cursor) params.cursor = options.cursor;
  const response = await client.get(`${WEB}/folders`, { params, signal: options?.signal });
  const data = response.data ?? {};
  return {
    success: data.success !== false,
    folders: (data.folders ?? []) as FolderRowModel[],
    next_cursor: data.next_cursor as string | undefined,
    total_folder_count: data.total_folder_count as number | undefined,
  };
}

export async function fetchAllFoldersForParent(
  client: AxiosInstance,
  parentId: number | null,
  workspaceId?: number,
  signal?: AbortSignal
): Promise<FolderRowModel[]> {
  const all: FolderRowModel[] = [];
  let cursor: string | undefined;
  do {
    const page = await listFolders(client, { parentId, workspaceId, cursor, signal });
    all.push(...page.folders);
    cursor = page.next_cursor;
  } while (cursor);
  return all;
}

export async function getFolder(client: AxiosInstance, folderId: number, signal?: AbortSignal) {
  const response = await client.get(`${WEB}/folders/${folderId}`, { signal });
  const data = response.data ?? {};
  const folder = data.folder as FolderRowModel & { breadcrumb?: BreadcrumbItem[] };
  return {
    success: data.success !== false,
    folder,
    breadcrumb: (folder?.breadcrumb ?? []) as BreadcrumbItem[],
  };
}

export async function createFolder(
  client: AxiosInstance,
  body: { name: string; workspace_id: number; parent_folder_id?: number | null }
) {
  const response = await client.post(`${WEB}/folders`, body);
  return response.data;
}

export async function renameFolder(client: AxiosInstance, folderId: number, name: string) {
  const response = await client.put(`${WEB}/folders/${folderId}`, { name });
  return response.data;
}

export async function deleteFolder(client: AxiosInstance, folderId: number) {
  const response = await client.delete(`${WEB}/folders/${folderId}`);
  return response.data;
}

export async function moveFolder(client: AxiosInstance, folderId: number, parentFolderId: number | null) {
  const response = await client.put(`${WEB}/folders/${folderId}/move`, {
    parent_folder_id: parentFolderId,
  });
  return response.data;
}

export async function moveFilesToFolder(
  client: AxiosInstance,
  fileIds: number[],
  folderId?: number | null
) {
  const response = await client.post(`${WEB}/files/batch-folder`, {
    file_ids: fileIds,
    folder_id: folderId ?? null,
  });
  return response.data as {
    updated_ids?: number[];
    failed?: Array<{ id: number; reason: string }>;
  };
}

export async function listFoldersTrash(client: AxiosInstance) {
  const response = await client.get(`${WEB}/folders/trash`);
  return response.data;
}

export async function restoreFolder(client: AxiosInstance, folderId: number) {
  const response = await client.post(`${WEB}/folders/${folderId}/restore`);
  return response.data;
}

export async function permanentlyDeleteFolder(client: AxiosInstance, folderId: number) {
  const response = await client.delete(`${WEB}/folders/${folderId}/permanent?confirmed=true`);
  return response.data;
}

export async function getDeletedFilesWithFolders(
  client: AxiosInstance,
  page = 1,
  perPage = 100
) {
  const response = await client.get(`${WEB}/files/deleted`, {
    params: { page, per_page: perPage },
  });
  const data = response.data ?? {};
  return {
    success: data.success !== false,
    folder_groups: (data.folder_groups ?? []) as DeletedFolderGroup[],
    standalone_files: (data.standalone_files ?? data.files ?? []) as FileRowModel[],
    files: (data.files ?? data.standalone_files ?? []) as FileRowModel[],
    pagination: data.pagination,
    retention_days: data.retention_days as number | undefined,
    message: data.message as string | undefined,
  };
}

// --- Folder subtree sharing -------------------------------------------------

export type FolderSharePermission = 'view' | 'download' | 'edit';
export type FolderLinkRole = 'viewer' | 'editor';
export type FolderShareKind = 'internal' | 'external';

export interface SharedFolderSummary {
  id: number;
  name: string;
  owner: { id: number; name: string };
  share_permission: FolderSharePermission | null;
  updated_at?: string | null;
}

export interface PendingFolderInvite {
  kind: FolderShareKind;
  share_id: number;
  folder_id: number;
  folder_name: string;
  permission: string;
  sender: { id: number; name: string };
}

export async function getFoldersSharedWithMe(client: AxiosInstance) {
  const response = await client.get(`${WEB}/folder-shares/shared-with-me`);
  const data = response.data ?? {};
  return {
    folders: (data.folders ?? []) as SharedFolderSummary[],
    pending: (data.pending ?? []) as PendingFolderInvite[],
  };
}

export async function respondToFolderShare(
  client: AxiosInstance,
  kind: FolderShareKind,
  shareId: number,
  action: 'accept' | 'reject' | 'exit'
) {
  const response = await client.post(`${WEB}/folder-shares/${kind}/${shareId}/${action}`, {});
  return response.data;
}

export async function getFolderShares(client: AxiosInstance, folderId: number) {
  const response = await client.get(`${WEB}/folders/${folderId}/shares`);
  return response.data;
}

export async function shareFolderWithPeople(
  client: AxiosInstance,
  folderId: number,
  body: { shared_with_ids: number[]; permissions: FolderSharePermission; message?: string; expires_in_days?: number }
) {
  const response = await client.post(`${WEB}/folders/${folderId}/share`, body);
  return response.data;
}

export async function updateInternalFolderShare(client: AxiosInstance, shareId: number, permissions: FolderSharePermission) {
  const response = await client.patch(`${WEB}/folder-shares/internal/${shareId}`, { permissions });
  return response.data;
}

export async function revokeInternalFolderShare(client: AxiosInstance, shareId: number) {
  const response = await client.delete(`${WEB}/folder-shares/internal/${shareId}`);
  return response.data;
}

export async function createFolderShareLink(
  client: AxiosInstance,
  folderId: number,
  body: {
    role?: FolderLinkRole;
    general_access?: 'anyone' | 'restricted';
    rotate?: boolean;
    expires_in_days?: number;
    phone_verification_required?: boolean;
    phone_number?: string;
  }
) {
  const response = await client.post(`${WEB}/folders/${folderId}/create-link`, body);
  return response.data;
}

export async function sendFolderShareEmails(
  client: AxiosInstance,
  folderId: number,
  body: { emails: string[]; role?: FolderLinkRole; message?: string }
) {
  const response = await client.post(`${WEB}/folders/${folderId}/send-share-link`, body);
  return response.data;
}

export async function updateExternalFolderShare(
  client: AxiosInstance,
  shareId: number,
  body: {
    role?: FolderLinkRole;
    general_access?: 'anyone' | 'restricted';
    phone_verification_required?: boolean;
    phone_number?: string;
  }
) {
  const response = await client.patch(`${WEB}/folder-shares/external/${shareId}`, body);
  return response.data;
}

export async function revokeExternalFolderShare(client: AxiosInstance, shareId: number) {
  const response = await client.delete(`${WEB}/folder-shares/external/${shareId}`);
  return response.data;
}

export async function setFolderWorkspaceVisibility(client: AxiosInstance, folderId: number, workspaceIds: number[]) {
  const response = await client.put(`${WEB}/folders/${folderId}/workspace-visibility`, { workspace_ids: workspaceIds });
  return response.data;
}

/** Download a folder subtree as a zip (session/Bearer auth). Returns local-ready blob + name. */
export async function downloadFolderZip(client: AxiosInstance, folderId: number, folderName?: string) {
  try {
    const response = await client.get(`${WEB}/folders/${folderId}/download-zip`, {
      responseType: 'blob',
    });
    const cd = String(response.headers?.['content-disposition'] || '');
    const match = /filename\*?=(?:UTF-8''|")?([^\";]+)/i.exec(cd);
    const headerName = match ? decodeURIComponent(match[1].replace(/"/g, '').trim()) : null;
    const safe = (folderName || 'folder').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'folder';
    return {
      blob: response.data as Blob,
      filename: headerName || `${safe}.zip`,
    };
  } catch (err: any) {
    const data = err?.response?.data;
    if (data && typeof Blob !== 'undefined' && data instanceof Blob) {
      try {
        const text = await data.text();
        const parsed = JSON.parse(text);
        throw new Error(parsed.error || parsed.message || 'Could not download folder');
      } catch (inner: any) {
        if (inner?.message && inner.message !== 'Could not download folder') throw inner;
      }
    }
    throw new Error(err?.response?.data?.error || err?.message || 'Could not download folder');
  }
}

/** Recipient removes a shared root from My Files by exiting every grant on that exact folder. */
export async function leaveSharedFolder(client: AxiosInstance, folderId: number) {
  const res = await client.get(`${WEB}/folders/${folderId}`);
  const grants = ((res.data?.capabilities?.grants ?? []) as {
    folder_id: number;
    source: 'internal' | 'email' | 'link' | 'workspace';
    share_id: number;
    workspace_id?: number | null;
  }[]).filter((g) => g.folder_id === folderId);
  for (const g of grants) {
    if (g.source === 'internal') {
      await respondToFolderShare(client, 'internal', g.share_id, 'exit');
    } else if (g.source === 'workspace') {
      await client.post(`${WEB}/folders/${folderId}/workspace-visibility/${g.workspace_id}/exit`, {});
    } else {
      await respondToFolderShare(client, 'external', g.share_id, 'exit');
    }
  }
}

export type { FileListScope, GetWebFilesParams };
