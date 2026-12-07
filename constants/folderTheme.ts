/** Folder icon tint (MDI folder icons in Files). */
export const FOLDER_ICON_COLOR = '#4F8EF7';

/** ~10% opacity background behind folder icons. */
export const FOLDER_ICON_BG = '#4F8EF718';

/** Teal for any shared folder: one you shared, or one someone else owns. */
export const SHARED_FOLDER_ICON_COLOR = '#0D9488';

/** ~10% opacity background behind shared folder icons. */
export const SHARED_FOLDER_ICON_BG = '#0D948818';

/** Teal when the folder is shared in either direction. The folded corner is separate. */
export function folderIconColors(shared?: boolean): { color: string; backgroundColor: string } {
  if (shared) {
    return { color: SHARED_FOLDER_ICON_COLOR, backgroundColor: SHARED_FOLDER_ICON_BG };
  }
  return { color: FOLDER_ICON_COLOR, backgroundColor: FOLDER_ICON_BG };
}
