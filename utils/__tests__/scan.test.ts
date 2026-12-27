import { base64ToBytes, buildScanPdf, bytesToBase64, jpegInfo } from '../scanPdf';
import { createScanPage, cropToPixels, scanFileName, useScanSession } from '../scanSession';

const fakeJpeg = new Uint8Array([
  0xff, 0xd8,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x00, 0x00, 0x80, 0x03,
  1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0,
  0xff, 0xd9,
]);

test('base64 round trip', () => {
  for (const len of [0, 1, 2, 3, 4, 255]) {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37) & 255);
    const encoded = bytesToBase64(bytes);
    expect(encoded).toBe(Buffer.from(bytes).toString('base64'));
    expect(Array.from(base64ToBytes(encoded))).toEqual(Array.from(bytes));
  }
});

test('builds a multi-page pdf with valid xref offsets', () => {
  expect(jpegInfo(fakeJpeg)).toEqual({ width: 128, height: 256, components: 3 });
  const pdf = Buffer.from(buildScanPdf([fakeJpeg, fakeJpeg])).toString('latin1');
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  expect(pdf).toContain('/Count 2');
  const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
  expect(pdf.slice(xref, xref + 4)).toBe('xref');
  const offsets = [...pdf.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
});

test('scan session reorders and removes pages', () => {
  const s = useScanSession.getState();
  s.reset();
  const a = createScanPage('a', 10, 10, 'document');
  const b = createScanPage('b', 10, 10, 'photo');
  s.addPages([a, b]);
  expect(useScanSession.getState().batch).toBe(true);
  expect(b.filter).toBe('original');
  s.movePage(b.id, -1);
  expect(useScanSession.getState().pages.map((p) => p.uri)).toEqual(['b', 'a']);
  s.removePage(b.id);
  expect(useScanSession.getState().activeId).toBe(a.id);
  s.reset();
});

test('file names and crop bounds', () => {
  expect(scanFileName('a/b: c', 'pdf')).toBe('ab c.pdf');
  expect(scanFileName('  ', 'jpg')).toBe('Scan.jpg');
  expect(cropToPixels({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, 101, 101)).toEqual({ originX: 51, originY: 51, width: 50, height: 50 });
});
