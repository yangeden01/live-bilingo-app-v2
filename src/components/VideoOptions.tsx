import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../utils/backHandler';
import type { useRotation } from '../hooks/useRotation';

export type VideoPanel = 'widget' | 'timer' | 'channels';

export function VideoOptions({ panel, close, rotation, setTimer, remaining }: {
  panel: VideoPanel;
  close: () => void;
  rotation: ReturnType<typeof useRotation>;
  setTimer: (minutes: number) => void;
  remaining: number;
}) {
  const [minutes, setMinutes] = useState('');
  useBackHandler(true, close);
  const name = rotation.currentClip?.channelTitle;
  const widget = panel === 'widget';
  const title = panel === 'channels' ? '輪播黑名單' : widget ? '定時輪播' : '定時關閉 App';
  const button = 'min-h-11 px-3 rounded-xl bg-slate-800 border border-slate-700 font-medium active:bg-teal-800';
  return createPortal(
    <div className="fixed inset-0 z-[30000] grid place-items-center bg-black/70 p-4" onClick={close}>
      <section role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
        className="max-h-[90dvh] overflow-y-auto w-full max-w-md rounded-2xl bg-slate-950 text-slate-100 border border-slate-700 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={close} className="h-10 px-3 text-slate-300">返回</button>
        </div>
        {panel === 'channels' ? <>
          {rotation.running && name && rotation.phase !== 'fetch' && rotation.phase !== 'wait' &&
            <button type="button" className={button + ' w-full text-rose-300'}
              onClick={() => { rotation.exclude(); close(); }}>排除「{name}」並換片</button>}
          <p className="text-sm text-slate-400">已排除的頻道只影響這台裝置的輪播，仍可手動播放。</p>
          {Object.keys(rotation.blocked).length === 0 && <p>尚未排除任何頻道</p>}
          {Object.entries(rotation.blocked).map(([key, label]) =>
            <div key={key} className="flex items-center justify-between gap-3">
              <span>{label}</span>
              <button type="button" className={button + ' shrink-0 text-teal-300'} onClick={() => rotation.restore(key)}>解除</button>
            </div>)}
        </> : <>
          <p className="text-sm text-slate-300">{widget ? '選好時間後，立即全螢幕輪播。' : ''}時間到會停止播放並關閉 App。</p>
          <div className="grid grid-cols-3 gap-2">
            {[15, 30, 45, 60, 90, 120].map(n =>
              <button key={n} type="button" className={button} onClick={() => setTimer(n)}>{n} 分鐘</button>)}
          </div>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setTimer(Number(minutes)); }}>
            <input type="number" required min={1} max={180} step={1} inputMode="numeric" value={minutes}
              onChange={e => setMinutes(e.target.value)} placeholder="自訂 1～180 分鐘" aria-label="自訂分鐘"
              className="min-w-0 flex-1 rounded-xl px-3 bg-slate-800 text-base" />
            <button type="submit" className={button + ' text-teal-300'}>{widget ? '開始輪播' : '設定'}</button>
          </form>
          {remaining > 0 && !widget && <button type="button" className={button + ' w-full text-rose-300'}
            onClick={() => setTimer(0)}>取消定時（剩 {Math.ceil(remaining / 60)} 分鐘）</button>}
        </>}
      </section>
    </div>, document.body);
}
