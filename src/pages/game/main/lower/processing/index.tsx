import { GameContext, GameLowerStepType } from '@/pages/game/config';
import { memo, useContext, useEffect } from 'react';
import './index.less';
import useTween, { Bezier } from 'lesca-use-tween';
import RetryNotice from './retryNotice';

const GENERATE_DURATION = 130000;

const Processing = memo(() => {
  const [{ generatedVideo, videoRetry }, setState] = useContext(GameContext);
  const [style, setStyle] = useTween({ width: '0%' });

  useEffect(() => {
    if (generatedVideo) return;
    // 重試時從目前位置放慢，剩下的長度涵蓋等待與重新生成的時間，不倒退
    const waiting = videoRetry ? Math.max(0, videoRetry.retryAt - Date.now()) : 0;
    setStyle({ width: '100%' }, { duration: waiting + GENERATE_DURATION, easing: Bezier.linear });
  }, [videoRetry]);

  useEffect(() => {
    if (generatedVideo) {
      setStyle(
        { width: '100%' },
        {
          duration: 100,
          onEnd: () => {
            setState((S) => ({ ...S, step: GameLowerStepType.preview }));
          },
        },
      );
    }
  }, [generatedVideo]);

  return (
    <div className='Processing'>
      <div className='h1' />
      <div className='h2' />
      <div className='barArea'>
        <div className='bar'>
          <div style={style} />
        </div>
        {videoRetry && !generatedVideo && <RetryNotice {...videoRetry} />}
      </div>
    </div>
  );
});
export default Processing;
