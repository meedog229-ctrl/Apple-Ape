import type { Bitmap } from './backends/types';

/**
 * Template matching with per-channel tolerance.
 *
 * Pixels in the template with alpha < 128 are wildcards (lets users mask out backgrounds).
 * Strategy: a handful of "probe" pixels spread across the template reject most candidate
 * positions in O(1); survivors get a full comparison that tolerates up to `maxMismatch`
 * fraction of differing pixels (anti-aliasing, subtle animation).
 */
export function findTemplate(
  hay: Bitmap,
  tpl: Bitmap,
  tolerance: number,
  maxMismatch = 0.02,
): { x: number; y: number } | null {
  const { width: W, height: H, data: hd } = hay;
  const { width: w, height: h, data: td } = tpl;
  if (w > W || h > H || w === 0 || h === 0) return null;

  const opaque: number[] = [];
  for (let i = 0; i < w * h; i++) if (td[i * 4 + 3] >= 128) opaque.push(i);
  if (opaque.length === 0) return null;

  const probeCount = Math.min(12, opaque.length);
  const probes: number[] = [];
  for (let i = 0; i < probeCount; i++) probes.push(opaque[Math.floor((i * (opaque.length - 1)) / Math.max(1, probeCount - 1))]);

  const allowed = Math.floor(opaque.length * maxMismatch);
  const tol = tolerance;
  const probeBudget = allowed > 0 ? 1 : 0;

  const close = (hi: number, ti: number) =>
    Math.abs(hd[hi] - td[ti]) <= tol && Math.abs(hd[hi + 1] - td[ti + 1]) <= tol && Math.abs(hd[hi + 2] - td[ti + 2]) <= tol;

  for (let y = 0; y <= H - h; y++) {
    for (let x = 0; x <= W - w; x++) {
      let probeMiss = 0;
      for (const p of probes) {
        const px = p % w, py = (p / w) | 0;
        if (!close(((y + py) * W + x + px) * 4, p * 4) && ++probeMiss > probeBudget) break;
      }
      if (probeMiss > probeBudget) continue;
      let misses = 0;
      for (const p of opaque) {
        const px = p % w, py = (p / w) | 0;
        if (!close(((y + py) * W + x + px) * 4, p * 4)) {
          if (++misses > allowed) break;
        }
      }
      if (misses <= allowed) return { x, y };
    }
  }
  return null;
}

/** Convert an RGBA buffer (e.g. decoded PNG) to BGRA. */
export function rgbaToBgra(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = data[i + 2]; out[i + 1] = data[i + 1]; out[i + 2] = data[i]; out[i + 3] = data[i + 3];
  }
  return out;
}
