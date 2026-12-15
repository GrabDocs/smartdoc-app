import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dimensions, Platform, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useThemeColors } from '../../../hooks/useThemeColors';

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Emails are display-only. Drop scripts/handlers before enabling JS for fit-to-width. */
function stripUnsafeHtml(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

/**
 * Always shrink wide HTML (Outlook signatures, fixed tables) to the view width
 * so nothing is clipped. Floor is only a safety net; pinch-zoom can enlarge again.
 */
function fitWidthScript(viewWidth: number, minScale: number, reportHeight: boolean, collapseQuotes: boolean) {
  return `
(function(){
  var VIEW = ${viewWidth > 0 ? viewWidth : 0};
  var MIN = ${minScale};
  var REPORT = ${reportHeight ? 'true' : 'false'};
  var COLLAPSE = ${collapseQuotes ? 'true' : 'false'};
  function fitWidth(){
    var el = document.getElementById('gd-fit');
    var body = document.body;
    if (!el || !body) return;
    el.style.transform = 'none';
    el.style.width = '100%';
    el.style.maxWidth = '100%';
    el.style.display = 'block';
    body.style.height = '';
    var view = VIEW || window.innerWidth || document.documentElement.clientWidth || 1;
    var wide = Math.max(el.scrollWidth, body.scrollWidth, document.documentElement.scrollWidth);
    var scale = 1;
    if (wide > view + 2) {
      el.style.width = 'max-content';
      el.style.maxWidth = 'none';
      el.style.display = 'inline-block';
      wide = Math.max(el.scrollWidth, el.offsetWidth, el.getBoundingClientRect().width, 1);
      scale = view / wide;
      if (scale > 1) scale = 1;
      if (scale < MIN) scale = MIN;
      el.style.transformOrigin = 'top left';
      el.style.transform = 'scale(' + scale + ')';
    }
    var h = Math.ceil(el.offsetHeight * scale + 8);
    body.style.height = h + 'px';
    body.style.overflowX = 'hidden';
    if (REPORT && window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'gd-email-height', height: h }));
    }
  }
  function collapseQuotes(){
    var root = document.getElementById('gd-fit');
    if (!COLLAPSE || !root || root.getAttribute('data-gd-q') === '1') return;
    var sel = 'blockquote,.gmail_quote,.gmail_quote_container,.gmail_extra,.yahoo_quoted,.moz-cite-prefix,.OutlookMessageHeader,.email-quote-block,.email-thread-sep';
    var start = root.querySelector(sel);
    if (!start) {
      var kids = root.children;
      for (var i = 0; i < kids.length; i++) {
        var t = (kids[i].innerText || kids[i].textContent || '').replace(/\\s+/g, ' ').trim();
        if (/^On .{8,160}wrote:?$/i.test(t) || /^-{2,}\\s*(Original Message|Forwarded message)/i.test(t)) {
          start = kids[i];
          break;
        }
      }
    }
    if (!start) return;
    var clone = root.cloneNode(true);
    var drop = clone.querySelectorAll(sel);
    for (var d = 0; d < drop.length; d++) {
      if (drop[d].parentNode) drop[d].parentNode.removeChild(drop[d]);
    }
    var leftover = (clone.innerText || clone.textContent || '').replace(/\\s+/g, ' ').trim();
    if (leftover.length < 8) return;
    function fillDots(el){
      el.textContent = '';
      el.innerHTML = '<svg viewBox="0 0 512 512" aria-hidden="true"><circle cx="96" cy="256" r="58"/><circle cx="256" cy="256" r="58"/><circle cx="416" cy="256" r="58"/></svg>';
    }
    var wrap = document.createElement('div');
    wrap.id = 'gd-quoted';
    wrap.style.display = 'none';
    var btn = document.createElement('button');
    btn.id = 'gd-quote-btn';
    btn.type = 'button';
    btn.className = 'gd-quote-ellipsis';
    fillDots(btn);
    btn.setAttribute('aria-label', 'Show quoted conversation');
    btn.setAttribute('aria-expanded', 'false');
    function setQuoteOpen(open){
      wrap.style.display = open ? 'block' : 'none';
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-label', open ? 'Hide quoted conversation' : 'Show quoted conversation');
      fitWidth();
    }
    var parent = start.parentNode;
    parent.insertBefore(btn, start);
    parent.insertBefore(wrap, start);
    while (wrap.nextSibling) wrap.appendChild(wrap.nextSibling);
    var endBtn = document.createElement('button');
    endBtn.type = 'button';
    endBtn.className = 'gd-quote-ellipsis';
    fillDots(endBtn);
    endBtn.setAttribute('aria-label', 'Hide quoted conversation');
    wrap.appendChild(endBtn);
    btn.addEventListener('click', function(e){
      e.preventDefault();
      e.stopPropagation();
      setQuoteOpen(wrap.style.display === 'none');
    });
    endBtn.addEventListener('click', function(e){
      e.preventDefault();
      e.stopPropagation();
      setQuoteOpen(false);
    });
    root.setAttribute('data-gd-q', '1');
  }
  collapseQuotes();
  fitWidth();
  window.addEventListener('load', fitWidth);
  var imgs = document.getElementsByTagName('img');
  for (var i = 0; i < imgs.length; i++) {
    imgs[i].addEventListener('load', fitWidth);
    imgs[i].addEventListener('error', fitWidth);
  }
  true;
})();`;
}

function findInjectScript(query: string, activeIndex: number) {
  const q = JSON.stringify(query || '');
  const active = Number.isFinite(activeIndex) ? activeIndex : 0;
  return `
(function(){
  var q = ${q};
  var active = ${active};
  var root = document.getElementById('gd-fit');
  if (!root) return true;
  var marks = root.querySelectorAll('mark.gd-find-hit');
  for (var i = 0; i < marks.length; i++) {
    var m = marks[i];
    var parent = m.parentNode;
    if (!parent) continue;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
    parent.normalize();
  }
  q = (q || '').trim();
  if (!q) return true;
  var needle = q.toLowerCase();
  var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: function(node) {
      var p = node.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      var tag = p.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  var hits = [];
  var node = walker.nextNode();
  while (node) {
    var value = node.nodeValue || '';
    var lower = value.toLowerCase();
    var from = 0;
    var idx = lower.indexOf(needle, from);
    while (idx >= 0) {
      hits.push({ node: node, start: idx, end: idx + q.length });
      from = idx + Math.max(q.length, 1);
      idx = lower.indexOf(needle, from);
    }
    node = walker.nextNode();
  }
  var wrapped = 0;
  for (var h = hits.length - 1; h >= 0; h--) {
    try {
      var hit = hits[h];
      var range = document.createRange();
      range.setStart(hit.node, hit.start);
      range.setEnd(hit.node, hit.end);
      var mark = document.createElement('mark');
      mark.className = 'gd-find-hit';
      mark.setAttribute('data-find-match', String(h));
      range.surroundContents(mark);
      wrapped += 1;
    } catch (e) {}
  }
  var marks = root.querySelectorAll('mark.gd-find-hit');
  for (var mi = 0; mi < marks.length; mi++) {
    marks[mi].setAttribute('data-find-match', String(mi));
    if (mi === active) marks[mi].classList.add('gd-find-hit-active');
    else marks[mi].classList.remove('gd-find-hit-active');
  }
  var activeEl = root.querySelector('mark.gd-find-hit-active');
  if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  if (window.ReactNativeWebView) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'gd-email-find', count: marks.length || wrapped, index: active }));
  }
  true;
})();`;
}

export function EmailHtmlBody({
  html,
  text,
  textColor: _textColor,
  background: _background,
  isDark: isDarkProp,
  expanded,
  tall,
  fill,
  plain,
  reserveBottom = 0,
  findQuery,
  findActiveIndex = 0,
  onFindResult,
}: {
  html?: string | null;
  text?: string | null;
  /** @deprecated Prefer the app theme. */
  textColor?: string;
  /** @deprecated Prefer the app theme. */
  background?: string;
  /** @deprecated Prefer the app theme. */
  isDark?: boolean;
  expanded?: boolean;
  /** View-only / dismissed: use more of the screen for the email body. */
  tall?: boolean;
  /** Fill the parent (fullscreen reader). Ignores expanded/tall height caps. */
  fill?: boolean;
  /** Thread list: no rounded border. A divider separates messages. */
  plain?: boolean;
  /** Leave room below the body (attachment chips) when maximized. */
  reserveBottom?: number;
  findQuery?: string;
  findActiveIndex?: number;
  onFindResult?: (result: { count: number; index: number }) => void;
}) {
  const colors = useThemeColors();
  const isDark = isDarkProp ?? colors.isDark;
  const fg = _textColor || colors.text;
  const bg = _background || colors.background;
  const link = isDark ? '#93C5FD' : '#2563EB';
  const [boxW, setBoxW] = useState(0);
  const [contentH, setContentH] = useState(0);
  const webRef = useRef<WebView>(null);
  useEffect(() => {
    setContentH(0);
  }, [html, text]);
  useEffect(() => {
    if (!webRef.current) return;
    webRef.current.injectJavaScript(findInjectScript(findQuery || '', findActiveIndex));
  }, [findQuery, findActiveIndex, html, text, boxW]);
  const readable = !!(expanded || fill || tall);
  // Floor only prevents pathological zero-scale; never clip wide mail for “readability”.
  const minScale = 0.22;
  const fontPx = readable ? 18 : 16;
  const fitJs = useMemo(
    () => fitWidthScript(boxW, minScale, !!plain, !!plain && !fill),
    [boxW, minScale, plain, fill]
  );
  const sourceHtml = useMemo(() => {
    const raw = (html || '').trim();
    const inner = raw
      ? stripUnsafeHtml(raw)
      : `<pre style="white-space:pre-wrap;font-family:system-ui;color:${fg};font-size:${fontPx}px;line-height:1.5">${escapeHtml(text || '')}</pre>`;
    return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=0.2, maximum-scale=5, user-scalable=yes" />
<meta name="color-scheme" content="${isDark ? 'dark' : 'light'}" />
<style>
html,body{margin:0;padding:0;background:${bg};color:${fg};color-scheme:${isDark ? 'dark' : 'light'};overflow-x:hidden;overflow-y:${plain ? 'hidden' : 'auto'};-webkit-text-size-adjust:100%;text-size-adjust:100%;touch-action:pan-x pan-y pinch-zoom}
body{padding:${plain ? '0 0 4px' : '10px 10px 12px'};font:${fontPx}px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}
#gd-fit,#gd-fit *{color:${fg}!important;background-color:transparent!important;background-image:none!important;box-sizing:border-box!important}
#gd-fit a,#gd-fit a *{color:${link}!important;background-color:transparent!important}
img,video,svg,canvas{max-width:100%!important;height:auto!important;background:transparent!important}
table{max-width:100%!important}
td,th,p,div,li,span,a,font,label{word-wrap:break-word!important;overflow-wrap:anywhere!important;white-space:normal!important}
/* Outlook/Word uses <p>/MsoNormal with margin:0 in a <style> we do not keep.
   WebKit then applies ~1em p margins, so blank-line spacers look huge. */
#gd-fit p,#gd-fit h1,#gd-fit h2,#gd-fit h3,#gd-fit h4,#gd-fit h5,#gd-fit h6,#gd-fit pre,#gd-fit blockquote{margin:0}
#gd-fit ul,#gd-fit ol{margin:0.35em 0 0.35em 1.25em;padding:0}
pre,code{white-space:pre-wrap!important;word-break:break-word!important}
#gd-fit{display:block;width:100%;max-width:100%;vertical-align:top}
#gd-fit .gd-quote-ellipsis{display:flex;align-items:center;justify-content:flex-start;width:32px;height:28px;margin:8px 0 2px;padding:0;border:0!important;background:transparent!important;color:${fg}!important;cursor:pointer;-webkit-appearance:none;appearance:none}
#gd-fit .gd-quote-ellipsis svg{display:block;width:18px!important;height:18px!important;max-width:none!important;fill:${fg}!important;background:transparent!important}
mark.gd-find-hit{background:#fef08a;color:inherit;border-radius:2px;padding:0 1px}
mark.gd-find-hit-active{background:#fbbf24;outline:1px solid #d97706}
</style></head><body>
<div id="gd-fit">${inner}</div>
<script>${fitJs}</script>
</body></html>`;
  }, [html, text, fitJs, fontPx, fg, bg, link, isDark, plain]);

  const winH = Dimensions.get('window').height;
  const minH = tall ? (expanded ? 280 : 200) : expanded ? 260 : 120;
  const rawMax = tall
    ? Math.round(winH * (expanded ? 0.72 : 0.55))
    : expanded
      ? Math.round(winH * 0.62)
      : 240;
  const maxH = Math.max(minH, rawMax - Math.max(0, reserveBottom));

  if (!(html || '').trim() && !(text || '').trim()) {
    return <Text style={{ color: fg, opacity: 0.6, padding: 8, fontSize: 16 }}>(empty)</Text>;
  }

  return (
    <View
      style={[
        styles.wrap,
        { backgroundColor: bg, borderColor: isDark ? '#3F3F46' : '#E5E7EB' },
        fill ? styles.fill : plain ? { height: Math.max(contentH, 24) } : { minHeight: minH, maxHeight: maxH },
        plain ? styles.plain : null,
      ]}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== boxW) setBoxW(w);
      }}
    >
      <WebView
        ref={webRef}
        originWhitelist={['*']}
        source={{ html: sourceHtml, baseUrl: 'https://localhost/' }}
        javaScriptEnabled
        injectedJavaScript={fitJs}
        scalesPageToFit={Platform.OS === 'android'}
        setBuiltInZoomControls
        setDisplayZoomControls={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator
        scrollEnabled={!plain}
        nestedScrollEnabled={!plain}
        bounces={!plain}
        onMessage={(e) => {
          try {
            const data = JSON.parse(e.nativeEvent.data);
            if (data?.type === 'gd-email-find') {
              onFindResult?.({ count: Number(data.count) || 0, index: Number(data.index) || 0 });
              return;
            }
            if (!plain) return;
            if (data?.type === 'gd-email-height' && data.height > 0 && data.height !== contentH) {
              setContentH(data.height);
            }
          } catch {
            /* ignore */
          }
        }}
        textZoom={readable ? 115 : 105}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        style={[styles.web, { backgroundColor: bg }, boxW > 0 ? { width: boxW } : null]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  fill: {
    flex: 1,
    minHeight: 0,
    borderRadius: 0,
    borderWidth: 0,
  },
  plain: {
    borderRadius: 0,
    borderWidth: 0,
  },
  web: { flex: 1 },
});
