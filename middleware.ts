/**
 * Astra is on a break: every address, the API included, answers a bare 402.
 * There is no body on purpose, so the browser shows its own error screen.
 * To bring the site back, delete this file and push.
 */
export default function middleware(): Response {
  return new Response(null, { status: 402, headers: { 'cache-control': 'no-store' } });
}
