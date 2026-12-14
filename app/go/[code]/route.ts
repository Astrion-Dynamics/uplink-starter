import { getUplinkJson, UplinkError } from '../../../lib/uplink';

/**
 * GET /go/<code> — written by the Uplink installer.
 *
 * This site's own short links: the campaign links made in Uplink → Traffic →
 * Campaign links, printed in QR codes and shared in posts. Asks Uplink where
 * the link goes (always a page of this site), sends the visitor there, and
 * Uplink counts the click. Nothing about the visitor is kept. The same link
 * also works at uplinkcms.com/go/<code>, so a code printed either way keeps
 * working.
 *
 * /go/uplink-check answers { "uplink_go": 1 }, so Uplink can see this route is
 * here and offer this site's own address for its short links. Keep this file:
 * a site redeployed without it breaks links printed with its own address.
 */

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store', 'CDN-Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const CODE = /^[a-hjkmnp-z2-9]{8}$/;
const PREVIEW_BOT = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|whatsapp|telegram|discord|slack|linkedin|skype|curl|wget|python|headless/i;

function notSetUp() {
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
      '<meta name="color-scheme" content="light dark"><title>This link is not set up</title>' +
      '<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5">' +
      '<h1 style="font-size:1.25rem">This link is not set up</h1><p><a href="/">Go to the home page</a></p></body></html>',
    { status: 404, headers: { ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (code === 'uplink-check') return Response.json({ uplink_go: 1 }, { headers: NO_STORE });
  if (!CODE.test(code)) return notSetUp();
  const preview = PREVIEW_BOT.test(request.headers.get('user-agent') ?? '');
  try {
    const body = await getUplinkJson<{ data?: { address?: unknown } }>(
      `/api/v1/campaign-links/${code}${preview ? '?count=0' : ''}`,
      { cache: 'no-store', next: { revalidate: 0 } },
    );
    const address = typeof body.data?.address === 'string' ? body.data.address : null;
    if (!address) return notSetUp();
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: address, 'Referrer-Policy': 'no-referrer' } });
  } catch (error) {
    if (error instanceof UplinkError && error.kind === 'not_found') return notSetUp();
    // Uplink could not be reached: the home page is better than an error.
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: '/' } });
  }
}
