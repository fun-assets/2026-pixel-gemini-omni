import QueryString from 'lesca-url-parameters';
import { getVideoDevices } from '../main/lower/webcam/misc';

/** 展場模式：網址帶 ?kiosk=1，由 scripts/kiosk.js 開啟，重開後自動跳過相機選擇頁 */
export const KIOSK = QueryString.get('kiosk') === '1';

const STORAGE_KEY = 'kiosk-webcam';
/** 剛開機時相機可能比較晚才出現，找不到就多等幾次 */
const RETRY_TIMES = 15;
const RETRY_INTERVAL = 2000;

type TSavedWebcam = { deviceId: string; label: string };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const getSavedWebcam = (): TSavedWebcam | undefined => {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
};

export const saveWebcam = ({ deviceId, label }: TSavedWebcam) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ deviceId, label }));
};

/** 找出上次選的相機；沒有紀錄或找不到就回 undefined，留在選擇頁等人處理 */
export const findSavedWebcam = async (isActive: () => boolean) => {
  const saved = getSavedWebcam();
  if (!saved) return undefined;

  for (let i = 0; i < RETRY_TIMES && isActive(); i += 1) {
    const devices = await getVideoDevices();
    // deviceId 可能因清除網站資料而改變，改用名稱比對；同名有多台時無法判斷，不猜
    const sameLabel = devices.filter(({ label }) => label && label === saved.label);
    const device =
      devices.find(({ deviceId }) => deviceId && deviceId === saved.deviceId) ??
      (sameLabel.length === 1 ? sameLabel[0] : undefined);
    if (device) return device;
    await wait(RETRY_INTERVAL);
  }
  return undefined;
};
