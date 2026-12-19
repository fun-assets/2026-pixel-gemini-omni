import { ERROR_HANDLING, REST_PATH } from '@/settings/config';
import { Context } from '@/settings/constant';
import { ActionType } from '@/settings/type';
import Fetcher from 'lesca-fetcher';
import { useContext, useState } from 'react';
import { IRespond } from '../../setting';
import reportError, { TOnFail } from './reportError';

type TArgument = { image: string };

const useSaveImage = () => {
  const [, setContext] = useContext(Context);
  const [state, setState] = useState<IRespond | undefined>();

  const onError = (error: unknown, onFail: TOnFail) => {
    reportError({ source: REST_PATH.saveImage, error });
    if (ERROR_HANDLING.backToHome) {
      onFail();
      return;
    }
    setContext({
      type: ActionType.Modal,
      state: { enabled: true, title: '系統訊息', body: '圖片儲存失敗，請洽工作人員。' },
    });
  };

  const fetch = async (argument: TArgument, onFail: TOnFail) => {
    try {
      const respond = (await Fetcher.post(REST_PATH.saveImage, argument)) as IRespond;
      if (!respond.res) {
        onError(respond, onFail);
        return;
      }
      setState(respond);
    } catch (error) {
      onError(error, onFail);
    }
  };

  return [state, fetch] as const;
};

export default useSaveImage;
