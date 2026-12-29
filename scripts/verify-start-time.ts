// 分享連結帶秒數時從那一秒開始播。執行：npx tsx scripts/verify-start-time.ts
import assert from 'node:assert/strict';
import { extractYouTubeStartSeconds as start, extractYouTubeVideoId } from '../src/utils/youtubeUrl';

const id = 'dQw4w9WgXcQ';
assert.equal(start(`https://youtu.be/${id}?t=83`), 83);
assert.equal(extractYouTubeVideoId(`https://youtu.be/${id}?t=83`), id);
assert.equal(start(`https://www.youtube.com/watch?v=${id}&t=83s`), 83);
assert.equal(start(`https://youtu.be/${id}?si=t123&t=1h2m3s`), 3723);
assert.equal(start(`https://www.youtube.com/embed/${id}?start=5`), 5);
for (const url of [id, `https://youtu.be/${id}`, `https://youtu.be/${id}?si=abc`, `https://youtu.be/${id}?t=`, `https://youtu.be/${id}?t=-5`, `https://youtu.be/${id}?t=abc`])
  assert.equal(start(url), 0, url);
console.log('start time: ok');
