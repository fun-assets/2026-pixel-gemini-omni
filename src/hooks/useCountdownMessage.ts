import CountdownMessage from '@/components/countdownMessage';
import { Context } from '@/settings/constant';
import { ActionType } from '@/settings/type';
import { createElement, useContext } from 'react';

/** 錯誤訊息顯示幾秒後自動關閉 */
const MESSAGE_SECONDS = 5;

/** 以 Modal 顯示訊息，倒數結束自動關閉 */
const useCountdownMessage = () => {
  const [, setContext] = useContext(Context);

  return (body: string) => {
    setContext({
      type: ActionType.Modal,
      state: {
        enabled: true,
        title: '系統訊息',
        body: createElement(CountdownMessage, { body, seconds: MESSAGE_SECONDS }),
        label: ['確認'],
        onClose: () => {},
      },
    });
  };
};
export default useCountdownMessage;
