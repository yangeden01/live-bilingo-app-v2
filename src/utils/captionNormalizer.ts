import { TranscriptSegment, YouTubeSubtitleItem } from '../types';

/**
 * Decodes common HTML / XML entities returned by YouTube timedtext.
 */
export function decodeHtmlEntities(text: string): string {
  if (!text) return '';
  return text
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&#38;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips bracketed sound effects like [♪♪♪], [Music], [Applause], [laughter].
 * Returns cleaned text, or empty string if segment was purely sound effect.
 */
export function cleanSoundEffects(text: string): string {
  if (!text) return '';
  const decoded = decodeHtmlEntities(text);
  // Remove standalone musical symbols: ♪, ♫
  const withoutMusicSymbols = decoded.replace(/[♪♫]/g, '').trim();
  // If segment is strictly [Music], [Applause], [Cheering], etc.
  if (/^\[?(?:music|applause|laughter|laughing|cheering|silence|beep|inaudible)\]?[.\?!,:;\s]*$/i.test(withoutMusicSymbols)) {
    return '';
  }
  return withoutMusicSymbols;
}

/**
 * Normalizes fragmented YouTube caption segments into complete, natural sentences
 * while strictly preserving original start and end timestamps.
 * 
 * Rules:
 * 1. startMs = first fragment startMs
 * 2. endMs = last fragment endMs
 * 3. Never invent timestamps.
 */
export function normalizeCaptionSegments(
  videoId: string,
  rawSegments: TranscriptSegment[]
): YouTubeSubtitleItem[] {
  if (!rawSegments || rawSegments.length === 0) return [];

  const items: YouTubeSubtitleItem[] = [];
  let currentGroup: TranscriptSegment[] = [];

  const flushGroup = () => {
    if (currentGroup.length === 0) return;
    const combinedText = currentGroup
      .map((s) => cleanSoundEffects(s.text))
      .filter(Boolean)
      .join(' ')
      .trim();

    if (combinedText) {
      const firstSegment = currentGroup[0];
      const lastSegment = currentGroup[currentGroup.length - 1];
      const id = `${videoId}_${items.length + 1}`;

      items.push({
        id,
        videoId,
        startMs: firstSegment.startMs,
        endMs: Math.max(lastSegment.endMs, firstSegment.startMs + 500),
        english: combinedText,
        traditionalChinese: '', // Filled during batch translation
      });
    }

    currentGroup = [];
  };

  for (let i = 0; i < rawSegments.length; i++) {
    const segment = rawSegments[i];
    const cleanedText = cleanSoundEffects(segment.text);

    // Skip pure noise segments if not currently accumulating
    if (!cleanedText && currentGroup.length === 0) {
      continue;
    }

    // Check pause between segments (> 1500ms suggests a natural sentence break)
    if (currentGroup.length > 0) {
      const prevSegment = currentGroup[currentGroup.length - 1];
      const gapMs = segment.startMs - prevSegment.endMs;
      if (gapMs > 1500) {
        flushGroup();
      }
    }

    // Split at real cue boundaries, even when the provider's cues overlap.
    const first = currentGroup[0];
    const length = currentGroup.reduce((n, cue) => n + cue.text.length + 1, 0);
    if (first && (segment.endMs - first.startMs > 8500 ||
        segment.startMs - first.startMs >= 7000 || length + cleanedText.length > 120)) {
      flushGroup();
    }
    currentGroup.push(segment);
    const span = segment.endMs - currentGroup[0].startMs;
    if (/[.!?]['"]?$/.test(cleanedText) || (span >= 5000 && /[,;:]$/.test(cleanedText))) {
      flushGroup();
    }
  }

  flushGroup();
  return items;
}

// The most recent start wins. Overlapping rolling captions can outlive the next cue.
export function captionIndexAt(list: Pick<TranscriptSegment, 'startMs' | 'endMs'>[], ms: number) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (list[mid].startMs <= ms) lo = mid + 1;
    else hi = mid;
  }
  const index = lo - 1;
  return index >= 0 && ms <= list[index].endMs + 1500 ? index : -1;
}
