# Pixel × Gemini Omni 門市互動機（Game 前端）

直式 kiosk 體驗：選風格 → 拍照 → AI 生成影片 → 預覽 → 掃 QR code 下載。

## 範圍

專案由 Netlify MERN template 延伸而來，前台只有 `/`（Game）、`/download`、`/apps` 在使用，工作範圍以 `src/pages/game` 為主。
`/admin` 底下的 home、user、album、login，以及 Auth0、`src/mocks`，都是 template 殘留，保持原樣。

## 目錄

- [目錄結構](#目錄結構)
- [啟動](#啟動)
- [展場模式](#展場模式)
- [流程狀態機](#流程狀態機)
- [影片生成管線](#影片生成管線)
- [狀態放哪裡](#狀態放哪裡)
- [畫面與樣式慣例](#畫面與樣式慣例)
- [相機](#相機)
- [常見修改](#常見修改)
- [URL 參數](#url-參數)
- [陷阱](#陷阱)
- [疑難排解](#疑難排解)
- [已知現況](#已知現況)

## 目錄結構

```text
src/pages/game/
├── index.tsx            外框：1080×1920 等比縮放、鎖右鍵、GameContext.Provider
├── config.tsx           GameContext、初始狀態、GamePagesType、GameLowerStepType
├── webcamPicker/        開機設定頁：選相機、載入音效、進全螢幕
└── main/
    ├── index.tsx        上下分割版面、bgm、右下角 home 鍵
    ├── upper/           上方循環影片（?debug=1 時換成 seed 面板）
    ├── medium/          未被引用
    └── lower/           流程主體：依 step 換頁，並執行影片生成管線
        ├── entry/       首頁
        ├── chooseStyle/ 選風格
        ├── webcam/      拍照，左相機右步驟
        │   ├── config.ts  旋轉與縮放常數、子步驟 context
        │   ├── misc.tsx   相機串流的開啟、共用與釋放
        │   ├── video/     預覽與擷取
        │   └── steps/     logo、shootingPosition、countDown、captureAndConfirm、prompt
        ├── processing/  左影片右進度條，
        │                playButton/ 為生成完成後取代進度條的按鈕
        ├── preview/     自動播放成品
        ├── guide/       歡迎實機體驗
        ├── qrcode/      下載 QR code 與倒數
        └── error/       錯誤頁

Game 依賴的外部檔案
├── src/settings/        config.ts（風格、API 路徑、QR 網址）、prompt.tsx、constant.ts（全域 Context、seed）
├── src/hooks/           useSaveImage、useGenerateVideo、useLocalVideoUpload、useVideoOperation、useTracker、reportError、postApi
├── src/components/      tweenProvider、LiquidGlassButton、sounds、modal、countdownMessage、debug、
│                        container、blockquote、section、columns、processing
├── src/pages/download/、src/pages/apps/   QR code 掃描後的手機頁
├── public/videos/       風格與版面影片
└── netlify/functions/api/api.ts           saveImage、generateVideo、uploadLocalVideo、tracking
```

## 啟動

用 `npm run serve`（或雙擊 `pixel-omni-serve.command`）。它會先開 Netlify functions（8888），就緒後自動帶起 Vite（5173），所以 `dev:serve` 會重複啟動 Vite。

網址必須是 `localhost`。改用 `127.0.0.1` 或 `--host` 印出的區網 IP 開啟時不會報錯，但生成會走假流程、pageView 不送出，API 位址也會改用 `VITE_API_PATH`。

## 展場模式

### Windows（展場電腦）

雙擊 `pixel-omni-start.bat`，視窗不要關。`scripts/windows.js` 會執行 `npm run serve`、用 `pixel-omni-chrome.bat` 開全螢幕 Chrome、防止睡眠，並在每天 11:00 全部重開；服務或 Chrome 當掉也會自動重開。

- **啟動前檢查**：缺 `.env.local`、`src/pages/.env.local` 或 `node_modules` 會停住並說明；`netlify-cli` 逾時不足 280 秒只會警告。
- **第一次設定**：在 Chrome 允許相機、選相機、按「Sure, let's go」，之後自動跳過。
- **雙螢幕**：每次開 Chrome 前自動選螢幕，先找唯一的直式螢幕，分不出來就選非主要螢幕。啟動時會列出各螢幕編號，選錯時改 `scripts/windows.js` 的 `SCREEN`，或設環境變數 `KIOSK_SCREEN=2`。Windows 要設為「延伸這些顯示器」。
- **螢幕打開就重開**：每 30 秒檢查螢幕數量，變多時全部重開，當天的定時重開就略過。有些螢幕關掉後 Windows 仍當作接著，偵測不到，這時由每天 11:00 的重開補上。`logs/kiosk.log` 出現「螢幕關閉」代表偵測得到。
- **離開**：先關黑色視窗，再到 Chrome 按 `Alt+F4`。順序相反時 Chrome 會自動重開。
- **改時間**：改 `scripts/windows.js` 的 `RESTART_AT`。測試時可設環境變數 `KIOSK_RESTART_EVERY=1`，每 1 分鐘重開一次（Mac 版也適用）。
- **紀錄**：`logs/kiosk.log` 是重開紀錄，`logs/serve.log` 是 Netlify 與 Vite 的輸出。
- 重開時會結束占用 8888、5173、3999 的 node，所以只在展場電腦執行。
- `scripts/dev.js` 在 Windows 會設定 `KIOSK=1`，Vite 才不會另開瀏覽器。
- `.bat` 只能寫 ASCII，並維持 CRLF 換行。

### Mac

用 `npm run kiosk`（或雙擊 `pixel-omni-kiosk.command`），只支援 macOS 與 Chrome。`scripts/kiosk.js` 會啟動 Netlify、Vite 與全螢幕 Chrome，並在每天 11:00 全部重開，再自動回到首頁。不要和 `npm run serve` 同時執行，port 會衝突。

- **第一次設定**：在開啟的 Chrome 允許相機、選相機、按「Sure, let's go」。選擇會存在 `localStorage`，之後自動跳過 `webcamPicker`；找不到那台相機時等約 30 秒，仍找不到就停在選擇頁。
- **改時間**：改 `scripts/kiosk.js` 的 `RESTART_AT`，或用環境變數 `KIOSK_RESTART_AT=03:30`。電腦睡眠而錯過超過 60 分鐘時，等隔天才重開。
- **當掉時**：Netlify、Vite、Chrome 任一個意外結束都會自動重開。紀錄在 `logs/kiosk.log`。
- **離開**：在 Chrome 按 `Cmd+Q`（到下次定時重開前不會再開啟），再到終端機按 `Ctrl+C`。
- Chrome 用獨立設定檔 `~/Library/Application Support/pixel-omni-kiosk`，刪掉它就要重做第一次設定。
- 網址是 `https://localhost:5173/?kiosk=1`；憑證由 `vite-plugin-mkcert` 產生，新機器要先信任，否則 Chrome 會停在警告頁。
- Chrome 要用 `open` 啟動，直接執行 binary 時，相機權限會算在終端機上。
- 是否由人員關閉，看設定檔裡的 `SingletonLock` 是否還在；`Preferences` 的 `exit_type` 實測不可靠。

## 流程狀態機

共三層，外層決定內層是否存在。

**`GameContext.page`**：`webcamPicker` → `game`。按下「Sure, let's go」且音效全部載入後切換。這次點擊同時用來解鎖音訊與全螢幕。

**`GameContext.step`**（`GameLowerStepType`）

| step          | 離開的觸發                                                                                  | 下一步        |
| ------------- | ------------------------------------------------------------------------------------------- | ------------- |
| `entry`       | 點 CTA；同時重設 `retakeAmount`、`readyToGenerateVideo`、`generatedVideo`、`fakeSendPrompt` | `chooseStyle` |
| `chooseStyle` | 選取後 1 秒自動前進                                                                         | `webcam`      |
| `webcam`      | `prompt` 子步驟按「送出」，淡出結束                                                         | `processing`  |
| `processing`  | `generatedVideo` 變成 `true` 後進度條換成按鈕，客人按「生成影片播放」                       | `preview`     |
| `preview`     | 影片自動播放，`onEnded`                                                                     | `guide`       |
| `guide`       | 點 CTA                                                                                      | `qrcode`      |
| `qrcode`      | 數字跑到 30、停 2 秒，再倒數 30 秒                                                          | `entry`       |
| `error`       | 只能按 home 鍵                                                                              | `entry`       |

home 鍵在每一步都看得到，直接回 `entry`。

**`GameWebcamStepsContext.step`**（只在 `webcam` 期間存在）：
`logoShowing` → `shootingPosition` → `countDown` → `captureAndConfirm` → `prompt`

- `countDown` 數完呼叫 `GameContext.capture()`，它由 `webcam/video/video.tsx` 註冊，會把 PNG data URL 寫進 `resultBase64`。
- `captureAndConfirm` 可重拍一次（`retakeAmount`），回到 `shootingPosition`。
- 子步驟以 enum 數值大小比較（`>=`），新增時注意順序。

## 影片生成管線

整條管線在 `main/lower/index.tsx`，因為 `Lower` 在換頁時不會卸載。

**生成從 `prompt` 掛載時就開始**：掛載時設 `readyToGenerateVideo: true`，「送出」只負責切畫面，藉此縮短等待感。

```text
localhost：  saveImage → generateVideo → uploadLocalVideo → generatedVideo: true
其他網域：  useVideoOperation（3 秒後假成功，不呼叫 API）→ generatedVideo: true
```

- localhost 上照片寬度 ≤ 100px 時，也會在 `saveImage` 後改走假流程；`resultBase64` 的預設圖就是 100px。
- `videoURL` 是本機檔案，給 `preview` 播放；`cloudVideoURL` 是 BunnyCDN 網址，給 QR code 使用。上傳完成才會出現進入 `preview` 的按鈕。
- 進度條是固定 80 秒的動畫，與實際進度無關。自動重試時從目前位置放慢，不倒退。
- Google 回 429 時，API 回 `code: 'rate_limited'`，由 `useGenerateVideo` 依 `RATE_LIMIT_RETRY`（`src/settings/config.ts`）等待後重送；畫面不顯示任何重試訊息，只放慢進度條（客戶要求）。重試寫在前端，每次請求才各有完整的 280 秒逾時。每次 429 都會寫入 `errorLog`；次數用完才照下方規則處理。SDK 的 `maxRetries: 0` 不要打開，5xx 重送可能重複計費。

出錯時的處理由 `src/settings/config.ts` 的 `ERROR_HANDLING` 控制：

- `saveToMongoDB`：把錯誤寫進 MongoDB 的 `errorLog`（實際 collection 名稱是 `errorlogs`）。由 `hooks/reportError.ts` 寫入，涵蓋 `saveImage`、`generateVideo`、`uploadLocalVideo` 與遊戲開始時的相機錯誤。寫入失敗只留 console。
- `backToHome`：`true` 時，存照片、生成、上傳任一步失敗（含 `no_video`）都回 `entry`，並顯示 5 秒自動關閉的 Modal「請再試一次」；這是客戶的要求。只有 `content_blocked` 的文案不同，請客人重試並檢查服飾圖案。訊息由 `Lower` 的 `onFail(message?)` 顯示，秒數在 `hooks/useCountdownMessage.ts`。相機錯誤不受此開關影響，仍停在 `error`。錯誤與成功結果都以 `Lower` 的 `createRound()` 綁定當輪，回到 `entry` 後晚到的一律忽略；新增 API 呼叫時也要傳入並檢查 `isActive()`。

`backToHome: false` 時，`generateVideo` 失敗的分流（API 一律回 HTTP 200，以 `res` 和 `code` 判斷）：

| 情況                           | 結果                                  |
| ------------------------------ | ------------------------------------- |
| `code: 'no_video'`             | 回 `entry`，彈出 5 秒自動關閉的 Modal |
| `code: 'content_blocked'`      | 回 `entry`，彈出 5 秒自動關閉的 Modal |
| 其他失敗，本次頁面載入的第一次 | Modal「再試一次」，按下後重送         |
| 其他失敗，第二次起             | Modal「暫停服務」，按下後進 `error`   |

新增失敗類型時用 `code` 分流（型別是 `TVideoResponseCode`），`msg` 可能是模型的原始文字。

## 狀態放哪裡

- **`GameContext`**：單次體驗的流程與資料。
- **全域 `Context`**（`src/settings/constant.ts`）：Modal、LoadingProcess、Sounds、Seed。以 `setContext({ type: ActionType.X, state })` 更新。

## 畫面與樣式慣例

- 畫面固定以 1080×1920 設計，再由 `game/index.tsx` 整體 `scale`。尺寸照設計稿寫，不需要 RWD breakpoint。
- 每個畫面一個資料夾：`index.tsx`、`index.less`、`img/`。外層 class 用 PascalCase，與元件同名。
- 標題與按鈕文字多半是 SVG 背景圖（`h1.svg`、`cta.svg`），改文案要換圖檔。
- Less 以 `image-width(@img)`、`image-height(@img)` 推算比例；色票與字型在 `tailwind.config.css`。
- 進場固定寫法：`OnloadProvider` 圖片載入完 → `setTransition(TransitionType.FadeIn)` → `TweenerProvider` 依 `delay` 依序進場。
- 按鈕用 `LiquidGlassButton`；多數 `onClick` 延遲 500ms 才換頁，讓按壓動畫播完。
- 畫面進入時用 `useTracker({ pageName, type: 'pageView' })`，點擊用 `track({ pageName, type: 'event' })`。

## 相機

- `webcam/misc.tsx` 以模組層級變數共用一條串流，`webcamPicker` 與 `video.tsx` 都經由它存取。
- `detachWebcam` 只解除單一 `<video>`；`shutdownWebcam` 才會真正關閉相機。
- 關閉相機的時機寫在 `Lower`：只要 `step` 不是 `webcam` 就關。`Video` 卸載時看不到新的 step，所以不能移進去。
- `streamGeneration` 用來丟棄過期的 `getUserMedia` 結果，避免相機燈一直亮著。
- `WEBCAM_ROTATE_90` 與 `WEBCAM_ZOOM_SCALE` 依現場機器的相機調整。預覽（CSS transform）與擷取（canvas）各自實作鏡像、裁切、縮放、旋轉，兩邊要一起改。

## 常見修改

**新增或替換風格**，`name` 在各處必須完全一致：

1. `src/settings/prompt.tsx`：匯出完整 prompt。
2. `src/settings/config.ts` 的 `GameStyles`：`name`、`simplify`（`prompt` 步驟顯示的打字文字）、`prompt`、`video`。
3. `public/videos/`：放入對應的循環影片。
4. `src/settings/constant.ts` 的 `SeedState`：以 `name` 為 key，缺少時不帶 seed。

**調整影片畫質**：改 `src/settings/config.ts` 的 `VIDEO_RESOLUTION`（`360p`、`720p`、`1080p`、`4k`），改完重啟 serve。

**新增流程畫面**：在 `GameLowerStepType` 加一項、在 `lower/index.tsx` 的 `switch` 加 case，並由前一個畫面設定 `step`。

**新增音效**：`components/sounds/index.ts` 的 `track` 與 `type.ts` 的 `SoundName` 都要加。

## URL 參數

| 參數       | 作用                                            |
| ---------- | ----------------------------------------------- |
| `?debug=1` | 上方改為 seed 面板，可即時改各風格的 seed       |
| `?error=1` | 初始 step 為 `error`（仍須先過 `webcamPicker`） |
| `?db=1`    | 停止送出 tracking 與錯誤紀錄                    |
| `?mock=`   | 模擬錯誤，供錄影示範，見下方                    |
| `?kiosk=1` | 展場模式，自動選回上次的相機並進首頁            |

### 模擬錯誤（`?mock=`）

只能用 `localhost` 開啟。期間不呼叫任何 API、不計費，也不寫 tracking 與錯誤紀錄；打錯值時視為 `error`。

| 值          | 情境                                               |
| ----------- | -------------------------------------------------- |
| `copyright` | 版權封鎖，回 `entry` 並顯示 5 秒 Modal             |
| `busy`      | 429，等 5 秒重試一次後成功，播放風格示意片         |
| `busy-fail` | 429，重試 3 次都失敗，回 `entry` 並顯示 5 秒 Modal |
| `error`     | 其他錯誤，回 `entry` 並顯示 5 秒 Modal             |
| `camera`    | 相機異常，停在 `error`                             |

實作在 `src/hooks/postApi.ts`。體驗流程新增 API 呼叫時要用 `postApi`，不要直接用 `Fetcher.post`，否則模擬時會打到真的 API。模擬回應會等進入 `processing` 才開始計時。

## 陷阱

- **熱更新會重跑 effect。** 送出生成的 effect 限定在 `step` 為 `webcam`，拿掉會在改程式時自己送出付費的生成。停在 `prompt` 步驟時改程式仍可能觸發。
- **`useTween` 卸載時不會自己停。** `onEnd` 會切換 `step` 的動畫，要在卸載時呼叫它回傳的第三個值 `stop`，否則離開頁面後仍會換頁。
- **class 名稱會撞到 daisyUI。** `.status`、`.progress`、`.card` 等是 daisyUI 的元件，拿來命名會被套上它的樣式。
- **Modal 的 ✕ 與點背景不會觸發 `onClose`。** 必要的狀態切換寫在開啟 Modal 的同時，`onClose` 只放可省略的動作。
- **全域 reducer 會合併舊值。** 開 Modal 時把 `title`、`body`、`label`、`onClose` 全部帶齊，否則會沿用上一個 Modal 的內容與 callback。
- **`useTracker` 的 pageView 只在 localhost 送出**，`track()` 則任何網域都會送。
- **`omni-api-*.json` 與 `.env.local` 是憑證**，已被 gitignore；保持不讀取、不提交。

## 疑難排解

### 影片已生成，前端卻顯示「暫停服務，請洽門市人員協助狀況排除」

**症狀**：終端機出現 `Task timed out after 30.00 seconds` 與 `Response with status 500`，之後仍印出「影片生成完成」。「再試一次」的額度還在時，前端會先顯示「AI靈感發想中，請再試一次」。

**原因**：Netlify CLI 的同步函式逾時預設 30 秒。生成超過 30 秒時，CLI 先回 500，前端便當成失敗；後端其實會繼續跑完。本專案沒有連結 Netlify site，`netlify.toml` 也沒有可調整的設定。

**修法**：直接改全域 `netlify-cli` 套件，不改專案程式碼。

1. 用 `node -v` 確認目前的 Node 版本，打開 `~/.nvm/versions/node/<版本>/lib/node_modules/netlify-cli/dist/utils/dev.js`。
2. 備份成同資料夾的 `dev.js.bak`。
3. 把 `SYNCHRONOUS_FUNCTION_TIMEOUT` 從 `30` 改為 `280`（秒）。實測生成最久 218 秒；不要超過 300 秒，Chrome 等待回應約 300 秒就會自行中斷。
4. 重啟 `npm run serve`，並重新整理前端頁面。

**何時要重做**：切換 Node 版本、更新或重裝 `netlify-cli`、換一台機器。每個 Node 版本各有一份 CLI，要改正在使用的那一份。

**修改紀錄**：v25.9.0（netlify-cli 27.12.1）為 90 秒；v27.0.0-alpha.0.0.0（netlify-cli 27.29.0）於 2026-12-19 改為 240 秒，2026-12-20 改為 280 秒。

## 已知現況

- `npm run lint` 無法執行：ESLint 10 需要 `eslint.config.js`，專案只有 `.eslintrc.cjs`。
- 沒有自動化測試，改完以 localhost 實際走一次流程驗證。真實生成會呼叫付費 API。
- 假流程用的預設 `videoURL` 檔案在本機不存在，`preview` 會停住。
- `backToHome: false` 時，「再試一次」的額度（`useGenerateVideo` 的 `fetchTime`）不會歸零，整個頁面載入期間只有一次；之後每位使用者遇到同類失敗都直接進「暫停服務」，重新整理才恢復。
- 生成途中按 home 不會取消請求，後端仍會跑完並計費，前端只是忽略結果。
- `backToHome: false` 時，`saveImage` 或 `uploadLocalVideo` 失敗、或在「再試一次」「暫停服務」按 ✕ 時，畫面會停在 `processing`，只能按 home 離開。
- `main/medium/` 未被引用，`fakeSendPrompt` 只寫不讀，`WebcamForceOpen` 固定為 `false`。
