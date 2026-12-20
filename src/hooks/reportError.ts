import { ERROR_HANDLING, REST_PATH } from '@/settings/config';
import Fetcher from 'lesca-fetcher';
import QueryString from 'lesca-url-parameters';
import { SETTING, TErrorLog } from '../../setting';

const MAX_DETAIL_LENGTH = 5000;

/** 流程出錯時呼叫，把畫面帶回首頁並顯示訊息（預設「請再試一次」）。回傳 false 代表這次體驗早已結束，畫面不會變動。 */
export type TOnFail = (message?: string) => boolean;

/** 一次體驗。客人離開後，晚到的結果一律忽略，避免出現在下一位客人的畫面 */
export type TRound = {
  isActive: () => boolean;
  onFail: TOnFail;
};

type TReport = Pick<TErrorLog, 'source' | 'style'> & {
  /** API 回傳的失敗內容，或 catch 到的例外 */
  error: unknown;
};

/** 把錯誤寫進 MongoDB。寫入失敗只留 console，不影響客人的流程。 */
const reportError = async ({ source, style, error }: TReport) => {
  if (!ERROR_HANDLING.saveToMongoDB || QueryString.get('db')) return;

  const isException = error instanceof Error;
  const respond = (isException ? {} : (error ?? {})) as {
    code?: string;
    msg?: unknown;
    error?: { status?: number };
  };
  const data: TErrorLog = {
    source,
    style,
    code: isException ? 'request_failed' : respond.code,
    httpStatus: respond.error?.status,
    msg: isException ? error.message : String(respond.msg ?? ''),
    detail: (isException ? String(error.stack) : JSON.stringify(error))?.slice(
      0,
      MAX_DETAIL_LENGTH,
    ),
    timestamp: new Date().toISOString(),
  };

  try {
    const result = (await Fetcher.post(REST_PATH.insert, {
      collection: SETTING.mongodb[2].collection,
      data,
    })) as { res: boolean; msg: string };
    if (!result.res) console.error('錯誤紀錄寫入失敗', result.msg, data);
  } catch (e) {
    console.error('錯誤紀錄寫入失敗', e, data);
  }
};
export default reportError;
