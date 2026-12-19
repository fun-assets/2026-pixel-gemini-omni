import { TVideoRetry } from '@/pages/game/config';
import { memo, useEffect, useState } from 'react';
import './index.less';

const getSecondsLeft = (retryAt: number) => Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));

/** AI 服務忙線、正在自動重試時的提示。倒數結束後改顯示重新生成中。 */
const RetryNotice = memo(({ attempt, total, retryAt }: TVideoRetry) => {
  const [secondsLeft, setSecondsLeft] = useState(() => getSecondsLeft(retryAt));

  useEffect(() => {
    setSecondsLeft(getSecondsLeft(retryAt));
    const timer = setInterval(() => {
      const next = getSecondsLeft(retryAt);
      setSecondsLeft(next);
      if (next <= 0) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [retryAt]);

  return (
    <div className='RetryNotice' role='status'>
      <div className='spinner' />
      <div>
        {secondsLeft > 0
          ? `目前使用人數較多，${secondsLeft} 秒後自動重試`
          : '自動重試中，正在重新產生影片'}
        <span className='whitespace-nowrap'>
          （{attempt}／{total}）
        </span>
      </div>
    </div>
  );
});
export default RetryNotice;
