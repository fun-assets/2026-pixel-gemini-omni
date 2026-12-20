#!/bin/bash
# 雙擊即開啟 Terminal 並啟動展場模式（npm run kiosk）

cd "$(dirname "$0")" || {
  echo "❌ 找不到專案資料夾，請確認路徑是否正確。"
  read -n 1 -s -r -p "按任意鍵關閉…"
  exit 1
}

echo "📂 專案：$(pwd)"
echo "🚀 執行：npm run kiosk"
echo "----------------------------------------"
npm run kiosk
exit_code=$?

# 若展場模式結束，讓視窗停住以便看錯誤訊息
echo "----------------------------------------"
echo "⚠️ 展場模式已結束（exit code: $exit_code）"
read -n 1 -s -r -p "按任意鍵關閉視窗…"
