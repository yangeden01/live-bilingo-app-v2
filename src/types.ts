export interface SubtitleItem {
  id: string;
  timestamp: string;
  createdAt?: number;
  english: string;
  traditionalChinese: string;
  isFinal: boolean;
  stationUrl?: string; // Canonical stream URL of the radio station
  stationName?: string; // Human-readable radio station name
  confidence?: number;
  bookmarked?: boolean;
  audioTime?: number; // HTML5 audio element currentTime when released
  isInterim?: boolean; // Real-time streaming typing state
  isNative?: boolean; // Dispatched directly from native Android STT pipeline
  durationMs?: number; // Estimated spoken duration in ms
  startTimeOffsetMs?: number; // Relative start offset
  start?: number; // Relative start time in seconds within 30s batch
  end?: number; // Relative end time in seconds within 30s batch
  scheduledReleaseTime?: number; // Wall-clock timestamp aligned with audio playback
  batchId?: string; // Identifier for the 30s batch
}

export interface RadioStation {
  id: string;
  name: string;
  freq?: string;
  location: string;
  category: string;
  streamUrl: string;
  isCustom?: boolean;
}

export type PlaybackStatus = 'IDLE' | 'BUFFERING' | 'PLAYING' | 'PAUSED' | 'ERROR';

export type ReadingMode = 'system' | 'paper' | 'light' | 'dark';

export type ChineseVariant = 'traditional' | 'simplified';

export type SubtitleFontSize = 'small' | 'medium' | 'large' | 'xlarge';

export interface AndroidFile {
  path: string;
  name: string;
  language: string;
  content: string;
  category: 'manifest' | 'gradle' | 'ui' | 'viewmodel' | 'stt' | 'player' | 'model';
}

export interface StreamStats {
  sttConnected: boolean;
  deepgramModel: string;
  geminiModel: string;
  bufferedDuration: number;
  totalSubtitlesCount: number;
}

export type ContentSourceMode = 'radio' | 'youtube' | 'live-video';

export interface YouTubeSubtitleItem {
  id: string;
  videoId: string;
  startMs: number;
  endMs: number;
  english: string;
  traditionalChinese: string;
}

export interface TranscriptSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface TranscriptResult {
  videoId: string;
  title?: string;
  durationSeconds?: number;
  language?: string;
  segments: TranscriptSegment[];
}

export interface CachedYouTubeData {
  version: number;
  videoId: string;
  title: string;
  duration: number;
  captionSource: string;
  subtitles: YouTubeSubtitleItem[];
  lastPlaybackPositionMs: number;
  createdAt: number;
  updatedAt: number;
}

export interface YouTubeSavedUrl {
  id: string;
  videoId: string;
  url: string;
  title: string;
  channelName?: string;
  savedAt: number;
  isLive?: boolean;
}

export type YouTubeErrorCode =
  | 'INVALID_YOUTUBE_URL'
  | 'VIDEO_UNAVAILABLE'
  | 'CAPTIONS_NOT_AVAILABLE'
  | 'TRANSCRIPT_FETCH_FAILED'
  | 'TRANSLATION_FAILED'
  | 'PLAYER_LOAD_FAILED'
  | 'YOUTUBE_API_UNAVAILABLE';

export type YouTubeNewsCategory =
  | 'News'
  | 'TED'
  | 'Technology'
  | 'Entertainment'
  | 'Knowledge'
  | 'Business'
  | 'TalkShow'
  | 'World'
  | 'US'
  | 'Breaking';

export interface YouTubeNewsVideo {
  videoId: string;
  title: string;
  titleZh?: string;
  channelTitle: string;
  channelId?: string;
  publishedAt: string;
  publishedRelative: string;
  durationFormatted: string;
  durationSeconds: number;
  thumbnailUrl: string;
  hasCaptions: boolean;
  captionBadge: string;
  category: YouTubeNewsCategory;
}

export interface YouTubeNewsResponse {
  success: boolean;
  videos: YouTubeNewsVideo[];
  cached?: boolean;
  timestamp?: number;
  publishedAfter?: string;
  code?: string;
  message?: string;
}

export type RewardType = 'vip_pass' | 'ai_analysis' | 'export_notes' | 'unlimited_tts';

export interface RewardFeatureInfo {
  title: string;
  description: string;
  badge: string;
  icon: string;
  durationText: string;
  /** 播放廣告前的說明對話框用：看完廣告會得到什麼 */
  rewardText: string;
}

export const APP_VERSION = 'v2.7.5';
