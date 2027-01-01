const FERRY_URL = "/icons/ferry.svg";

const htmlImageCache = new Map<string, HTMLImageElement | Promise<HTMLImageElement>>();

export function loadFerryIcon(): Promise<HTMLImageElement> {
  const hit = htmlImageCache.get(FERRY_URL);
  if (hit instanceof HTMLImageElement) return Promise.resolve(hit);
  if (hit) return hit;
  const pending = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      htmlImageCache.set(FERRY_URL, img);
      resolve(img);
    };
    img.onerror = () => {
      htmlImageCache.delete(FERRY_URL);
      reject(new Error(`image load failed: ${FERRY_URL}`));
    };
    img.src = FERRY_URL;
  });
  htmlImageCache.set(FERRY_URL, pending);
  return pending;
}

/** Same junk silhouette as the ferry tab: luminance mask of `/icons/ferry.svg` in Sun Ferry blue. */
export function drawFerryGlyph(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const tw = Math.max(1, Math.round(w));
  const th = Math.max(1, Math.round(h));
  const tmp = document.createElement("canvas");
  tmp.width = tw;
  tmp.height = th;
  const t = tmp.getContext("2d");
  if (!t) return;
  t.drawImage(img, 0, 0, tw, th);
  const raw = t.getImageData(0, 0, tw, th);
  const d = raw.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!) / 255;
    const a = (d[i + 3]! / 255) * lum;
    d[i] = 0x1e;
    d[i + 1] = 0x6b;
    d[i + 2] = 0xb8;
    d[i + 3] = Math.round(a * 255);
  }
  t.putImageData(raw, 0, 0);
  ctx.drawImage(tmp, x, y);
}

export function drawFerryDisc(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  selected: boolean,
) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const r = size / 2 - 1;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  if (selected) {
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = Math.max(3, size * 0.06);
    ctx.stroke();
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  const pad = size * 0.14;
  drawFerryGlyph(ctx, img, x + pad, y + pad, size - pad * 2, size - pad * 2);
  ctx.restore();
}

export function makeFerryDiscBitmap(img: HTMLImageElement, cssSize: number, selected: boolean): ImageData {
  const size = Math.max(1, Math.round(cssSize * 2));
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  drawFerryDisc(ctx, img, 0, 0, size, selected);
  return ctx.getImageData(0, 0, size, size);
}

