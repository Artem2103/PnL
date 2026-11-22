/**
 * Canvas copies of a chart screenshot, made at exactly the widths the board
 * draws them, so at those zooms the browser shows them pixel for pixel and
 * never has to shrink them itself (its quick on-screen resize is what blurs
 * thin candle wicks and small price labels).
 *
 * Shrinking happens here instead, in halves: each step averages 2×2 pixels into
 * one, so no detail is skipped. Then one last step lands on the exact width.
 */

export interface SizedCopy {
  w: number;
  h: number;
  blob: Blob;
}

function canvasOf(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function draw(from: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable in this browser.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, 0, 0, w, h);
  return canvas;
}

/**
 * Lossy WebP at 0.82: charts are flat colour and text, which WebP holds well at
 * this setting, and a copy comes out several times smaller than at quality 1
 * (which was near-lossless and often larger than the PNG original). Every
 * download is Supabase egress, so size wins here.
 */
export const COPY_QUALITY = 0.82;

/**
 * The encoded copy and its real type. Safari can't write WebP from a canvas and
 * silently hands back a PNG; the caller labels and names the file by `blob.type`,
 * never by what was asked for.
 */
function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the picture.'))), 'image/webp', COPY_QUALITY);
  });
}

/**
 * One copy per width, each narrower than the original; wider ones are skipped
 * (the original serves). So is a copy that comes out no smaller in bytes than
 * the original (likely where the browser fell back to PNG): downloading the
 * original instead costs no more and is sharper.
 */
export async function sizedCopies(file: Blob, widths: readonly number[]): Promise<SizedCopy[]> {
  const bitmap = await createImageBitmap(file);
  try {
    const out: SizedCopy[] = [];
    for (const w of widths) {
      if (w >= bitmap.width) continue;
      const h = Math.max(1, Math.round((bitmap.height * w) / bitmap.width));
      let current: CanvasImageSource = bitmap;
      let cw = bitmap.width;
      let ch = bitmap.height;
      while (cw / 2 >= w) {
        cw = Math.round(cw / 2);
        ch = Math.round(ch / 2);
        current = draw(current, cw, ch);
      }
      const final = cw === w ? (current as HTMLCanvasElement) : draw(current, w, h);
      const blob = await encode(final);
      if (blob.size < file.size) out.push({ w, h: final.height, blob });
    }
    return out;
  } finally {
    bitmap.close();
  }
}
