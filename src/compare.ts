// Visual comparison between a Figma render and a reference image (pure JS, no native deps).

import { PNG } from "pngjs";
import jpeg from "jpeg-js";

export type Img = { width: number; height: number; data: Uint8Array }; // RGBA

export function decode(buf: Buffer): Img {
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    const p = PNG.sync.read(buf);
    return { width: p.width, height: p.height, data: new Uint8Array(p.data) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    return { width: j.width, height: j.height, data: j.data };
  }
  throw new Error("Reference must be a PNG or JPEG");
}

export function encodePng(img: Img): Buffer {
  const p = new PNG({ width: img.width, height: img.height });
  p.data = Buffer.from(img.data);
  return PNG.sync.write(p);
}

// Bilinear resize
export function resize(src: Img, w: number, h: number): Img {
  if (src.width === w && src.height === h) return src;
  const out = new Uint8Array(w * h * 4);
  const sx = src.width / w, sy = src.height / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(src.height - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(src.width - 1, x0 + 1), tx = fx - x0;
      for (let c = 0; c < 4; c++) {
        const a = src.data[(y0 * src.width + x0) * 4 + c], b = src.data[(y0 * src.width + x1) * 4 + c];
        const d = src.data[(y1 * src.width + x0) * 4 + c], e = src.data[(y1 * src.width + x1) * 4 + c];
        out[(y * w + x) * 4 + c] = Math.round((a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty);
      }
    }
  }
  return { width: w, height: h, data: out };
}

// Composite over white so transparent areas compare as the canvas would show them
function rgbAt(img: Img, i: number): [number, number, number] {
  const a = img.data[i + 3] / 255;
  return [img.data[i] * a + 255 * (1 - a), img.data[i + 1] * a + 255 * (1 - a), img.data[i + 2] * a + 255 * (1 - a)];
}

export type Region = { x: number; y: number; width: number; height: number; severity: number };

export function compareImages(ref: Img, fig: Img, opts: { threshold?: number; maxWidth?: number } = {}) {
  const threshold = opts.threshold ?? 0.1;
  const W = Math.min(opts.maxWidth ?? 1200, ref.width);
  const H = Math.max(1, Math.round(ref.height * (W / ref.width)));
  const a = resize(ref, W, H);
  const b = resize(fig, W, H);
  const aspectRef = ref.width / ref.height, aspectFig = fig.width / fig.height;
  const mask = new Float32Array(W * H);
  let bad = 0;
  const maxD = 255 * Math.sqrt(3);
  for (let p = 0, i = 0; p < W * H; p++, i += 4) {
    const [r1, g1, b1] = rgbAt(a, i), [r2, g2, b2] = rgbAt(b, i);
    const d = Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2) / maxD;
    mask[p] = d;
    if (d > threshold) bad++;
  }

  // Regions: mark coarse cells where differences are dense, then join touching cells
  const CELL = Math.max(6, Math.round(W / 120));
  const cw = Math.ceil(W / CELL), ch = Math.ceil(H / CELL);
  const cell = new Float32Array(cw * ch);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x] > threshold) cell[Math.floor(y / CELL) * cw + Math.floor(x / CELL)]++;
  const on = new Uint8Array(cw * ch);
  for (let k = 0; k < cell.length; k++) on[k] = cell[k] / (CELL * CELL) > 0.08 ? 1 : 0;
  const seen = new Uint8Array(cw * ch);
  const regions: Region[] = [];
  for (let k = 0; k < on.length; k++) {
    if (!on[k] || seen[k]) continue;
    let minx = cw, miny = ch, maxx = 0, maxy = 0, sum = 0, n = 0;
    const stack = [k]; seen[k] = 1;
    while (stack.length) {
      const q = stack.pop()!; const qx = q % cw, qy = Math.floor(q / cw);
      minx = Math.min(minx, qx); maxx = Math.max(maxx, qx); miny = Math.min(miny, qy); maxy = Math.max(maxy, qy);
      sum += cell[q] / (CELL * CELL); n++;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = qx + dx, ny = qy + dy;
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
        const nk = ny * cw + nx;
        if (on[nk] && !seen[nk]) { seen[nk] = 1; stack.push(nk); }
      }
    }
    regions.push({ x: minx * CELL, y: miny * CELL, width: (maxx - minx + 1) * CELL, height: (maxy - miny + 1) * CELL, severity: Math.round((sum / n) * 100) / 100 });
  }
  regions.sort((p, q) => q.width * q.height * q.severity - p.width * p.height * p.severity);

  // Picture: reference | figma | differences (red over a faded figma render)
  const gap = 12;
  const out: Img = { width: W * 3 + gap * 2, height: H, data: new Uint8Array((W * 3 + gap * 2) * H * 4).fill(255) };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const ra = rgbAt(a, i), rb = rgbAt(b, i);
    const put = (ox: number, c: number[]) => { const o = (y * out.width + ox + x) * 4; out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = 255; };
    put(0, ra); put(W + gap, rb);
    const g = (rb[0] + rb[1] + rb[2]) / 3;
    const fade = 200 + g * 0.2;
    const d = mask[y * W + x];
    put(2 * (W + gap), d > threshold ? [255, Math.round(80 * (1 - d)), Math.round(80 * (1 - d))] : [fade, fade, fade]);
  }

  return {
    width: W, height: H, scale: W / ref.width,
    similarity: Math.round((1 - bad / (W * H)) * 10000) / 100,
    aspectMismatch: Math.abs(aspectRef - aspectFig) / aspectRef > 0.02 ? { reference: Math.round(aspectRef * 1000) / 1000, figma: Math.round(aspectFig * 1000) / 1000 } : undefined,
    regions: regions.slice(0, 12),
    picture: encodePng(out),
  };
}

type Box = { id: string; name: string; type: string; depth: number; x: number; y: number; width: number; height: number };

// For each region (in frame units), the most specific layers covering it
export function layersFor(region: Region, layers: Box[]) {
  const ra = region.width * region.height;
  return layers
    .map((l) => {
      const ix = Math.max(0, Math.min(region.x + region.width, l.x + l.width) - Math.max(region.x, l.x));
      const iy = Math.max(0, Math.min(region.y + region.height, l.y + l.height) - Math.max(region.y, l.y));
      const inter = ix * iy;
      return { l, cover: inter / ra, fit: inter / Math.max(1, l.width * l.height) };
    })
    .filter((m) => m.cover > 0.25 || m.fit > 0.5)
    .sort((p, q) => q.l.depth - p.l.depth || q.fit - p.fit)
    .slice(0, 3)
    .map((m) => ({ id: m.l.id, name: m.l.name, type: m.l.type }));
}
