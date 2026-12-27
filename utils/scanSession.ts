import { create } from 'zustand';

export type ScanMode = 'document' | 'id' | 'receipt' | 'photo';
export type ScanFilter = 'original' | 'enhance' | 'color' | 'grayscale' | 'bw';

export interface ScanPage {
  id: string;
  uri: string;
  width: number;
  height: number;
  originalUri: string;
  originalWidth: number;
  originalHeight: number;
  filter: ScanFilter;
}

export const MAX_SCAN_PAGES = 20;

export const SCAN_MODES: { key: ScanMode; label: string; ratio: number | null; hint: string; filter: ScanFilter }[] = [
  { key: 'document', label: 'Document', ratio: 1 / 1.414, hint: 'Fit the page inside the frame', filter: 'enhance' },
  { key: 'id', label: 'ID card', ratio: 1.586, hint: 'Center the card inside the frame', filter: 'color' },
  { key: 'receipt', label: 'Receipt', ratio: 0.45, hint: 'Line up the receipt inside the frame', filter: 'enhance' },
  { key: 'photo', label: 'Photo', ratio: null, hint: 'Capture the full frame', filter: 'original' },
];

export const SCAN_FILTERS: { key: ScanFilter; label: string; icon: string }[] = [
  { key: 'original', label: 'Original', icon: 'image-outline' },
  { key: 'enhance', label: 'Enhance', icon: 'sparkles-outline' },
  { key: 'color', label: 'Color', icon: 'color-palette-outline' },
  { key: 'grayscale', label: 'Gray', icon: 'contrast-outline' },
  { key: 'bw', label: 'B&W', icon: 'document-text-outline' },
];

let counter = 0;

export function createScanPage(uri: string, width: number, height: number, mode: ScanMode): ScanPage {
  counter += 1;
  return {
    id: `scan-${Date.now()}-${counter}`,
    uri,
    width,
    height,
    originalUri: uri,
    originalWidth: width,
    originalHeight: height,
    filter: SCAN_MODES.find((m) => m.key === mode)?.filter ?? 'enhance',
  };
}

interface ScanSessionState {
  pages: ScanPage[];
  mode: ScanMode;
  batch: boolean;
  activeId: string | null;
  reset: () => void;
  setMode: (mode: ScanMode) => void;
  setBatch: (batch: boolean) => void;
  setActive: (id: string) => void;
  addPages: (pages: ScanPage[]) => void;
  updatePage: (id: string, patch: Partial<ScanPage>) => void;
  removePage: (id: string) => void;
  movePage: (id: string, delta: number) => void;
  applyFilterToAll: (filter: ScanFilter) => void;
}

export const useScanSession = create<ScanSessionState>((set) => ({
  pages: [],
  mode: 'document',
  batch: false,
  activeId: null,
  reset: () => set({ pages: [], mode: 'document', batch: false, activeId: null }),
  setMode: (mode) => set({ mode }),
  setBatch: (batch) => set({ batch }),
  setActive: (activeId) => set({ activeId }),
  addPages: (incoming) =>
    set((s) => {
      const pages = [...s.pages, ...incoming].slice(0, MAX_SCAN_PAGES);
      const last = pages[pages.length - 1];
      return { pages, activeId: last?.id ?? null, batch: s.batch || pages.length > 1 };
    }),
  updatePage: (id, patch) =>
    set((s) => ({ pages: s.pages.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),
  removePage: (id) =>
    set((s) => {
      const index = s.pages.findIndex((p) => p.id === id);
      const pages = s.pages.filter((p) => p.id !== id);
      const next = pages[Math.min(Math.max(index, 0), pages.length - 1)];
      return { pages, activeId: next?.id ?? null };
    }),
  movePage: (id, delta) =>
    set((s) => {
      const from = s.pages.findIndex((p) => p.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= s.pages.length) return s;
      const pages = s.pages.slice();
      const [page] = pages.splice(from, 1);
      pages.splice(to, 0, page);
      return { pages };
    }),
  applyFilterToAll: (filter) => set((s) => ({ pages: s.pages.map((p) => ({ ...p, filter })) })),
}));

export function defaultScanName(mode: ScanMode, now = new Date()): string {
  const label = mode === 'id' ? 'ID card' : mode === 'receipt' ? 'Receipt' : mode === 'photo' ? 'Photo' : 'Scan';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${label} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}`;
}

export function scanFileName(name: string, ext: 'pdf' | 'jpg', suffix = ''): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Scan';
  return `${base}${suffix}.${ext}`;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function cropToPixels(rect: CropRect, width: number, height: number) {
  const originX = Math.max(0, Math.min(width - 1, Math.round(rect.x * width)));
  const originY = Math.max(0, Math.min(height - 1, Math.round(rect.y * height)));
  return {
    originX,
    originY,
    width: Math.max(1, Math.min(width - originX, Math.round(rect.w * width))),
    height: Math.max(1, Math.min(height - originY, Math.round(rect.h * height))),
  };
}

export function fitInside(width: number, height: number, maxW: number, maxH: number) {
  if (width <= 0 || height <= 0 || maxW <= 0 || maxH <= 0) return { width: 0, height: 0 };
  const scale = Math.min(maxW / width, maxH / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
