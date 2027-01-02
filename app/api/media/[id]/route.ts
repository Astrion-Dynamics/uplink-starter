/**
 * Uplink images and videos, served from this site's own origin.
 * Written by the Uplink installer; <UplinkImage> (lib/uplink-image.tsx) points
 * every image here.
 *
 * - The API key stays on the server: the browser only ever sees this URL.
 * - This site's CDN keeps every size it sends. Uplink's own CDN never stores
 *   an image, so without this every new visitor waits on Uplink for every
 *   image; with it, only the first visitor to ask for a size does.
 * - w, h and q are forwarded, so each srcset entry is a real, smaller file
 *   (and w=1280 on a video is its phone copy); poster=1 is a video's poster still,
 *   and pt the moment an editor chose for it.
 * - Range is forwarded, so a phone can start a video before it has all of it.
 * - Only versioned URLs (?v=) are served: their bytes never change, which is
 *   what makes keeping them at the edge safe.
 * - A private image is refused. Uplink marks it Cache-Control: private, and
 *   this route answers anyone, without a key — which a private image must never
 *   reach. Serve those from a route of your own that checks who is signed in.
 * - With repository backups: while Uplink is away, the backup's copy of the
 *   very same version is sent instead (never a private image, and never a
 *   video's still, which the backup does not hold).
 */

import { isUplinkGone, loadUplinkBackup } from '../../../../lib/uplink-backup';

const FORWARDED_PARAMS = ['v', 'w', 'h', 'q', 'original', 'poster', 'pt'];
const FORWARDED_REQUEST_HEADERS = ['accept', 'range', 'if-none-match'];
const PASSED_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'cache-control',
  'etag',
  'vary',
  'content-disposition',
];
const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * Uplink is away: an error, switched Offline, or somebody else at its address.
 * Its own 404 is not: that picture was replaced or unpublished.
 */
async function isUplinkAway(upstream: URL, res: Response): Promise<boolean> {
  if (res.status >= 500) return true;
  const isPage = (res.headers.get('content-type') ?? '').startsWith('text/');
  if (res.status === 304 || (res.ok && !isPage)) return false;
  if (isUplinkGone(upstream, res)) return true;
  if (res.status !== 423) return false;
  const body = (await res.clone().json().catch(() => null)) as { code?: string } | null;
  return body?.code === 'UPLINK_CLIENT_OFFLINE_BY_USER';
}

/** The backup's copy of this very version, on this site's own CDN. Null when it holds none. */
async function fromBackup(request: Request, id: string, asked: URLSearchParams): Promise<Response | null> {
  if (asked.get('poster')) return null;
  const version = asked.get('v');
  const snapshot = await loadUplinkBackup().catch(() => null);
  const asset = snapshot?.media.find((item) => item.id === id && String(item.version) === version && !item.is_private);
  if (!asset?.url?.startsWith('/uplink-backup/media/')) return null;
  return new Response(null, { status: 307, headers: { Location: new URL(asset.url, request.url).toString(), ...NO_STORE } });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const incoming = new URL(request.url).searchParams;
  if (!MEDIA_ID.test(id) || !/^[0-9]+$/.test(incoming.get('v') ?? '')) {
    return new Response('Not found', { status: 404, headers: NO_STORE });
  }

  const host = process.env.UPLINK_HOST || 'https://www.uplinkcms.com';
  const apiKey = process.env.UPLINK_API_KEY;
  if (!apiKey) {
    return new Response('UPLINK_API_KEY must be set', { status: 500, headers: NO_STORE });
  }

  const upstream = new URL('/api/v1/media/' + id + '/image', host);
  for (const name of FORWARDED_PARAMS) {
    const value = incoming.get(name);
    if (value !== null) upstream.searchParams.set(name, value);
  }

  const headers = new Headers({ Authorization: 'Bearer ' + apiKey });
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Only for a protected preview UPLINK_HOST; unset in production.
  const bypass = process.env.UPLINK_PROTECTION_BYPASS;
  if (bypass) headers.set('x-vercel-protection-bypass', bypass);

  // An Uplink that never answers must not hold the picture: after 10 s it counts as away. The wait ends when it
  // starts to answer, because the signal reaches the body too: a film on a slow phone takes longer than that.
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), 10_000);
  let res: Response;
  try {
    // no-store: this route's own answer is what gets cached, at the CDN. A
    // redirect would drop the key on the way (see lib/uplink.ts), so none is followed.
    res = await fetch(upstream, { headers, redirect: 'manual', cache: 'no-store', signal: wait.signal });
  } catch {
    return (await fromBackup(request, id, incoming)) ?? new Response('Uplink could not be reached', { status: 502, headers: NO_STORE });
  } finally {
    clearTimeout(timer);
  }

  if (await isUplinkAway(upstream, res)) {
    void res.body?.cancel()?.catch(() => undefined);
    return (await fromBackup(request, id, incoming)) ?? new Response(null, { status: 502, headers: NO_STORE });
  }

  const cacheControl = res.headers.get('cache-control') ?? '';
  if (/\bprivate\b/.test(cacheControl)) {
    void res.body?.cancel()?.catch(() => undefined); // never awaited: it can wait forever in a Next.js route
    return new Response('Not found', { status: 404, headers: NO_STORE });
  }

  if (res.status !== 200 && res.status !== 206 && res.status !== 304) {
    void res.body?.cancel()?.catch(() => undefined); // never awaited: it can wait forever in a Next.js route
    // 404: replaced or unpublished. 423: switched Offline in Uplink. Never cached.
    return new Response(null, { status: res.status >= 500 || res.status < 400 ? 502 : res.status, headers: NO_STORE });
  }

  const out = new Headers();
  for (const name of PASSED_RESPONSE_HEADERS) {
    const value = res.headers.get(name);
    if (value) out.set(name, value);
  }
  // Uplink tells its own CDN not to store images; that header is deliberately
  // not passed on. This site's CDN may keep a complete, public, versioned file
  // as long as a browser may (Vary: Accept keeps AVIF, WebP and JPEG apart).
  // A copy Uplink sends only for now (not immutable) is never kept.
  if (res.status === 200 && /\bpublic\b/.test(cacheControl) && /\bimmutable\b/.test(cacheControl)) {
    out.set('CDN-Cache-Control', cacheControl);
  }
  // The image's clean file name, from its title in Uplink. Any name in this
  // site's URL (an old one from before a rename, or none) serves the same
  // file; this tells search engines which address is current.
  const fileName = res.headers.get('x-uplink-file-name');
  if (fileName && /^[^/\\?#]+$/.test(fileName)) {
    const here = new URL(request.url);
    const canonical = new URL('/api/media/' + id + '/' + fileName + here.search, here.origin);
    out.set('Link', '<' + canonical.toString() + '>; rel="canonical"');
  }

  return new Response(res.status === 304 ? null : res.body, { status: res.status, headers: out });
}
