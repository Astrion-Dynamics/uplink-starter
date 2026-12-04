import { getUplinkJson, UplinkError } from '../../../lib/uplink';

/**
 * GET /api/uplink-status — written by the Uplink installer.
 *
 * Tells Uplink's uptime checker whether this site can get its content from
 * Uplink right now, with this site's own UPLINK_API_KEY and UPLINK_HOST. A site
 * can answer every page while Uplink is not working on it (the key was removed
 * from the hosting settings, revoked, or mistyped), and only the site's own
 * server can tell. When this says it is failing, Uplink emails the people who
 * look after the site within a minute or two.
 *
 *   200 { "uplink": "ok", "sites": ["acme.com"] }
 *   503 { "uplink": "failing", "reason": "missing_key" | "invalid_key" |
 *                                        "wrong_host" | "unreachable" | "uplink_error" }
 *
 * It reads Uplink live (never the cache or the backup) and never shows the key
 * or any content. Answers are reused for 15 seconds, so calling it in a loop
 * does not hammer Uplink. Keep this file: once Uplink has seen it, a site
 * redeployed without it is reported as broken.
 */

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store', 'CDN-Cache-Control': 'no-store' };
const REUSE_MS = 15_000;

type Reason = 'missing_key' | 'invalid_key' | 'wrong_host' | 'unreachable' | 'uplink_error';
type Answer = { status: number; body: { uplink: 'ok'; sites: string[] } | { uplink: 'failing'; reason: Reason } };

let last: { at: number; answer: Answer } | null = null;

function reasonFor(error: unknown): Reason {
  if (!(error instanceof UplinkError)) return 'uplink_error';
  if (error.kind === 'network') return 'unreachable';
  if (error.kind !== 'config') return 'uplink_error';
  if (error.status === 401 || error.status === 403) return 'invalid_key';
  if (error.status === 0 && /Missing UPLINK_API_KEY/.test(error.message)) return 'missing_key';
  return 'wrong_host';
}

async function check(): Promise<Answer> {
  try {
    const body = await getUplinkJson<{ data?: { sites?: unknown } }>('/api/v1/heartbeat', {
      cache: 'no-store',
      next: { revalidate: 0 },
    });
    const listed: unknown = body.data?.sites;
    const sites = Array.isArray(listed) ? listed.filter((site): site is string => typeof site === 'string') : [];
    return { status: 200, body: { uplink: 'ok', sites } };
  } catch (error) {
    return { status: 503, body: { uplink: 'failing', reason: reasonFor(error) } };
  }
}

export async function GET() {
  const now = Date.now();
  if (!last || now - last.at > REUSE_MS) last = { at: now, answer: await check() };
  return Response.json(last.answer.body, { status: last.answer.status, headers: NO_STORE });
}
