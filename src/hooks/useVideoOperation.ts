import { useState } from 'react';
import type { TRound } from './reportError';

type TVideoOperationState = {
  res: boolean;
  success?: boolean;
  message?: string;
};

const useVideoOperation = () => {
  const [state, setState] = useState<TVideoOperationState>();

  const fetch = async ({ isActive }: Pick<TRound, 'isActive'>) => {
    setTimeout(() => {
      if (isActive()) setState({ res: true });
    }, 3000);
  };

  return [state, fetch] as const;
};
export default useVideoOperation;
