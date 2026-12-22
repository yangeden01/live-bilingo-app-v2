// 麻瓜試用回報（2026-12-14）的回歸測試：字典例句與音標、返回鍵。
// 執行：npx tsx scripts/verify-user-check.ts（不連網）
import assert from 'node:assert/strict';

const listeners = new Map<string, Set<(e: any) => void>>();
let webBackEnabled: boolean | null = null;
const win: any = {
  addEventListener: (t: string, f: any) => (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(f),
  removeEventListener: (t: string, f: any) => listeners.get(t)?.delete(f),
  dispatchEvent: () => true,
  AndroidBridge: {
    setWebBackEnabled: (v: boolean) => (webBackEnabled = v),
  },
};
const store = new Map<string, string>();
Object.assign(globalThis, {
  window: win,
  document: { addEventListener() {}, visibilityState: 'visible' },
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  CustomEvent: class { constructor(public type: string, public init?: any) {} },
});

const { parseFreeDictionary, parseDatamuse, cleanPhonetic } = await import('../src/utils/dictionaryLookup');
const { dropLegacyExample } = await import('../src/utils/legacyExamples');
const { lookupQuickWord } = await import('../src/utils/quickDictionary');
await import('../src/utils/backHandler');

// 音標：拼字本身不是音標
assert.equal(cleanPhonetic('/interests/', 'interests'), '');
assert.equal(cleanPhonetic('/təˈreɪn/', 'terrain'), '/təˈreɪn/');
for (const w of ['looks', 'looked', 'moving', 'reports']) {
  assert.notEqual(lookupQuickWord(w)?.phonetic, `/${w}/`, w);
}

// 例句：只用來源有的，優先挑有例句的釋義
const free = parseFreeDictionary(
  [{ phonetic: '/x/', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A' }, { definition: 'B', example: 'Real one.' }] }] }],
  'interests'
)!;
assert.equal(free.meanings[0].example, 'Real one.');
const dm = parseDatamuse(
  [{ word: 'interest', defs: ['n\tno'] }, { word: 'interests', tags: ['ipa_pron:ˈɪntrʌsts'], defs: ['n\tThe persons interested.'] }],
  'interests'
)!;
assert.equal(dm.phonetic, '/ˈɪntrʌsts/');
assert.equal(dm.meanings.length, 1);
assert.equal(dm.meanings[0].example, undefined);
assert.equal(parseFreeDictionary({ title: 'No Definitions Found' }, 'x'), null);

// 生字本裡舊版存下的假例句要隱藏，真的例句保留
assert.equal(dropLegacyExample('Professor Interests delivered an insightful address during the symposium.'), '');
assert.equal(dropLegacyExample('Recent coverage highlighted new developments regarding terrain.'), '');
assert.equal(dropLegacyExample('The spokesperson deliberately addressed each question raised by the press.'), '');
assert.equal(dropLegacyExample('I have business interests in South Africa.'), 'I have business interests in South Africa.');

// 返回鍵：沒有視窗時交還系統
assert.equal(webBackEnabled, false);
assert.equal(win.__bilingoHandleBack(), false);

console.log('✅ verify-user-check 全部通過');
process.exit(0);
