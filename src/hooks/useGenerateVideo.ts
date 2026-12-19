import { createElement, useContext, useRef, useState } from 'react';
import CountdownMessage from '@/components/countdownMessage';
import { Context } from '@/settings/constant';
import Fetcher from 'lesca-fetcher';
import { ERROR_HANDLING, GameStyles, RATE_LIMIT_RETRY, REST_PATH } from '@/settings/config';
import { ActionType, TVideoResponse } from '@/settings/type';
import reportError, { TOnFail } from './reportError';
import { track } from './useTracker';
import { TVideoRetry } from '@/pages/game/config';

type TArgument = { image: string; prompt: string; seed?: number };

type TOptions = {
  onFail: TOnFail;
  /** 這次體驗是否還在進行，客人離開後就不再重試 */
  isActive: () => boolean;
  onRetry: (retry: TVideoRetry) => void;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const getStyleName = (prompt: string) =>
  GameStyles.find((item) => item.prompt === prompt)?.name || '未知風格';

const useGenerateVideo = () => {
  const [, setContext] = useContext(Context);
  const [state, setState] = useState<TVideoResponse | undefined>();
  const fetchTime = useRef<number>(0);

  const showCountdownMessage = (body: string) => {
    setContext({
      type: ActionType.Modal,
      state: {
        enabled: true,
        title: '系統訊息',
        body: createElement(CountdownMessage, { body, seconds: 30 }),
        label: ['確認'],
        onClose: () => {},
      },
    });
  };

  const onError = (argument: TArgument, options: TOptions) => {
    if (ERROR_HANDLING.backToHome) {
      options.onFail();
      return;
    }
    if (fetchTime.current < 1) {
      fetchTime.current += 1;

      setContext({
        type: ActionType.Modal,
        state: {
          enabled: true,
          title: '',
          body: 'AI靈感發想中，請再試一次',
          label: ['再試一次'],
          onClose: () => {
            fetch(argument, options);
          },
        },
      });
    } else {
      //
      setContext({
        type: ActionType.Modal,
        state: {
          enabled: true,
          title: '系統訊息',
          body: '暫停服務，請洽門市人員協助狀況排除',
          label: ['非常感謝'],
          onClose: () => {
            setState({
              res: false,
              msg: '請洽人員協助狀況排除',
              data: {
                localPath: '',
                baseLocalPath: '',
                subfolder: '',
                fileName: '',
                filePath: '',
                relativePath: '',
                bytes: 0,
              },
            });
          },
        },
      });
    }
  };

  const fetch = async (argument: TArgument, options: TOptions, retried = 0): Promise<void> => {
    const { onFail, isActive, onRetry } = options;
    const style = getStyleName(argument.prompt);
    try {
      const respond = (await Fetcher.post(REST_PATH.generateVideo, argument)) as TVideoResponse;
      if (respond.res) {
        setState(respond);
        return;
      }
      reportError({ source: REST_PATH.generateVideo, style, error: respond });
      if (respond.code === 'rate_limited' && retried < RATE_LIMIT_RETRY.times) {
        if (!isActive()) return;
        const { times, defaultDelay, maxDelay } = RATE_LIMIT_RETRY;
        const delay = Math.min(respond.data.retryAfter ?? defaultDelay, maxDelay) * 1000;
        onRetry({ attempt: retried + 1, total: times, retryAt: Date.now() + delay });
        await wait(delay);
        // 等待期間客人可能已經離開，不要再送出付費請求
        if (!isActive()) return;
        return fetch(argument, options, retried + 1);
      }
      if (respond.code === 'no_video') {
        // 生成流程跑完但沒有回傳影片。不佔用 onError 的重試額度，
        // 也不進 error 頁，直接給專屬訊息並讓畫面回到首頁。
        track({
          pageName: 'Ai生成無影片',
          type: style,
        });
        if (ERROR_HANDLING.backToHome) {
          onFail();
          return;
        }
        // 先更新 state：Modal 的 ✕ 與點背景不會觸發 onClose，
        // 切 step 不能綁在 onClose 上，否則會卡在 processing 頁。
        setState(respond);
        showCountdownMessage('雲端 AI 運算錯誤回報，麻煩重新體驗一次');
      } else if (respond.code === 'content_blocked') {
        track({ pageName: 'Ai生成錯誤', type: style });
        if (ERROR_HANDLING.backToHome) {
          // 這次體驗已經結束，不要對下一位客人彈訊息
          if (!onFail()) return;
        } else setState(respond);
        showCountdownMessage(
          '您的服裝或配件上的圖案可能涉及版權，這次無法產生影片。請換件衣服，或拿下帽子、配件後，再體驗一次。',
        );
      } else onError(argument, options);
    } catch (error) {
      reportError({ source: REST_PATH.generateVideo, style, error });
      onError(argument, options);
    }
  };
  return [state, fetch] as const;
};
export default useGenerateVideo;
