/**
 * YouTube URL Parser and Validator
 * Extracts and validates 11-character YouTube video IDs from various URL formats.
 */

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeVideoId(input: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();

  // If it's already a raw 11-character video ID
  if (YOUTUBE_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  // Handle URL strings
  try {
    // If protocol is missing, add https:// to allow URL parsing
    const urlString = trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed
      : `https://${trimmed}`;

    const url = new URL(urlString);
    const host = url.hostname.toLowerCase();

    // 1. youtu.be/VIDEO_ID
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const pathSegments = url.pathname.split('/').filter(Boolean);
      const id = pathSegments[0]?.split('?')[0];
      if (id && YOUTUBE_ID_REGEX.test(id)) {
        return id;
      }
    }

    // 2. youtube.com domains (including m.youtube.com, music.youtube.com, youtube-nocookie.com)
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      // 2a. /watch?v=VIDEO_ID
      const v = url.searchParams.get('v');
      if (v && YOUTUBE_ID_REGEX.test(v)) {
        return v;
      }

      // 2b. /live/VIDEO_ID (YouTube Live stream format)
      const liveMatch = url.pathname.match(/\/live\/([a-zA-Z0-9_-]{11})/i);
      if (liveMatch && YOUTUBE_ID_REGEX.test(liveMatch[1])) {
        return liveMatch[1];
      }

      // 2c. /shorts/VIDEO_ID
      const shortsMatch = url.pathname.match(/\/shorts\/([a-zA-Z0-9_-]{11})/i);
      if (shortsMatch && YOUTUBE_ID_REGEX.test(shortsMatch[1])) {
        return shortsMatch[1];
      }

      // 2d. /embed/VIDEO_ID
      const embedMatch = url.pathname.match(/\/embed\/([a-zA-Z0-9_-]{11})/i);
      if (embedMatch && YOUTUBE_ID_REGEX.test(embedMatch[1])) {
        return embedMatch[1];
      }

      // 2e. /v/VIDEO_ID or /e/VIDEO_ID
      const vMatch = url.pathname.match(/\/(?:v|e)\/([a-zA-Z0-9_-]{11})/i);
      if (vMatch && YOUTUBE_ID_REGEX.test(vMatch[1])) {
        return vMatch[1];
      }

      // 2f. Any path segment containing an 11-char ID
      const pathSegments = url.pathname.split('/').filter(Boolean);
      for (const seg of pathSegments) {
        if (YOUTUBE_ID_REGEX.test(seg)) {
          return seg;
        }
      }
    }
  } catch {
    // If URL constructor fails, attempt regex fallback
  }

  // Fallback regex pattern across text (supports youtu.be, /live/, /shorts/, /embed/, /watch?v=)
  const match = trimmed.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:embed\/|v\/|e\/|shorts\/|live\/|watch\?v=|watch\?.+?&v=))([a-zA-Z0-9_-]{11})/i);
  if (match && YOUTUBE_ID_REGEX.test(match[1])) {
    return match[1];
  }

  return null;
}

/** 連結裡的開始秒數（t= 或 start=，例如 83、83s、1h2m3s）；沒有或看不懂就是 0，從頭播。 */
export function extractYouTubeStartSeconds(input: string): number {
  const value = input.match(/[?&#](?:t|start)=([0-9hms]+)/i)?.[1];
  const m = value?.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
}
