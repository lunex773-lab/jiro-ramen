// オーナーの曲（動画・音声ファイル）を、地下の BGM で流す小さな MP3 に分ける（src/audio/bgm/file-track.ts が読む形）。ffmpeg が要る。
//   node scripts/bgm-chunks.mjs <曲のファイル> src/assets/bgm/<名前>
// 前に PAD 秒の無音を足してから、CHUNK 秒ごとに、前後に PAD 秒ずつ余分を付けて切る（MP3 は切れ目の前後の音も要る・端末で復号の遅れが違うため）。
// もとの曲は 0 dB を超える所があるので、GAIN dB 下げてから MP3 にする（音割れしない。流すときの音量で戻す）
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const CHUNK = 16;
const PAD = 0.1;
const GAIN = -4;
const [, , src, out] = process.argv;
if (!src || !out) {
  console.error('使い方: node scripts/bgm-chunks.mjs <曲のファイル> <出力先>');
  process.exit(1);
}
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const seconds = Number(run('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration', '-of', 'csv=p=0', src]).trim());
const n = Math.ceil(seconds / CHUNK);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (let i = 0; i < n; i++) {
  const from = i * CHUNK;
  const filter = `aresample=44100,adelay=${PAD * 1000}:all=1,atrim=start=${from}:end=${from + CHUNK + PAD * 2},asetpts=PTS-STARTPTS,volume=${GAIN}dB`;
  run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-map', '0:a:0', '-af', filter, '-ac', '2', '-c:a', 'libmp3lame', '-q:a', '1', '-map_metadata', '-1', '-id3v2_version', '0', join(out, `${String(i).padStart(2, '0')}.mp3`)]);
}
console.log(`${seconds.toFixed(2)} 秒を ${n} 本に分けました（${out}）`);
