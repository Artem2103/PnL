/**
 * Addresses for pictures in our public Supabase buckets (`boards`, `community`).
 *
 * On the live site they go through `/api/img` (see `api/img.ts`) so Vercel's CDN
 * serves them, not Supabase: each Supabase download counts towards its Cached
 * Egress, and through the CDN a file is fetched from Supabase about once per
 * region, not once per member. In `npm run dev` there is no `/api`, so the
 * direct Supabase address is used. If the function ever fails, `<img onError>`
 * falls back to the direct address (`directImageUrl`).
 */

import { requireSupabase } from './supabase';

export type PictureBucket = 'boards' | 'community';

const PROXY = '/api/img';
const useProxy = import.meta.env.PROD && import.meta.env.VITE_IMAGE_PROXY !== 'off';

export function directPublicUrl(bucket: PictureBucket, path: string): string {
  return requireSupabase().storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

export function proxiedUrl(bucket: PictureBucket, path: string): string {
  return `${PROXY}?b=${bucket}&p=${encodeURIComponent(path)}`;
}

export function storageUrl(bucket: PictureBucket, path: string): string {
  return useProxy ? proxiedUrl(bucket, path) : directPublicUrl(bucket, path);
}

/** The direct Supabase address behind a `/api/img` address, or null for any other address. */
export function directImageUrl(src: string): string | null {
  let url: URL;
  try {
    url = new URL(src, 'https://x.invalid');
  } catch {
    return null;
  }
  if (url.pathname !== PROXY) return null;
  const bucket = url.searchParams.get('b');
  const path = url.searchParams.get('p');
  if ((bucket !== 'boards' && bucket !== 'community') || !path) return null;
  return directPublicUrl(bucket, path);
}

/** `<img onError>`: a proxied picture that failed loads straight from Supabase instead. Once. */
export function fallBackToDirect(event: { currentTarget: HTMLImageElement }): void {
  const img = event.currentTarget;
  const direct = directImageUrl(img.getAttribute('src') ?? '');
  if (direct) img.src = direct;
}
