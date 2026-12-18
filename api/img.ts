/**
 * GET /api/img?b=<bucket>&p=<path> — a picture from one of our public Supabase
 * Storage buckets, answered from Vercel so Vercel's CDN keeps it.
 *
 * Why: every download straight from Supabase Storage counts towards its Cached
 * Egress (5 GB/month on the free plan), once per member per browser. Through
 * this function the CDN asks Supabase about once per file per CDN region (and
 * again after a deploy), and every member after that is served by Vercel.
 *
 * Stored file names never change (each upload gets a new timestamped path), so
 * the answer can be cached for a year.
 *
 * Only the two public picture buckets, only plain paths, only images: it can't
 * be turned into a general proxy, and it reads nothing the public URL wouldn't.
 *
 * Self-contained on purpose (see `checkout.ts`).
 */

const BUCKETS = new Set(['boards', 'community']);
/** Folder/file names as the app writes them: ids, timestamps, `-w378.webp`. No `..`, no `//`. */
const PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** Vercel functions can answer at most 4.5 MB; anything bigger is sent to Supabase directly. */
const MAX_BYTES = 4 * 1024 * 1024;
const YEAR = 31536000;

function fail(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function GET(request: Request): Promise<Response> {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const base = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '').trim();
  return handleImage(request, fetch, base);
}

export async function handleImage(request: Request, fetchImpl: typeof fetch, supabaseUrl: string): Promise<Response> {
  if (!supabaseUrl) return fail(500, 'Supabase is not configured.');
  const query = new URL(request.url).searchParams;
  const bucket = query.get('b') ?? '';
  const path = query.get('p') ?? '';
  if (!BUCKETS.has(bucket) || path.length > 300 || !PATH.test(path) || path.includes('..')) {
    return fail(400, 'Not a stored picture.');
  }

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

  const bytes = await upstream.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) {
    // Too big to answer from a function: let the browser fetch it from Supabase.
    return new Response(null, {
      status: 302,
      headers: { Location: direct, 'Cache-Control': `public, max-age=${YEAR}, s-maxage=${YEAR}` },
    });
  }

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': type,
      // Browser and Vercel's CDN both keep it for a year; the path never changes.
      'Cache-Control': `public, max-age=${YEAR}, s-maxage=${YEAR}, immutable`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
