import { ERROR_HANDLING, REST_PATH } from '@/settings/config';
import { Context } from '@/settings/constant';
import { ActionType } from '@/settings/type';
import Fetcher from 'lesca-fetcher';
import { useContext, useState } from 'react';
import reportError, { TOnFail } from './reportError';

const useLocalVideoUpload = () => {
  const [, setContext] = useContext(Context);
  const [state, setState] = useState<any | undefined>();

  const onError = (error: unknown, body: string, onFail: TOnFail) => {
    reportError({ source: REST_PATH.uploadLocalVideo, error });
    if (ERROR_HANDLING.backToHome) {
      onFail();
      return;
    }
    setContext({
      type: ActionType.Modal,
      state: { enabled: true, title: '系統訊息', body },
    });
  };

  const fetch = async (argument: { relativePath: string }, onFail: TOnFail) => {
    try {
      const respond = (await Fetcher.post(REST_PATH.uploadLocalVideo, argument)) as any;
      if (respond.res) setState(respond);
      else onError(respond, respond.msg, onFail);
    } catch (error) {
      onError(error, '影片生成失敗，請洽工作人員。', onFail);
    }
  };
  return [state, fetch] as const;
};
export default useLocalVideoUpload;
