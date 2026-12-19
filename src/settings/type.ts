import Sounds from '@/components/sounds';
import { Dispatch, ReactNode } from 'react';
import { Debug } from './type-unity';

export enum ActionType {
  LoadingProcess = 'loadingProcess',
  Status = 'status',
  Alert = 'alert',
  Modal = 'modal',
  User = 'user',
  Album = 'album',
  Sounds = 'sounds',
  Seed = 'seed',
}

export enum LoadingProcessType {
  Ball = 'balls',
  Bars = 'bars',
  Bubbles = 'bubbles',
  Cubes = 'cubes',
  Cylon = 'cylon',
  Spin = 'spin',
  SpinningBubbles = 'spinningBubbles',
  Spokes = 'spokes',
}

export enum TransitionType {
  Unset = 0,
  FadeIn = 1,
  FadeOut = 2,
  DidFadeIn = 3,
  DidFadeOut = 4,
  Loop = 5,
  Stop = 6,
}

export enum AlertType {
  Normal = '',
  Info = 'alert-info',
  Success = 'alert-success',
  Warning = 'alert-warning',
  Error = 'alert-error',
}

export enum UserType {
  Admin = 'admin',
  InHouse = 'inHouse',
  User = 'user',
  Guest = 'guest',
}

export interface IEnabled {
  enabled: boolean;
}

export type TLoadingProcessState = Debug<
  IEnabled & {
    type: LoadingProcessType;
    body: ReactNode;
  }
>;

export type TAlertState = Debug<
  IEnabled & {
    type: AlertType;
    body: ReactNode;
    time: number;
  }
>;

export type TStatusState = Debug<IEnabled>;

export type TModalState = Debug<
  IEnabled & {
    title: string;
    body: ReactNode;
    label: string[] | string;
    storage: any;
    onClose: (label?: string) => void;
  }
>;

export type TUserState = {
  token: string;
  email: string;
  name: string;
  picture: string;
  type: UserType;
};

export type TAlbumState = {
  folder: string;
  copiedText: string;
};

export type TSounds = {
  tracks?: Sounds;
};

export type TSeedState = {
  [key: string]: {
    seed?: number;
  };
};

export interface IState {
  [ActionType.LoadingProcess]: TLoadingProcessState;
  [ActionType.Status]: TStatusState;
  [ActionType.Alert]: TAlertState;
  [ActionType.Modal]: TModalState;
  [ActionType.User]: TUserState;
  [ActionType.Album]: TAlbumState;
  [ActionType.Sounds]: TSounds;
  [ActionType.Seed]: TSeedState;
}

export interface IAction {
  state:
    | Partial<IState>
    | Partial<TLoadingProcessState>
    | Partial<TStatusState>
    | Partial<TAlertState>
    | Partial<TModalState>
    | Partial<TUserState>
    | Partial<TAlbumState>
    | Partial<TSounds>
    | Partial<TSeedState>;
  type: ActionType;
}

export type TContext = [IState, Dispatch<IAction>];

export interface IReactProps {
  readonly children?: ReactNode;
}

/** API 回傳的狀態碼，用來區分失敗原因（不要用 msg 字串判斷，msg 可能是模型原始文字） */
export type TVideoResponseCode =
  'no_video' | 'content_blocked' | 'rate_limited' | 'generate_failed';

type TVideoSuccessData = {
  baseLocalPath: string;
  subfolder: string;
  fileName: string;
  filePath: string;
  bytes: number;
  localPath: string;
  relativePath: string;
};

export type TVideoResponse =
  | {
      res: true;
      msg: string;
      code?: TVideoResponseCode;
      data: TVideoSuccessData;
    }
  | {
      res: false;
      msg: string;
      code?: TVideoResponseCode;
      /** 失敗時不會有影片檔案資訊，改帶生成過程的診斷欄位 */
      data: Partial<TVideoSuccessData> & {
        operationName?: string;
        status?: string;
        modelText?: string;
        /** rate_limited 時，Google 建議的等待秒數 */
        retryAfter?: number;
      };
    };
