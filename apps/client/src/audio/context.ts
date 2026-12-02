// 音の再生環境（AudioContext）をゲーム全体で 1 つだけ持つ（効果音・スロットの音・地下の BGM が同じものを使う）。
// iOS は作れる数に限りがあり、作ったものはタップの中で resume しないと鳴らない。
// 最初のタッチ（app.ts の pointerdown）で作って resume するので、地下に入るころには鳴らせる状態になっている。

let shared: AudioContext | null = null;

/** 作ってあれば返す（作らない） */
export function sharedAudio(): AudioContext | null {
  return shared;
}

/** ユーザー操作の中で呼ぶ: なければ作り、止まっていれば resume する */
export function unlockAudio(): AudioContext | null {
  if (shared) {
    if (shared.state === 'suspended') shared.resume().catch(() => undefined);
    return shared;
  }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    shared = new AC();
  } catch {
    return null;
  }
  return shared;
}
