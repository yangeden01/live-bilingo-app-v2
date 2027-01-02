import { useCallback, useEffect, useRef, useState } from 'react';
import { Clip, loadRotation, pickClip } from '../utils/rotation';
import { getPersistentItem, setPersistentItem } from '../utils/persistentStorage';

const historyKey = 'yt_rotation_history';
function readHistory(): string[] {
  try {
    const saved = JSON.parse(getPersistentItem(historyKey) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}

export function useRotation(active: boolean, videoId: string, select: (clip: Clip) => void, pause: () => void) {
  const [phase, setPhase] = useState<'off'|'fetch'|'check'|'start'|'play'|'wait'>('off');
  const pool = useRef<Clip[]>([]);
  const updated = useRef(0);
  const failed = useRef(new Set<string>());
  const history = useRef<string[]>([]);
  const selectRef = useRef(select);
  selectRef.current = select;
  const pauseRef = useRef(pause);
  pauseRef.current = pause;
  const stop = useCallback(() => {
    setPhase('off');
    pauseRef.current();
  }, []);
  const next = useCallback(() => {
    pauseRef.current();
    setPhase('fetch');
  }, []);
  const start = () => {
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
    if (!active || phase === 'off' || phase === 'play') return;
    if (phase === 'wait') {
      const timer = setTimeout(() => {
        updated.current = 0;
        failed.current.clear();
        setPhase('fetch');
      }, 60000);
      return () => clearTimeout(timer);
    }
    if (phase === 'check' || phase === 'start') {
      const timer = setTimeout(skip, phase === 'check' ? 45000 : 18000);
      return () => clearTimeout(timer);
    }
    let cancelled = false;
    async function choose() {
      if (!pool.current.length || Date.now() - updated.current > 30 * 60000) {
        const clips = await loadRotation();
        if (cancelled) return;
        if (clips.length) pool.current = clips;
        updated.current = Date.now();
      }
      const clip = pickClip(pool.current, history.current, failed.current, videoId, Date.now());
      if (!clip) return setPhase('wait');
      selectRef.current(clip);
      setPhase('check');
    }
    const timer = setTimeout(choose, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, phase, videoId, skip, stop]);

  const started = () => {
    if (phase !== 'start') return;
    history.current = [...history.current.filter(id => id !== videoId), videoId].slice(-600);
    setPersistentItem(historyKey, JSON.stringify(history.current));
    setPhase('play');
  };
  const label = {off: '無限輪播', fetch: '選片中', wait: '等候新片', check: '檢查雙語', start: '準備播放', play: '輪播中'}[phase];
  return { phase, label, start, next, stop, skip, started, running: phase !== 'off',
    ready: useCallback(() => setPhase('start'), []) };
}
