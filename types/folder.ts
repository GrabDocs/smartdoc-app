/** Folder row from GET /api/v1/web/folders */
export interface FolderRowModel {
  id: number;
  name: string;
  parent_folder_id: number | null;
  parent_folder_name?: string | null;
  path: string;
  /** Human-readable path, e.g. "Tax / 2024 / Email imports" */
  path_label?: string | null;
  workspace_id?: number;
  workspace_name?: string | null;
  breadcrumb?: { id: number; name: string }[];
  created_at?: string;
  updated_at?: string;
  subfolder_count?: number;
  file_count?: number;
  locked_file_count?: number;
  /** Visible through a folder share rather than the user's own tree. */
  is_shared?: boolean;
  share_permission?: 'view' | 'download' | 'edit' | null;
  shared_root_id?: number | null;
  /** Owner view: this folder has outgoing shares. */
  has_shares?: boolean;
  can_edit?: boolean;
  /** Rename / move / trash this folder itself. */
  can_delete_root?: boolean;
  can_manage_shares?: boolean;
  /** Ancestor shared-root owner may revoke shares created on descendants. */
  can_revoke_descendant_shares?: boolean;
  owner_id?: number;
}

export interface BreadcrumbItem {
  id: number | null;
  name: string;
}

export interface FileRowModel {
  id: number;
  filename?: string;
  original_filename?: string;
  storage_filename?: string;
  uploaded_original_filename?: string;
  is_editable_text?: boolean;
  file_size?: number;
  file_kind?: string;
  file_type?: string;
  folder_id?: number | null;
  workspace_id?: number | null;
  created_at?: string;
  updated_at?: string;
  processing_status?: string;
  in_locked_bookmark?: boolean;
  user_id?: number;
  can_edit?: boolean;
  is_deleted?: boolean;
  lifecycle_state?: string | null;
}

/** Mobile file list scope — maps to backend query params in getWebFiles only */
export type FileListScope = 'current_folder' | 'workspace' | 'global';

export interface FolderListingSnapshot {
  folderId: number | null;
  workspaceId?: number | null;
  folders: FolderRowModel[];
  files: FileRowModel[];
  breadcrumb: BreadcrumbItem[];
  filesPagination: {
    page: number;
    per_page: number;
    total: number;
    has_more: boolean;
  };
  foldersNextCursor?: string;
  fetchedAt: number;
}

export interface FolderViewResponse {
  folder?: FolderRowModel;
  breadcrumb: BreadcrumbItem[];
  folders: FolderRowModel[];
  files: FileRowModel[];
  next_cursor?: string;
  permissions?: Record<string, boolean>;
}

export interface DeletedFolderGroup {
  folder_root_id: number;
  name: string;
  path?: string;
  path_label?: string;
  trash_bundle_id?: string;
  deleted_at?: string;
  purge_at?: string | null;
  days_remaining?: number | null;
  files: FileRowModel[];
}

export interface GetWebFilesParams {
  folderId: number | null;
  workspaceId?: number;
  search?: string;
  scope?: FileListScope;
  page?: number;
  perPage?: number;
  fileKind?: string;
  /** Lightweight metadata rows only (matches web email attach picker). */
  listOnly?: boolean;
  signal?: AbortSignal;
}

export const ROOT_BREADCRUMB: BreadcrumbItem[] = [{ id: null, name: 'My Files' }];

export function folderCacheKey(folderId: number | null, workspaceId?: number): string {
  const ws = workspaceId != null ? `:ws${workspaceId}` : '';
  return folderId == null ? `root${ws}` : `${folderId}${ws}`;
}
