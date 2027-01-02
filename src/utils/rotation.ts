export interface Clip {
  videoId: string;
  title: string;
  channelTitle: string;
  channelId?: string;
  category?: string;
  publishedAt: string;
}

export function channelKey(clip: Clip) {
  return clip.channelId || clip.channelTitle.trim().toLowerCase();
}

const DAY = 86400000;
// 輪播有效期限只在這裡設定；Android 端不做日期過濾，選片和背景備片都用 isFresh 判斷。
const categories: Record<string, { label: string; days: number }> = {
  News: { label: '國際新聞', days: 1 },
  Business: { label: '財經商業', days: 2 },
  AI: { label: 'AI 人工智慧', days: 14 },
  Technology: { label: '科技新品', days: 14 },
  Science: { label: '科學新知', days: 30 },
  Nature: { label: '自然探索', days: 60 },
  TED: { label: '知識觀點', days: 90 },
  Knowledge: { label: '知識觀點', days: 90 },
  Engineering: { label: '創意發明', days: 90 },
  Entertainment: { label: '訪談娛樂', days: 14 },
};
const UNCATEGORIZED_DAYS = 7;

export function categoryOf(clip: Clip) {
  return categories[clip.category || '']?.label || '知識觀點';
}

export function isFresh(clip: Clip, now = Date.now()) {
  const age = now - Date.parse(clip.publishedAt);
  return age >= 0 && age <= (categories[clip.category || '']?.days ?? UNCATEGORIZED_DAYS) * DAY;
}

export function publishedAgo(date: string, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(date)) / 60000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return '剛剛';
  if (minutes < 60) return minutes + ' 分鐘前';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小時前';
  return Math.floor(minutes / 1440) + ' 天前';
}

// Rank both pending and ready candidates independently of network completion order.
export function chooseCategory(clips: Clip[], history: string[], recent: string[], reserved: Clip[] = []) {
  const busy = new Set(reserved.map(categoryOf));
  const priority = (clip: Clip) => {
    const seen = history.indexOf(clip.videoId);
    const kind = categoryOf(clip);
    return [Number(seen >= 0), Number(kind === recent[recent.length - 1]), Number(busy.has(kind)),
      recent.lastIndexOf(kind), seen, -Date.parse(clip.publishedAt)];
  };
  return clips.map(clip => ({clip, rank: priority(clip)})).sort((a,b) => {
    for (let i = 0; i < a.rank.length; i++) {
      if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
    }
    return 0;
  })[0]?.clip;
}

export function pickClip(pool: Clip[], history: string[], failed: Set<string>, current: string, now: number, blocked: Record<string, string> = {}, recent: string[] = [], reserved: Clip[] = []) {
  const last = pool.find(v => v.videoId === current);
  const eligible = pool.filter(v => {
    if (Object.hasOwn(blocked, channelKey(v))) return false;
    return /^[\w-]{11}$/.test(v.videoId) && v.videoId !== current && !failed.has(v.videoId)
      && isFresh(v, now) && !/\blive\b|#shorts/i.test(v.title);
  });
  if (eligible.some(v => v.category)) return chooseCategory(eligible, history,
    recent.length || !last ? recent : [categoryOf(last)], reserved);
  const rank = (v: Clip) => {
    const seen = history.indexOf(v.videoId);
    if (seen >= 0) return 100 + seen;
    const age = (now - Date.parse(v.publishedAt)) / DAY;
    return Math.floor(age) * 2 + (last?.channelTitle === v.channelTitle ? 1 : 0);
  };
  return eligible.sort((a,b) => rank(a) - rank(b) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];
}

export function loadRotation(): Promise<Clip[]> {
  const w = window as any;
  return new Promise(resolve => {
    const callbacks = w.__yt_news_callbacks ||= {};
    const id = 'rotation_' + Date.now() + '_' + Math.random().toString(36).slice(2);
    const timer = setTimeout(() => finish([]), 22000);
    function finish(videos: Clip[]) {
      clearTimeout(timer);
      delete callbacks[id];
      resolve(videos);
    }
    callbacks[id] = (data: { videos?: Clip[] }) => finish(Array.isArray(data?.videos) ? data.videos : []);
    try { w.AndroidBridge.fetchRotationFeed(id); } catch { finish([]); }
  });
}
