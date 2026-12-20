// 確認只有帶標記的影片會直接進全螢幕。執行：npx tsx scripts/verify-shared-video.ts
import assert from 'node:assert/strict';
import { parseSharedVideo, sharedVideoNote } from '../src/utils/sharedVideo';

const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
assert.deepEqual(parseSharedVideo(JSON.stringify({ url, title: 'A', fullscreen: true })), { url, title: 'A', fullscreen: true });
assert.equal(parseSharedVideo(JSON.stringify({ url, title: '' })).fullscreen, false);
assert.equal(parseSharedVideo(JSON.stringify({ url, fullscreen: false })).fullscreen, false);
assert.equal(parseSharedVideo(JSON.stringify({ url, fullscreen: 'true' })).fullscreen, false);
assert.deepEqual(parseSharedVideo(url), { url, fullscreen: false });

assert.equal(sharedVideoNote(false, 'loading', 0, false), null);
assert.equal(sharedVideoNote(true, 'translating', 5, false), null);
assert.equal(sharedVideoNote(true, 'idle', 0, false), '雙語字幕準備中…');
assert.equal(sharedVideoNote(true, 'error', 0, false), '這支影片沒有可用的字幕');
assert.equal(sharedVideoNote(true, 'loading', 0, true), '這支影片沒有可用的字幕');
console.log('shared video: ok');
