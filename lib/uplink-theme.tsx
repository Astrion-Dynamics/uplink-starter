import 'server-only';
import { getUplinkJson } from './uplink';
import UplinkThemePreview from './uplink-theme-preview';

/**
 * lib/uplink-theme.tsx — written by the Uplink installer.
 *
 * Puts the theme set in Uplink → Your site → Theme on every page: the colours,
 * fonts, text sizes and spacing as --uplink-* CSS variables, the font files
 * (served from this site's own domain by app/api/uplink-fonts/[file]/route.ts)
 * and at most two font preloads. Render it once, in the root layout's <head>:
 *
 *   <html lang="en">
 *     <head><UplinkTheme /></head>
 *     <body>…</body>
 *   </html>
 *
 * Map your classes onto the variables with app/uplink-theme.css (Tailwind) or
 * use them directly: color: var(--uplink-color-text).
 *
 * A change in Uplink reaches the site without a deploy: the fetch is tagged
 * uplink:theme, which Uplink's webhook revalidates.
 *
 * <UplinkTheme base /> also sets element defaults (body, h1–h6, links) with
 * zero specificity, so a new site gets sensible headings with no classes and
 * your own classes always win. Off by default, so installing changes nothing.
 *
 * If Uplink can't be reached, nothing is rendered and the fallbacks in
 * app/uplink-theme.css apply. A site with repository backups passes the
 * backup reader, so its look survives while Uplink is away:
 *
 *   import { getUplinkJson } from '@/lib/uplink-backup';
 *   <UplinkTheme load={getUplinkJson} />
 *
 * It also renders <UplinkThemePreview /> (lib/uplink-theme-preview.tsx), which
 * shows a theme someone is trying out in Uplink — only in the browser that
 * opened the preview link — and nothing for anyone else.
 *
 * Entrance animations (Uplink → Your site → Theme → Motion): mark a section
 * with data-uplink-reveal (or data-uplink-reveal="fade" | "rise" | "slide" |
 * "slide-right" | "zoom" for a style of its own, "none" to never animate it)
 * and a grid of cards with data-uplink-stagger. Never mark the opening section:
 * whatever is on screen when the page opens is never hidden or animated. The
 * small script below does nothing while motion is off in Uplink. With a
 * Content-Security-Policy nonce, pass it: <UplinkTheme nonce={nonce} />.
 *
 * Light and dark (Uplink → Your site → Theme → Appearance): when the theme has
 * a dark side, a tiny script here sets data-uplink-mode="light" | "dark" on
 * <html> before the page paints (Match device, Circadian with the times set in
 * Uplink, or the visitor's own choice), and every theme class (bg-background,
 * text-text, bg-primary …) switches by itself. Add suppressHydrationWarning to
 * <html>, because the attribute is set before React starts:
 *
 *   <html lang="en" suppressHydrationWarning>
 *
 * A Light / Dark / Auto switch for visitors is <UplinkAppearanceSwitch /> from
 * lib/uplink-appearance-switch.tsx; it shows only when the theme offers it.
 */

type Loader = <T>(pathname: string) => Promise<T>;

const FONT_FILE = /^[a-f0-9]{64}\.woff2$/;
const FONT_PATH = '/api/uplink-fonts/';
/** Entrance animations (Theme → Motion). Reads the theme's CSS variables and does nothing while motion is off. */
const MOTION_SCRIPT = "(function(){var w=window,d=document,S=\"data-uplink-reveal-state\",R=\"data-uplink-reveal\",G=\"data-uplink-stagger\",on=0,A=[].slice;function v(n){return getComputedStyle(d.documentElement).getPropertyValue(\"--uplink-motion\"+n).trim()}function q(m){return w.matchMedia&&matchMedia(m).matches}function $(s){return A.call(d.querySelectorAll(s))}function start(){if(on||v(\"\")!=\"on\"||!w.IntersectionObserver||q(\"(prefers-reduced-motion:reduce)\")||v(\"-phones\")==\"off\"&&q(\"(max-width:640px)\"))return;on=1;var again=v(\"-repeat\")==\"repeat\",every=v(\"-scope\")==\"sections\",seen=new WeakSet,h;try{h=location.hash&&d.getElementById(decodeURIComponent(location.hash.slice(1)))}catch(e){}var io=new IntersectionObserver(function(es){es.forEach(function(e){var t=e.target;if(e.isIntersecting){t.setAttribute(S,\"shown\");if(!again){io.unobserve(t);t.addEventListener(\"transitionend\",function f(x){x.target==t&&(t.removeAttribute(S),t.removeEventListener(\"transitionend\",f))})}}else if(again&&t.getAttribute(S)==\"shown\")t.setAttribute(S,\"waiting\")})},{rootMargin:\"0px 0px -8% 0px\"});function add(el,i){if(seen.has(el))return;seen.add(el);var r=el.getBoundingClientRect();if(r.top<innerHeight&&r.bottom>0||h&&(el.contains(h)||h.contains(el)))return;i&&el.style.setProperty(\"--uplink-reveal-step\",Math.min(i,6));el.setAttribute(S,\"waiting\");io.observe(el)}function scan(){var m=every&&d.querySelector(\"main\"),l=$(\"[\"+R+\"]:not([\"+R+\"=none])\");m&&A.call(m.children,1).forEach(function(c){/^(SCRIPT|STYLE)$/.test(c.tagName)||c.hasAttribute(R)||l.push(c)});l.forEach(function(el){el.hasAttribute(G)||add(el,0)});$(\"[\"+G+\"]\").forEach(function(g){A.call(g.children).forEach(add)})}scan();var busy;new MutationObserver(function(){busy||(busy=requestAnimationFrame(function(){busy=0;scan()}))}).observe(d.body,{childList:1,subtree:1});addEventListener(\"beforeprint\",function(){$(\"[\"+S+\"]\").forEach(function(e){e.setAttribute(S,\"shown\")})})}function go(){requestAnimationFrame(function(){requestAnimationFrame(start)})}addEventListener(\"uplink:theme-preview\",go);d.readyState==\"complete\"?go():addEventListener(\"load\",go)})();";
/** Light and dark (Theme → Appearance). Runs before paint; does nothing for a light-only theme. */
const APPEARANCE_SCRIPT = "(function(){var w=window,d=document,r=d.documentElement,A=\"data-uplink-mode\",K=\"uplink-appearance\",t;function v(n){return getComputedStyle(r).getPropertyValue(\"--uplink-appearance\"+n).trim()}function q(){return w.matchMedia?matchMedia(\"(prefers-color-scheme:dark)\"):null}function pick(){var m=v(\"\"),on=v(\"-switch\")==\"on\",s=null,mode=\"light\";clearTimeout(t);if(!m||m==\"light\"&&!on){r.removeAttribute(A);return}if(on)try{s=localStorage.getItem(K)}catch(e){}if(s==\"light\"||s==\"dark\")mode=s;else if(m==\"dark\")mode=\"dark\";else if(m==\"device\"){var c=q();mode=c&&c.matches?\"dark\":\"light\"}else if(m==\"circadian\"){var n=new Date,x=n.getHours()*60+n.getMinutes(),l=+v(\"-light-from\"),k=+v(\"-dark-from\");mode=(l<k?x>=l&&x<k:x>=l||x<k)?\"light\":\"dark\";var due=Math.min((l-x+1440)%1440||1440,(k-x+1440)%1440||1440);t=setTimeout(pick,due*6e4-n.getSeconds()*1e3)}r.setAttribute(A,mode);var b=getComputedStyle(r).getPropertyValue(\"--uplink-color-background\").trim(),h=d.head;if(b&&h){var tc=h.querySelector(\"meta[name=theme-color]\")||h.appendChild(d.createElement(\"meta\"));tc.setAttribute(\"name\",\"theme-color\");tc.setAttribute(\"content\",b)}}pick();var c=q();c&&c.addEventListener&&c.addEventListener(\"change\",pick);d.addEventListener(\"visibilitychange\",function(){d.hidden||pick()});addEventListener(\"storage\",function(e){e.key==K&&pick()});addEventListener(\"uplink:appearance\",pick);addEventListener(\"uplink:theme-preview\",pick)})();";
const MAX_CSS = 32 * 1024;

/** Uplink builds this CSS from checked values; check again that nothing can leave the <style> element. */
function safeCss(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_CSS) return '';
  if (/[<>\\]|@import|javascript:/i.test(value)) return '';
  return value;
}

function preloads(data: Record<string, unknown>): string[] {
  const fonts = data.fonts;
  if (typeof fonts !== 'object' || fonts === null) return [];
  const list = (fonts as { preload?: unknown }).preload;
  if (!Array.isArray(list)) return [];
  return list.filter((file): file is string => typeof file === 'string' && FONT_FILE.test(file)).slice(0, 2);
}

/** @component UplinkTheme */
export default async function UplinkTheme({
  load = getUplinkJson,
  base = false,
  nonce,
}: {
  load?: Loader;
  base?: boolean;
  /** The page's Content-Security-Policy nonce, if the site sets one, for the entrance-animation script. */
  nonce?: string;
}) {
  let data: Record<string, unknown> = {};
  try {
    const body = await load<{ data: unknown }>('/api/v1/theme');
    if (typeof body.data === 'object' && body.data !== null) data = body.data as Record<string, unknown>;
  } catch {
    data = {};
  }
  const css = safeCss(data.css) + (base ? safeCss(data.base_css) : '');
  // The dark palette (empty for a light-only theme). Must come after css and before the script that reads it.
  const appearanceCss = safeCss(data.appearance_css);
  return (
    <>
      {preloads(data).map((file) => (
        <link key={file} rel="preload" href={FONT_PATH + file} as="font" type="font/woff2" crossOrigin="anonymous" />
      ))}
      {/* data-uplink-theme lets Uplink's "Check site" see the component is installed. */}
      <style data-uplink-theme="1" dangerouslySetInnerHTML={{ __html: css }} />
      <style data-uplink-appearance-css="1" dangerouslySetInnerHTML={{ __html: appearanceCss }} />
      {/* data-uplink-appearance lets "Check site" see this file can show light and dark. Runs before paint. */}
      <script data-uplink-appearance="1" nonce={nonce} dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
      {/* data-uplink-motion lets "Check site" see this file can show entrance animations. */}
      <script data-uplink-motion="1" nonce={nonce} dangerouslySetInnerHTML={{ __html: MOTION_SCRIPT }} />
      <UplinkThemePreview base={base} />
    </>
  );
}
