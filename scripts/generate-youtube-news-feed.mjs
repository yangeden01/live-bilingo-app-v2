#!/usr/bin/env node
/**
 * 產生「每日共用 YouTube 新聞探索清單」(youtube-news-feed.json)。
 *
 * 由 .github/workflows/youtube-news-feed.yml 每天執行一次，結果發布到 GitHub Pages，
 * App（YouTubeNewsManager.kt）直接下載這份清單，不再每台手機各自呼叫 YouTube search。
 * 全球每天只消耗約 1,400 單位配額（原本是每台手機每次刷新 1,400 單位）。
 *
 * 篩選邏輯移植自 YouTubeNewsManager.fetchRecentNews 的步驟 1～4
 * （RSS、search、去重與過濾、videos 驗證字幕與長度）。
 * 步驟 5～6（分類平衡、補位、相對時間）仍在 App 端做。
 * 頻道清單與過濾規則若在 Kotlin 端修改，這裡也要同步。
 *
 * 用法：YOUTUBE_API_KEY=... node scripts/generate-youtube-news-feed.mjs <輸出檔>
 * 驗證後影片少於 MIN_VIDEOS 時以非零結束碼退出，不覆蓋線上的舊清單。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 1;
export const MIN_VIDEOS = 20; // 與 YouTubeNewsManager.SHARED_FEED_MIN_VIDEOS 相同（2.8.2／2.6.5 起；更早的版本是 30）

const DAY_MS = 24 * 60 * 60 * 1000;

// 與 YouTubeNewsManager.reputableChannels 相同
export const REPUTABLE_CHANNELS = [
  ['The Tonight Show Starring Jimmy Fallon', 'UC8-Th83bH_thdKZDJCrn88g', 'Entertainment'],
  ['Jimmy Kimmel Live', 'UCa6vGFO9ty8v5KZJXQxdhaw', 'Entertainment'],
  ['The Late Show with Stephen Colbert', 'UCMtFAi84ehTSYSE9XoHefig', 'Entertainment'],
  ['Late Night with Seth Meyers', 'UCVTyTA7-g9nopHeHbeuvpRA', 'Entertainment'],
  ['The Daily Show', 'UCwWhs_6x42TyRM4Wstoq8HA', 'Entertainment'],
  ["Team Coco (Conan O'Brien)", 'UCi7GJNg51C3jgmYTUwqoUXA', 'Entertainment'],
  ['TED', 'UCsT0YIqwnpJCM-mx7-gSA4Q', 'TED'],
  ['TED-Ed', 'UCsooa4yRKGN_zEE8iknghZA', 'TED'],
  ['Big Think', 'UCEBb1b_L6zDS3xTUrIALZOw', 'TED'],
  ['The Verge', 'UCddiUEpeqJcYeBxX1IVBKvQ', 'Technology'],
  ['Marques Brownlee', 'UCBJycsmduvYEL83R_U4JriQ', 'Technology'],
  ['CNET', 'UCOmcA3f_RrH6b9NmcNa4tdg', 'Technology'],
  ['WIRED', 'UCftwRNsjfRo08xYE31tkiyw', 'Technology'],
  ['Kurzgesagt – In a Nutshell', 'UCsXVk37bltHxD1rDPwtNM8Q', 'Knowledge'],
  ['Vox', 'UCLXo7UDZvByw2ixzpQCufnA', 'Knowledge'],
  ['CrashCourse', 'UCX6b17PVsYBQ0ip5gyeme-Q', 'Knowledge'],
  ['National Geographic', 'UCpVm7bg6pXKo1Pr6k5kxG9A', 'Knowledge'],
  ['BBC Learning English', 'UCHaHD477h-FeBbVh9Sh7syA', 'Knowledge'],
  ['Veritasium', 'UCHnyfMqiRRG1u-2MsSQLbXA', 'Knowledge'],
  ['Bloomberg', 'UCIALMKvObZNtJ6AmdCLP7Lg', 'Business'],
  ['CNBC', 'UCvJJ_dzjViJCoLf5uKUTwoA', 'Business'],
  ['Wall Street Journal', 'UCK7tptUDHh-RYDsdxO1-5QQ', 'Business'],
  ['Financial Times', 'UCoUxsWakJucWg46KW5RsvPw', 'Business'],
  ['PBS NewsHour', 'UC6ZFN9Tx6xh-skXCuRHCDpQ', 'News'],
  ['ABC News', 'UCBi2mrWuNuyYy4gbM6fU18Q', 'News'],
  ['NBC News', 'UCeY0bbntWzzVIaj2z3QigXg', 'News'],
  ['CBS News', 'UC8p1vwvWtl6T73JiExfWs1g', 'News'],
  ['CNN', 'UCupvZG-5ko_eiXAupbDfxWw', 'News'],
  ['BBC News', 'UC16niRr50-MSBwiO3YDb3RA', 'News'],
  ['The Economist', 'UC0p5jTq6Xx_DosDFxVXnWaQ', 'News'],
  ['Reuters', 'UChqUTb7kYRX8-EiaN3XFrSQ', 'News'],
  ['Associated Press', 'UC52X5wxOL_s5yw0dQk7NtgA', 'News'],
  ['Sky News', 'UCoMdktPbSTixAyNGwb-UYkQ', 'News'],
].map(([name, id, category]) => ({ name, id, category }));

// 只在產生每日清單時使用的額外頻道（App 端的舊路徑沒有）。
// 挑選通常有上傳英文字幕的頻道；以 handle 在執行時查出頻道 ID，避免抄錯 ID。
// 每次執行的記錄會列出「各頻道（通過／候選）」，長期 0 通過的頻道可以移除。
export const EXTRA_CHANNELS = [
  ['TEDx Talks', '@TEDx', 'TED'],
  ['VOA Learning English', '@VOALearningEnglish', 'Knowledge'],
  ['SciShow', '@SciShow', 'Knowledge'],
  ['PBS Space Time', '@pbsspacetime', 'Knowledge'],
  ['Mark Rober', '@MarkRober', 'Technology'],
  ['Saturday Night Live', '@SaturdayNightLive', 'Entertainment'],
  ['First We Feast', '@FirstWeFeast', 'Entertainment'],
  ['Vanity Fair', '@VanityFair', 'Entertainment'],
  ['CNBC Make It', '@CNBCMakeIt', 'Business'],
  ['Bloomberg Originals', '@BloombergOriginals', 'Business'],
  ['Y Combinator', '@ycombinator', 'Business'],
  ['60 Minutes', '@60minutes', 'News'],
].map(([name, handle, category]) => ({ name, handle, category }));

// 與 fetchRecentNews 的 targetedSearchQueries 相同（每個 100 單位）
export const TARGETED_SEARCH = [
  ['TED', 'UCsT0YIqwnpJCM-mx7-gSA4Q', 'TED'],
  ['TED-Ed', 'UCsooa4yRKGN_zEE8iknghZA', 'TED'],
  ['Big Think', 'UCEBb1b_L6zDS3xTUrIALZOw', 'TED'],
  ['Marques Brownlee', 'UCBJycsmduvYEL83R_U4JriQ', 'Technology'],
  ['The Verge', 'UCddiUEpeqJcYeBxX1IVBKvQ', 'Technology'],
  ['CNET', 'UCOmcA3f_RrH6b9NmcNa4tdg', 'Technology'],
  ['WIRED', 'UCftwRNsjfRo08xYE31tkiyw', 'Technology'],
  ['The Tonight Show Starring Jimmy Fallon', 'UC8-Th83bH_thdKZDJCrn88g', 'Entertainment'],
  ['Jimmy Kimmel Live', 'UCa6vGFO9ty8v5KZJXQxdhaw', 'Entertainment'],
  ['The Daily Show', 'UCwWhs_6x42TyRM4Wstoq8HA', 'Entertainment'],
  ['Kurzgesagt – In a Nutshell', 'UCsXVk37bltHxD1rDPwtNM8Q', 'Knowledge'],
  ['Veritasium', 'UCHnyfMqiRRG1u-2MsSQLbXA', 'Knowledge'],
  ['National Geographic', 'UCpVm7bg6pXKo1Pr6k5kxG9A', 'Knowledge'],
  ['CNBC', 'UCvJJ_dzjViJCoLf5uKUTwoA', 'Business'],
].map(([name, id, category]) => ({ name, id, category }));

const CATEGORY_ORDER = ['News', 'TED', 'Technology', 'Entertainment', 'Knowledge', 'Business'];

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeHtml(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m;
  });
}

// 移植自 YouTubeNewsManager.categorize
export function categorize(title, channelTitle, defaultCategory) {
  const lower = title.toLowerCase();
  const lowerCh = channelTitle.toLowerCase();
  if (defaultCategory === 'TED' || channelTitle.includes('TED') || channelTitle.includes('Big Think') ||
      lower.includes('ted talk') || lower.includes('ted-ed')) return 'TED';
  if (defaultCategory === 'Technology' || channelTitle.includes('The Verge') || channelTitle.includes('Marques Brownlee') ||
      channelTitle.includes('CNET') || channelTitle.includes('WIRED') || lowerCh.includes('mkbhd') ||
      /\b(ai|artificial intelligence|tech|technology|nvidia|openai|semiconductor|cyber|google|apple|microsoft|gadget|robot|smartphone|iphone|macbook|pixel|review)\b/i.test(lower) ||
      lower.includes('internet was weeks away') || lower.includes('chipmaker')) return 'Technology';
  if (defaultCategory === 'Knowledge' ||
      channelTitle.includes('Kurzgesagt') || channelTitle.includes('CrashCourse') ||
      channelTitle.includes('National Geographic') || channelTitle.includes('Veritasium') ||
      channelTitle.includes('Learning English') || channelTitle.includes('Vox') ||
      /\b(science|space|universe|biology|physics|history|psychology|brain|evolution|planet|learn|lesson|grammar|vocabulary|documentary)\b/i.test(lower)) return 'Knowledge';
  if (defaultCategory === 'Entertainment' || defaultCategory === 'TalkShow' ||
      ['jimmy fallon', 'fallontonight', 'jimmy kimmel', 'colbert', 'seth meyers', 'daily show', 'team coco', 'conan']
        .some((k) => lowerCh.includes(k)) ||
      /\b(talk show|tonight show|late night|monologue|interview|jimmy fallon|jimmy kimmel|stephen colbert|seth meyers|conan o'brien|daily show|comedy|hollywood)\b/i.test(lower)) return 'Entertainment';
  if (defaultCategory === 'Business' || channelTitle.includes('Bloomberg') || channelTitle.includes('CNBC') ||
      channelTitle.includes('Wall Street Journal') || channelTitle.includes('Financial Times') ||
      /\b(economy|inflation|wall street|stock|market|fed|interest rate|trade|tariff|ceo|bank|investor|finance)\b/i.test(lower)) return 'Business';
  return 'News';
}

// 移植自 YouTubeNewsManager.parseChannelFeedXml
export function parseChannelFeedXml(xml, channel, minTimeMs, maxTimeMs) {
  const list = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const block = m[1];
    const videoId = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1];
    const rawTitle = block.match(/<title>([^<]+)<\/title>/)?.[1];
    const published = block.match(/<published>([^<]+)<\/published>/)?.[1];
    if (!videoId || !rawTitle || !published) continue;
    const thumb = block.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/)?.[1]
      ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const pubMs = Date.parse(published);
    if (!Number.isFinite(pubMs) || pubMs < minTimeMs || pubMs > maxTimeMs) continue;
    const title = decodeHtml(rawTitle).trim();
    list.push({
      videoId,
      title,
      channelTitle: channel.name,
      channelId: channel.id,
      publishedAt: published,
      publishedMs: pubMs,
      thumbnailUrl: thumb,
      category: categorize(title, channel.name, channel.category),
    });
  }
  return list;
}

// 移植自 fetchRecentNews 步驟 2
export function isAcceptableTitle(title) {
  const t = title.toLowerCase();
  if (t.includes('#shorts') || t.includes(' shorts') || t.includes('shorts ')) return false;
  if (t.startsWith('live:') || t.includes('(live)') || t.includes('[live]') || t.includes('| live') ||
      t.includes('live stream') || t.includes('streaming live') || t.includes('watch live')) return false;
  if (t.startsWith('raw:') || t.startsWith('raw video:') || t.includes('no comment') || t.includes('raw footage')) return false;
  if (['auf deutsch', 'en español', 'en français', 'in russian', 'in french', 'in german', 'in spanish', 'in hindi', 'in arabic']
    .some((k) => t.includes(k))) return false;
  if (/[Ѐ-ӿ؀-ۿऀ-ॿ]/.test(title)) return false;
  return true;
}

// 移植自 fetchRecentNews 步驟 2～3：去重、過濾、每類最多 perCategory 則，合計最多 total 則。
// App 端是 20／150；產生清單時候選放寬到 50／300（videos 驗證每 50 則只要 1 單位），
// 因為多數影片沒有上傳字幕會被濾掉，候選越多，通過的越多。
export function selectCandidates(allItems, { perCategory = 20, total = 150 } = {}) {
  const seen = new Set();
  const filtered = [];
  for (const item of allItems) {
    if (seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    if (isAcceptableTitle(item.title)) filtered.push(item);
  }
  const byNewest = (a, b) => b.publishedMs - a.publishedMs;
  const candidates = [];
  const ids = new Set();
  for (const cat of CATEGORY_ORDER) {
    for (const item of filtered.filter((i) => i.category === cat).sort(byNewest).slice(0, perCategory)) {
      if (!ids.has(item.videoId)) { ids.add(item.videoId); candidates.push(item); }
    }
  }
  for (const item of [...filtered].sort(byNewest)) {
    if (candidates.length >= total) break;
    if (!ids.has(item.videoId)) { ids.add(item.videoId); candidates.push(item); }
  }
  return candidates;
}

export function parseIsoDuration(str) {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(str || '');
  if (!m) return { seconds: 0, formatted: '00:00' };
  const h = Number(m[1] || 0), mi = Number(m[2] || 0), s = Number(m[3] || 0);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    seconds: h * 3600 + mi * 60 + s,
    formatted: h > 0 ? `${h}:${pad(mi)}:${pad(s)}` : `${pad(mi)}:${pad(s)}`,
  };
}

// 移植自 fetchRecentNews 步驟 4 的單筆判斷；不合格回傳 null
export function verifyVideo(raw, details) {
  if (!details) return null;
  if (details.status && details.status.embeddable === false) return null;
  const snippet = details.snippet || {};
  if (details.liveStreamingDetails || snippet.liveBroadcastContent === 'live') return null;
  const cd = details.contentDetails || {};
  if (String(cd.caption || 'false').toLowerCase() !== 'true') return null;
  const audio = String(snippet.defaultAudioLanguage || '').toLowerCase();
  const lang = String(snippet.defaultLanguage || '').toLowerCase();
  if (audio && !audio.startsWith('en')) return null;
  if (lang && !lang.startsWith('en') && !audio) return null;
  const { seconds, formatted } = parseIsoDuration(cd.duration || '');
  if (seconds < 60 || seconds > 7200) return null;
  return { ...raw, durationSeconds: seconds, durationFormatted: formatted };
}

async function fetchText(fetchImpl, url, headers = {}) {
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.text();
}

// 有錯誤訊息時遮掉網址裡的 key，避免寫進 Actions 記錄
function safeMessage(err) {
  return String(err?.message || err).replace(/key=[^&\s]+/g, 'key=***');
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * 頻道 RSS 抓不到時（雲端機房 IP 偶爾會被 YouTube 擋），改用 uploads 播放清單補，每頻道 1 單位。
 */
async function fetchUploadsViaApi(fetchImpl, apiKey, channel, minTimeMs, maxTimeMs) {
  const playlistId = `UU${channel.id.slice(2)}`;
  const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=15&playlistId=${playlistId}&key=${apiKey}`;
  const json = JSON.parse(await fetchText(fetchImpl, url));
  const list = [];
  for (const item of json.items || []) {
    const sn = item.snippet || {};
    const videoId = sn.resourceId?.videoId;
    const pubAt = sn.publishedAt;
    const pubMs = Date.parse(pubAt);
    if (!videoId || !sn.title || !Number.isFinite(pubMs) || pubMs < minTimeMs || pubMs > maxTimeMs) continue;
    const title = decodeHtml(sn.title).trim();
    list.push({
      videoId,
      title,
      channelTitle: channel.name,
      channelId: channel.id,
      publishedAt: pubAt,
      publishedMs: pubMs,
      thumbnailUrl: sn.thumbnails?.high?.url || sn.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      category: categorize(title, channel.name, channel.category),
    });
  }
  return list;
}

// 與 YouTubeNewsManager.translateTitleToZh 相同的 clients5 端點；失敗回傳空字串，由 App 端再翻
export async function translateTitleToZh(fetchImpl, title) {
  if (!title.trim()) return '';
  try {
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-TW&q=${encodeURIComponent(title)}`;
    const arr = JSON.parse(await fetchText(fetchImpl, url, { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36' }));
    let out = '';
    for (const item of Array.isArray(arr) ? arr : []) {
      if (Array.isArray(item)) out += item[0] ?? '';
      else if (typeof item === 'string') out += item;
    }
    out = out.trim();
    if (out && !/^[a-zA-Z0-9\s.,!?'"-]+$/.test(out)) return out;
  } catch {
    // 忽略，App 端會補翻
  }
  return '';
}

export async function generateFeed({ apiKey, fetchImpl = fetch, now = Date.now(), log = console.log }) {
  if (!apiKey) throw new Error('缺少 YOUTUBE_API_KEY');
  const oneWeekAgoMs = now - 7 * DAY_MS;
  const oneYearAgoMs = now - 365 * DAY_MS;
  const stats = { rssOk: 0, rssFailed: 0, uploadsFallback: 0, searchOk: 0, searchFailed: 0, quotaUnits: 0 };

  // 0. 只在產生清單時使用的額外頻道：用 handle 查頻道 ID（每個 1 單位），查不到就跳過
  const extraChannels = [];
  for (const extra of EXTRA_CHANNELS) {
    stats.quotaUnits += 1;
    try {
      const url = `https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(extra.handle)}&key=${apiKey}`;
      const id = JSON.parse(await fetchText(fetchImpl, url)).items?.[0]?.id;
      if (id) extraChannels.push({ name: extra.name, id, category: extra.category });
      else log(`額外頻道 ${extra.handle} 查不到頻道 ID`);
    } catch (err) {
      log(`額外頻道 ${extra.handle} 查詢失敗：${safeMessage(err)}`);
    }
  }
  if (extraChannels.length) {
    log(`額外頻道：${extraChannels.map((c) => `${c.name}=${c.id}`).join('，')}`);
  }

  // 1. 頻道 RSS（不耗配額），失敗的頻道改用 playlistItems（每頻道 1 單位）
  const allChannels = [...REPUTABLE_CHANNELS, ...extraChannels];
  const perChannel = await mapLimit(allChannels, 6, async (channel) => {
    const minTimeMs = channel.category === 'News' ? oneWeekAgoMs : oneYearAgoMs;
    try {
      const xml = await fetchText(fetchImpl, `https://www.youtube.com/feeds/videos.xml?channel_id=${channel.id}`,
        { 'User-Agent': 'Mozilla/5.0 (compatible; LiveBilingoFeed/1.0)' });
      stats.rssOk++;
      return parseChannelFeedXml(xml, channel, minTimeMs, now);
    } catch (err) {
      stats.rssFailed++;
      try {
        stats.uploadsFallback++;
        stats.quotaUnits += 1;
        return await fetchUploadsViaApi(fetchImpl, apiKey, channel, minTimeMs, now);
      } catch (err2) {
        log(`頻道 ${channel.name} 抓取失敗：RSS ${safeMessage(err)}；API ${safeMessage(err2)}`);
        return [];
      }
    }
  });
  const allItems = perChannel.flat();

  // 1.5 一年內高觀看數、有字幕的長青影片
  const publishedAfter = new Date(oneYearAgoMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  for (const q of TARGETED_SEARCH) {
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCaption=closedCaption&channelId=${q.id}&publishedAfter=${publishedAfter}&order=viewCount&maxResults=3&key=${apiKey}`;
    stats.quotaUnits += 100;
    try {
      const json = JSON.parse(await fetchText(fetchImpl, url));
      stats.searchOk++;
      for (const item of json.items || []) {
        const videoId = item.id?.videoId;
        const sn = item.snippet || {};
        if (!videoId || !sn.title) continue;
        const pubMs = Date.parse(sn.publishedAt);
        allItems.push({
          videoId,
          title: sn.title.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'"),
          channelTitle: sn.channelTitle || q.name,
          channelId: q.id,
          publishedAt: sn.publishedAt || '',
          publishedMs: Number.isFinite(pubMs) ? pubMs : now,
          thumbnailUrl: sn.thumbnails?.high?.url || sn.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          category: q.category,
        });
      }
    } catch (err) {
      stats.searchFailed++;
      log(`search ${q.name} 失敗：${safeMessage(err)}`);
    }
  }

  // 2～3. 去重、過濾、候選
  const candidates = selectCandidates(allItems, { perCategory: 50, total: 300 });

  // 4. videos 驗證字幕、嵌入、長度（每 50 則 1 單位）
  const verified = [];
  for (let i = 0; i < candidates.length; i += 50) {
    const chunk = candidates.slice(i, i + 50);
    const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,liveStreamingDetails,status&id=${chunk.map((c) => c.videoId).join(',')}&key=${apiKey}`;
    stats.quotaUnits += 1;
    try {
      const json = JSON.parse(await fetchText(fetchImpl, url));
      const map = new Map((json.items || []).map((d) => [d.id, d]));
      for (const raw of chunk) {
        const v = verifyVideo(raw, map.get(raw.videoId));
        if (v) verified.push(v);
      }
    } catch (err) {
      log(`videos 驗證失敗：${safeMessage(err)}`);
    }
  }

  // 標題先翻成繁中，App 端遇到空白會自己補翻
  const titlesZh = await mapLimit(verified, 4, (v) => translateTitleToZh(fetchImpl, v.title));
  const videos = verified.map((v, i) => ({
    videoId: v.videoId,
    title: v.title,
    titleZh: titlesZh[i] || '',
    channelTitle: v.channelTitle,
    channelId: v.channelId,
    publishedAt: v.publishedAt,
    publishedMs: v.publishedMs,
    thumbnailUrl: v.thumbnailUrl,
    category: v.category,
    durationFormatted: v.durationFormatted,
    durationSeconds: v.durationSeconds,
  }));

  const countByCategory = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, videos.filter((v) => v.category === c).length]));
  log(`RSS 成功 ${stats.rssOk}／失敗 ${stats.rssFailed}（改用 API ${stats.uploadsFallback}），search 成功 ${stats.searchOk}／失敗 ${stats.searchFailed}，候選 ${candidates.length}，驗證通過 ${videos.length}，標題已翻 ${titlesZh.filter(Boolean).length}，估計配額 ${stats.quotaUnits} 單位`);
  log(`各分類：${JSON.stringify(countByCategory)}`);
  // 各頻道「候選／通過」，用來判斷哪些頻道有上傳字幕、值得保留
  const perChannelStats = new Map();
  for (const c of candidates) {
    const s = perChannelStats.get(c.channelTitle) || { candidates: 0, passed: 0 };
    s.candidates++;
    perChannelStats.set(c.channelTitle, s);
  }
  for (const v of verified) {
    const s = perChannelStats.get(v.channelTitle);
    if (s) s.passed++;
  }
  log(`各頻道（通過／候選）：${[...perChannelStats].sort((a, b) => b[1].passed - a[1].passed)
    .map(([name, s]) => `${name} ${s.passed}/${s.candidates}`).join('，')}`);

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date(now).toISOString(),
    generatedAtMs: now,
    videos,
  };
}

async function main() {
  const outPath = process.argv[2];
  if (!outPath) {
    console.error('用法：node scripts/generate-youtube-news-feed.mjs <輸出檔>');
    process.exit(2);
  }
  const feed = await generateFeed({ apiKey: process.env.YOUTUBE_API_KEY?.trim() });
  if (feed.videos.length < MIN_VIDEOS) {
    console.error(`驗證通過的影片只有 ${feed.videos.length} 則（下限 ${MIN_VIDEOS}），不發布，保留線上舊清單。`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(feed));
  console.log(`已寫入 ${outPath}（${feed.videos.length} 則）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(safeMessage(err));
    process.exit(1);
  });
}
