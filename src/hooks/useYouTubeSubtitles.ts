import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { YouTubeSubtitleItem, YouTubeErrorCode } from '../types';
import { getCachedYouTubeData, saveCachedYouTubeData } from '../utils/youtubeCache';
import { captionIndexAt, normalizeCaptionSegments } from '../utils/captionNormalizer';
import { getApiUrl } from '../utils/apiUrl';
import { safeApiFetch } from '../utils/safeFetch';

import { BATCH_SIZE, translateCaptionBatch } from '../utils/captionBatch';

async function fetchTranscript(targetVideoId: string) {
  let data: any = null;

  const isAndroidBridgeAvailable = typeof (window as any).AndroidBridge?.fetchYouTubeTranscript === 'function';

  if (isAndroidBridgeAvailable) {
    console.log(`[YouTubeTranscript] Fetching via AndroidBridge for ${targetVideoId}`);
    data = await new Promise((resolve) => {
      const callbackId = 'yt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      (window as any).__yt_callbacks = (window as any).__yt_callbacks || {};

      const timeoutTimer = setTimeout(() => {
        if ((window as any).__yt_callbacks?.[callbackId]) {
          delete (window as any).__yt_callbacks[callbackId];
          console.warn(`[YouTubeTranscript] Native bridge timeout for ${targetVideoId}`);
          resolve({
            success: false,
            code: 'TRANSCRIPT_FETCH_FAILED',
            message: 'Android 原生字幕擷取超時 (Native bridge timeout)',
          });
        }
      }, 15000);

      (window as any).__yt_callbacks[callbackId] = (result: any) => {
        clearTimeout(timeoutTimer);
        const count = result?.result?.segments?.length || 0;
        console.log(`[YouTubeTranscript] Native bridge returned for ${targetVideoId}. Success: ${result?.success}, Segments: ${count}`);
        resolve(result);
      };

      try {
        (window as any).AndroidBridge.fetchYouTubeTranscript(targetVideoId, callbackId);
      } catch (e: any) {
        clearTimeout(timeoutTimer);
        delete (window as any).__yt_callbacks[callbackId];
        console.error('[YouTubeTranscript] Failed to call AndroidBridge.fetchYouTubeTranscript:', e);
        resolve({
          success: false,
          code: 'TRANSCRIPT_FETCH_FAILED',
          message: `調用原生介面失敗: ${e?.message || e}`,
        });
      }
    });
  } else {
    const transcriptUrl = getApiUrl(`/api/youtube/transcript?videoId=${encodeURIComponent(targetVideoId)}`);
    const res = await safeApiFetch<any>(transcriptUrl);
    data = res.data;
  }

  return data;
}

async function translateBatch(batch: YouTubeSubtitleItem[], cancelled: () => boolean): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const items = batch.map((b) => ({ id: b.id, text: b.english }));

  // 1. Android Native Bridge: bypasses Cloud Run cookie authentication wall in production APK
  const isAndroidTranslateAvailable =
    typeof (window as any).AndroidBridge?.batchTranslate === 'function';

  if (isAndroidTranslateAvailable) {
    try {
      const send = async (request: typeof items) => {
        const response = new Map<string, string>();
        const data: any = await new Promise((resolve) => {
          const callbackId = 'tr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
          (window as any).__yt_translate_callbacks = (window as any).__yt_translate_callbacks || {};

          const timeoutTimer = setTimeout(() => {
            if ((window as any).__yt_translate_callbacks?.[callbackId]) {
              delete (window as any).__yt_translate_callbacks[callbackId];
              console.warn('[useYouTubeSubtitles] Native bridge batchTranslate timeout');
              resolve(null);
            }
          }, 15000);

          (window as any).__yt_translate_callbacks[callbackId] = (result: any) => {
            clearTimeout(timeoutTimer);
            resolve(result);
          };

          try {
            (window as any).AndroidBridge.batchTranslate(JSON.stringify(request), callbackId);
          } catch (bridgeErr) {
            clearTimeout(timeoutTimer);
            delete (window as any).__yt_translate_callbacks[callbackId];
            console.error('[useYouTubeSubtitles] Failed to call AndroidBridge.batchTranslate:', bridgeErr);
            resolve(null);
          }
        });

        if (data && data.success && Array.isArray(data.translations)) {
          for (const item of data.translations) {
            if (item.id && item.traditionalChinese) {
              response.set(item.id, item.traditionalChinese);
            }
          }
        }
        return response;
      };
      return await translateCaptionBatch(items, send, cancelled);
    } catch (bridgeException) {
      console.warn('[useYouTubeSubtitles] Android translation failed:', bridgeException);
      return map;
    }
  }

  // 2. Web Backend Endpoint /api/youtube/batch-translate (Gemini API server-side translation)
  try {
    const payload = { items };
    const translateUrl = getApiUrl('/api/youtube/batch-translate');
    const tRes = await safeApiFetch<any>(translateUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const tData = tRes.data;
    if (tData && tData.success && Array.isArray(tData.translations)) {
      for (const item of tData.translations) {
        if (item.id && item.traditionalChinese) {
          map.set(item.id, item.traditionalChinese);
        }
      }
    }
    if (map.size > 0) {
      return map;
    }
  } catch (e) {
    console.warn('[useYouTubeSubtitles] Web backend batch translation warning:', e);
  }

  return map;
}

export type PreparedVideo = { videoId: string; data?: any; translations?: Map<string, string> };

export function validTiming(items: YouTubeSubtitleItem[], duration: number) {
  return items.length > 0 && items[0].startMs <= 30000 &&
    (!duration || (duration <= 1800 && items[items.length - 1].endMs >= duration * 600 &&
      items[items.length - 1].endMs <= duration * 1000 + 20000)) &&
    items.every((s, i) => s.endMs > s.startMs && (!i || s.startMs >= items[i - 1].startMs));
}

export async function prepareVideo(videoId: string, cancelled: () => boolean): Promise<PreparedVideo | null> {
  const cached = getCachedYouTubeData(videoId);
  if (cached?.captionSource === 'english-audio' && validTiming(cached.subtitles, cached.duration) &&
      cached.subtitles.every(s => s.traditionalChinese?.trim())) return { videoId };

  const data = await fetchTranscript(videoId);
  if (cancelled() || !data?.success || data.result?.englishAudio !== true) return null;
  const items = normalizeCaptionSegments(videoId, data.result.segments || []);
  if (!validTiming(items, data.result.durationSeconds || 0)) return null;
  const first = items.slice(0, BATCH_SIZE);
  const translations = await translateBatch(first, cancelled);
  return first.every(s => translations.get(s.id)?.trim()) ? { videoId, data, translations } : null;
}

export interface YouTubeSubtitlesState {
  subtitles: YouTubeSubtitleItem[];
  activeSubtitleId: string | null;
  activeSubtitleIndex: number;
  status: 'idle' | 'loading' | 'translating' | 'ready' | 'error';
  title: string;
  duration: number;
  progress: {
    translated: number;
    total: number;
    percent: number;
    message?: string;
  };
  error: {
    code: YouTubeErrorCode;
    message: string;
  } | null;
  retry: () => void;
}

export function useYouTubeSubtitles(
  videoId: string | null,
  currentTimeSeconds: number,
  englishOnly = false,
  prepared?: { current: PreparedVideo | null }
): YouTubeSubtitlesState {
  const [subtitles, setSubtitles] = useState<YouTubeSubtitleItem[]>([]);
  const [activeSubtitleId, setActiveSubtitleId] = useState<string | null>(null);
  const [activeSubtitleIndex, setActiveSubtitleIndex] = useState<number>(-1);
  const [status, setStatus] = useState<'idle' | 'loading' | 'translating' | 'ready' | 'error'>('idle');
  const [title, setTitle] = useState<string>('');
  const [duration, setDuration] = useState<number>(0);
  const [progress, setProgress] = useState<{ translated: number; total: number; percent: number; message?: string }>({
    translated: 0,
    total: 0,
    percent: 0,
    message: '',
  });
  const [error, setError] = useState<{ code: YouTubeErrorCode; message: string } | null>(null);

  // Cancellation token for videoId changes
  const activeVideoIdRef = useRef<string | null>(videoId);


  const loadSubtitles = useCallback(async (targetVideoId: string) => {
    activeVideoIdRef.current = targetVideoId;
    setError(null);
    setSubtitles([]);
    setActiveSubtitleId(null);
    setActiveSubtitleIndex(-1);
    setProgress({ translated: 0, total: 100, percent: 15, message: '正在擷取影片英文字幕...' });

    // 1. Check local persistent cache first
    const cached = getCachedYouTubeData(targetVideoId);
    if (cached && (!englishOnly || cached.captionSource === 'english-audio') && cached.subtitles && cached.subtitles.length > 0) {
      if (activeVideoIdRef.current !== targetVideoId) return;
      setSubtitles(cached.subtitles);
      setTitle(cached.title || 'YouTube Video');
      setDuration(cached.duration || 0);
      setProgress({
        translated: cached.subtitles.length,
        total: cached.subtitles.length,
        percent: 100,
        message: '雙語字幕已準備就緒 100%',
      });
      setStatus('ready');
      return;
    }

    // 2. Fetch transcript from provider (Prefer Android Native Bridge when running inside Android APK)
    setStatus('loading');
    try {
      const ready = englishOnly && prepared?.current?.videoId === targetVideoId ? prepared.current : null;
      const data = ready?.data ?? await fetchTranscript(targetVideoId);

      if (activeVideoIdRef.current !== targetVideoId) return;

      if (!data || !data.success || !data.result) {
        const errCode: YouTubeErrorCode = data?.code || 'TRANSCRIPT_FETCH_FAILED';
        const errMsg = data?.message || '無法取得影片英文字幕 (No captions found)';
        setError({ code: errCode, message: errMsg });
        setStatus('error');
        return;
      }

      if (englishOnly && data.result.englishAudio !== true) {
        setError({ code: 'CAPTIONS_NOT_AVAILABLE', message: '無法確認英文原音，輪播將跳過' });
        setStatus('error');
        return;
      }

      const rawSegments = data.result.segments || [];
      const videoTitle = data.result.title || 'YouTube Video';
      const videoDuration = data.result.durationSeconds || 0;

      setTitle(videoTitle);
      setDuration(videoDuration);

      if (rawSegments.length === 0) {
        try {
          fetch(getApiUrl('/api/youtube/report-no-caption'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videoId: targetVideoId }),
          }).catch(() => {});
          const stored = localStorage.getItem('bilingo_no_caption_blacklist');
          const list = stored ? JSON.parse(stored) : [];
          if (!list.includes(targetVideoId)) {
            list.push(targetVideoId);
            localStorage.setItem('bilingo_no_caption_blacklist', JSON.stringify(list));
          }
        } catch (_) {}

        setError({
          code: 'CAPTIONS_NOT_AVAILABLE',
          message: '此影片未提供英文字幕 (English captions are not available)',
        });
        setStatus('error');
        return;
      }

      // 3. Normalize fragmented segments into natural sentences with exact timing
      const normalizedItems = normalizeCaptionSegments(targetVideoId, rawSegments);
      if (normalizedItems.length === 0) {
        setError({
          code: 'CAPTIONS_NOT_AVAILABLE',
          message: '無法解析有效的字幕句型 (Could not parse subtitle sentences)',
        });
        setStatus('error');
        return;
      }

      const totalSentences = normalizedItems.length;
      setProgress({
        translated: 0,
        total: totalSentences,
        percent: 35,
        message: `已解析英文字幕 (${totalSentences} 句)，準備雙語翻譯...`,
      });
      setStatus('translating');

      // Create chunks for batch translation
      const batches: YouTubeSubtitleItem[][] = [];
      for (let i = 0; i < totalSentences; i += BATCH_SIZE) {
        batches.push(normalizedItems.slice(i, i + BATCH_SIZE));
      }

      // 4. Batch 1: Immediate translation for progressive availability
      const firstBatch = batches[0];
      const allSubtitlesState = [...normalizedItems];

      const cancelled = () => activeVideoIdRef.current !== targetVideoId;
      const firstTranslations = ready?.translations ?? await translateBatch(firstBatch, cancelled);
      if (activeVideoIdRef.current !== targetVideoId) return;

      // Apply first batch translations
      for (let i = 0; i < firstBatch.length; i++) {
        const item = allSubtitlesState[i];
        const translated = firstTranslations.get(item.id);
        if (translated) {
          item.traditionalChinese = translated;
        }
      }

      // Progressive availability: unlock playback & reading immediately!
      const firstPercent = Math.min(100, Math.round(35 + (firstBatch.length / totalSentences) * 65));
      setSubtitles([...allSubtitlesState]);
      setProgress({
        translated: firstBatch.length,
        total: totalSentences,
        percent: firstPercent,
        message: `雙語字幕生成中 (${firstBatch.length}/${totalSentences})...`,
      });
      setStatus('ready');

      // 5. Translate remaining batches progressively in the background
      let translatedSoFar = firstBatch.length;
      for (let bIndex = 1; bIndex < batches.length; bIndex++) {
        if (activeVideoIdRef.current !== targetVideoId) return;

        const currentBatch = batches[bIndex];
        const translations = await translateBatch(currentBatch, cancelled);
        if (activeVideoIdRef.current !== targetVideoId) return;

        const startIndex = bIndex * BATCH_SIZE;
        for (let j = 0; j < currentBatch.length; j++) {
          const targetIndex = startIndex + j;
          if (targetIndex < allSubtitlesState.length) {
            const translated = translations.get(allSubtitlesState[targetIndex].id);
            if (translated) {
              allSubtitlesState[targetIndex].traditionalChinese = translated;
            }
          }
        }

        translatedSoFar += currentBatch.length;
        const curPercent = Math.min(100, Math.round(35 + (translatedSoFar / totalSentences) * 65));
        setSubtitles([...allSubtitlesState]);
        setProgress({
          translated: translatedSoFar,
          total: totalSentences,
          percent: curPercent,
          message: curPercent >= 100
            ? '雙語字幕準備完成 100%'
            : `雙語字幕翻譯中 (${translatedSoFar}/${totalSentences})...`,
        });
      }

      // 6. When all batches finish, save to persistent cache
      if (activeVideoIdRef.current === targetVideoId && allSubtitlesState.every(s => s.traditionalChinese?.trim())) {
        saveCachedYouTubeData(
          targetVideoId,
          videoTitle,
          videoDuration,
          allSubtitlesState,
          data.result.englishAudio === true ? 'english-audio' : 'youtube-timedtext'
        );
      }
    } catch (err: any) {
      if (activeVideoIdRef.current !== targetVideoId) return;
      console.error('[useYouTubeSubtitles] Error in loadSubtitles:', err);
      setError({
        code: 'TRANSCRIPT_FETCH_FAILED',
        message: err?.message || '載入影片字幕時發生異常 (Failed to load captions)',
      });
      setStatus('error');
    }
  }, [englishOnly, prepared]);

  // Trigger load when videoId changes
  useEffect(() => {
    if (!videoId) {
      setStatus('idle');
      setSubtitles([]);
      setActiveSubtitleId(null);
      setActiveSubtitleIndex(-1);
      setError(null);
      return;
    }

    loadSubtitles(videoId);
    return () => { activeVideoIdRef.current = null; };
  }, [videoId, loadSubtitles]);

  // Also sync immediately when cached or newly translated subtitles arrive.
  useEffect(() => {
    const index = captionIndexAt(subtitles, Math.round(currentTimeSeconds * 1000));
    setActiveSubtitleIndex(index);
    setActiveSubtitleId(subtitles[index]?.id ?? null);
  }, [currentTimeSeconds, subtitles]);

  return {
    subtitles,
    activeSubtitleId,
    activeSubtitleIndex,
    status: activeVideoIdRef.current === videoId ? status : 'loading' as const,
    title,
    duration,
    progress,
    error,
    retry: () => {
      if (videoId) loadSubtitles(videoId);
    },
  };
}
