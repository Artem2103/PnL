import { describe, expect, it } from 'vitest';
import { handleImage } from '../../api/img';

const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const BASE = 'https://ref.supabase.co';

function upstream(response: () => Response) {
  const urls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return response();
  }) as typeof fetch;
  return { impl, urls };
}

const ask = (query: string) => new Request(`https://www.astracards.app/api/img${query}`);

describe('img proxy', () => {
  it('passes a board picture through with a year-long CDN cache', async () => {
    const up = upstream(() => new Response(WEBP, { headers: { 'Content-Type': 'image/webp' } }));
    const res = await handleImage(ask('?b=boards&p=' + encodeURIComponent('abc-123/15m-lz9x-w378.webp')), up.impl, BASE);
    expect(up.urls).toEqual([`${BASE}/storage/v1/object/public/boards/abc-123/15m-lz9x-w378.webp`]);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toContain('s-maxage=31536000');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(WEBP);
  });

  it('only reads the public picture buckets, by plain path', async () => {
    const bad = ['', '?b=media&p=a/b.webp', '?b=boards&p=', '?b=boards&p=../x', '?b=boards&p=a/../../b', '?b=boards&p=%2Fabs',
      '?b=boards&p=a//b', '?b=boards&p=https://evil.com/x.png', '?b=community&p=.hidden'];
    for (const q of bad) {
      const up = upstream(() => new Response(WEBP));
      expect((await handleImage(ask(q), up.impl, BASE)).status, q).toBe(400);
      expect(up.urls, q).toEqual([]);
    }
  });

  it('refuses anything that is not a picture, and passes on a missing file', async () => {
    const html = upstream(() => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }));
    expect((await handleImage(ask('?b=community&p=u/x.webp'), html.impl, BASE)).status).toBe(404);
    const gone = upstream(() => new Response('{}', { status: 400 }));
    expect((await handleImage(ask('?b=community&p=u/x.webp'), gone.impl, BASE)).status).toBe(404);
  });

  it('redirects to Supabase when the picture is too big for a function', async () => {
    const big = upstream(() => new Response(new Uint8Array(5 * 1024 * 1024), { headers: { 'Content-Type': 'image/png' } }));
    const res = await handleImage(ask('?b=boards&p=a/b.png'), big.impl, BASE);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BASE}/storage/v1/object/public/boards/a/b.png`);
  });
});
