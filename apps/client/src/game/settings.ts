// 設定（端末ごと）。localStorage が使えない環境でも既定値で動く。

import type { EventSlowConfig } from '@jiro/core';

export interface Settings {
  sound: boolean;
  /** 全体の音量（効果音と BGM の両方に掛かる） */
  volume: number;
  /** 地下カジノの BGM（統合演出設計書 2・12。オーナーの判断 2026-12-02: 効果音とは別にオン/オフと音量） */
  bgm: boolean;
  /** BGM の音量（0〜1。全体の音量に掛ける。初期 35%） */
  bgmVolume: number;
  /** 地下カジノの効果音（カード・チップ・牌・環境音・スロット）の大きさ（0〜1。全体の音量に掛ける。初期 65%。オーナーの判断 2026-12-03） */
  sfxVolume: number;
  /** コールなどの声を音声合成で読み上げる */
  voice: boolean;
  /** 地下カジノの台の画面の動き（カードを配る・めくる・牌・和了の演出・リール・ジャックポット）。オーナーの判断 2026-12-03 */
  casinoFx: 'normal' | 'short' | 'off';
  lookSensitivity: number;
  invertY: boolean;
  quality: 'low' | 'medium' | 'high';
  /** 動作の重さ（fps・1フレームの処理時間・描画の解像度）を画面に出す */
  showFps: boolean;
  playerName: string;
  /** 初回チュートリアルを見たか */
  tutorialSeen: boolean;
  /** 「ホーム画面に追加すると全画面で遊べる」を案内したか */
  homeTipShown: boolean;
  lastSlot: number;
  /** 決まったイベントが起きたら倍速を解除し、終わるまでその速さにする（オーナーの判断 2026-11-13。初期はオン） */
  slowOnEvents: boolean;
  /** 解除したときの速さ（1 = 等倍、2 = 2倍。もともと遅いときはそのまま） */
  slowSpeed: number;
  /** 最後のゲーム速度（次の日・次に始めたときもそのまま。イベントで等倍に戻ったら等倍） */
  gameSpeed: number;
}

const KEY = 'jiro.settings';

export const DEFAULT_SETTINGS: Settings = {
  sound: true,
  volume: 0.7,
  bgm: true,
  bgmVolume: 0.35,
  sfxVolume: 0.65,
  voice: true,
  casinoFx: 'normal',
  lookSensitivity: 1,
  invertY: false,
  quality: 'medium',
  showFps: false,
  playerName: '店主',
  tutorialSeen: false,
  homeTipShown: false,
  lastSlot: 1,
  slowOnEvents: true,
  slowSpeed: 1,
  gameSpeed: 1,
};

/** 倍速の解除の設定（GameHost に渡す形） */
export function slowConfigOf(s: Settings): EventSlowConfig {
  return { on: s.slowOnEvents, speed: s.slowSpeed === 2 ? 2 : 1 };
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const v = JSON.parse(raw) as Partial<Settings>;
    const out = { ...DEFAULT_SETTINGS, ...v };
    // 前の版の「解除するイベントの選択」は使わない（解除するイベントは決まっている。オーナーの指示 2026-11-13）
    delete (out as Partial<Settings> & { slowEvents?: unknown }).slowEvents;
    if (out.slowSpeed !== 2) out.slowSpeed = 1;
    return out;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できなくてもゲームは続行
  }
}
