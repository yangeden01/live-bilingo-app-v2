import { useEffect, useRef } from 'react';

/**
 * Android 返回鍵：有彈出視窗開著時，返回鍵只關掉最上層的視窗，不離開 App。
 * 原生端（MainActivity.webBackCallback）只在這裡有登記時才攔截返回鍵，並呼叫 __bilingoHandleBack。
 */
const handlers: Array<() => void> = [];

function syncNativeInterception() {
  try {
    const win = window as any;
    (win.AndroidBridge || win.Android)?.setWebBackEnabled?.(handlers.length > 0);
  } catch (_) {}
}

if (typeof window !== 'undefined') {
  (window as any).__bilingoHandleBack = (): boolean => {
    const top = handlers[handlers.length - 1];
    if (!top) return false;
    top();
    return true;
  };
  // 網頁重新載入後，清掉原生端上一次留下的攔截狀態
  syncNativeInterception();
}

/** active 為 true 時登記 onBack；後開的視窗先關。要放在元件提前 return 之前呼叫。 */
export function useBackHandler(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    const handler = () => onBackRef.current();
    handlers.push(handler);
    syncNativeInterception();
    return () => {
      const index = handlers.lastIndexOf(handler);
      if (index >= 0) handlers.splice(index, 1);
      syncNativeInterception();
    };
  }, [active]);
}
