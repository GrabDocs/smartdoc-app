/**
 * Pixel filters for scanned pages. Kept as source text so the same code runs
 * inside the WebView canvas on native and directly on web.
 */
export const SCAN_FILTER_SOURCE = `
function applyScanFilter(img, filter) {
  var d = img.data, w = img.width, h = img.height, n = w * h, i, j;
  if (filter === 'original') return img;

  var hist = new Uint32Array(256);
  var lum = new Uint8Array(n);
  for (i = 0, j = 0; i < n; i++, j += 4) {
    var l = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
    lum[i] = l;
    hist[l]++;
  }
  var lo = 0, hi = 255, acc = 0;
  for (i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.01) { lo = i; break; } }
  acc = 0;
  for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * (filter === 'color' ? 0.01 : 0.08)) { hi = i; break; } }
  if (hi - lo < 40) { lo = 0; hi = 255; }
  var range = hi - lo;

  if (filter === 'bw') {
    // Adaptive threshold against a local mean, so shadows don't turn black.
    var stride = w + 1;
    var integral = new Float64Array(stride * (h + 1));
    for (var y = 0; y < h; y++) {
      var row = 0;
      for (var x = 0; x < w; x++) {
        row += lum[y * w + x];
        integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
      }
    }
    var r = Math.max(8, Math.round(Math.max(w, h) / 40));
    for (y = 0; y < h; y++) {
      var y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (x = 0; x < w; x++) {
        var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        var sum = integral[y1 * stride + x1] - integral[y0 * stride + x1] - integral[y1 * stride + x0] + integral[y0 * stride + x0];
        var mean = sum / ((x1 - x0) * (y1 - y0));
        i = y * w + x;
        var diff = lum[i] - mean * 0.88;
        var v = diff >= 6 ? 255 : diff <= -10 ? 0 : ((diff + 10) / 16) * 255;
        j = i * 4;
        d[j] = d[j + 1] = d[j + 2] = v;
      }
    }
    return img;
  }

  var lut = new Uint8ClampedArray(256);
  var gamma = filter === 'color' ? 1.0 : 0.9;
  var contrast = filter === 'color' ? 1.12 : 1.25;
  for (i = 0; i < 256; i++) {
    var t = Math.min(1, Math.max(0, (i - lo) / range));
    t = Math.pow(t, gamma);
    t = (t - 0.5) * contrast + 0.5;
    lut[i] = t * 255;
  }
  var sat = filter === 'color' ? 1.3 : 0.85;
  for (i = 0, j = 0; i < n; i++, j += 4) {
    if (filter === 'grayscale') {
      d[j] = d[j + 1] = d[j + 2] = lut[lum[i]];
      continue;
    }
    var R = lut[d[j]], G = lut[d[j + 1]], B = lut[d[j + 2]];
    var L = (R * 77 + G * 150 + B * 29) >> 8;
    d[j] = L + (R - L) * sat;
    d[j + 1] = L + (G - L) * sat;
    d[j + 2] = L + (B - L) * sat;
  }
  return img;
}

function runScanJob(job, done) {
  var image = new Image();
  image.onload = function () {
    try {
      var canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      var data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      ctx.putImageData(applyScanFilter(data, job.filter), 0, 0);
      var out = canvas.toDataURL('image/jpeg', job.quality).split(',')[1];
      var width = canvas.width, height = canvas.height;
      canvas.width = canvas.height = 0;
      done({ id: job.id, base64: out, width: width, height: height });
    } catch (e) {
      done({ id: job.id, error: String(e && e.message || e) });
    }
  };
  image.onerror = function () { done({ id: job.id, error: 'Could not decode image' }); };
  image.src = 'data:image/jpeg;base64,' + job.base64;
}
`;
