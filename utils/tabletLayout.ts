/** Shared breakpoints for iPad / large-screen layouts. Keep in sync with Notes split. */

export const TABLET_BREAKPOINT = 780;
export const TABLET_CONTENT_MAX_WIDTH = 920;
export const TABLET_FORM_MAX_WIDTH = 720;
export const TABLET_SIDE_RAIL_WIDTH = 88;

export function isTabletWidth(width: number): boolean {
  return width >= TABLET_BREAKPOINT;
}

/** Document grid density based on available content width (not full window). */
export function documentGridColumns(contentWidth: number, gridView: boolean): number {
  if (!gridView) return 1;
  if (contentWidth >= 1100) return 5;
  if (contentWidth >= 900) return 4;
  if (contentWidth >= 700) return 3;
  return 2;
}
