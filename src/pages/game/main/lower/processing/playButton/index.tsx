import LiquidGlassButton from '@/components/LiquidGlassButton';
import TweenerProvider from '@/components/tweenProvider';
import { track } from '@/hooks/useTracker';
import { GameContext, GameLowerStepType } from '@/pages/game/config';
import { memo, useContext, useEffect, useRef, useState } from 'react';
import { twMerge } from 'tailwind-merge';
import './index.less';

/** 生成完成後取代進度條的按鈕，按下後才進入預覽並自動播放 */
const PlayButton = memo(() => {
  const [, setState] = useContext(GameContext);
  const [ctaEnd, setCtaEnd] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  // 按下後 500ms 內按 home 離開時，不能再被帶去預覽
  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (
    <TweenerProvider
      className='PlayButton'
      initialStyle={{ opacity: 0, x: -50 }}
      tweenTo={{ opacity: 1, x: 0 }}
      options={{ duration: 500, onEnd: () => setCtaEnd(true) }}
      shouldFadeIn
    >
      <LiquidGlassButton
        shape='pill'
        size={75}
        width='77%'
        wobbleAmount={0.05}
        wobbleSpeed={2}
        shadow
        blur={0}
        tint={0}
        onClick={() => {
          track({ pageName: '生成完成-生成影片播放', type: 'event' });
          timerRef.current = setTimeout(() => {
            setState((S) => ({ ...S, step: GameLowerStepType.preview }));
          }, 500);
        }}
      >
        <div className='cta'>
          <div>生成影片播放</div>
          <div className={twMerge(ctaEnd && 'animate-entry')} />
        </div>
      </LiquidGlassButton>
    </TweenerProvider>
  );
});
export default PlayButton;
