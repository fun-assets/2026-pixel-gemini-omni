import { GameStyles, REST_PATH } from '@/settings/config';
import Fetcher from 'lesca-fetcher';
import QueryString from 'lesca-url-parameters';

/**
 * 錯誤模擬，錄影示範用。網址帶 ?mock= 才啟動，期間不呼叫任何 API。
 * copyright：版權封鎖；busy：429 重試後成功；busy-fail：429 重試用完；error：其他錯誤；camera：相機異常
 */
const MOCK_TYPES = ['copyright', 'busy', 'busy-fail', 'error', 'camera'] as const;
type TMock = (typeof MOCK_TYPES)[number];

const getMock = (): TMock | undefined => {
  const value = QueryString.get('mock');
  if (!value) return undefined;
  const mock = MOCK_TYPES.find((type) => type === value);
  if (mock) return mock;
  // 打錯字時不可退回正式流程，否則會送出付費的生成
  console.warn(`未知的 mock「${value}」，改用 error。可用：${MOCK_TYPES.join('、')}`);
  return 'error';
};

export const MOCK = getMock();

/** 進入等待畫面後，過幾秒才回應 */
const RESPONSE_DELAY = 6000;
/** 429 的倒數秒數，正式環境預設為 30 秒 */
const RETRY_AFTER = 5;
const VIDEO_URL = 'https://npm-demo.b-cdn.net/googlePixel/12525359_2160_3840_50fps.mp4';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 生成從 prompt 步驟就開始，等客人按下送出、進到等待畫面才回應，錄影時才看得到 */
const waitForProcessing = async () => {
  while (!document.querySelector('.Processing')) await wait(200);
  await wait(RESPONSE_DELAY);
};

let generateCount = 0;

const mockGenerateVideo = async (argument: { prompt: string }) => {
  generateCount += 1;
  const isFirst = generateCount === 1;
  await waitForProcessing();

  if (MOCK === 'copyright') {
    return { res: false, code: 'content_blocked', msg: '[mock] 版權封鎖', data: {} };
  }
  if (MOCK === 'error') {
    return { res: false, code: 'generate_failed', msg: '[mock] 影片生成失敗', data: {} };
  }
  if (MOCK === 'busy-fail' || (MOCK === 'busy' && isFirst)) {
    return {
      res: false,
      code: 'rate_limited',
      msg: '[mock] Google 忙線',
      data: { retryAfter: RETRY_AFTER },
    };
  }
  // 以所選風格的示意影片當作成品
  const localPath = (GameStyles.find(({ prompt }) => prompt === argument.prompt) ?? GameStyles[0])
    .video;
  return { res: true, msg: '[mock]', data: { localPath, relativePath: localPath } };
};

const mockPost = async (path: string, argument: any): Promise<unknown> => {
  switch (path) {
    case REST_PATH.saveImage:
      generateCount = 0;
      return { res: true, msg: '[mock]', data: {} };
    case REST_PATH.generateVideo:
      return mockGenerateVideo(argument);
    case REST_PATH.uploadLocalVideo:
      return { res: true, msg: '[mock]', data: { url: VIDEO_URL } };
    default:
      // tracking 與錯誤紀錄：不寫入資料庫
      return { res: true, msg: '[mock]', data: {} };
  }
};

/** 體驗流程呼叫 API 的唯一入口 */
const postApi = (path: string, argument: object): Promise<unknown> =>
  MOCK ? mockPost(path, argument) : Fetcher.post(path, argument);

export default postApi;
