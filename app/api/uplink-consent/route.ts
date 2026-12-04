/**
 * app/api/uplink-consent/route.ts — written by the Uplink installer.
 *
 * Where the Uplink cookie banner (lib/uplink-consent.tsx) sends each choice a
 * visitor makes, so Uplink can keep a consent record: the banner's random
 * consent id, what was accepted and rejected, how and when. It adds the site's
 * Uplink key on the server, so the key never reaches a browser, and passes on
 * the visitor's IP address and browser for Uplink's rate limit only (Uplink
 * keeps neither, nor any cookie value).
 *
 * Only this site's own pages can send through it: any other origin is refused.
 * It always answers at once; the banner never waits on it.
 */

export const dynamic = 'force-dynamic';

const MAX_BODY = 4096;
const NO_STORE = { 'Cache-Control': 'no-store' };

function sameSite(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || new URL(request.url).host;
  try {
    return new URL(origin).host === host.split(',')[0].trim();
  } catch {
    return false;
  }
}

function visitorIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return (forwarded || request.headers.get('x-real-ip') || '').slice(0, 64);
}

export async function POST(request: Request) {
  if (!sameSite(request)) return new Response(null, { status: 403, headers: NO_STORE });
  const raw = await request.text().catch(() => '');
  const apiKey = process.env.UPLINK_API_KEY;
  if (!raw || raw.length > MAX_BODY || !apiKey) return new Response(null, { status: 204, headers: NO_STORE });
  const host = (process.env.UPLINK_HOST || 'https://www.uplinkcms.com').replace(/\/+$/, '');
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + apiKey,
    'Content-Type': 'application/json',
    'Uplink-Visitor-IP': visitorIp(request),
    'Uplink-Visitor-UA': (request.headers.get('user-agent') || '').slice(0, 512),
  };
  const bypass = process.env.UPLINK_PROTECTION_BYPASS;
  if (bypass) headers['x-vercel-protection-bypass'] = bypass;
  await fetch(host + '/api/v1/consent', {
    method: 'POST',
    headers,
    body: raw,
    redirect: 'manual',
    signal: AbortSignal.timeout(3000),
  }).catch(() => undefined);
  return new Response(null, { status: 204, headers: NO_STORE });
}
