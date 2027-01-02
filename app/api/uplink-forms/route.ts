/**
 * app/api/uplink-forms/route.ts — written by the Uplink installer.
 *
 * Where <UplinkForm /> (lib/uplink-form.tsx) sends a message, and tells Uplink
 * a form was seen or started. It adds the site's Uplink key on the server, so
 * the key never reaches a browser, and passes on the visitor's IP address and
 * browser for Uplink's spam limits only (Uplink keeps neither).
 *
 * Only this site's own pages can send through it: a browser always names the
 * page's origin on a POST, and any other origin is refused.
 *
 * The form also works before its script has loaded, or with none: the browser
 * then POSTs it here as a plain form (method="post"), so the answers never go
 * into the page address or the host's logs. That gets a small page back, or
 * the redirect to where the form sends people on.
 */

export const dynamic = 'force-dynamic';

const MAX_BODY = 64 * 1024;
const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NO_STORE = { 'Cache-Control': 'no-store' };

function sameSite(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  // A page with Referrer-Policy: no-referrer makes the browser send "Origin: null"; Sec-Fetch-Site still tells.
  if (origin === 'null') return request.headers.get('sec-fetch-site') === 'same-origin';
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

/** The page the form was on, from the Referer, only when it is this site's own. */
function refererUrl(request: Request): URL | null {
  const referer = request.headers.get('referer');
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return url.host === new URL(request.url).host || url.host === (request.headers.get('host') || '') ? url : null;
  } catch {
    return null;
  }
}

/**
 * A path on this site, read the way a browser reads a link (it drops tabs and line breaks and turns \ into /), so
 * nothing like "\t/elsewhere.test" can become a link off the site. One leading slash only.
 */
function sitePath(path: string): string {
  try {
    const url = new URL(path, 'https://site.invalid');
    if (url.host !== 'site.invalid') return '/';
    return ('/' + url.pathname.replace(/^\/+/, '')).slice(0, 512);
  } catch {
    return '/';
  }
}

/** The page the form was on: path only, never the query, which can hold answers. */
function fromPage(request: Request): string {
  const url = refererUrl(request);
  return url ? sitePath(url.pathname) : '/';
}

/** The form's own inputs that are not answers: which form it is, the hidden trap, and where hidden answers come from. */
const CONTROLS = new Set(['uplink_form', 'uplink_website']);
const FROM_URL = 'uplink_param_';

/** A form sent without its script (method="post"), as the same body the script sends. */
async function plainBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return {};
  const data = await request.formData().catch(() => null);
  if (!data) return {};
  const values: Record<string, string> = {};
  data.forEach((value, name) => {
    if (typeof value === 'string' && !CONTROLS.has(name) && !name.startsWith(FROM_URL) && !(name in values)) values[name] = value;
  });
  // A hidden answer the script would read from the page's link (?source=family): only the parameter the form names,
  // from this site's own page, so a rule that depends on it sends the visitor on the same way.
  const page = refererUrl(request);
  data.forEach((param, name) => {
    if (!page || typeof param !== 'string' || !name.startsWith(FROM_URL)) return;
    const fromLink = page.searchParams.get(param);
    if (fromLink) values[name.slice(FROM_URL.length)] = fromLink.slice(0, 200);
  });
  const field = (name: string) => (typeof data.get(name) === 'string' ? String(data.get(name)) : '');
  return { action: 'submit', form: field('uplink_form'), path: fromPage(request), values, hp: field('uplink_website') };
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/**
 * The small page a plain form gets back: what happened, and the way back. A refusal has no link, which would open an
 * empty form: the browser's own Back button keeps what the visitor typed.
 */
function plainPage(status: number, heading: string, lines: string[], back: string | null): Response {
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>' + escapeHtml(heading) + '</title></head>' +
    '<body style="font-family:system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1.25rem;line-height:1.5">' +
    '<h1 style="font-size:1.5rem">' + escapeHtml(heading) + '</h1>' +
    lines.map((line) => '<p>' + escapeHtml(line) + '</p>').join('') +
    (back ? '<p><a href="' + escapeHtml(back) + '">Back to the page</a></p>' : '') +
    '</body></html>';
  return new Response(html, { status, headers: { ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8' } });
}

/** The script gets JSON; a plain form gets a page, or a 303 to where Uplink sends people on. */
function answerPlain(response: Response, back: string): Promise<Response> {
  return response
    .json()
    .catch(() => ({}))
    .then((body: { ok?: unknown; error?: unknown; fields?: unknown; redirect_url?: unknown }) => {
      // Sent only when Uplink says so. A page that answers 200 in its place took the message to nobody.
      if (response.ok && body.ok === true) {
        const next = typeof body.redirect_url === 'string' && body.redirect_url.startsWith('https://') ? body.redirect_url : null;
        // A 303 either way, so reloading the thank-you page never sends the message again.
        const thanks = '/api/uplink-forms?sent=1&back=' + encodeURIComponent(back);
        return new Response(null, { status: 303, headers: { ...NO_STORE, Location: next ?? thanks } });
      }
      const fields = typeof body.fields === 'object' && body.fields !== null ? Object.values(body.fields).filter((v) => typeof v === 'string') : [];
      const error = typeof body.error === 'string' ? body.error : 'Your message could not be sent. Please try again.';
      return plainPage(response.status < 400 ? 502 : response.status, 'Your message was not sent', [error, ...(fields as string[]), GO_BACK], null);
    });
}

const GO_BACK = "Press your browser's Back button. What you typed is still there.";

/** Where a plain form lands once sent (POST, then a 303 here): a thank-you page that is safe to reload. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.get('sent') !== '1') return new Response('Not found', { status: 404, headers: NO_STORE });
  return plainPage(200, 'Thank you', ['Your message has been sent.'], sitePath(params.get('back') || '/'));
}

export async function POST(request: Request) {
  if (!sameSite(request)) return Response.json({ error: 'Not allowed' }, { status: 403, headers: NO_STORE });
  const contentType = request.headers.get('content-type') || '';
  // A plain form sends no files, so only its default encoding is taken (Sammy).
  const plain = /^application\/x-www-form-urlencoded/i.test(contentType);
  let body: Record<string, unknown> = {};
  if (plain) {
    body = await plainBody(request);
  } else {
    const raw = await request.text().catch(() => '');
    try {
      body = raw && raw.length <= MAX_BODY ? JSON.parse(raw) : {};
    } catch {
      body = {};
    }
  }
  const back = plain ? fromPage(request) : '/';
  const action = body.action;
  const form = typeof body.form === 'string' && KEY.test(body.form) ? body.form : null;
  if (!form || (action !== 'submit' && action !== 'view' && action !== 'start')) {
    if (plain) return plainPage(400, 'Your message was not sent', ['The form could not be read.', GO_BACK], null);
    return Response.json({ error: 'The form could not be read.' }, { status: 400, headers: NO_STORE });
  }

  const apiKey = process.env.UPLINK_API_KEY;
  const host = (process.env.UPLINK_HOST || 'https://www.uplinkcms.com').replace(/\/+$/, '');
  if (!apiKey) {
    console.error('UPLINK_API_KEY is not set: <UplinkForm /> cannot send messages.');
    if (plain) return plainPage(503, 'Your message was not sent', ['This form cannot send messages right now.', GO_BACK], null);
    return Response.json({ error: 'This form cannot send messages right now.' }, { status: 503, headers: NO_STORE });
  }
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + apiKey,
    'Content-Type': 'application/json',
    'Uplink-Visitor-IP': visitorIp(request),
    'Uplink-Visitor-UA': (request.headers.get('user-agent') || '').slice(0, 512),
  };
  const bypass = process.env.UPLINK_PROTECTION_BYPASS;
  if (bypass) headers['x-vercel-protection-bypass'] = bypass;
  const path = typeof body.path === 'string' ? body.path.slice(0, 512) : '/';

  if (action !== 'submit') {
    await fetch(host + '/api/v1/forms/events', {
      method: 'POST',
      headers,
      body: JSON.stringify({ form, path, event: action }),
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
    return new Response(null, { status: 204, headers: NO_STORE });
  }

  try {
    const response = await fetch(host + '/api/v1/forms/submit', {
      method: 'POST',
      headers,
      body: JSON.stringify({ form, path, values: body.values, hp: body.hp, elapsed_ms: body.elapsed_ms }),
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
      console.error('Uplink refused the form (' + response.status + '): check UPLINK_API_KEY and UPLINK_HOST.');
    }
    if (plain) return answerPlain(response, back);
    const answer = (await response.json().catch(() => ({}))) as {
      ok?: unknown;
      error?: unknown;
      fields?: unknown;
      redirect_url?: unknown;
    };
    // Sent only when Uplink says so. A page that answers 200 in its place took the message to nobody.
    if (response.ok && answer.ok === true) {
      // Where the form sends the visitor on to (a payment link), as Uplink worked it out: https only.
      const next = typeof answer.redirect_url === 'string' && answer.redirect_url.startsWith('https://') ? answer.redirect_url : null;
      return Response.json(next ? { ok: true, redirect_url: next } : { ok: true }, { headers: NO_STORE });
    }
    return Response.json(
      {
        error: typeof answer.error === 'string' ? answer.error : 'Your message could not be sent. Please try again.',
        fields: typeof answer.fields === 'object' && answer.fields !== null ? answer.fields : undefined,
      },
      { status: response.status >= 400 && response.status < 600 ? response.status : 502, headers: NO_STORE },
    );
  } catch {
    if (plain) return plainPage(502, 'Your message was not sent', ['Your message could not be sent. Please try again in a minute.', GO_BACK], null);
    return Response.json({ error: 'Your message could not be sent. Please try again in a minute.' }, { status: 502, headers: NO_STORE });
  }
}
