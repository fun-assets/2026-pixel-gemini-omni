import Columns from '@/components/columns';
import { GameContext } from '@/pages/game/config';
import useTween, { Bezier } from 'lesca-use-tween';
import { memo, useContext, useEffect, useState } from 'react';
import './index.less';
import PlayButton from './playButton';
import RetryNotice from './retryNotice';

const GENERATE_DURATION = 220000;

const Processing = memo(() => {
  const [{ generatedVideo, videoRetry }] = useContext(GameContext);
  const [style, setStyle] = useTween({ width: '0%' });
  const [isFinished, setIsFinished] = useState(false);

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
          onEnd: () => setIsFinished(true),
        },
      );
    }
  }, [generatedVideo]);

  return (
    <div className='Processing'>
      <Columns
        gap='0'
        leftNode={
          <div className='leftSide'>
            <video src='videos/processing.mp4' muted loop autoPlay playsInline />
          </div>
        }
        rightNode={
          <div className='rightSide'>
            {isFinished ? (
              <PlayButton />
            ) : (
              <>
                <div className='h1' />
                <div className='h2' />
                <div className='barArea'>
                  <div className='bar'>
                    <div style={style} />
                  </div>
                  {videoRetry && !generatedVideo && <RetryNotice {...videoRetry} />}
                </div>
              </>
            )}
          </div>
        }
      />
    </div>
  );
});
export default Processing;
