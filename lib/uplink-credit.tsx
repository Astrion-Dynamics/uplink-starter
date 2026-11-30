import 'server-only';
import { getUplinkJson } from './uplink';

/**
 * lib/uplink-credit.tsx — written by the Uplink installer.
 *
 * <UplinkPoweredBy /> is the "Powered by Uplink" credit: the words "Powered
 * by" and the Uplink logo, linking to this site's own /uplink page. Put it in
 * the site footer, on every page:
 *
 *   <footer>
 *     …
 *     <UplinkPoweredBy />
 *   </footer>
 *
 * Uplink decides whether it shows (GET /api/v1/integrations → footer_credit),
 * so leave it in place: it renders nothing when the workspace has it switched
 * off, and a change reaches the site without a deploy.
 *
 * On Uplink's Free plan the terms require this credit, visible to visitors.
 * Uplink checks the live site for it every day; while it is missing, every
 * tool result Uplink's connector gives an agent says the site is in breach of
 * the terms. Removing it needs a paid plan, chosen in Uplink.
 *
 * It takes the footer's text colour (the logo draws in currentColor) and its
 * font size (the logo is 1em tall). Pass className to style the link; never
 * hide it (display: none, opacity: 0, a zero font size) or move it off screen.
 * A site with repository backups passes the backup reader, so the credit
 * stays while Uplink is away:
 *
 *   import { getUplinkJson } from '@/lib/uplink-backup';
 *   <UplinkPoweredBy load={getUplinkJson} />
 */

type Loader = <T>(pathname: string) => Promise<T>;

/** Shown only when Uplink sent a well-formed footer_credit. */
function shown(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false;
  const credit = (data as { footer_credit?: unknown }).footer_credit;
  return typeof credit === 'object' && credit !== null && (credit as { href?: unknown }).href === '/uplink';
}

/** @component UplinkPoweredBy */
export default async function UplinkPoweredBy({
  load = getUplinkJson,
  className,
}: {
  load?: Loader;
  className?: string;
}) {
  let data: unknown = null;
  try {
    data = (await load<{ data: unknown }>('/api/v1/integrations')).data;
  } catch {
    return null;
  }
  if (!shown(data)) return null;
  return (
    <a
      href="/uplink"
      data-uplink-credit="1"
      className={className}
      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4em', color: 'inherit' }}
    >
      <span>Powered by</span>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="-1 -46.5 134.5 59.64"
        fill="none"
        role="img"
        aria-label="Uplink"
        style={{ height: '1.1em', width: 'auto' }}
      >
        <title>Uplink</title>
        <g transform="translate(-2.91 0)">
          <path d="M5.875 -29.24V-12.97A 10.64 10.64 0 0 0 27.15 -12.97V-42.53" fill="none" stroke="currentColor" strokeWidth={5.93} strokeLinecap="round" />
          <path d="M41.29 12.14H35.36V-24.29H41.29V-21.2Q42.48 -22.85 44.21 -23.88Q45.95 -24.92 48.28 -24.92Q50.95 -24.92 53.26 -23.92Q55.57 -22.93 57.33 -21.16Q59.09 -19.4 60.07 -17.1Q61.05 -14.79 61.05 -12.14Q61.05 -9.5 60.07 -7.16Q59.09 -4.83 57.33 -3.07Q55.57 -1.31 53.26 -0.32Q50.95 0.68 48.28 0.68Q45.95 0.68 44.21 -0.35Q42.48 -1.38 41.29 -3.04ZM48.21 -19.21Q46.36 -19.21 44.9 -18.25Q43.45 -17.29 42.62 -15.69Q41.8 -14.09 41.8 -12.14Q41.8 -10.2 42.62 -8.58Q43.45 -6.97 44.9 -6.01Q46.36 -5.05 48.21 -5.05Q50.08 -5.05 51.63 -6Q53.19 -6.95 54.11 -8.56Q55.03 -10.18 55.03 -12.14Q55.03 -14.09 54.11 -15.69Q53.19 -17.29 51.64 -18.25Q50.1 -19.21 48.21 -19.21ZM64.84 0V-36.43H70.77V0ZM76.01 -24.29H81.94V0H76.01ZM79.03 -27.42Q77.71 -27.42 76.82 -28.28Q75.92 -29.14 75.92 -30.45Q75.92 -31.74 76.82 -32.62Q77.71 -33.49 79 -33.49Q80.29 -33.49 81.17 -32.62Q82.06 -31.74 82.06 -30.45Q82.06 -29.14 81.19 -28.28Q80.31 -27.42 79.03 -27.42ZM109.43 -15.35V0H103.51V-13.79Q103.51 -15.23 102.8 -16.41Q102.1 -17.58 100.92 -18.27Q99.74 -18.97 98.31 -18.97Q96.88 -18.97 95.7 -18.27Q94.52 -17.58 93.83 -16.41Q93.14 -15.23 93.14 -13.79V0H87.21L87.19 -24.29H93.11L93.14 -22.12Q94.37 -23.44 96.1 -24.2Q97.82 -24.97 99.81 -24.97Q102.46 -24.97 104.65 -23.67Q106.83 -22.37 108.13 -20.19Q109.43 -18.02 109.43 -15.35ZM135.39 0H128.57L123.03 -9.54L119.63 -5.49V0H113.71V-36.43H119.63V-14.69L127.67 -24.29H135.42L127.09 -14.35Z" fill="currentColor" />
        </g>
      </svg>
    </a>
  );
}
