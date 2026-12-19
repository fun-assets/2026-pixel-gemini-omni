import LiquidGlassButton from '@/components/LiquidGlassButton';
import { GameContext, GameLowerStepType } from '@/pages/game/config';
import { memo, useContext, useEffect, useRef, useState } from 'react';
import './index.less';
import { Context } from '@/settings/constant';
import { ActionType } from '@/settings/type';
import useTracker, { track } from '@/hooks/useTracker';

const Preview = memo(() => {
  const [context, setContext] = useContext(Context);
  const { tracks } = context[ActionType.Sounds]!;
  const [{ videoURL }, setState] = useContext(GameContext);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  // LiquidGlassButton 只能按一次，播放失敗時換 key 讓客人可以再按
  const [playAttempt, setPlayAttempt] = useState(0);

  useTracker({ pageName: '預覽成品', type: 'pageView' });

  const handleReady = () => {
    setIsReady(true);
    setContext({ type: ActionType.LoadingProcess, state: { enabled: false } });
  };

  useEffect(() => {
    setIsPlaying(false);
    // 影片可能比 effect 更早載入完成，這時不會再收到 onLoadedData
    if (videoRef.current && videoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      handleReady();
      return;
    }
    setIsReady(false);
    setContext({ type: ActionType.LoadingProcess, state: { enabled: true } });
  }, [videoURL]);

  useEffect(() => {
    tracks?.pause('bgm');
    return () => {
      setContext({ type: ActionType.LoadingProcess, state: { enabled: false } });
      tracks?.play('bgm', 1, false);
    };
  }, []);

  const handlePlay = () => {
    track({ pageName: '預覽成品-播放影片', type: 'event' });
    setTimeout(() => {
      videoRef.current?.play().catch((error) => {
        console.error('影片播放失敗', error);
        setPlayAttempt((count) => count + 1);
      });
    }, 500);
  };

  return (
    <div className='Preview'>
      <video
        ref={videoRef}
        src={videoURL}
        className='h-full w-full object-cover'
        preload='auto'
        playsInline
        onLoadedData={handleReady}
        onPlaying={() => setIsPlaying(true)}
        onEnded={() => setState((S) => ({ ...S, step: GameLowerStepType.guide }))}
      />
      {isReady && !isPlaying && (
        <div className='playArea'>
          <LiquidGlassButton
            key={playAttempt}
            shape='pill'
            size={240}
            width={240}
            wobbleAmount={0.02}
            wobbleSpeed={2}
            shadow
            blur={8}
            aria-label='播放影片'
            onClick={handlePlay}
          >
            <svg className='playIcon' viewBox='0 0 24 24' aria-hidden>
              <path d='M8 5.5v13l10.5-6.5z' />
            </svg>
          </LiquidGlassButton>
        </div>
      )}
    </div>
  );
});
export default Preview;
