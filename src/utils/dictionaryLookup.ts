/**
 * 線上字典查詢：只回傳來源真的有的音標與例句。
 * 查不到就留空，不可以拿單字拼成假音標，也不可以用固定句型套單字當例句。
 */
export interface DictionaryMeaning {
  partOfSpeech: string;
  definition: string;
  example?: string;
  exampleTranslation?: string;
  chineseTranslation?: string;
}

export interface WordDetails {
  phonetic?: string;
  audioUrl?: string;
  meanings: DictionaryMeaning[];
}

const MAX_MEANINGS = 4;

const POS_LABELS: Record<string, string> = {
  n: '名詞 (Noun)',
  noun: '名詞 (Noun)',
  v: '動詞 (Verb)',
  verb: '動詞 (Verb)',
  adj: '形容詞 (Adj)',
  adjective: '形容詞 (Adj)',
  adv: '副詞 (Adv)',
  adverb: '副詞 (Adv)',
  u: '詞彙',
};

function labelPos(raw: string): string {
  const key = (raw || '').trim().toLowerCase();
  return POS_LABELS[key] || key || '詞彙';
}

/** 統一成 /…/ 格式；內容只是單字本身的假音標視為沒有音標。 */
export function cleanPhonetic(raw: string | undefined, word: string): string {
  const inner = (raw || '').trim().replace(/^[/[]+|[/\]]+$/g, '').trim();
  if (!inner) return '';
  // 英文 IPA 幾乎都含特殊符號；完全等於拼字的一律當成沒有
  if (inner.toLowerCase() === word.trim().toLowerCase()) return '';
  return `/${inner}/`;
}

async function fetchJson(url: string, timeoutMs: number): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 整理 dictionaryapi.dev 的結果：每種詞性先取一則（優先有例句的），再用有例句的補滿。 */
export function parseFreeDictionary(entries: any, word: string): WordDetails | null {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const phonetics = entries.flatMap((e: any) => [{ text: e?.phonetic }, ...(e?.phonetics || [])]);
  const phonetic = phonetics.map((p: any) => cleanPhonetic(p?.text, word)).find(Boolean) || '';
  const audioUrl = phonetics.find((p: any) => p?.audio)?.audio || '';

  const groups = new Map<string, DictionaryMeaning[]>();
  for (const entry of entries) {
    for (const m of entry?.meanings || []) {
      const pos = labelPos(m.partOfSpeech);
      const list = groups.get(pos) || [];
      for (const d of m.definitions || []) {
        if (d?.definition) list.push({ partOfSpeech: pos, definition: d.definition, example: d.example || '' });
      }
      if (list.length > 0) groups.set(pos, list);
    }
  }

  const picked: DictionaryMeaning[] = [];
  for (const list of groups.values()) {
    picked.push(list.find((m) => m.example) || list[0]);
  }
  for (const list of groups.values()) {
    for (const m of list) {
      if (m.example && !picked.includes(m)) picked.push(m);
    }
  }
  return { phonetic, audioUrl, meanings: picked.slice(0, MAX_MEANINGS) };
}

/** 整理 Datamuse 的結果：有釋義與音標，但沒有例句。 */
export function parseDatamuse(list: any, word: string): WordDetails | null {
  if (!Array.isArray(list)) return null;
  // 萬用查詢可能回傳別的字，只接受完全相同的
  const item = list.find((i: any) => String(i?.word || '').toLowerCase() === word);
  if (!item) return null;
  const ipaTag = (item.tags || []).find((t: string) => t.startsWith('ipa_pron:'));
  const phonetic = cleanPhonetic(ipaTag?.slice('ipa_pron:'.length).replace(/ɫ/g, 'l'), word);
  const meanings = (item.defs || []).slice(0, MAX_MEANINGS).map((raw: string) => {
    const [pos, text] = raw.includes('\t') ? raw.split('\t') : ['', raw];
    const def = text.replace(/^\([^)]+\)\s*/, '').trim();
    return { partOfSpeech: labelPos(pos), definition: def.charAt(0).toUpperCase() + def.slice(1) };
  });
  return { phonetic, meanings };
}

const fetchFreeDictionary = async (word: string) =>
  parseFreeDictionary(
    await fetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, 3000),
    word
  );

const fetchDatamuse = async (word: string) =>
  parseDatamuse(
    await fetchJson(`https://api.datamuse.com/words?sp=${encodeURIComponent(word)}&md=dpr&ipa=1&max=4`, 2500),
    word
  );

/** 只查音標（內建字典有釋義、沒有音標時補上）。 */
export async function fetchPhonetic(word: string): Promise<string> {
  const [free, datamuse] = await Promise.all([fetchFreeDictionary(word), fetchDatamuse(word)]);
  return free?.phonetic || datamuse?.phonetic || '';
}

/**
 * candidates 第一個是使用者點的字，後面是還原的原形（clubs → club）。
 * 釋義與例句可以用原形的；音標只用點的那個字，避免 clubs 顯示成 club 的音標。
 */
export async function fetchWordDetails(candidates: string[]): Promise<WordDetails | null> {
  let phonetic = '';
  let audioUrl = '';
  let withoutExample: DictionaryMeaning[] = [];

  for (const [index, word] of candidates.slice(0, 3).entries()) {
    const [free, datamuse] = await Promise.all([fetchFreeDictionary(word), fetchDatamuse(word)]);
    if (index === 0) {
      phonetic = free?.phonetic || datamuse?.phonetic || '';
      audioUrl = free?.audioUrl || '';
    }
    if (free?.meanings.some((m) => m.example)) return { phonetic, audioUrl, meanings: free.meanings };
    if (withoutExample.length === 0) {
      withoutExample = datamuse?.meanings.length ? datamuse.meanings : free?.meanings || [];
    }
    // 有釋義就不再往下找原形，只是沒有例句
    if (withoutExample.length > 0) break;
  }

  if (withoutExample.length === 0 && !phonetic) return null;
  return { phonetic, audioUrl, meanings: withoutExample };
}
