/** Folder icon tint (MDI folder icons in Files). */
export const FOLDER_ICON_COLOR = '#4F8EF7';

/** ~10% opacity background behind folder icons. */
export const FOLDER_ICON_BG = '#4F8EF718';

/** Shared-with-you folders — distinct teal so they stand out from owned folders. */
export const SHARED_FOLDER_ICON_COLOR = '#0D9488';

/** ~10% opacity background behind shared folder icons. */
export const SHARED_FOLDER_ICON_BG = '#0D948818';

export function folderIconColors(isShared?: boolean): { color: string; backgroundColor: string } {
  if (isShared) {
    return { color: SHARED_FOLDER_ICON_COLOR, backgroundColor: SHARED_FOLDER_ICON_BG };
  }
  return { color: FOLDER_ICON_COLOR, backgroundColor: FOLDER_ICON_BG };
}
