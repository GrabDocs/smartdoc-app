import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { SCAN_FILTER_SOURCE } from '../../utils/scanFilters';
import type { ScanFilter } from '../../utils/scanSession';

export interface ProcessedScan {
  uri: string;
  base64: string;
  width: number;
  height: number;
}

export interface ScanProcessorHandle {
  process: (page: { uri: string; width: number; height: number; filter: ScanFilter }, maxEdge: number, quality: number) => Promise<ProcessedScan>;
}

type JobResult = { id: number; base64?: string; width?: number; height?: number; error?: string; ready?: boolean };

const HTML = `<!doctype html><html><body><script>
${SCAN_FILTER_SOURCE}
function post(msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); }
window.startScanJob = function (job) { runScanJob(job, post); };
post({ ready: true });
</script></body></html>`;

let webRunner: ((job: object, done: (r: JobResult) => void) => void) | null = null;
function getWebRunner() {
  if (!webRunner) webRunner = new Function(`${SCAN_FILTER_SOURCE}; return runScanJob;`)();
  return webRunner!;
}

export async function normalizeScan(
  uri: string,
  width: number,
  height: number,
  maxEdge: number,
  options: { quality?: number; base64?: boolean } = {},
) {
  const actions: ImageManipulator.Action[] = [];
  if (!(width > 0 && height > 0)) {
    const probe = await ImageManipulator.manipulateAsync(uri, [], { format: ImageManipulator.SaveFormat.JPEG, compress: 0.95 });
    uri = probe.uri;
    width = probe.width;
    height = probe.height;
  }
  if (Math.max(width, height) > maxEdge) {
    actions.push({ resize: width >= height ? { width: maxEdge } : { height: maxEdge } });
  }
  return ImageManipulator.manipulateAsync(uri, actions, {
    format: ImageManipulator.SaveFormat.JPEG,
    compress: options.quality ?? 0.92,
    base64: options.base64 ?? false,
  });
}

export async function writeScanFile(base64: string, name: string, mime: string): Promise<string> {
  if (Platform.OS === 'web' || !FileSystem.cacheDirectory) return `data:${mime};base64,${base64}`;
  const uri = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
  return uri;
}

const ScanProcessor = forwardRef<ScanProcessorHandle>(function ScanProcessor(_props, ref) {
  const webRef = useRef<WebView>(null);
  const readyRef = useRef<Promise<void> | null>(null);
  const resolveReady = useRef<() => void>(() => {});
  if (!readyRef.current) readyRef.current = new Promise<void>((r) => (resolveReady.current = r));
  const pending = useRef(new Map<number, (r: JobResult) => void>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const seq = useRef(0);

  const runJob = useCallback(async (base64: string, filter: ScanFilter, quality: number) => {
    seq.current += 1;
    const job = { id: seq.current, base64, filter, quality };
    if (Platform.OS === 'web') {
      return new Promise<JobResult>((resolve) => getWebRunner()(job, resolve));
    }
    await Promise.race([
      readyRef.current,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Image processor unavailable')), 8000)),
    ]);
    return new Promise<JobResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.current.delete(job.id);
        reject(new Error('Image processing timed out'));
      }, 30000);
      pending.current.set(job.id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      webRef.current?.injectJavaScript(`window.startScanJob(${JSON.stringify(job)}); true;`);
    });
  }, []);

  useImperativeHandle(ref, () => ({
    process: (page, maxEdge, quality) => {
      const task = queue.current.then(async () => {
        const original = page.filter === 'original';
        const normalized = await normalizeScan(page.uri, page.width, page.height, maxEdge, {
          quality: original ? quality : 0.95,
          base64: true,
        });
        const base = normalized.base64 || '';
        if (original) return { uri: normalized.uri, base64: base, width: normalized.width, height: normalized.height };
        const result = await runJob(base, page.filter, quality);
        if (!result.base64) throw new Error(result.error || 'Image processing failed');
        const uri = await writeScanFile(result.base64, `scan-${Date.now()}-${seq.current}.jpg`, 'image/jpeg');
        return { uri, base64: result.base64, width: result.width || normalized.width, height: result.height || normalized.height };
      });
      queue.current = task.catch(() => undefined);
      return task;
    },
  }), [runJob]);

  if (Platform.OS === 'web') return null;

  return (
    <View style={styles.hidden} pointerEvents="none">
      <WebView
        ref={webRef}
        source={{ html: HTML }}
        originWhitelist={['*']}
        javaScriptEnabled
        onMessage={(e) => {
          try {
            const msg = JSON.parse(e.nativeEvent.data) as JobResult;
            if (msg.ready) {
              resolveReady.current();
              return;
            }
            const cb = pending.current.get(msg.id);
            pending.current.delete(msg.id);
            cb?.(msg);
          } catch {
            /* ignore */
          }
        }}
      />
    </View>
  );
});

export default ScanProcessor;

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: 0, top: 0 },
});
