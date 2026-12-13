import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import {
  documentGridColumns,
  isTabletWidth,
  TABLET_CONTENT_MAX_WIDTH,
  TABLET_FORM_MAX_WIDTH,
  TABLET_SIDE_RAIL_WIDTH,
} from '../utils/tabletLayout';

export function useTabletLayout() {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const isTablet = isTabletWidth(width);
    const sideRailWidth = isTablet ? TABLET_SIDE_RAIL_WIDTH : 0;
    const contentWidth = Math.max(0, width - sideRailWidth);

    return {
      width,
      height,
      isTablet,
      sideRailWidth,
      contentWidth,
      contentMaxWidth: TABLET_CONTENT_MAX_WIDTH,
      formMaxWidth: TABLET_FORM_MAX_WIDTH,
      documentColumns: (gridView: boolean) => documentGridColumns(contentWidth, gridView),
    };
  }, [width, height]);
}
