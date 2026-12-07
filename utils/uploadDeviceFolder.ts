import { Directory, File } from 'expo-file-system';
import { apiService } from '../services/api';

/** Same per-request cap as the mobile upload route. */
const FOLDER_UPLOAD_BATCH = 25;

export type DeviceFolderFile = {
  uri: string;
  name: string;
  relativePath: string;
  mimeType: string;
};

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  heic: 'image/heic',
  heif: 'image/heif',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
  rtf: 'application/rtf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function guessType(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function walk(dir: Directory, prefix: string, out: DeviceFolderFile[]) {
  for (const entry of dir.list()) {
    if (entry instanceof Directory) {
      const next = prefix ? `${prefix}/${entry.name}` : entry.name;
      walk(entry, next, out);
      continue;
    }
    if (entry instanceof File) {
      const name = entry.name || 'file';
      out.push({
        uri: entry.uri,
        name,
        relativePath: prefix ? `${prefix}/${name}` : name,
        mimeType: guessType(name),
      });
    }
  }
}

/** Opens the system folder picker. Returns null when the person cancels. */
export async function pickDeviceFolderFiles(): Promise<DeviceFolderFile[] | null> {
  try {
    const directory = await Directory.pickDirectoryAsync();
    const root = directory.name || 'folder';
    const files: DeviceFolderFile[] = [];
    walk(directory, root, files);
    return files;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/cancel/i.test(message)) return null;
    throw err;
  }
}

export async function uploadDeviceFolder(
  files: DeviceFolderFile[],
  dest: { folderId: number | null; workspaceId: number | null },
): Promise<void> {
  for (let i = 0; i < files.length; i += FOLDER_UPLOAD_BATCH) {
    const batch = files.slice(i, i + FOLDER_UPLOAD_BATCH);
    const body = new FormData();
    batch.forEach((file) => {
      body.append('file', {
        uri: file.uri,
        name: file.name,
        type: file.mimeType,
      } as unknown as Blob);
    });
    body.append('preserve_folder_structure', 'true');
    body.append('file_relative_paths', JSON.stringify(batch.map((file) => file.relativePath)));
    if (dest.folderId != null) body.append('folder_id', String(dest.folderId));
    if (dest.workspaceId != null) body.append('workspace_id', String(dest.workspaceId));
    const res = await apiService.uploadFileWithProgressPolling(body);
    if (res && (res as { success?: boolean }).success === false) {
      const message = (res as { message?: string }).message || 'Upload failed';
      throw new Error(message);
    }
  }
}
