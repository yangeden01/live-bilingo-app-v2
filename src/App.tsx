// Live Bilingo Radio App v1.6.5 - MediaSession & Offline Background Audio Fix
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { SubtitleItem, PlaybackStatus, RadioStation, ReadingMode, ChineseVariant, SubtitleFontSize, ContentSourceMode, APP_VERSION } from './types';
import { AudioPlayerController } from './components/AudioPlayerController';
import { Material3AndroidFrame } from './components/Material3AndroidFrame';
import { YouTubeBilingualView } from './components/YouTubeBilingualView';
import { AndroidCodeExplorer } from './components/AndroidCodeExplorer';
import { StationManagerModal } from './components/StationManagerModal';
import { DictionaryModal } from './components/DictionaryModal';
import { SleepTimerModal } from './components/SleepTimerModal';
import { useSleepTimer } from './hooks/useSleepTimer';
import { SttLatencyDebugPanel } from './components/SttLatencyDebugPanel';
import { getApiUrl } from './utils/apiUrl';
import { safeApiFetch } from './utils/safeFetch';
import { vibrateGitPushSuccess, vibrateZipExportSuccess, vibrateDetentTick } from './utils/haptics';
import { sanitizeTranscriptText, isHallucinationLoop } from './utils/textSanitizer';
import { getPersistentItem, setPersistentItem } from './utils/persistentStorage';
import { useReadingModeSnapDetent } from './hooks/useReadingModeSnapDetent';
import { isStationUrlMatch } from './utils/stationHelper';
import { useBackHandler } from './utils/backHandler';
import { applyUiChineseVariant } from './utils/uiChineseVariant';
import { convertChinese } from './utils/chineseConverter';
import { Radio, Tv, Code2, Smartphone, Cpu, CheckCircle2, Sparkles, Volume2, ShieldCheck, Download, ListMusic, BookOpen, RefreshCw, Copy, Play, Pause, Sun, Moon, Bell, Power, ArrowUp, ArrowDown, Repeat, ChevronDown, Check } from 'lucide-react';

const DEFAULT_STATIONS: RadioStation[] = [
  {
    id: 'us-west-public-talk',
    name: '美西公共時事談話',
    freq: '加州地方時事',
    location: '加州舊金山灣區 (美西地區)',
    category: '美國西岸時事與公共訪談 (US West Coast Talk)',
    streamUrl: 'https://streams.kqed.org/kqedradio.mp3',
  },
  {
    id: 'us-midwest-news-talk',
    name: '中西部深度時事廣播',
    freq: '中西部深度專題',
    location: '伊利諾州芝加哥 (中西部)',
    category: '美國中西部時事與焦點訪談 (US Midwest Talk)',
    streamUrl: 'https://wbez.streamguys1.com/wbez128.mp3',
  },
  {
    id: 'us-northeast-public-news',
    name: '美東北公共英語新聞',
    freq: '新英格蘭生活時事',
    location: '新罕布夏康科德 (美東北)',
    category: '美國東北公共時事與生活英語 (US Northeast Talk)',
    streamUrl: 'https://nhpr.streamguys1.com/nhpr.mp3',
  },
  {
    id: 'us-national-public-talk',
    name: '全美綜合時事聯播',
    freq: '全美聯播新聞',
    location: '華盛頓哥倫比亞特區 (首都 / 全美)',
    category: '全美綜合時事與深度新聞 (US National Talk)',
    streamUrl: 'https://npr-ice.streamguys1.com/live.mp3',
  },
  {
    id: 'uk-global-english-news',
    name: '英國國際英語新聞',
    freq: '全球國際時事',
    location: '英國倫敦 (國際廣播)',
    category: '英國國際新聞與全球時事 (UK Global Talk)',
    streamUrl: 'https://stream.live.vc.bbcmedia.co.uk/bbc_world_service',
  },
  {
    id: 'us-finance-news-talk',
    name: '全美財經新聞訪談',
    freq: '商業財經焦點',
    location: '紐約曼哈頓 (財經中心)',
    category: '全美商業財經與市場焦點 (US Finance Talk)',
    streamUrl: 'https://stream.revma.ihrhls.com/zc4732',
  },
];

const canSendFeedback = typeof window !== 'undefined' && typeof (window as any).AndroidBridge?.openFeedback === 'function';
// 大括號裡的由 MainScreen.kt 的 openFeedback 填；收件人也寫在那裡
const FEEDBACK_TEXTS = [
  'Bilingo Video 自用版 {version} 意見回饋',
  '請寫下你遇到的問題或建議：\n\n\n\n---\n以下資料方便查問題，不想提供可以刪掉。\nApp 版本：{version}\n手機：{phone}\nAndroid：{android}',
  '找不到郵件 App，已複製信箱 {email}',
];

export default function App() {
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  });
  const [isInitializing, setIsInitializing] = useState(true);
  const [initProgress, setInitProgress] = useState(20);
  const [initStatusText, setInitStatusText] = useState('初始化系統模組...');

  const [activeTab, setActiveTab] = useState<'app' | 'code' | 'api'>('app');
  const [contentSource, setContentSource] = useState<ContentSourceMode>(() => {
    const saved = getPersistentItem('active_content_source') as ContentSourceMode;
    if (saved === 'live-video') return 'radio';
    return saved || 'radio';
  });
  const [widgetTimerRequest, setWidgetTimerRequest] = useState(0);
  useEffect(() => {
    const consume = () => {
      if (!(window as any).AndroidBridge?.consumeVideoTimerWidget?.()) return;
      setActiveTab('app');
      setWidgetTimerRequest(n => n + 1);
    };
    window.addEventListener('video-timer-widget', consume);
    consume();
    return () => window.removeEventListener('video-timer-widget', consume);
  }, []);
  const [isModeDropdownOpen, setIsModeDropdownOpen] = useState(false);
  const modeDropdownRef = useRef<HTMLDivElement>(null);

  // Close mode dropdown when clicking or touching outside
  useEffect(() => {
    if (!isModeDropdownOpen) return;
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      if (modeDropdownRef.current && !modeDropdownRef.current.contains(e.target as Node)) {
        setIsModeDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [isModeDropdownOpen]);
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackStatus>('IDLE');
  const playbackStatusRef = useRef<PlaybackStatus>(playbackStatus);
  const [sttConnected, setSttConnected] = useState(false);

  useEffect(() => {
    playbackStatusRef.current = playbackStatus;
    if (playbackStatus !== 'PLAYING' && playbackStatus !== 'BUFFERING') {
      setInterimSubtitle(null);
    }
  }, [playbackStatus]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    console.log('[App Init] Initializing App state...');

    let isMounted = true;

    // Hard safety timer: forced unlock after 1200ms max so splash overlay NEVER hangs permanently
    const safetyTimer = setTimeout(() => {
      if (isMounted) {
        console.warn('[App Init] Safety timeout reached. Forcing isInitializing = false');
        setInitProgress(100);
        setIsInitializing(false);
      }
    }, 1200);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      console.log('[App Init] Device offline on initial load');
      setIsOnline(false);
      setInitProgress(100);
      setInitStatusText('離線/航空模式中...');
      setIsInitializing(false);
      clearTimeout(safetyTimer);
      return;
    }

    const timer1 = setTimeout(() => {
      if (!isMounted) return;
      setInitProgress(60);
      setInitStatusText('連接雙語廣播與字幕串流...');
    }, 150);

    const timer2 = setTimeout(() => {
      if (!isMounted) return;
      setInitProgress(90);
      setInitStatusText('載入電台清單與語音對齊模組...');
    }, 350);

    const timer3 = setTimeout(() => {
      if (!isMounted) return;
      setInitProgress(100);
      setIsInitializing(false);
      clearTimeout(safetyTimer);
      console.log('[App Init] Initialization complete successfully');
    }, 550);

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
    };
  }, []);

  // Git Push & Server Build Haptic Vibration Notification
  const [gitUpdateToast, setGitUpdateToast] = useState<{ commit?: string; time: number } | null>(null);

  useEffect(() => {
    let lastBuildTime = 0;
    let lastCommit = '';
    let isInitialCheck = true;

    const checkServerVersion = async () => {
      try {
        const res = await safeApiFetch<{ buildTime?: number; commit?: string; version?: string }>('/api/version', { cache: 'no-store' });
        if (res.ok && res.data) {
          const currentBuildTime = Number(res.data.buildTime || 0);
          const currentCommit = String(res.data.commit || '');

          if (currentBuildTime > 0 || currentCommit) {
            const hasChanged = (lastBuildTime > 0 && currentBuildTime > 0 && currentBuildTime !== lastBuildTime) ||
                              (lastCommit && currentCommit && currentCommit !== 'dev' && currentCommit !== lastCommit);

            if (!isInitialCheck && hasChanged) {
              console.log('[Haptics] 🚀 New Git Push build deployed! Triggering vibration alert... (Commit: ' + currentCommit + ')');
              vibrateGitPushSuccess();
              setGitUpdateToast({ commit: currentCommit, time: Date.now() });
              setTimeout(() => setGitUpdateToast(null), 6000);
            }

            if (currentBuildTime > 0) lastBuildTime = currentBuildTime;
            if (currentCommit) lastCommit = currentCommit;
            isInitialCheck = false;
          }
        }
      } catch (e) {
        // ignore offline / network glitches
      }
    };

    // Initial check
    checkServerVersion();
    // Poll every 3 seconds for fast detection of new Git Push / Server updates
    const interval = setInterval(checkServerVersion, 3000);

    return () => clearInterval(interval);
  }, []);

  // Radio Station Management State
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');

  const isAndroidWebView = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /AndroidApp|wv|Android.*Version\/[0-9.]+/i.test(ua) || (window as any).Android !== undefined;
  }, []);

  const isInAppBrowser = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isLine = /Line/i.test(ua);
    const isFB = /FBAV|FBAN|FB_IAB/i.test(ua);
    const isIG = /Instagram/i.test(ua);
    const isWeChat = /MicroMessenger/i.test(ua);
    const isIframe = window.self !== window.top;
    return isLine || isFB || isIG || isWeChat || isIframe;
  }, []);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      console.log('[PWA] beforeinstallprompt event intercepted successfully');
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      console.log('[PWA] App successfully installed as WebAPK');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    if (window.matchMedia('(display-mode: standalone)').matches) {
      setIsInstalled(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setIsInstalled(true);
        }
        setDeferredPrompt(null);
      } catch (err) {
        setShowInstallModal(true);
      }
    } else {
      setShowInstallModal(true);
    }
  };

  const handleResetPwaAndReload = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
          await reg.unregister();
        }
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        for (const key of keys) {
          await caches.delete(key);
        }
      }
      window.location.href = window.location.origin + '/?pwa_reset=' + Date.now();
    } catch (e) {
      console.error('Failed to reset PWA:', e);
      window.location.reload();
    }
  };

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(window.location.href).then(() => {
      setCopyStatus('已複製網址！請至 Chrome「無痕分頁」貼上開啟即可一鍵安裝 PWA');
      setTimeout(() => setCopyStatus(''), 4000);
    }).catch(() => {
      setCopyStatus('複製失敗，請手動複製網址：' + window.location.href);
    });
  };

  // Notification Permission State for Android Pull-down Control Bar
  const [notificationGranted, setNotificationGranted] = useState<boolean>(true);
  const [showNotificationPrompt, setShowNotificationPrompt] = useState<boolean>(false);
  const [notifToastMessage, setNotifToastMessage] = useState<string>('');
  const [showExitModal, setShowExitModal] = useState<boolean>(false);

  // Check notification permission on startup (only show prompt if not granted & not previously dismissed)
  useEffect(() => {
    if (isInitializing) return;

    const checkCurrentPermission = () => {
      try {
        if (typeof window !== 'undefined') {
          if ((window as any).AndroidBridge?.isNotificationPermissionGranted) {
            return Boolean((window as any).AndroidBridge.isNotificationPermissionGranted());
          }
          if ('Notification' in window) {
            return Notification.permission === 'granted';
          }
        }
      } catch (e) {
        console.warn('Check notification permission notice:', e);
      }
      return true;
    };

    const isGranted = checkCurrentPermission();
    setNotificationGranted(isGranted);

    // If permission is already granted -> enter smoothly without disturbing the user!
    // If not granted -> show polite prompt once per session
    if (!isGranted) {
      const dismissed = sessionStorage.getItem('live_bilingo_notif_prompt_dismissed');
      if (!dismissed) {
        const timer = setTimeout(() => {
          setShowNotificationPrompt(true);
        }, 500);
        return () => clearTimeout(timer);
      }
    }
  }, [isInitializing]);

  // Listen for native Android notification permission results
  useEffect(() => {
    const handleNotifMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'NOTIFICATION_PERMISSION_RESULT') {
        const granted = Boolean(event.data.granted);
        setNotificationGranted(granted);
        if (granted) {
          setShowNotificationPrompt(false);
          setNotifToastMessage('✅ 通知權限已開啟！手機下拉選單控制列已就緒');
          setTimeout(() => setNotifToastMessage(''), 3500);
        }
      }
    };

    window.addEventListener('message', handleNotifMessage);
    return () => window.removeEventListener('message', handleNotifMessage);
  }, []);

  const handleRequestNotification = async () => {
    try {
      if ((window as any).AndroidBridge?.requestNotificationPermission) {
        (window as any).AndroidBridge.requestNotificationPermission();
      } else if ('Notification' in window) {
        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
          setNotificationGranted(true);
          setShowNotificationPrompt(false);
          setNotifToastMessage('✅ 通知權限已開啟！');
          setTimeout(() => setNotifToastMessage(''), 3000);
        }
      }
    } catch (e) {
      console.error('Request notification permission error:', e);
    }
  };

  const handleDismissNotificationPrompt = () => {
    try {
      sessionStorage.setItem('live_bilingo_notif_prompt_dismissed', 'true');
    } catch (e) {}
    setShowNotificationPrompt(false);
  };

  const [stations, setStations] = useState<RadioStation[]>(() => {
    try {
      const saved = getPersistentItem('live_bilingo_stations_v4');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length >= 5 && parsed.some((p: any) => p.id === 'us-west-public-talk')) {
          return parsed.map((s: RadioStation) => {
            if (s.streamUrl === 'https://nhpr.streamguys1.com/nhpr') {
              return { ...s, streamUrl: 'https://nhpr.streamguys1.com/nhpr.mp3' };
            }
            return s;
          });
        }
      }
    } catch (e) {}
    return DEFAULT_STATIONS;
  });

  const [activeStation, setActiveStation] = useState<RadioStation>(() => {
    try {
      const savedId = getPersistentItem('live_bilingo_active_station_id');
      const savedStations = getPersistentItem('live_bilingo_stations_v4');
      const stationList: RadioStation[] = savedStations ? JSON.parse(savedStations) : DEFAULT_STATIONS;
      if (savedId) {
        const found = stationList.find((s) => s.id === savedId);
        if (found) {
          if (found.streamUrl === 'https://nhpr.streamguys1.com/nhpr') {
            return { ...found, streamUrl: 'https://nhpr.streamguys1.com/nhpr.mp3' };
          }
          return found;
        }
      }
    } catch (e) {}
    return DEFAULT_STATIONS[0];
  });

  // Persist stations and activeStation ID to persistent storage whenever changed
  useEffect(() => {
    try {
      if (stations && stations.length > 0) {
        setPersistentItem('live_bilingo_stations_v4', JSON.stringify(stations));
        setPersistentItem('live_bilingo_stations', JSON.stringify(stations));
      }
    } catch (e) {}
  }, [stations]);

  useEffect(() => {
    try {
      if (activeStation?.id) {
        setPersistentItem('live_bilingo_active_station_id', activeStation.id);
      }
    } catch (e) {}
  }, [activeStation]);
  const [isStationModalOpen, setIsStationModalOpen] = useState(false);
  const [isDictOpen, setIsDictOpen] = useState(false);
  useBackHandler(showInstallModal, () => setShowInstallModal(false));
  useBackHandler(showNotificationPrompt, handleDismissNotificationPrompt);
  useBackHandler(showExitModal, () => setShowExitModal(false));
  useBackHandler(isModeDropdownOpen, () => setIsModeDropdownOpen(false));
  const [dictWord, setDictWord] = useState('');

  // Global Reading Mode State (Auto System + Ambient Light Sensor | Paper | Light | Dark)
  const [readingMode, setReadingMode] = useState<ReadingMode>(() => {
    try {
      const saved = getPersistentItem('radio_reading_mode');
      if (saved === 'system' || saved === 'paper' || saved === 'light' || saved === 'dark') {
        return saved;
      }
    } catch (e) {}
    return 'system';
  });

  // Global Chinese Variant State (Traditional / Simplified)
  const [chineseVariant, setChineseVariant] = useState<ChineseVariant>(() => {
    try {
      const saved = getPersistentItem('radio_chinese_variant');
      if (saved === 'traditional' || saved === 'simplified') return saved;
    } catch (e) {}
    return 'traditional';
  });

  // Global Subtitle Font Size State (small / medium / large / xlarge)
  const [subtitleFontSize, setSubtitleFontSize] = useState<SubtitleFontSize>(() => {
    try {
      const saved = getPersistentItem('radio_subtitle_font_size');
      if (saved === 'small' || saved === 'medium' || saved === 'large' || saved === 'xlarge') return saved;
    } catch (e) {}
    return 'small';
  });

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return true;
  });

  const [ambientLux, setAmbientLux] = useState<number | null>(null);

  useEffect(() => {
    try {
      setPersistentItem('radio_reading_mode', readingMode);
    } catch (e) {}
  }, [readingMode]);

  useEffect(() => {
    try {
      setPersistentItem('radio_chinese_variant', chineseVariant);
    } catch (e) {}
  }, [chineseVariant]);

  // 選簡體時整個介面一起換成簡體，不只字幕（BLG-06）
  useEffect(() => {
    applyUiChineseVariant(chineseVariant);
  }, [chineseVariant]);

  useEffect(() => {
    try {
      setPersistentItem('radio_subtitle_font_size', subtitleFontSize);
    } catch (e) {}
  }, [subtitleFontSize]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = (e: MediaQueryListEvent) => {
      setSystemPrefersDark(e.matches);
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleMediaChange);
    }

    let sensor: any = null;
    if ('AmbientLightSensor' in window) {
      try {
        // @ts-ignore
        sensor = new AmbientLightSensor();
        sensor.onreading = () => {
          if (typeof sensor.illuminance === 'number') {
            setAmbientLux(sensor.illuminance);
          }
        };
        sensor.onerror = () => {};
        sensor.start();
      } catch (e) {}
    }

    return () => {
      if (mediaQuery.removeEventListener) {
        mediaQuery.removeEventListener('change', handleMediaChange);
      }
      if (sensor) {
        try {
          sensor.stop();
        } catch (e) {}
      }
    };
  }, [readingMode]);

  const [currentHour, setCurrentHour] = useState<number>(() => {
    return new Date().getHours();
  });

  // Periodically check local time so auto theme switches smoothly at nightfall (e.g. 18:00 or 21:30)
  useEffect(() => {
    const updateHour = () => {
      setCurrentHour(new Date().getHours());
    };
    updateHour();
    const interval = setInterval(updateHour, 30000);
    return () => clearInterval(interval);
  }, []);

  const effectiveTheme = useMemo<'dark' | 'light' | 'paper'>(() => {
    if (readingMode === 'paper') return 'paper';
    if (readingMode === 'light') return 'light';
    if (readingMode === 'dark') return 'dark';

    // readingMode === 'system' (自動閱讀模式)
    // 1. Check ambient light sensor if available
    if (ambientLux !== null) {
      return ambientLux < 40 ? 'dark' : 'light';
    }
    // 2. Check system-level dark mode preference
    if (systemPrefersDark) {
      return 'dark';
    }
    // 3. Time-of-day automatic eye-protection: Evening / Night (18:00 to 07:00) defaults to DARK mode
    const isNightTime = currentHour >= 18 || currentHour < 7;
    if (isNightTime) {
      return 'dark';
    }
    return 'light';
  }, [readingMode, ambientLux, systemPrefersDark, currentHour]);

  const [isSleepTimerModalOpen, setIsSleepTimerModalOpen] = useState(false);

  const {
    sleepMinutes,
    remainingSeconds,
    selectSleepTimer,
    addMinutes,
  } = useSleepTimer({
    onTimerEnd: () => {
      // 1. Pause YouTube playback if running
      window.dispatchEvent(new CustomEvent('youtube-pause'));
      // 2. Pause radio playback if running
      if (playbackStatusRef.current === 'PLAYING' || playbackStatusRef.current === 'BUFFERING') {
        window.dispatchEvent(new CustomEvent('radio-toggle-play'));
      }
      setNotifToastMessage('🌙 睡眠定時結束，已自動停止播放');
      setTimeout(() => setNotifToastMessage(''), 4000);
    },
  });

  // CEFR difficulty highlight linked state between Radio and YouTube modes
  const [highlightDifficulty, setHighlightDifficulty] = useState<boolean>(() => {
    try {
      const saved = getPersistentItem('bilingo_highlight_difficulty') || getPersistentItem('radio_highlight_difficulty');
      return saved !== null ? saved === 'true' : true;
    } catch (e) {
      return true;
    }
  });

  const handleHighlightDifficultyChange = useCallback((enabled: boolean) => {
    setHighlightDifficulty(enabled);
    try {
      setPersistentItem('bilingo_highlight_difficulty', String(enabled));
      setPersistentItem('radio_highlight_difficulty', String(enabled));
    } catch (e) {}
  }, []);

  const handleSelectStation = useCallback((station: RadioStation) => {
    setActiveStation(station);
  }, []);

  const handleNextStation = useCallback(() => {
    if (stations.length === 0) return;
    const currentIdx = stations.findIndex((s) => s.id === activeStation.id);
    const nextIdx = (currentIdx + 1) % stations.length;
    setActiveStation(stations[nextIdx]);
  }, [stations, activeStation]);

  const handlePrevStation = useCallback(() => {
    if (stations.length === 0) return;
    const currentIdx = stations.findIndex((s) => s.id === activeStation.id);
    const prevIdx = (currentIdx - 1 + stations.length) % stations.length;
    setActiveStation(stations[prevIdx]);
  }, [stations, activeStation]);

  const handleCycleSleepTimer = useCallback(() => {
    // Minimum unit is 1 hour, maximum 5 hours: 0 -> 1h (60m) -> 2h (120m) -> 3h (180m) -> 4h (240m) -> 5h (300m) -> 0
    const steps = [0, 60, 120, 180, 240, 300];
    const currentIdx = steps.indexOf(sleepMinutes);
    const nextIdx = (currentIdx + 1) % steps.length;
    const nextMinutes = steps[nextIdx];
    selectSleepTimer(nextMinutes);
    const hours = nextMinutes / 60;
    setNotifToastMessage(
      hours > 0
        ? `🌙 睡眠定時已設定為 ${hours} 小時`
        : '🌙 睡眠定時器已關閉'
    );
    setTimeout(() => setNotifToastMessage(''), 3000);
  }, [sleepMinutes, selectSleepTimer]);

  // Synchronize Widget & AppWidget with current station, playback & timer
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).AndroidBridge) {
      const isPlaying = playbackStatus === 'PLAYING' || playbackStatus === 'BUFFERING';
      const status = playbackStatus === 'BUFFERING'
        ? 'BUFFERING'
        : playbackStatus === 'PLAYING'
          ? 'PLAYING'
          : playbackStatus === 'ERROR'
            ? 'ERROR'
            : 'PAUSED';

      if ((window as any).AndroidBridge.updateWidgetPlaybackStatus) {
        (window as any).AndroidBridge.updateWidgetPlaybackStatus(activeStation.name, isPlaying, sleepMinutes, status);
      } else if ((window as any).AndroidBridge.updateWidgetState) {
        (window as any).AndroidBridge.updateWidgetState(activeStation.name, isPlaying, sleepMinutes);
      }
      if ((window as any).AndroidBridge.updateSleepTimer) {
        (window as any).AndroidBridge.updateSleepTimer(sleepMinutes);
      }
    }
  }, [activeStation.name, playbackStatus, sleepMinutes]);

  // Listen to remote widget control events and Android sync events
  useEffect(() => {
    const onPrev = () => handlePrevStation();
    const onNext = () => handleNextStation();
    const onCycleTimer = () => handleCycleSleepTimer();

    const handleSyncWidgetMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'SYNC_WIDGET_PLAYBACK') {
        const { isPlaying, stationName, sleepMinutes: remoteSleepMinutes } = event.data;
        if (stationName && stations.length > 0) {
          const matched = stations.find((s) => s.name === stationName);
          if (matched && matched.id !== activeStation.id) {
            setActiveStation(matched);
          }
        }
        if (typeof remoteSleepMinutes === 'number' && remoteSleepMinutes >= 0 && remoteSleepMinutes !== sleepMinutes) {
          selectSleepTimer(remoteSleepMinutes);
        }
        if (isPlaying) {
          window.dispatchEvent(new CustomEvent('app-foreground-wakeup-subtitles'));
        }
      }
    };

    window.addEventListener('radio-prev-station', onPrev);
    window.addEventListener('radio-next-station', onNext);
    window.addEventListener('radio-cycle-sleep-timer', onCycleTimer);
    window.addEventListener('message', handleSyncWidgetMessage);

    return () => {
      window.removeEventListener('radio-prev-station', onPrev);
      window.removeEventListener('radio-next-station', onNext);
      window.removeEventListener('radio-cycle-sleep-timer', onCycleTimer);
      window.removeEventListener('message', handleSyncWidgetMessage);
    };
  }, [handlePrevStation, handleNextStation, handleCycleSleepTimer, stations, activeStation.id, sleepMinutes, selectSleepTimer]);

  const handleOpenDictionary = (word?: string) => {
    setDictWord(word || '');
    setIsDictOpen(true);
  };

  const handleUpdateStations = (repairedList: RadioStation[]) => {
    if (Array.isArray(repairedList) && repairedList.length === 5) {
      setStations(repairedList);
      const updatedActive = repairedList.find((s) => s.id === activeStation.id);
      if (updatedActive) {
        setActiveStation(updatedActive);
      }
    }
  };

  // Silent background stream check & auto-repair on app startup (runs asynchronously in background)
  useEffect(() => {
    const silentCheckAndRepair = async () => {
      // If offline, skip network checks immediately without waiting or blocking
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      const res = await safeApiFetch<{ stations: RadioStation[]; repairedCount: number }>(
        '/api/repair-stations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stations }),
        }
      );

      if (res.ok && res.data && Array.isArray(res.data.stations) && res.data.repairedCount > 0) {
        console.log(`[Silent Auto-Repair] Silently repaired ${res.data.repairedCount} radio stream URLs`);
        handleUpdateStations(res.data.stations);
      }
    };

    const timer = setTimeout(silentCheckAndRepair, 2000);
    return () => clearTimeout(timer);
  }, []);

  const activeStationRef = useRef(activeStation);
  const previousStationUrlRef = useRef<string>(activeStation?.streamUrl);

  // Synchronize active station stream with backend Deepgram STT listener
  // Subtitles are unified across all radio stations (即時, 紀錄, 收藏 全電台共用資料)
  useEffect(() => {
    activeStationRef.current = activeStation;

    if (activeStation?.streamUrl && previousStationUrlRef.current !== activeStation.streamUrl) {
      previousStationUrlRef.current = activeStation.streamUrl;

      // 1. Drop any pending interim typing subtitle from previous station
      setInterimSubtitle(null);

      // 2. Persist the unified shared subtitles into persistent storage
      try {
        setPersistentItem('radio_subtitles_cache', JSON.stringify(subtitles));
      } catch (_) {}
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (activeStation?.streamUrl) {
      safeApiFetch('/api/set-active-station', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ streamUrl: activeStation.streamUrl, name: activeStation.name }),
      });
    }
  }, [activeStation]);

  // Real-time live broadcast subtitles with persistent storage across app restarts and updates
  // Unified across all radio stations (即時, 紀錄, 收藏 資料全電台共用)
  const [subtitles, setSubtitles] = useState<SubtitleItem[]>(() => {
    try {
      const allItems: SubtitleItem[] = [];
      const seenIds = new Set<string>();

      // 1. Load from unified global cache
      const globalSaved = getPersistentItem('radio_subtitles_cache');
      if (globalSaved) {
        try {
          const parsed = JSON.parse(globalSaved);
          if (Array.isArray(parsed)) {
            parsed.forEach((item: SubtitleItem) => {
              if (item && item.id && !seenIds.has(item.id)) {
                seenIds.add(item.id);
                allItems.push(item);
              }
            });
          }
        } catch (_) {}
      }

      // 2. Also collect/merge any prior per-station caches
      DEFAULT_STATIONS.forEach((station) => {
        try {
          const stKey = `radio_subtitles_cache_${encodeURIComponent(station.streamUrl)}`;
          const stSaved = getPersistentItem(stKey);
          if (stSaved) {
            const parsed = JSON.parse(stSaved);
            if (Array.isArray(parsed)) {
              parsed.forEach((item: SubtitleItem) => {
                if (item && item.id) {
                  if (!seenIds.has(item.id)) {
                    seenIds.add(item.id);
                    allItems.push(item);
                  } else if (item.bookmarked) {
                    const existing = allItems.find((x) => x.id === item.id);
                    if (existing) existing.bookmarked = true;
                  }
                }
              });
            }
          }
        } catch (_) {}
      });

      if (allItems.length > 0) {
        const cleanedList = allItems
          .map((item: SubtitleItem) => ({
            ...item,
            english: sanitizeTranscriptText(item.english),
          }))
          .filter((item: SubtitleItem) => !isHallucinationLoop(item.english) && item.english.length >= 4)
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

        if (cleanedList.length > 0) {
          return cleanedList;
        }
      }
    } catch (e) {
      console.error('Failed to parse cached subtitles:', e);
    }
    return [
      {
        id: 'init-default-1',
        timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        createdAt: Date.now() - 20000,
        english: 'You are listening to Live Public Radio Stream. Real-time AI speech recognition and high-speed bilingual translation engine connected.',
        traditionalChinese: '【雙語廣播即時連線】您正在收聽美國公共廣播串流，AI 語音辨識與雙語對齊翻譯引擎已成功連線。',
        isFinal: true,
        stationUrl: DEFAULT_STATIONS[0].streamUrl,
        stationName: DEFAULT_STATIONS[0].name,
      },
      {
        id: 'init-default-2',
        timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        createdAt: Date.now() - 10000,
        english: 'Transit officials are officially rolling out new unified fare integration cards across regional transit lines, promising seamless travel starting next month.',
        traditionalChinese: '交通局官員正式宣佈，將於下個月起整合大眾運輸系統票證，為跨區通勤族 provide 無縫公共運輸體驗。',
        isFinal: true,
        stationUrl: DEFAULT_STATIONS[0].streamUrl,
        stationName: DEFAULT_STATIONS[0].name,
      }
    ];
  });

  // Current real-time streaming partial subtitle (interim)
  const [interimSubtitle, setInterimSubtitle] = useState<SubtitleItem | null>(null);

  // Refresh top subtitle timestamp on startup, signal Android bridge page ready, & sync native persistent storage
  useEffect(() => {
    try {
      if ((window as any).AndroidBridge?.onPageReady) {
        (window as any).AndroidBridge.onPageReady();
      }
    } catch (e) {
      console.warn('AndroidBridge call error:', e);
    }

    // Double check if native AndroidBridge has cached subtitles and current state is only defaults
    try {
      const nativeSaved = (window as any).AndroidBridge?.getPersistentData?.('radio_subtitles_cache');
      if (nativeSaved) {
        const parsed = JSON.parse(nativeSaved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const seenNative = new Set<string>();
          const dedupedNative: SubtitleItem[] = [];
          for (const item of parsed) {
            if (item && item.id && !seenNative.has(item.id)) {
              seenNative.add(item.id);
              dedupedNative.push(item);
            }
          }
          setSubtitles((prev) => {
            const hasOnlyInit = prev.every((item) => item.id.startsWith('init-default-'));
            if (hasOnlyInit && dedupedNative.length > 0) {
              return dedupedNative;
            }
            return prev;
          });
        }
      }
    } catch (_) {}

    setSubtitles((prev) => {
      if (!prev || prev.length === 0) return prev;
      const now = Date.now();
      const formatted = new Date(now).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
      return prev.map((item, idx) => {
        if (idx === 0) {
          return { ...item, timestamp: formatted, createdAt: now };
        }
        return item;
      });
    });
  }, []);

  // Persist subtitles in persistent storage whenever updated (unified global cache)
  useEffect(() => {
    try {
      setPersistentItem('radio_subtitles_cache', JSON.stringify(subtitles));
    } catch (e) {
      console.warn('Failed to save subtitles cache:', e);
    }
  }, [subtitles]);

  const handleNewSubtitle = useCallback((item: SubtitleItem) => {
    if (!item || !item.english) return;

    // Strict Playback Gate:
    // When radio playback is not active (paused or idle), do not append new live subtitles
    if (playbackStatusRef.current !== 'PLAYING' && playbackStatusRef.current !== 'BUFFERING') {
      return;
    }

    // Assign active station identity to the incoming subtitle item for display / tracking
    const currentUrl = activeStationRef.current?.streamUrl;
    const currentName = activeStationRef.current?.name;

    const cleanedEnglish = sanitizeTranscriptText(item.english);
    if (cleanedEnglish.length < 3 || isHallucinationLoop(cleanedEnglish)) {
      return;
    }

    const cleanItem: SubtitleItem = {
      ...item,
      stationUrl: item.stationUrl || currentUrl,
      stationName: item.stationName || currentName,
      english: cleanedEnglish,
      createdAt: item.createdAt || Date.now(),
    };

    setSubtitles((prev) => {
      const existingIndex = prev.findIndex((s) => s.id === cleanItem.id);
      let updated: SubtitleItem[];

      // Normalize english text for duplicate / sub-sentence detection
      const normEnglish = (cleanItem.english || '').toLowerCase().replace(/[^a-z0-9]/g, '');

      if (existingIndex >= 0) {
        // Merge item while preserving user bookmark status and custom state
        const existing = prev[existingIndex];
        const merged = {
          ...existing,
          ...cleanItem,
          // Preserve Chinese translation if incoming item is missing it
          traditionalChinese: cleanItem.traditionalChinese || existing.traditionalChinese,
          bookmarked: existing.bookmarked || cleanItem.bookmarked,
        };
        updated = [...prev];
        updated[existingIndex] = merged;
      } else {
        // Check recent items (last 3 items or within last 12 seconds)
        const now = Date.now();
        const topItem = prev[0];

        if (topItem) {
          const normTop = (topItem.english || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const isRecentTop = (now - (topItem.createdAt || 0)) < 15000;

          // 1. If incoming subtitle is an expansion / longer refined version of the top item
          if (isRecentTop && normEnglish.length > normTop.length && (normEnglish.includes(normTop) || normEnglish.startsWith(normTop.slice(0, 20)))) {
            // Replace top item with the updated longer sentence
            const updatedTop = {
              ...topItem,
              ...cleanItem,
              bookmarked: topItem.bookmarked || cleanItem.bookmarked,
            };
            const remaining = prev.slice(1).filter((s) => s.id !== updatedTop.id);
            updated = [updatedTop, ...remaining];
            return updated;
          }

          // 2. If top item already contains this shorter text within 12s, skip adding fragment
          if (isRecentTop && normTop.includes(normEnglish) && normTop.length > normEnglish.length) {
            return prev;
          }

          // 3. Exact match with top item within 15s
          if (isRecentTop && normTop === normEnglish) {
            // Update translation if newer translation is available
            if (cleanItem.traditionalChinese && cleanItem.traditionalChinese !== cleanItem.english && topItem.traditionalChinese !== cleanItem.traditionalChinese) {
              const updatedTop = {
                ...topItem,
                traditionalChinese: cleanItem.traditionalChinese,
              };
              return [updatedTop, ...prev.slice(1)];
            }
            return prev;
          }
        }

        // Check if identical to any of the last 3 items within 10 seconds
        const isDuplicateRecent = prev.slice(0, 3).some((s) => {
          const normPrev = (s.english || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const isTimeClose = (now - (s.createdAt || 0)) < 10000;
          return isTimeClose && normPrev === normEnglish;
        });

        if (isDuplicateRecent) {
          return prev;
        }

        // Insert new clean subtitle at the beginning, guaranteeing no duplicate cleanItem.id
        const filteredPrev = prev.filter((s) => s.id !== cleanItem.id);
        updated = [cleanItem, ...filteredPrev];
      }

      // Guarantee 100% uniqueness of subtitle.id across all items
      const uniqueSeen = new Set<string>();
      const strictlyUnique: SubtitleItem[] = [];
      for (const s of updated) {
        if (s && s.id && !uniqueSeen.has(s.id)) {
          uniqueSeen.add(s.id);
          strictlyUnique.push(s);
        }
      }

      // Preserve up to 500 history items + keep all bookmarked items indefinitely
      if (strictlyUnique.length > 500) {
        const bookmarked = strictlyUnique.filter((s) => s.bookmarked);
        const nonBookmarked = strictlyUnique.filter((s) => !s.bookmarked).slice(0, 500 - bookmarked.length);
        const combined = [...bookmarked, ...nonBookmarked];
        combined.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        return combined;
      }
      return strictlyUnique;
    });
  }, []);

  useEffect(() => {
    const handleCustomSubtitleEvent = (e: Event) => {
      const customEvent = e as CustomEvent<SubtitleItem>;
      if (customEvent.detail) {
        const item = customEvent.detail;
        if (!item.stationUrl && activeStationRef.current?.streamUrl) {
          item.stationUrl = activeStationRef.current.streamUrl;
          item.stationName = activeStationRef.current.name;
        }
        handleNewSubtitle(item);
      }
    };
    window.addEventListener('new-subtitle', handleCustomSubtitleEvent);
    return () => {
      window.removeEventListener('new-subtitle', handleCustomSubtitleEvent);
    };
  }, [handleNewSubtitle]);

  const handleBookmarkToggle = (id: string) => {
    setSubtitles((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, bookmarked: !item.bookmarked } : item
      )
    );
  };

  const handleClearBookmarks = () => {
    setSubtitles((prev) => {
      const updated = prev.map((item) => ({ ...item, bookmarked: false }));
      try {
        setPersistentItem('radio_subtitles_cache', JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
  };

  const handleClearSubtitles = () => {
    setSubtitles((prev) => {
      // Independently preserve all bookmarked subtitles when clearing history
      const bookmarkedOnly = prev.filter((item) => item.bookmarked);
      try {
        setPersistentItem('radio_subtitles_cache', JSON.stringify(bookmarkedOnly));
      } catch (e) {}
      return bookmarkedOnly;
    });
    safeApiFetch('/api/clear-subtitles-history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stationUrl: activeStation?.streamUrl }),
    });
  };

  const [youtubePlaybackState, setYoutubePlaybackState] = useState<'playing' | 'paused' | 'buffering' | 'idle'>('idle');

  const snapToYouTubeReadingMode = useCallback(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const header = document.querySelector('header');
    const headerBottom = header ? header.getBoundingClientRect().bottom : 56;
    const targetEl = document.getElementById('youtube-player-anchor') || document.getElementById('youtube-player-section');
    if (targetEl) {
      const rect = targetEl.getBoundingClientRect();
      const targetY = window.scrollY + rect.top - headerBottom;
      window.scrollTo({
        top: Math.max(0, targetY),
        behavior: 'smooth',
      });
    }
  }, []);

  const handleTogglePlayPause = () => {
    // Dispatches to useRadioAudio's centralized streaming pipeline
    window.dispatchEvent(new CustomEvent('radio-toggle-play'));
  };

  const handleContentSourceChange = useCallback((newMode: ContentSourceMode) => {
    if (newMode === contentSource) return;

    if (typeof window !== 'undefined' && (window as any).AndroidBridge?.setContentMode) {
      try {
        (window as any).AndroidBridge.setContentMode(newMode);
      } catch (_) {}
    }

    if (newMode === 'youtube') {
      // Force pause radio playback when switching to YouTube mode to prevent audio overlap
      window.dispatchEvent(new CustomEvent('radio-force-pause'));
      if (typeof window !== 'undefined' && (window as any).AndroidBridge?.onStationPlaybackChanged) {
        try {
          (window as any).AndroidBridge.onStationPlaybackChanged('', '', false);
        } catch (_) {}
      }
      if (typeof window !== 'undefined' && (window as any).AndroidBridge?.stopBackupStt) {
        try {
          (window as any).AndroidBridge.stopBackupStt();
        } catch (_) {}
      }
    } else if (newMode === 'radio') {
      // Pause YouTube playback when switching to radio mode
      window.dispatchEvent(new CustomEvent('youtube-pause'));
      (window as any).AndroidBridge?.setVideoSleep?.(0);
    }
    setContentSource(newMode);
    setPersistentItem('active_content_source', newMode);
  }, [contentSource]);

  // 從 YouTube 分享影片進來時，自動切到 YouTube 模式
  const handleContentSourceChangeRef = useRef(handleContentSourceChange);
  useEffect(() => {
    handleContentSourceChangeRef.current = handleContentSourceChange;
  }, [handleContentSourceChange]);
  useEffect(() => {
    const onSharedUrl = () => handleContentSourceChangeRef.current('youtube');
    window.addEventListener('youtube-shared-url-received', onSharedUrl);
    return () => window.removeEventListener('youtube-shared-url-received', onSharedUrl);
  }, []);

  // YouTube Whole Video Loop Playback State (用戶需求：在YouTube模式，取消定時鍵改成整部video循環播放鍵)
  const [isYouTubeLoopEnabled, setIsYouTubeLoopEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('bilingo_youtube_loop_enabled') === 'true';
    } catch (_) {
      return false;
    }
  });

  const handleToggleYouTubeLoop = useCallback(() => {
    setIsYouTubeLoopEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('bilingo_youtube_loop_enabled', String(next));
      } catch (_) {}
      window.dispatchEvent(new CustomEvent('youtube-loop-toggle', { detail: { enabled: next } }));
      vibrateDetentTick();
      return next;
    });
  }, []);

  // Smart Reading Mode Magnetic Detent Hook (strictly active for radio mode only)
  const { snapToReadingMode } = useReadingModeSnapDetent({
    enabled: activeTab === 'app' && contentSource === 'radio',
    targetId: 'subtitle-tabs-bar',
    headerSelector: 'header',
    snapThresholdPx: 65,
    velocityThreshold: 0.45,
  });

  const scrollToSubtitleReadingPosition = useCallback(() => {
    if (contentSource === 'youtube') return;
    setTimeout(() => {
      snapToReadingMode(true);
    }, 60);
  }, [snapToReadingMode, contentSource]);

  // Floating Watermark Button visibility:
  // 1. showBackToReadingFab (ArrowUp): shows when scrolled DOWN past reading mode (tabs scrolled up off screen)
  // 2. showScrollDownToReadingFab (ArrowDown): shows when screen is scrolled UP too high ("太置頂") to bring back down
  const [showBackToReadingFab, setShowBackToReadingFab] = useState(false);
  const [showScrollDownToReadingFab, setShowScrollDownToReadingFab] = useState(false);

  useEffect(() => {
    if (activeTab !== 'app') {
      setShowBackToReadingFab(false);
      setShowScrollDownToReadingFab(false);
      return;
    }

    const checkScrollState = () => {
      const header = document.querySelector('header');
      const headerBottom = header ? header.getBoundingClientRect().bottom : 56;

      const targetEl = contentSource === 'youtube'
        ? (document.getElementById('youtube-player-section') || document.getElementById('youtube-player-anchor'))
        : document.getElementById('subtitle-tabs-bar');

      if (!targetEl) {
        setShowBackToReadingFab(false);
        setShowScrollDownToReadingFab(false);
        return;
      }

      const rect = targetEl.getBoundingClientRect();
      // When target is scrolled above header by more than 20px: user is scrolled DOWN past reading mode
      const isPastReading = rect.top < headerBottom - 20;
      // When target is pushed below header by more than 50px: user is scrolled UP too high ("太置頂")
      const isTooHighAbove = rect.top > headerBottom + 50;

      setShowBackToReadingFab(isPastReading);
      setShowScrollDownToReadingFab(isTooHighAbove);
    };

    window.addEventListener('scroll', checkScrollState, { passive: true });
    window.addEventListener('resize', checkScrollState, { passive: true });
    checkScrollState();

    return () => {
      window.removeEventListener('scroll', checkScrollState);
      window.removeEventListener('resize', checkScrollState);
    };
  }, [activeTab, contentSource]);

  const handleReturnToReadingMode = useCallback(() => {
    if (contentSource === 'youtube') {
      snapToYouTubeReadingMode();
    } else {
      scrollToSubtitleReadingPosition();
    }
    vibrateDetentTick();
  }, [contentSource, snapToYouTubeReadingMode, scrollToSubtitleReadingPosition]);

  useEffect(() => {
    const handleScrollEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ force?: boolean }>;
      const isForced = customEvent?.detail?.force === true;
      // If user has deliberately scrolled down leaving latest paragraph (showBackToReadingFab is active),
      // suppress background auto-scroll events so user can read without jumping!
      if (isForced || !showBackToReadingFab) {
        scrollToSubtitleReadingPosition();
      }
    };
    window.addEventListener('scroll-to-subtitles', handleScrollEvent);
    return () => {
      window.removeEventListener('scroll-to-subtitles', handleScrollEvent);
    };
  }, [scrollToSubtitleReadingPosition, showBackToReadingFab]);

  useEffect(() => {
    const handleYouTubeScrollEvent = () => {
      snapToYouTubeReadingMode();
    };
    window.addEventListener('scroll-to-youtube-reading', handleYouTubeScrollEvent);
    return () => {
      window.removeEventListener('scroll-to-youtube-reading', handleYouTubeScrollEvent);
    };
  }, [snapToYouTubeReadingMode]);

  const handleTopHeaderPlayToggle = () => {
    if (contentSource === 'youtube') {
      const isCurrentlyPlaying = youtubePlaybackState === 'playing';
      // Toggle YouTube playback via custom event
      window.dispatchEvent(new CustomEvent('youtube-toggle-play'));
      // When entering playback, snap to YouTube reading position (video directly below header)
      if (!isCurrentlyPlaying) {
        setTimeout(() => {
          snapToYouTubeReadingMode();
        }, 50);
      }
      return;
    }

    // Radio stream playback
    const isCurrentlyPlaying = playbackStatus === 'PLAYING';
    handleTogglePlayPause();
    // Scroll/adjust screen position to subtitles when starting playback
    if (!isCurrentlyPlaying) {
      scrollToSubtitleReadingPosition();
    }
  };

  const handleConfirmExit = () => {
    // 1. Stop audio playback immediately
    try {
      const audioEl = document.querySelector('audio');
      if (audioEl) {
        audioEl.pause();
        audioEl.src = '';
      }
    } catch (_) {}

    // 2. Clear server-side audio buffer & local session storage
    fetch(getApiUrl('/api/clear-buffer'), { method: 'POST' }).catch(() => {});
    try {
      sessionStorage.clear();
    } catch (_) {}

    // 3. Trigger native Android app exit & memory cleanup if in Android app
    if (typeof window !== 'undefined' && (window as any).AndroidBridge?.exitApp) {
      (window as any).AndroidBridge.exitApp(true);
    } else {
      // Browser / PWA fallback
      setShowExitModal(false);
      setPlaybackStatus('IDLE');
      setNotifToastMessage('已安全清理即時快取並停止廣播播放');
      setTimeout(() => {
        try {
          window.close();
        } catch (_) {}
      }, 500);
    }
  };

  const appBgClass =
    effectiveTheme === 'paper'
      ? 'bg-[#F8F3E6] text-[#3B2E1E]'
      : effectiveTheme === 'light'
      ? 'bg-slate-100 text-slate-900'
      : 'bg-slate-950 text-slate-100';

  const headerClass =
    effectiveTheme === 'paper'
      ? 'bg-[#FAF4E8]/95 border-[#E2D2B0] text-[#3B2E1E]'
      : effectiveTheme === 'light'
      ? 'bg-white/95 border-slate-200 text-slate-900'
      : 'bg-slate-900/95 border-slate-800 text-slate-100';

  const versionBadgeClass =
    effectiveTheme === 'paper'
      ? 'bg-emerald-800/15 text-emerald-900 border-emerald-700/30'
      : effectiveTheme === 'light'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';

  return (
    <div className={`min-h-screen font-sans selection:bg-blue-600 selection:text-white pb-12 transition-colors duration-200 ${appBgClass}`}>
      {/* Startup Loading Overlay Animation */}
      <AnimatePresence>
        {isInitializing && (
          <motion.div
            key="app-startup-splash-overlay"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            onClick={() => {
              console.log('[Splash Overlay] Tapped to force dismiss');
              setIsInitializing(false);
            }}
            className="fixed inset-0 z-[9999] bg-[#0b0f19] text-white flex flex-col items-center justify-center p-6 select-none cursor-pointer"
          >
            <div className="relative w-24 h-24 flex items-center justify-center mb-6">
              <div className="absolute inset-0 rounded-full border-2 border-blue-500/30 animate-ping" />
              <div className="absolute -inset-3 rounded-full border border-amber-400/40 animate-spin" style={{ animationDuration: '8s' }} />
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-amber-500 flex items-center justify-center shadow-xl shadow-blue-500/30 ring-1 ring-white/20">
                <Radio className="w-8 h-8 text-white animate-pulse" />
              </div>
            </div>

            <div className="flex items-center gap-2 mb-1">
              <h1 className="text-xl font-bold tracking-tight text-white">Bilingo Video</h1>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400 border border-blue-400/30">
                {APP_VERSION}
              </span>
            </div>
            <p className="text-xs text-slate-400 mb-6 font-medium">即時 AI 雙語字幕 • 語音對齊串流</p>

            {/* Dynamic Sound Equalizer Waves */}
            <div className="flex items-end gap-1.5 h-8 mb-6">
              <span className="w-1.5 bg-blue-500 rounded-full animate-pulse" style={{ height: '60%', animationDuration: '0.8s' }} />
              <span className="w-1.5 bg-indigo-400 rounded-full animate-pulse" style={{ height: '100%', animationDuration: '1.2s' }} />
              <span className="w-1.5 bg-amber-400 rounded-full animate-pulse" style={{ height: '80%', animationDuration: '0.9s' }} />
              <span className="w-1.5 bg-blue-400 rounded-full animate-pulse" style={{ height: '90%', animationDuration: '1.1s' }} />
              <span className="w-1.5 bg-emerald-400 rounded-full animate-pulse" style={{ height: '50%', animationDuration: '0.7s' }} />
            </div>

            {/* Progress Bar Track */}
            <div className="w-56 h-1.5 bg-slate-800 rounded-full overflow-hidden mb-3 relative border border-slate-700/50">
              <div
                className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-amber-400 transition-all duration-300 ease-out rounded-full"
                style={{ width: `${initProgress}%` }}
              />
            </div>

            <div className="text-xs text-slate-400 font-mono tracking-wide flex items-center gap-1.5">
              <RefreshCw className="w-3 h-3 animate-spin text-blue-400 shrink-0" />
              <span>{initStatusText}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Mobile Status Bar Safe Area Spacer (Preserves Phone Native Status Bar Safe Inset & Never Obscured) */}
      <div 
        aria-hidden="true" 
        className="bg-[#0b0f19] border-b border-slate-800/40 w-full shrink-0 z-50 sticky top-0"
        style={{ height: 'env(safe-area-inset-top, 0px)' }}
      />

      {/* Real-Time Git Push & Build Deployed Notification Toast */}
      <AnimatePresence>
        {gitUpdateToast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-emerald-600/95 text-white text-xs font-semibold rounded-full shadow-xl flex items-center gap-2 border border-emerald-400 backdrop-blur-md"
          >
            <span className="animate-bounce">📳</span>
            <span>已同步 GitHub 最新代碼 ({gitUpdateToast.commit || 'main'}) 震動提醒！</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-App Browser Warning Header Banner (Rendered safely BELOW top safe-area) */}
      {isInAppBrowser && !isInstalled && (
        <div className="bg-amber-500/20 border-b border-amber-500/40 px-3 sm:px-4 py-2 text-xs text-amber-200 flex items-center justify-between gap-2 z-40 relative shadow-sm">
          <div className="flex items-center gap-2 overflow-hidden">
            <span className="text-sm shrink-0">⚠️</span>
            <span className="truncate text-[11px] sm:text-xs">
              <b>提醒：</b>目前在 LINE/FB 內建瀏覽器或預覽頁，請用獨立 Chrome/Safari 開啟才能成功安裝！
            </span>
          </div>
          <button
            onClick={() => setShowInstallModal(true)}
            className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-[11px] shrink-0 cursor-pointer shadow transition-transform active:scale-95"
          >
            安裝 App 說明
          </button>
        </div>
      )}

      {/* Offline / Airplane Mode Banner (Rendered safely BELOW top safe-area spacer, well within screen bounds) */}
      {!isOnline && (
        <div className="bg-red-600/90 text-white border-b border-red-500/50 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium flex items-center justify-between gap-2 z-40 relative shadow-md">
          <div className="flex items-center gap-2 overflow-hidden">
            <span className="text-base shrink-0 animate-pulse">📡</span>
            <span className="truncate text-[11px] sm:text-xs">
              <b>航空/離線模式：</b>網路未連線，已進入本機離線模式，可閱讀學習歷史字幕與單字筆記。
            </span>
          </div>
          <button
            onClick={() => window.location.reload()}
            className="px-2.5 py-1 bg-white text-red-700 hover:bg-slate-100 font-bold rounded-lg text-[11px] shrink-0 cursor-pointer shadow transition-all active:scale-95"
          >
            重試連線
          </button>
        </div>
      )}

      {/* Navigation Header (Sticky below top status bar) */}
      <header 
        className={`backdrop-blur-md border-b sticky z-50 shadow-md transition-colors duration-200 py-1.5 ${headerClass}`}
        style={{ top: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="max-w-6xl mx-auto px-3 sm:px-6 py-2 flex flex-nowrap items-center justify-between gap-2">
          {/* Left: Exit/Power Button + App Facade Dropdown Mode Switcher */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 relative" ref={modeDropdownRef}>
            {/* Quick Exit Button */}
            <button
              onClick={() => setShowExitModal(true)}
              title="退出應用程式並清理快取"
              className={`p-1.5 sm:p-2 rounded-xl border flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0 shadow-sm ${
                effectiveTheme === 'paper'
                  ? 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200 shadow-red-900/5'
                  : effectiveTheme === 'light'
                  ? 'bg-red-50 hover:bg-red-100 text-red-600 border-red-200 shadow-red-500/5'
                  : 'bg-red-500/15 hover:bg-red-500/25 text-red-400 border-red-500/30 shadow-red-500/10'
              }`}
              aria-label="退出應用程式"
            >
              <Power className="w-4 h-4" />
            </button>

            {/* App Facade Dropdown Trigger */}
            <button
              type="button"
              id="app-mode-facade-dropdown-btn"
              onClick={() => setIsModeDropdownOpen((prev) => !prev)}
              aria-expanded={isModeDropdownOpen}
              aria-haspopup="listbox"
              title="點擊切換 Bilingo Audio / Bilingo Video 模式"
              className={`group flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1 sm:py-1.5 rounded-xl border transition-all active:scale-98 cursor-pointer shadow-sm min-w-0 select-none ${
                effectiveTheme === 'paper'
                  ? 'bg-[#EADDC2]/90 hover:bg-[#DFCFA8] border-[#C8B282] text-[#2C1D0F]'
                  : effectiveTheme === 'light'
                  ? 'bg-slate-100/90 hover:bg-slate-200/90 border-slate-300 text-slate-900'
                  : 'bg-slate-900/95 hover:bg-slate-800/90 border-slate-700/80 text-white'
              }`}
            >
              {/* Mode Brand Icon */}
              <div className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg sm:rounded-xl flex items-center justify-center text-white shrink-0 shadow-md transition-transform group-hover:scale-105 ${
                contentSource === 'radio'
                  ? 'bg-gradient-to-tr from-blue-600 to-indigo-500 shadow-blue-500/30'
                  : ''
              }`}>
                {contentSource === 'radio' ? (
                  <Radio className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-pulse" />
                ) : (
                  <img src="/icon.svg" alt="" className="w-full h-full" />
                )}
              </div>

              {/* Title and Dropdown Arrow */}
              <div className="flex items-center gap-1 min-w-0">
                <span className="font-black text-xs sm:text-sm tracking-tight truncate">
                  {contentSource === 'radio' ? 'Bilingo Audio' : 'Bilingo Video'}
                </span>
                <ChevronDown className={`w-3.5 h-3.5 opacity-60 shrink-0 transition-transform duration-200 ${isModeDropdownOpen ? 'rotate-180 opacity-100 text-blue-400' : 'group-hover:opacity-100'}`} />
              </div>
            </button>

            {/* Dropdown Menu Modal/Popup */}
            {isModeDropdownOpen && (
              <div
                className={`absolute top-full left-8 sm:left-10 mt-1.5 w-64 sm:w-72 rounded-2xl border p-1.5 shadow-2xl z-50 animate-in fade-in-0 zoom-in-95 duration-150 backdrop-blur-xl ${
                  effectiveTheme === 'paper'
                    ? 'bg-[#FAF4E8]/98 border-[#D8C49E] shadow-[#2C1D0F]/15 text-[#2C1D0F]'
                    : effectiveTheme === 'light'
                    ? 'bg-white/98 border-slate-200 shadow-slate-900/15 text-slate-800'
                    : 'bg-slate-950/98 border-slate-800 shadow-black/70 text-slate-100'
                }`}
              >
                <div className="px-2.5 py-1 mb-1 flex items-center justify-between text-[10px] font-bold tracking-wider opacity-60 select-none border-b border-inherit/30">
                  <span>學習模式切換</span>
                  <span className="text-[9px] font-mono opacity-60">MODE SWITCH</span>
                </div>

                {/* Option 1: Bilingo Audio */}
                <button
                  type="button"
                  onClick={() => {
                    handleContentSourceChange('radio');
                    setIsModeDropdownOpen(false);
                  }}
                  className={`w-full flex items-center justify-between p-2 rounded-xl transition-all cursor-pointer text-left ${
                    contentSource === 'radio'
                      ? effectiveTheme === 'paper'
                        ? 'bg-[#DFCFA8] border border-[#C8B282] font-bold shadow-xs'
                        : effectiveTheme === 'light'
                        ? 'bg-blue-50 border border-blue-200 text-blue-900 font-bold shadow-xs'
                        : 'bg-blue-600/20 border border-blue-500/40 text-blue-100 font-bold shadow-xs'
                      : effectiveTheme === 'paper'
                      ? 'hover:bg-[#DFCFA8]/50 text-[#5C4830]'
                      : effectiveTheme === 'light'
                      ? 'hover:bg-slate-100 text-slate-600'
                      : 'hover:bg-slate-900 text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-500/20">
                      <Radio className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-bold truncate">Bilingo Audio</div>
                      <div className="text-[11px] opacity-70 truncate font-normal">24/7 原音廣播 • AI 即時雙語字幕</div>
                    </div>
                  </div>
                  {contentSource === 'radio' && (
                    <div className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 ml-2 shadow-xs">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </div>
                  )}
                </button>

                {/* Option 2: Bilingo Video */}
                <button
                  type="button"
                  onClick={() => {
                    handleContentSourceChange('youtube');
                    setIsModeDropdownOpen(false);
                  }}
                  className={`w-full flex items-center justify-between p-2 rounded-xl transition-all cursor-pointer text-left mt-1 ${
                    contentSource === 'youtube'
                      ? effectiveTheme === 'paper'
                        ? 'bg-[#DFCFA8] border border-[#C8B282] font-bold shadow-xs'
                        : effectiveTheme === 'light'
                        ? 'bg-violet-50 border border-violet-200 text-violet-900 font-bold shadow-xs'
                        : 'bg-violet-600/20 border border-violet-500/40 text-violet-100 font-bold shadow-xs'
                      : effectiveTheme === 'paper'
                      ? 'hover:bg-[#DFCFA8]/50 text-[#5C4830]'
                      : effectiveTheme === 'light'
                      ? 'hover:bg-slate-100 text-slate-600'
                      : 'hover:bg-slate-900 text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img src="/icon.svg" alt="" className="w-8 h-8 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-bold truncate">Bilingo Video</div>
                      <div className="text-[11px] opacity-70 truncate font-normal">YouTube 影音 • 時間軸雙語學習</div>
                    </div>
                  </div>
                  {contentSource === 'youtube' && (
                    <div className="w-5 h-5 rounded-full bg-violet-600 text-white flex items-center justify-center shrink-0 ml-2 shadow-xs">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </div>
                  )}
                </button>

                {canSendFeedback && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsModeDropdownOpen(false);
                      (window as any).AndroidBridge.openFeedback(
                        ...FEEDBACK_TEXTS.map((t) => (chineseVariant === 'simplified' ? convertChinese(t, 'simplified') : t))
                      );
                    }}
                    className="w-full min-h-[40px] px-2.5 mt-1 text-left text-xs underline underline-offset-2 opacity-80 cursor-pointer"
                  >
                    意見回饋
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right: Mode Action (YouTube: Loop Button | Radio: Sleep Timer) + Play/Pause Button */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {contentSource === 'youtube' ? (
              /* YouTube Mode: Whole Video Loop Button (用戶需求：在YouTube模式，取消定時鍵改成整個video循環播放鍵) */
              <button
                type="button"
                onClick={handleToggleYouTubeLoop}
                title={
                  isYouTubeLoopEnabled
                    ? '整部影片循環播放中（點擊取消循環）'
                    : '點擊開啟整部影片循環播放（影片結束自動重播）'
                }
                aria-label="YouTube整部影片循環播放切換"
                className={`px-2 sm:px-3 py-1.5 rounded-xl font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer border select-none ${
                  isYouTubeLoopEnabled
                    ? 'bg-emerald-600 text-white border-emerald-400 shadow-md ring-2 ring-emerald-400/40 font-black'
                    : effectiveTheme === 'paper'
                    ? 'bg-[#EFE6D2] text-[#3B2E1E] border-[#D8C49E] hover:bg-[#E5D7BF]'
                    : effectiveTheme === 'light'
                    ? 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                    : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                }`}
              >
                <Repeat className={`w-3.5 h-3.5 shrink-0 ${isYouTubeLoopEnabled ? 'stroke-[2.5] text-white animate-pulse' : ''}`} />
                <span>{isYouTubeLoopEnabled ? '循環中' : '循環'}</span>
              </button>
            ) : (
              /* Radio Mode: Sleep Timer Trigger Button */
              <button
                type="button"
                onClick={() => setIsSleepTimerModalOpen(true)}
                title={
                  remainingSeconds !== null && remainingSeconds > 0
                    ? `睡眠定時倒數中（剩餘 ${Math.floor(remainingSeconds / 3600) > 0 ? `${Math.floor(remainingSeconds / 3600)}小時` : ''}${Math.ceil((remainingSeconds % 3600) / 60)}分鐘），點擊修改或關閉`
                    : sleepMinutes > 0
                    ? `已設定睡眠定時 ${sleepMinutes} 分鐘，點擊修改或關閉`
                    : '點擊設定睡眠自動關閉定時器 (30秒平滑淡出)'
                }
                className={`px-2 sm:px-3 py-1.5 rounded-xl font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer border select-none ${
                  remainingSeconds !== null && remainingSeconds > 0
                    ? 'bg-amber-600/90 text-amber-50 border-amber-400/80 shadow-md ring-2 ring-amber-400/40 font-black'
                    : sleepMinutes > 0
                    ? 'bg-indigo-600 text-white border-indigo-400 shadow-md ring-2 ring-indigo-400/40 font-black'
                    : effectiveTheme === 'paper'
                    ? 'bg-[#EFE6D2] text-[#3B2E1E] border-[#D8C49E] hover:bg-[#E5D7BF]'
                    : effectiveTheme === 'light'
                    ? 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                    : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                }`}
              >
                <Moon className={`w-3.5 h-3.5 shrink-0 ${remainingSeconds !== null && remainingSeconds > 0 ? 'fill-current text-amber-200 animate-pulse' : ''}`} />
                {remainingSeconds !== null && remainingSeconds > 0 ? (
                  <span className="font-mono font-black tracking-tight text-xs">
                    {Math.floor(remainingSeconds / 3600) > 0 ? `${Math.floor(remainingSeconds / 3600)}:` : ''}
                    {String(Math.floor((remainingSeconds % 3600) / 60)).padStart(2, '0')}:
                    {String(remainingSeconds % 60).padStart(2, '0')}
                  </span>
                ) : sleepMinutes > 0 ? (
                  <span className="font-mono font-bold text-xs">
                    {sleepMinutes}分
                  </span>
                ) : (
                  <span>定時</span>
                )}
              </button>
            )}

            {/* Top Sticky Play/Pause Button (Far right for single-handed operation) */}
            <button
              onClick={handleTopHeaderPlayToggle}
              title={
                contentSource === 'youtube'
                  ? youtubePlaybackState === 'playing'
                    ? '暫停 YouTube 影音播放'
                    : '播放 YouTube 影音（進入閱讀模式）'
                  : playbackStatus === 'PLAYING'
                  ? '暫停廣播收聽'
                  : '播放廣播（自動置頂字幕搜尋區）'
              }
              className={`px-3 sm:px-3.5 py-1.5 rounded-xl font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-md transition-all active:scale-95 cursor-pointer ${
                (contentSource === 'youtube'
                  ? youtubePlaybackState === 'playing'
                  : playbackStatus === 'PLAYING')
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/20 ring-2 ring-amber-400/40'
                  : (contentSource === 'youtube'
                  ? youtubePlaybackState === 'buffering'
                  : playbackStatus === 'BUFFERING')
                  ? 'bg-blue-600/80 text-white shadow-blue-500/20'
                  : 'bg-blue-600 hover:bg-blue-500 text-white shadow-blue-600/30 ring-2 ring-blue-500/40'
              }`}
            >
              {(contentSource === 'youtube'
                ? youtubePlaybackState === 'buffering'
                : playbackStatus === 'BUFFERING') ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-white" />
                  <span>連線中...</span>
                </>
              ) : (contentSource === 'youtube'
                ? youtubePlaybackState === 'playing'
                : playbackStatus === 'PLAYING') ? (
                <>
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-slate-900 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-slate-950"></span>
                  </span>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>暫停</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  <span>播放</span>
                </>
              )}
            </button>

            {!isInstalled && !isAndroidWebView && (
              <button
                onClick={handleInstallClick}
                className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md transition-all shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>安裝 App</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Real-time Subtitle Reception Latency Diagnostic Panel */}
      {contentSource === 'radio' && <SttLatencyDebugPanel
        sttConnected={sttConnected}
        activeStationName={activeStation?.name || ''}
      />}

      {/* Main Container */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 pb-12 pb-[max(3rem,env(safe-area-inset-bottom))] space-y-6">
        {/* Tab View Switching */}
        {activeTab === 'app' && (
          <>
            <div className={contentSource === 'radio' ? 'contents' : 'hidden'}>
              {/* Global Radio Stream Controller */}
              <AudioPlayerController
                isActive={contentSource === 'radio'}
                playbackStatus={playbackStatus}
                setPlaybackStatus={setPlaybackStatus}
                onNewSubtitle={handleNewSubtitle}
                onInterimSubtitle={setInterimSubtitle}
                sttConnected={sttConnected}
                setSttConnected={setSttConnected}
                activeStation={activeStation}
                onOpenStationManager={() => setIsStationModalOpen(true)}
                readingMode={readingMode}
                onReadingModeChange={setReadingMode}
                effectiveTheme={effectiveTheme}
                chineseVariant={chineseVariant}
                onChineseVariantChange={setChineseVariant}
                fontSize={subtitleFontSize}
                onFontSizeChange={setSubtitleFontSize}
              />

              <Material3AndroidFrame
                subtitles={subtitles}
                interimSubtitle={interimSubtitle}
                playbackStatus={playbackStatus}
                onTogglePlayPause={handleTogglePlayPause}
                sttConnected={sttConnected}
                onBookmarkToggle={handleBookmarkToggle}
                onClearBookmarks={handleClearBookmarks}
                onClearSubtitles={handleClearSubtitles}
                onOpenDictionary={handleOpenDictionary}
                activeStation={activeStation}
                onOpenStationManager={() => setIsStationModalOpen(true)}
                readingMode={readingMode}
                onReadingModeChange={setReadingMode}
                effectiveTheme={effectiveTheme}
                chineseVariant={chineseVariant}
                onChineseVariantChange={setChineseVariant}
                fontSize={subtitleFontSize}
                onFontSizeChange={setSubtitleFontSize}
                highlightDifficulty={highlightDifficulty}
                onHighlightDifficultyChange={handleHighlightDifficultyChange}
              />
            </div>

            <div className={contentSource === 'youtube' ? 'contents' : 'hidden'}>
              <YouTubeBilingualView
                widgetTimerRequest={widgetTimerRequest}
                onOpenDictionary={handleOpenDictionary}
                readingMode={readingMode}
                onReadingModeChange={setReadingMode}
                effectiveTheme={effectiveTheme}
                chineseVariant={chineseVariant}
                onChineseVariantChange={setChineseVariant}
                fontSize={subtitleFontSize}
                onFontSizeChange={setSubtitleFontSize}
                highlightDifficulty={highlightDifficulty}
                onHighlightDifficultyChange={handleHighlightDifficultyChange}
                onPlaybackStateChange={setYoutubePlaybackState}
                isVideoLoopEnabled={isYouTubeLoopEnabled}
                onSwitchToRadioMode={() => handleContentSourceChange('radio')}
                isActive={contentSource === 'youtube'}
              />
            </div>
          </>
        )}

        {activeTab === 'code' && <AndroidCodeExplorer />}

        {activeTab === 'api' && (
          <div className="bg-slate-900 rounded-2xl p-6 border border-slate-800 space-y-6">
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2 mb-1">
                <Cpu className="w-5 h-5 text-blue-400" />
                <span>系統與 API 架構規格說明</span>
              </h2>
              <p className="text-xs text-slate-400">
                本系統包含完整 Jetpack Compose Native Android 原生程式碼與 Web 即時直連廣播服務
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Radio Spec */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-blue-400">1. 音訊串流引擎</span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                </div>
                <h4 className="font-bold text-sm text-white">美西公共新聞廣播</h4>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Android 採用 <code className="text-blue-300 font-mono">androidx.media3.exoplayer.ExoPlayer</code> 串流直播 URL: <br />
                  <code className="text-slate-300 font-mono text-[11px] block mt-1 break-all bg-slate-900 p-1.5 rounded">
                    https://npr-ice.streamguys1.com/live.mp3
                  </code>
                </p>
              </div>

              {/* STT Engine Spec */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-blue-400">2. Real-Time STT 語音轉文字</span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                </div>
                <h4 className="font-bold text-sm text-white">Groq Whisper Large V3 Turbo</h4>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Groq LPU 雲端晶片極速聽寫（$0.04/hr）：<br />
                  <code className="text-slate-300 font-mono text-[10px] block mt-1 break-all bg-slate-900 p-1.5 rounded">
                    model=whisper-large-v3-turbo (Groq Cloud API)
                  </code>
                  備用降級：<code className="text-emerald-400 font-mono">Deepgram Nova-2 WebSocket</code>
                </p>
              </div>

              {/* Local Translation Spec */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-blue-400">3. 翻譯引擎</span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                </div>
                <h4 className="font-bold text-sm text-white">本機高效率繁體中文翻譯</h4>
                <p className="text-xs text-slate-400 leading-relaxed">
                  將英文 Finalized Transcript 即時進行高效率繁體中文翻譯，零 API 配額限制且極速無延遲。
                </p>
              </div>
            </div>

            {/* Architecture Flow Diagram */}
            <div className="bg-slate-950 p-5 rounded-xl border border-slate-800 space-y-3">
              <h3 className="font-bold text-sm text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>資料串流架構圖 (Data Pipeline Flow)</span>
              </h3>
              <div className="flex flex-col md:flex-row items-center justify-between gap-3 text-center text-xs font-mono">
                <div className="bg-slate-900 p-3 rounded-lg border border-slate-800 w-full">
                  <div className="text-blue-400 font-bold mb-1">Public Radio Stream</div>
                  <div className="text-slate-400 text-[11px]">live.mp3</div>
                </div>
                <span className="text-slate-500 font-bold">➔</span>
                <div className="bg-slate-900 p-3 rounded-lg border border-slate-800 w-full">
                  <div className="text-blue-400 font-bold mb-1">Deepgram WebSocket</div>
                  <div className="text-slate-400 text-[11px]">Nova-2 STT Model</div>
                </div>
                <span className="text-slate-500 font-bold">➔</span>
                <div className="bg-slate-900 p-3 rounded-lg border border-slate-800 w-full">
                  <div className="text-emerald-400 font-bold mb-1">High-Speed Local Engine</div>
                  <div className="text-slate-400 text-[11px]">English ➔ 繁體中文</div>
                </div>
                <span className="text-slate-500 font-bold">➔</span>
                <div className="bg-slate-900 p-3 rounded-lg border border-slate-800 w-full">
                  <div className="text-emerald-400 font-bold mb-1">Jetpack Compose UI</div>
                  <div className="text-slate-400 text-[11px]">Bilingual Cards LazyColumn</div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Station Manager Modal */}
      <StationManagerModal
        isOpen={isStationModalOpen}
        onClose={() => setIsStationModalOpen(false)}
        stations={stations}
        activeStation={activeStation}
        onSelectStation={(station) => {
          setActiveStation(station);
          setIsStationModalOpen(false);
          scrollToSubtitleReadingPosition();
        }}
        onUpdateStations={handleUpdateStations}
      />

      {/* Free Local Dictionary Modal */}
      <DictionaryModal
        isOpen={isDictOpen}
        onClose={() => setIsDictOpen(false)}
        initialWord={dictWord}
      />

      {/* PWA Install Guide Modal */}
      {showInstallModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl text-slate-100 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-500/10 text-emerald-400 rounded-xl">
                  <Download className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-base sm:text-lg text-white">安裝廣播 App 到手機桌面</h3>
              </div>
              <button
                onClick={() => setShowInstallModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Direct PWA Install Prompt Button if event captured */}
            {deferredPrompt && (
              <div className="p-3 bg-emerald-500/15 border border-emerald-500/40 rounded-xl space-y-2">
                <div className="font-bold text-emerald-300 text-xs flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  <span>系統已偵測到一鍵安裝支援！</span>
                </div>
                <button
                  onClick={async () => {
                    try {
                      deferredPrompt.prompt();
                      const { outcome } = await deferredPrompt.userChoice;
                      if (outcome === 'accepted') {
                        setIsInstalled(true);
                      }
                      setDeferredPrompt(null);
                      setShowInstallModal(false);
                    } catch (e) {
                      console.error('Direct install prompt error:', e);
                    }
                  }}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  點此立即跳出 Chrome 原生安裝 App 視窗
                </button>
              </div>
            )}

            {/* In-App Browser Warning Alert */}
            <div className="p-3 bg-amber-500/15 border border-amber-500/30 rounded-xl space-y-1.5">
              <div className="font-semibold text-amber-300 text-xs flex items-center gap-1.5">
                <span>⚠️ 為什麼預設安裝容易失敗或無法下載？</span>
              </div>
              <p className="text-slate-300 text-[11px] leading-relaxed">
                若是從 <b>LINE、FB、IG、微信或預覽視窗 (iFrame)</b> 內開啟，內建瀏覽器會<b>全面封鎖</b>手機安裝 PWA App 的權限！
              </p>
            </div>

            {/* iOS vs Android Instruction Tabs */}
            <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
              <div className="p-3 bg-slate-800/80 border border-slate-700/80 rounded-xl space-y-2">
                <div className="font-bold text-blue-400 text-xs flex items-center gap-1.5">
                  <span>📱 安卓 Chrome / 跨平台手動安裝步驟：</span>
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-300 text-[11px]">
                  <li>點選瀏覽器右上角 <span className="font-mono bg-slate-700 px-1.5 py-0.5 rounded text-white font-bold">⋮</span> 選單</li>
                  <li>尋找並點擊 <span className="font-bold text-emerald-400 bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-800">「安裝應用程式」</span> 或 <span className="font-bold text-emerald-400">「新增至主螢幕」</span></li>
                  <li>點擊 <span className="font-bold text-white">「新增」</span>，即可在手機桌面建立獨立 App 圖示！</li>
                </ol>
              </div>

              <div className="p-3 bg-slate-800/80 border border-slate-700/80 rounded-xl space-y-2">
                <div className="font-bold text-sky-300 text-xs flex items-center gap-1.5">
                  <span>🍎 iPhone / iPad (Safari) 安裝步驟：</span>
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-300 text-[11px]">
                  <li>請務必使用 <span className="font-bold text-white">Safari 瀏覽器</span> 開啟本頁</li>
                  <li>點擊 Safari 底部工具列的 <span className="font-bold text-sky-400">「分享 📤」</span> 按鈕</li>
                  <li>向上滑動選單，點擊 <span className="font-bold text-emerald-400">「加入主螢幕 ➕」</span> 即完成！</li>
                </ol>
              </div>

              {/* URL Copy Tool for External Browser Opening */}
              <div className="space-y-1.5 p-3 bg-slate-800/60 border border-slate-700/60 rounded-xl">
                <div className="font-bold text-emerald-400 text-xs flex items-center gap-1.5">
                  <span>🔗 複製獨立 App 網址在外部 Chrome/Safari 開啟</span>
                </div>
                <button
                  onClick={handleCopyUrl}
                  className="w-full mt-1 py-2 px-3 bg-blue-600/90 hover:bg-blue-500 text-white font-bold rounded-lg text-xs transition-colors flex items-center justify-center gap-1.5 shadow cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  複製 App 專屬網址（貼至原生 Chrome 瀏覽器）
                </button>
                {copyStatus && (
                  <div className="text-[11px] text-emerald-300 font-semibold text-center mt-1">
                    {copyStatus}
                  </div>
                )}
              </div>

              {/* Reset Cache Option */}
              <div className="p-3 bg-slate-800/40 border border-slate-800 rounded-xl space-y-1.5">
                <div className="font-bold text-slate-400 text-[11px] flex items-center gap-1.5">
                  <span>🔄 遇到暫存衝突？</span>
                </div>
                <button
                  onClick={handleResetPwaAndReload}
                  className="w-full py-1.5 px-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium rounded-lg text-[11px] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  重置 PWA 註冊暫存並重新載入
                </button>
              </div>
            </div>

            <div className="pt-1 flex flex-col gap-2">
              <button
                onClick={() => {
                  setShowInstallModal(false);
                  setActiveTab('code');
                }}
                className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 font-semibold rounded-xl text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>📦 需要 Android Kotlin 原生專案檔？切換至 Code 頁面</span>
              </button>
              <button
                onClick={() => setShowInstallModal(false)}
                className="w-full py-2 bg-slate-800/80 hover:bg-slate-700/80 text-slate-300 font-semibold rounded-xl text-xs transition-colors cursor-pointer"
              >
                關閉說明視窗，返回雙語電台
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Notification Toast Message */}
      {notifToastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 bg-slate-900/95 border border-emerald-500/50 text-emerald-300 font-medium text-xs rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 animate-fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{notifToastMessage}</span>
        </div>
      )}

      {/* Notification Permission Prompt Modal (Shown only when not granted) */}
      {showNotificationPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl text-slate-100 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-blue-500/15 text-blue-400 rounded-xl border border-blue-500/30">
                  <Bell className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-white">開啟「手機下拉控制列」</h3>
                  <p className="text-[11px] text-slate-400">通知權限設定提示</p>
                </div>
              </div>
              <button
                onClick={handleDismissNotificationPrompt}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
              <p className="text-slate-200 text-xs leading-relaxed">
                開啟通知權限後，您可以在手機<b>「下拉通知中心」</b>及<b>「鎖定畫面」</b>直接控制廣播播放、暫停與電台狀態，無須頻繁解鎖或切換 App 畫面！
              </p>

              <div className="p-3 bg-slate-800/80 border border-slate-700/80 rounded-xl space-y-2.5">
                <div className="flex items-start gap-2 text-[11px] text-slate-300">
                  <span className="text-emerald-400 font-bold shrink-0">⚡</span>
                  <div>
                    <span className="font-bold text-white">極致流暢、零延遲：</span>
                    <span className="text-slate-400"> 採用全新輕量化無鎖控制架構，徹底解決先前下拉選單造成的語音與字幕卡頓問題。</span>
                  </div>
                </div>
                <div className="flex items-start gap-2 text-[11px] text-slate-300">
                  <span className="text-blue-400 font-bold shrink-0">🎵</span>
                  <div>
                    <span className="font-bold text-white">背景與鎖定畫面控制：</span>
                    <span className="text-slate-400"> 手機關閉螢幕或切換其他 App 時，仍可隨時掌控即時電台。</span>
                  </div>
                </div>
                <div className="flex items-start gap-2 text-[11px] text-slate-300">
                  <span className="text-amber-400 font-bold shrink-0">🔇</span>
                  <div>
                    <span className="font-bold text-white">安靜無擾保證：</span>
                    <span className="text-slate-400"> 僅在播放廣播時常駐快捷按鈕，絕不發送廣告或震動干擾。</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                onClick={handleRequestNotification}
                className="w-full py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold rounded-xl text-xs sm:text-sm transition-all shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer active:scale-98"
              >
                <Bell className="w-4 h-4" />
                <span>立即開啟通知權限</span>
              </button>
              <button
                onClick={handleDismissNotificationPrompt}
                className="w-full py-2.5 bg-slate-800 hover:bg-slate-700/80 text-slate-300 font-medium rounded-xl text-xs transition-colors cursor-pointer text-center"
              >
                稍後再說（直接進入主畫面）
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Exit Confirmation Modal */}
      {showExitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-sm w-full p-5 sm:p-6 shadow-2xl text-slate-100 space-y-4">
            <div className="flex items-center gap-3 border-b border-slate-800 pb-3">
              <div className="p-2.5 bg-red-500/15 text-red-400 rounded-xl border border-red-500/30">
                <Power className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-base text-white">確認退出應用程式？</h3>
                <p className="text-[11px] text-slate-400">Bilingo Video</p>
              </div>
            </div>

            <div className="space-y-2 text-xs text-slate-300 leading-relaxed">
              <p className="text-slate-200 text-xs">
                確定要關閉並退出 <b>Bilingo Video</b> 嗎？
              </p>
              <div className="p-3 bg-slate-800/80 border border-slate-700/80 rounded-xl space-y-1.5 text-[11px]">
                <div className="flex items-center gap-2 text-emerald-400 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>停止廣播即時串流與背景播放服務</span>
                </div>
                <div className="flex items-center gap-2 text-blue-400 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>安全清理臨時記憶體快取，釋放系統資源</span>
                </div>
              </div>
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                onClick={handleConfirmExit}
                className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white font-bold rounded-xl text-xs sm:text-sm transition-all shadow-lg shadow-red-600/30 flex items-center justify-center gap-2 cursor-pointer active:scale-98"
              >
                <Power className="w-4 h-4" />
                <span>清理快取並退出</span>
              </button>
              <button
                onClick={() => setShowExitModal(false)}
                className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium rounded-xl text-xs transition-colors cursor-pointer text-center"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 底部工具列（BLG-24，同步自上架版 285）：「置頂分頁／閱讀模式」與「回歸即時」都放這裡，佔滿寬度，
          頁面底部留出等高空間（見 index.css .bottom-dock），不會蓋住字幕與按鍵。
          「回歸即時」由 YouTubeBilingualView 用 portal 放進來；沒有鍵時整條隱藏。 */}
      <div
        id="bottom-dock"
        className={`bottom-dock fixed inset-x-0 bottom-0 z-40 flex items-center justify-center gap-3 px-4 pt-2 border-t ${
          effectiveTheme === 'paper'
            ? 'bg-[#FDF8EE] border-[#D8C49E]'
            : effectiveTheme === 'light'
            ? 'bg-white border-slate-200'
            : 'bg-slate-950 border-slate-800'
        }`}
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom, 0px))' }}
      >
      <AnimatePresence>
        {activeTab === 'app' && (showBackToReadingFab || showScrollDownToReadingFab) && (
          <motion.button
            key={showBackToReadingFab ? 'back-to-reading-up' : 'back-to-reading-down'}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.92 }}
            transition={{ type: 'spring', stiffness: 450, damping: 26 }}
            onClick={handleReturnToReadingMode}
            title={
              showBackToReadingFab
                ? (contentSource === 'youtube' ? '回到 YouTube 雙語閱讀與影音播放位置' : '回到閱讀模式（置頂「即時 / 紀錄 / 收藏 / 生詞」分頁）')
                : (contentSource === 'youtube' ? '拉回 YouTube 雙語閱讀視窗' : '拉回閱讀模式（置頂播放與字幕區）')
            }
            aria-label="回到雙語閱讀模式"
            id={showBackToReadingFab ? 'back-to-reading-mode-fab' : 'scroll-down-to-reading-fab'}
            className={`px-3.5 py-1.5 rounded-full border cursor-pointer flex flex-row items-center justify-center gap-1.5 select-none transition-colors duration-150 group ring-2 ${showBackToReadingFab ? 'ring-blue-500/30' : 'ring-emerald-500/30'} ${
              effectiveTheme === 'paper'
                ? 'bg-[#FFFDF7] border-[#C8B282] text-[#3B2E1E]'
                : effectiveTheme === 'light'
                ? 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-white'
                : 'bg-slate-900 border-slate-700 text-slate-100 hover:bg-slate-800'
            }`}
          >
            {showBackToReadingFab ? (
              <>
                <ArrowUp className="w-4 h-4 text-blue-500 dark:text-blue-400 group-hover:-translate-y-0.5 transition-transform duration-200" />
                <span className="text-xs font-bold leading-none opacity-90 group-hover:opacity-100 whitespace-nowrap">
                  置頂分頁
                </span>
              </>
            ) : (
              <>
                <ArrowDown className="w-4 h-4 text-emerald-500 dark:text-emerald-400 group-hover:translate-y-0.5 transition-transform duration-200" />
                <span className="text-xs font-bold leading-none opacity-90 group-hover:opacity-100 whitespace-nowrap">
                  閱讀模式
                </span>
              </>
            )}
          </motion.button>
        )}
      </AnimatePresence>
      </div>

      {/* Sleep Timer Modal */}
      <SleepTimerModal
        isOpen={isSleepTimerModalOpen}
        onClose={() => setIsSleepTimerModalOpen(false)}
        sleepMinutes={sleepMinutes}
        remainingSeconds={remainingSeconds}
        onSelectMinutes={selectSleepTimer}
        onAddMinutes={addMinutes}
        theme={effectiveTheme}
      />
    </div>
  );
}
