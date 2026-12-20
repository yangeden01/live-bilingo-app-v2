export interface SharedVideo {
  url: string;
  title?: string;
  /** 只有「日月記得」帶標記進來時才是 true：這一次直接以全螢幕播放。 */
  fullscreen: boolean;
}

/** 解析 AndroidBridge.consumeSharedYouTubeUrl() 的內容；沒有標記（YouTube 分享、舊版外殼）一律不進全螢幕。 */
export const parseSharedVideo = (raw: string): SharedVideo => {
  try {
    const parsed = JSON.parse(raw);
    return { url: parsed?.url || '', title: parsed?.title || undefined, fullscreen: parsed?.fullscreen === true };
  } catch (_) {
    return { url: raw, fullscreen: false };
  }
};

/** 全螢幕還沒有任何字幕時要說的話；已有字幕或影片不是這次帶進來的就不顯示。 */
export const sharedVideoNote = (
  isSharedVideo: boolean, status: string, subtitleCount: number, isLive: boolean
): string | null => {
  if (!isSharedVideo || subtitleCount > 0) return null;
  if (isLive || status === 'error') return '這支影片沒有可用的字幕';
  return '雙語字幕準備中…';
};
