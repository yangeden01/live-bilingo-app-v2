import assert from 'node:assert/strict';
import { pickClip, type Clip } from '../src/utils/rotation';

const now = Date.now();
const make = (n: number, age: number, channelTitle = 'News'): Clip => ({
  videoId: String(n).padStart(11, '0'), title: 'Report ' + n, channelTitle,
  publishedAt: new Date(now - age * 3600000).toISOString(),
});
const [a,b,c,d] = [make(1, 1), make(2, 2), make(3, 3, 'Science'), make(4, 50)];
const pool = [make(5, 200), make(6, -2), {...make(7, 0), title: 'LIVE: feed'}, d, c, b, a];
assert.equal(pickClip(pool, [], new Set(), '', now), a);
assert.equal(pickClip(pool, [], new Set(), a.videoId, now), c);
assert.equal(pickClip(pool, [], new Set([c.videoId]), a.videoId, now), b);
assert.equal(pickClip(pool, [a.videoId, b.videoId], new Set([c.videoId]), a.videoId, now), d);
assert.equal(pickClip(pool, [d.videoId, c.videoId, b.videoId, a.videoId], new Set(), a.videoId, now), d);
assert.equal(pickClip(pool, [], new Set([b.videoId, c.videoId, d.videoId]), a.videoId, now), undefined);
const channel = { ...a, channelId: 'stable-id' };
const renamed = { ...b, channelId: 'stable-id', channelTitle: 'Another name' };
assert.equal(pickClip([channel, renamed, c], [], new Set(), '', now, { 'stable-id': 'News' }), c);
assert.equal(pickClip([a,b,c], [], new Set(), '', now, { news: 'News' }), c);
assert.equal(pickClip([channel], [], new Set(), '', now, {}), channel);
console.log('Rotation freshness, diversity, history, exclusions and recycling OK');
