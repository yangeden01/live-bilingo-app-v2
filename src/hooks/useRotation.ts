import { prepareVideo, type PreparedVideo } from './useYouTubeSubtitles';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Clip, categoryOf, chooseCategory, channelKey, loadRotation, pickClip } from '../utils/rotation';
import { getPersistentItem, setPersistentItem } from '../utils/persistentStorage';

const historyKey = 'yt_rotation_history';
function readHistory(): string[] {
  try {
    const saved = JSON.parse(getPersistentItem(historyKey) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}

export function useRotation(active: boolean, videoId: string, select: (clip: Clip, video: PreparedVideo) => void, pause: () => void) {
  const [phase, setPhase] = useState<'off'|'fetch'|'check'|'start'|'play'|'wait'>('off');
  const pool = useRef<Clip[]>([]);
  const [blocked, setBlocked] = useState<Record<string, string>>(() => {
    try {
      const value = JSON.parse(getPersistentItem('yt_rotation_blocked') || '{}');
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {}
    return {};
  });
  const [currentClip, setCurrentClip] = useState<Clip | null>(null);
  const remember = (channels: Record<string, string>) => {
    setPersistentItem('yt_rotation_blocked', JSON.stringify(channels));
    setBlocked(channels);
  };
  const queue = useRef<{ clip: Clip; video: PreparedVideo }[]>([]);
  const pending = useRef(new Set<string>());
  const [revision, wake] = useState(0);
  const resetQueue = useCallback(() => {
    // Replacing the set invalidates outstanding work, even on an immediate restart.
    pending.current = new Set();
    queue.current = [];
  }, []);
  useEffect(() => resetQueue, [resetQueue]);
  const updated = useRef(0);
  const failed = useRef(new Set<string>());
  const recent = useRef<string[]>([]);
  const history = useRef<string[]>([]);
  const selectRef = useRef(select);
  selectRef.current = select;
  const pauseRef = useRef(pause);
  pauseRef.current = pause;
  const stop = useCallback(() => {
    resetQueue();
    setCurrentClip(null);
    setPhase('off');
    pauseRef.current();
  }, []);
  const next = useCallback(() => {
    pauseRef.current();
    setPhase('fetch');
  }, []);
  const start = () => {
    resetQueue();
    wake(n => n + 1);
    recent.current = [];
    history.current = readHistory();
    failed.current.clear();
    next();
  };
  const skip = useCallback(() => {
    failed.current.add(videoId);
    next();
  }, [videoId, next]);

  useEffect(() => {
    if (!active && phase !== 'off') stop();
    if (!active || phase === 'off') return;
    if (phase === 'wait') {
      const timer = setTimeout(() => {
        updated.current = 0;
        failed.current.clear();
        setPhase('fetch');
      }, 60000);
      return () => clearTimeout(timer);
    }
  }, [active, phase, stop]);

  useEffect(() => {
    if (!active) return;
    if (phase === 'check' || phase === 'start') {
      const timer = setTimeout(skip, phase === 'check' ? 45000 : 18000);
      return () => clearTimeout(timer);
    }
  }, [active, phase, skip]);

  useEffect(() => {
    if (!active || (phase !== 'fetch' && phase !== 'play')) return;
    const jobs = pending.current;
    const stale = () => jobs !== pending.current;
    const background = phase === 'play';
    const now = Date.now();
    queue.current = queue.current.filter(({ clip }) =>
      clip.videoId !== videoId && !Object.hasOwn(blocked, channelKey(clip)) &&
      now - Date.parse(clip.publishedAt) <= 7 * 86400000);
    if (!background && queue.current.length) {
      const best = chooseCategory(queue.current.map(q => q.clip), history.current, recent.current);
      const index = queue.current.findIndex(q => q.clip === best);
      const { clip, video } = queue.current.splice(index, 1)[0];
      console.log('[Rotation] selected, remaining', queue.current.length, clip.category, clip.channelTitle);
      setCurrentClip(clip);
      selectRef.current(clip, video);
      setPhase('check');
      return;
    }
    if (background && (queue.current.length >= 4 || jobs.size)) return;
    if (now - updated.current > 30 * 60000 && !jobs.size) {
      let cancelled = false;
      loadRotation().then(clips => {
        if (cancelled || stale()) return;
        if (clips.length) pool.current = clips;
        updated.current = Date.now();
        wake(n => n + 1);
      });
      return () => { cancelled = true; };
    }

    function fill() {
      const excluded = new Set([...failed.current, ...jobs, ...queue.current.map(q => q.clip.videoId)]);
      while (jobs.size < (background ? 1 : 3)) {
        const reserved = queue.current.map(q => q.clip).concat(pool.current.filter(c => jobs.has(c.videoId)));
        const clip = pickClip(pool.current, history.current, excluded, videoId, Date.now(), blocked, recent.current, reserved);
        if (!clip) break;
        const id = clip.videoId;
        jobs.add(id);
        excluded.add(id);
        prepareVideo(id, stale).then(video => {
          if (stale()) return;
          if (video) {
            queue.current.push({ clip, video });
            console.log('[Rotation] prepared', queue.current.length);
          } else failed.current.add(id);
        }).catch(() => {
          if (!stale()) failed.current.add(id);
        }).finally(() => {
          jobs.delete(id);
          if (!stale()) wake(n => n + 1);
        });
      }
      if (!background && !jobs.size) setPhase('wait');
    }
    if (!background) return fill();
    const timer = setTimeout(fill, 800);
    return () => clearTimeout(timer);
  }, [active, phase, videoId, skip, stop, blocked, revision]);

  const started = () => {
    if (phase !== 'start') return;
    if (currentClip) recent.current = [...recent.current, categoryOf(currentClip)].slice(-12);
    history.current = [...history.current.filter(id => id !== videoId), videoId].slice(-600);
    setPersistentItem(historyKey, JSON.stringify(history.current));
    setPhase('play');
  };
  const label = {off: '無限輪播', fetch: '選片中', wait: '等候新片', check: '檢查雙語', start: '準備播放', play: '輪播中'}[phase];
  const exclude = () => {
    if (!currentClip || !channelKey(currentClip)) return;
    remember({ ...blocked, [channelKey(currentClip)]: currentClip.channelTitle });
    next();
  };
  const restore = (key: string) => {
    const copy = { ...blocked };
    delete copy[key];
    remember(copy);
    if (phase === 'wait') next();
  };
  return { phase, label, start, next, stop, skip, started, blocked, restore, exclude, currentClip, running: phase !== 'off',
    ready: useCallback(() => setPhase('start'), []) };
}
