// 緑色の魔人の顔の絵（統合修正 v2.0 VIP-005・006。オリジナル）。SVG で描く（画像のファイルを使わない）。
//   hood: true = ローブのフードを被った姿（VIP の依頼の画面）、false = フードを脱いで角を出した姿（被害の知らせのカード）
export function demonPortrait(opts: { hood?: boolean; size?: number; mood?: 'grin' | 'rage' | 'sulk' } = {}): HTMLElement {
  const size = opts.size ?? 64;
  const hood = opts.hood ?? false;
  const mood = opts.mood ?? 'grin';
  const mouth =
    mood === 'sulk'
      ? '<path d="M38 78 Q50 72 62 78" stroke="#1a0a08" stroke-width="3" fill="none" stroke-linecap="round"/>'
      : mood === 'rage'
        ? '<path d="M36 72 Q50 86 64 72 Z" fill="#2a0806"/><path d="M41 73 l3 6 l3 -5 M53 74 l3 5 l3 -6" fill="#f4efd8"/>'
        : '<path d="M35 71 Q50 84 65 71 Q50 77 35 71 Z" fill="#2a0806"/><path d="M41 73 l2.5 6 l2.5 -5 M55 73.5 l2.5 5.5 l2.5 -6" fill="#f4efd8"/>';
  const horns = hood
    ? ''
    : '<path d="M30 30 C22 20 20 10 26 2 C28 12 34 18 40 24 Z" fill="#2a241c"/><path d="M70 30 C78 20 80 10 74 2 C72 12 66 18 60 24 Z" fill="#2a241c"/>';
  const hoodBack = hood ? '<path d="M8 100 C4 60 14 14 50 8 C86 14 96 60 92 100 Z" fill="#141c11"/>' : '';
  const hoodFront = hood
    ? '<path d="M8 100 C6 64 16 22 50 14 C84 22 94 64 92 100 L80 100 C82 70 74 40 50 34 C26 40 18 70 20 100 Z" fill="#1d2818"/><path d="M50 14 C30 20 18 44 16 70" stroke="#2c3a24" stroke-width="2" fill="none"/>'
    : '';
  const brows =
    mood === 'sulk'
      ? '<path d="M30 46 L44 50 M70 46 L56 50" stroke="#16300f" stroke-width="4" stroke-linecap="round"/>'
      : '<path d="M28 42 L45 51 M72 42 L55 51" stroke="#16300f" stroke-width="5" stroke-linecap="round"/>';
  const svg = `<svg viewBox="0 0 100 100" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="緑色の魔人">
  <defs>
    <radialGradient id="dmF" cx="45%" cy="40%" r="65%"><stop offset="0" stop-color="#6fbf55"/><stop offset="0.7" stop-color="#3f8a35"/><stop offset="1" stop-color="#22521c"/></radialGradient>
    <radialGradient id="dmE" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fbffd0"/><stop offset="0.5" stop-color="#d8ff4a"/><stop offset="1" stop-color="#7aa000" stop-opacity="0"/></radialGradient>
  </defs>
  ${hoodBack}
  ${horns}
  <path d="M14 48 L4 30 L22 42 Z M86 48 L96 30 L78 42 Z" fill="#3f8a35"/>
  <path d="M22 44 C22 22 36 16 50 16 C64 16 78 22 78 44 C78 66 66 88 50 92 C34 88 22 66 22 44 Z" fill="url(#dmF)"/>
  <path d="M44 88 L50 99 L56 88 Z" fill="#16300f"/>
  ${brows}
  <ellipse cx="38" cy="56" rx="9" ry="5.5" fill="url(#dmE)"/><ellipse cx="62" cy="56" rx="9" ry="5.5" fill="url(#dmE)"/>
  <ellipse cx="38" cy="56" rx="3.2" ry="2.4" fill="#fbffe0"/><ellipse cx="62" cy="56" rx="3.2" ry="2.4" fill="#fbffe0"/>
  <path d="M47 58 L50 68 L53 58" fill="#2f6a28"/>
  ${mouth}
  ${hoodFront}
</svg>`;
  const el = document.createElement('span');
  el.className = `demon-portrait${hood ? ' hood' : ''}`;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = svg;
  return el;
}
