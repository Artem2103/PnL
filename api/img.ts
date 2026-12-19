/**
 * GET /api/img?b=<bucket>&p=<path> — a picture from one of our public Supabase
 * Storage buckets, answered from Vercel so Vercel's CDN keeps it.
 *
 * Why: every download straight from Supabase Storage counts towards its Cached
 * Egress (5 GB/month on the free plan), once per member per browser.
 *
 * Two caches sit in front of Supabase. Vercel's CDN answers most requests, but
 * it keeps a separate copy per region and drops files nobody asked for lately:
 * on its own it still sent this function back to Supabase for the same files
 * 4-5 times a day (169 MB on 2026-12-19). So a CDN miss looks in Vercel's
 * Runtime Cache next, which all regions' misses share (the function runs in one
 * region) and which survives deploys. Supabase is asked only when both miss.
 * `X-Picture-From` on the answer says which one it was: `cache` or `storage`.
 *
 * Stored file names never change (each upload gets a new timestamped path), so
 * the answer can be cached for a year.
 *
 * Only the two public picture buckets, only plain paths, only images: it can't
 * be turned into a general proxy, and it reads nothing the public URL wouldn't.
 *
 * Imports no file of ours on purpose (see `checkout.ts`).
 */

import { getCache } from '@vercel/functions';

const BUCKETS = new Set(['boards', 'community']);
/** Folder/file names as the app writes them: ids, timestamps, `-w378.webp`. No `..`, no `//`. */
const PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** Vercel functions can answer at most 4.5 MB; anything bigger is sent to Supabase directly. */
const MAX_BYTES = 4 * 1024 * 1024;
const YEAR = 31536000;
/** The Runtime Cache refuses items over 2 MB, and base64 makes a picture a third bigger. */
const MAX_CACHED_BYTES = 1.4 * 1024 * 1024;
/** A slow cache must not hold a picture up: past this, go to Supabase. */
const CACHE_WAIT_MS = 1500;

/** The part of Vercel's Runtime Cache used here. */
export interface PictureCache {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ttl?: number }): Promise<void>;
}

interface Picture {
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Any trouble with the cache counts as "not there": it may never break a picture. */
async function withinTime<T>(work: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CACHE_WAIT_MS);
    });
    return await Promise.race([work(), late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readCached(cache: PictureCache, key: string): Promise<Picture | null> {
  const value = (await withinTime(() => cache.get(key))) as { type?: unknown; data?: unknown } | null | undefined;
  if (!value || typeof value.type !== 'string' || typeof value.data !== 'string') return null;
  if (!IMAGE_TYPES.has(value.type) || !value.data) return null;
  return { type: value.type, bytes: new Uint8Array(Buffer.from(value.data, 'base64')) };
}

function answer({ type, bytes }: Picture, from: 'cache' | 'storage'): Response {
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': type,
      // Browser and Vercel's CDN both keep it for a year; the path never changes.
      'Cache-Control': `public, max-age=${YEAR}, s-maxage=${YEAR}, immutable`,
      'X-Content-Type-Options': 'nosniff',
      'X-Picture-From': from,
    },
  });
}

function fail(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function GET(request: Request): Promise<Response> {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const base = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '').trim();
  return handleImage(request, fetch, base, getCache({ namespace: 'pictures' }));
}

export async function handleImage(
  request: Request,
  fetchImpl: typeof fetch,
  supabaseUrl: string,
  cache?: PictureCache,
): Promise<Response> {
  if (!supabaseUrl) return fail(500, 'Supabase is not configured.');
  const query = new URL(request.url).searchParams;
  const bucket = query.get('b') ?? '';
  const path = query.get('p') ?? '';
  if (!BUCKETS.has(bucket) || path.length > 300 || !PATH.test(path) || path.includes('..')) {
    return fail(400, 'Not a stored picture.');
  }

  const key = `${bucket}/${path}`;
  const cached = cache ? await readCached(cache, key) : null;
  if (cached) return answer(cached, 'cache');

  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const direct = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/${bucket}/${encoded}`;

  let upstream: Response;
  try {
    upstream = await fetchImpl(direct);
  } catch {
    return fail(502, 'Storage did not answer.');
  }
  if (upstream.status === 400 || upstream.status === 404) return fail(404, 'No such picture.');
  if (!upstream.ok) return fail(502, `Storage answered ${upstream.status}.`);

  const type = (upstream.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!IMAGE_TYPES.has(type)) return fail(404, 'No such picture.');

  const bytes = new Uint8Array(await upstream.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) {
    // Too big to answer from a function: let the browser fetch it from Supabase.
    return new Response(null, {
      status: 302,
      headers: { Location: direct, 'Cache-Control': `public, max-age=${YEAR}, s-maxage=${YEAR}` },
    });
  }

  if (cache && bytes.byteLength > 0 && bytes.byteLength <= MAX_CACHED_BYTES) {
    const data = Buffer.from(bytes).toString('base64');
    await withinTime(() => cache.set(key, { type, data }, { ttl: YEAR }));
  }
  return answer({ type, bytes }, 'storage');
}
