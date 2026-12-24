// JIRO BANK の紋章と線の絵（SVG。色は CSS の金色）

const NS = 'http://www.w3.org/2000/svg';

function svg(cls: string, viewBox: string, inner: string): SVGSVGElement {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('class', cls);
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = inner;
  return el;
}

let seq = 0;
/** 紋章: 二重の輪・丼と湯気を柱に見立てた神殿 */
export function bankEmblem(cls = 'jb-emblem'): SVGSVGElement {
  const id = `jbg${++seq}`;
  return svg(
    cls,
    '0 0 64 64',
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e3a8"/><stop offset=".45" stop-color="#d0a24a"/><stop offset="1" stop-color="#8c6420"/></linearGradient></defs>
    <g fill="none" stroke="url(#${id})" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="32" cy="32" r="29"/><circle cx="32" cy="32" r="25.6" stroke-width=".7"/>
    <path d="M17 26 32 16l15 10z"/><path d="M20 27v12M26.7 27v12M37.3 27v12M44 27v12" stroke-width="2.4"/>
    <path d="M32 36c-2-2.4 2-4 0-6.600" stroke-width="1.2"/>
    <path d="M15.500 41h33c-.8 5.600-5.600 9.200-10.500 9.800H26c-4.900-.6-9.700-4.200-10.500-9.800z" fill="url(#${id})" stroke="none"/></g>`,
  );
}

const ICONS: Record<string, string> = {
  deposit: '<path d="M12 3.500v10M8 10l4 4 4-4"/><path d="M4 14v4.500a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V14"/>',
  withdraw: '<path d="M12 14V4M8 7.500l4-4 4 4"/><path d="M4 14v4.500a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V14"/>',
  transfer: '<path d="M4 8h14M14 4l4 4-4 4"/><path d="M20 16H6M10 12l-4 4 4 4"/>',
  recv: '<path d="M20 12H5M11 6l-6 6 6 6"/>',
  interest: '<path d="M6 18 18 6"/><circle cx="7.500" cy="7.500" r="2.500"/><circle cx="16.500" cy="16.500" r="2.500"/>',
  open: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9M17.500 12v3.500M21 12v2.500"/>',
};
export function bankIcon(k: string): SVGSVGElement {
  return svg('jb-icon', '0 0 24 24', `<g fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round">${ICONS[k] ?? ICONS.transfer}</g>`);
}
