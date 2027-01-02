import assert from 'node:assert/strict';
import { chooseCategory, categoryOf, isFresh, publishedAgo, pickClip, type Clip } from '../src/utils/rotation';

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

const news = { ...a, category: 'News', channelTitle: 'BBC News' };
const other = { ...b, category: 'News', channelTitle: 'CNN' };
const science = { ...c, category: 'Science' };
const ai = { ...d, category: 'AI' };
assert.equal(categoryOf(news), categoryOf(other));
assert.equal(chooseCategory([other, science], [], [categoryOf(news)]), science);
assert.equal(chooseCategory([other], [], [categoryOf(news)]), other);
assert.equal(chooseCategory([news, science, ai], [], [], [other, science]), ai);
assert.equal(chooseCategory([science, ai], [], [categoryOf(science), categoryOf(news)]), ai);
assert.equal(chooseCategory([news, ai], [ai.videoId], [categoryOf(other)]), news);
assert.equal(publishedAgo(news.publishedAt, now), '1 小時前');
assert.equal(publishedAgo(ai.publishedAt, now), '2 天前');
assert.equal(publishedAgo(new Date(now - 120000).toISOString(), now), '2 分鐘前');

// 各類別有效期限：期限內可入選，超過就淘汰
const limits: Record<string, number> = { News: 1, Business: 2, AI: 14, Technology: 14, Science: 30, Nature: 60,
  TED: 90, Knowledge: 90, Engineering: 90, Entertainment: 14, '': 7, Unknown: 7 };
for (const [category, days] of Object.entries(limits)) {
  const inside = { ...make(20, days * 24 - 0.1), category };
  const expired = { ...make(21, days * 24 + 0.1), category };
  assert.ok(isFresh(inside, now), category + ' inside');
  assert.ok(!isFresh(expired, now), category + ' expired');
  assert.equal(pickClip([expired, inside], [], new Set(), '', now), inside);
  assert.equal(pickClip([expired], [], new Set(), '', now), undefined);
}
assert.ok(!isFresh({ ...a, publishedAt: 'bad' }, now));
console.log('Category expiry OK');
