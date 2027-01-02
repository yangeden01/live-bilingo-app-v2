import assert from 'node:assert/strict';
import { captionIndexAt, normalizeCaptionSegments } from '../src/utils/captionNormalizer';
import { translateCaptionBatch } from '../src/utils/captionBatch';

const cues = Array.from({length: 12}, (_, i) => ({
  text: 'fragment ' + i, startMs: i * 2400, endMs: i * 2400 + 4400,
}));
const items = normalizeCaptionSegments('test', cues);
assert.ok(items.length > 1);
assert.equal(items.map(x => x.english).join(' '), cues.map(x => x.text).join(' '));
for (const [i, item] of items.entries()) {
  assert.ok(item.endMs - item.startMs <= 8500);
  assert.equal(captionIndexAt(items, item.startMs), i);
}
assert.equal(captionIndexAt(items, 0), 0);
assert.equal(captionIndexAt(items, -1), -1);
assert.equal(captionIndexAt(items, 50000), -1);
assert.equal(captionIndexAt([], 0), -1);

const lines = cues.map((x, i) => ({id: 'cue-' + i, text: x.text}));
const output = lines.map((_, i) => '【' + String(i + 1).padStart(3, '0') + '】譯文' + i).join('\n');
async function check(reply: string, expected: number[], cancel = false, count = 12) {
  const calls: number[] = [];
  const result = await translateCaptionBatch(lines.slice(0, count), async request => {
    calls.push(request.length);
    if (request[0].combined) {
      assert.equal(request[0].text.split('\n').length, count);
      return new Map([[request[0].id, reply]]);
    }
    return new Map(request.map(x => [x.id, '備援']));
  }, () => cancel && calls.length > 0);
  assert.deepEqual(calls, expected);
  assert.equal(result.size, cancel ? 0 : count);
  if (!cancel) for (let i = 0; i < count; i++) {
    assert.equal(result.get(lines[i].id), expected.length === 1 && count > 1 ? '譯文' + i : '備援');
  }
}
await check(output, [1]);
await check(output.split('\n').slice(0, 3).join('\n'), [1], false, 3);
await check('', [1], false, 1);
for (const bad of ['', output.replace('002', '001'), output.replace('002', '013'),
  output.replace('譯文2', ''), output.replace('譯文2', 'English'), output.split('\n').reverse().join('\n')]) {
  await check(bad, [1, 12]);
}
await check('', [1], true);
console.log('Caption timing, grouping, translation and fallback OK');
