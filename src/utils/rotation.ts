export interface Clip {
  videoId: string;
  title: string;
  channelTitle: string;
  channelId?: string;
  publishedAt: string;
}

export function channelKey(clip: Clip) {
  return clip.channelId || clip.channelTitle.trim().toLowerCase();
}

export function pickClip(pool: Clip[], history: string[], failed: Set<string>, current: string, now: number, blocked: Record<string, string> = {}) {
  const last = pool.find(v => v.videoId === current);
  const eligible = pool.filter(v => {
    if (Object.hasOwn(blocked, channelKey(v))) return false;
    const age = now - Date.parse(v.publishedAt);
    return /^[\w-]{11}$/.test(v.videoId) && v.videoId !== current && !failed.has(v.videoId)
      && age >= 0 && age <= 7 * 86400000 && !/\blive\b|#shorts/i.test(v.title);
  });
  const rank = (v: Clip) => {
    const seen = history.indexOf(v.videoId);
    if (seen >= 0) return 100 + seen;
    const age = (now - Date.parse(v.publishedAt)) / 86400000;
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
