import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RewardType } from '../types';
import { REWARD_FEATURES, setRewardConsentHandler } from '../utils/adManager';
import { convertChinese } from '../utils/chineseConverter';
import { getPersistentItem } from '../utils/persistentStorage';
import { useBackHandler } from '../utils/backHandler';

/**
 * 播放獎勵廣告前的說明（AdMob 獎勵廣告政策）：每次播放前都要講清楚要看多久、換到什麼（Google 有時會連播 2 則，所以不寫「一則」，BLG-17），
 * 由使用者明確按下同意才播放；按「不用了」或點背景都算不同意，不影響其他功能。
 */
export const RewardConsentDialog: React.FC = () => {
  const [rewardType, setRewardType] = useState<RewardType | null>(null);
  const resolveRef = useRef<((accepted: boolean) => void) | null>(null);

  const finish = useCallback((accepted: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setRewardType(null);
    resolve?.(accepted);
  }, []);

  useEffect(() => {
    setRewardConsentHandler((type) => {
      // 連按兩次時，前一個詢問視為不同意
      resolveRef.current?.(false);
      return new Promise<boolean>((resolve) => {
        resolveRef.current = resolve;
        setRewardType(type);
      });
    });
    return () => {
      setRewardConsentHandler(null);
      resolveRef.current?.(false);
      resolveRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!rewardType) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rewardType, finish]);

  useBackHandler(rewardType !== null, () => finish(false));

  if (!rewardType) return null;

  const isSimplified = getPersistentItem('bilingo_chinese_variant') === 'simplified';
  const t = (text: string) => (isSimplified ? convertChinese(text, 'simplified') : text);

  return (
    <div
      className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/80 p-4"
      onClick={() => finish(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reward-consent-title"
        className="w-full max-w-sm rounded-2xl border border-stone-700 bg-stone-900 p-5 text-stone-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="reward-consent-title" className="text-lg font-bold">
          {t('要看廣告嗎？')}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-stone-300">
          {t('看完廣告（約 1 分鐘，有時會連續 2 則），就能獲得：')}
        </p>
        <p className="mt-1 text-base font-bold text-amber-400">
          {t(REWARD_FEATURES[rewardType].rewardText)}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-stone-400">
          {t('中途關閉廣告不會獲得獎勵。不看也可以照常播放影片和看字幕。')}
        </p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => finish(false)}
            className="min-h-[48px] rounded-xl border border-stone-600 text-sm font-bold text-stone-100 active:scale-95"
          >
            {t('不用了')}
          </button>
          <button
            type="button"
            onClick={() => finish(true)}
            className="min-h-[48px] rounded-xl bg-amber-500 text-sm font-bold text-stone-950 active:scale-95"
          >
            {t('同意，看廣告')}
          </button>
        </div>
      </div>
    </div>
  );
};
