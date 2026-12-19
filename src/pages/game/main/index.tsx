import Blockquote from '@/components/blockquote';
import Section from '@/components/section';
import { MOCK } from '@/hooks/postApi';
import reportError from '@/hooks/reportError';
import { track } from '@/hooks/useTracker';
import { Context } from '@/settings/constant';
import { ActionType } from '@/settings/type';
import { useContext, useEffect } from 'react';
import { GameContext, GameLowerStepType, WebcamForceOpen } from '../config';
import './index.less';
import Lower from './lower';
import { getVideoDevices } from './lower/webcam/misc';
import Upper from './upper';

const Main = () => {
  const [context] = useContext(Context);
  const { tracks } = context[ActionType.Sounds]!;

  const [{ step }, setState] = useContext(GameContext);

  useEffect(() => {
    const devicesPromise =
      MOCK === 'camera' ? Promise.reject(new Error('[mock] 相機異常')) : getVideoDevices();
    devicesPromise
      .then((devices) => {
        if (devices.length > 0) {
          setState((prev) => ({
            ...prev,
            webcamDeviceId:
              prev.webcamDeviceId || (WebcamForceOpen ? devices[0].deviceId : undefined),
          }));
        }
      })
      .catch((error) => {
        reportError({ source: 'camera', error });
        // The picker handles camera permission errors and user-facing messaging.
        setState((prev) => ({ ...prev, step: GameLowerStepType.error }));
      });
  }, []);

  useEffect(() => {
    if (!tracks) return;
    tracks.play('bgm', 1, false);
  }, [tracks]);

  return (
    <div className='Main'>
      {step !== GameLowerStepType.preview && (
        <>
          <Blockquote height='upper'>
            <Section width='w-full'>
              <Upper />
            </Section>
          </Blockquote>
        </>
      )}
      <Blockquote height='lower'>
        <Section width='w-full' isButton>
          <Lower />
        </Section>
        <button
          className='home'
          onClick={() => {
            setState((S) => ({ ...S, step: GameLowerStepType.entry }));
            track({
              pageName: `回首頁-${Object.entries(GameLowerStepType).find(([_, value]) => value === step)?.[0] || ''}`,
              type: 'event',
            });
            tracks?.stop('camera');
          }}
        />
      </Blockquote>
    </div>
  );
};
export default Main;
