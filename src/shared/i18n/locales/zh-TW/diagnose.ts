export default {
  title: "設定健全性",
  description:
    "檢查桌面應用程式的設定（環境變數、config.yaml 和模型），找出常導致聊天失敗的設定衝突。可安全自動修正的問題會提供一鍵修正功能。",
  rerun: "重新執行檢查",
  allGood: "未偵測到問題。設定看起來一致。",
  banner: {
    lead: "偵測到設定問題：",
    errors: "{{count}} 個錯誤",
    warnings: "{{count}} 個警告",
    infos: "{{count}} 則注意事項",
    showDetails: "顯示詳細資訊",
  },
  apiKeyBanner: {
    lead: "尚未設定 API 伺服器金鑰，將無法聊天。",
    setNow: "立即設定",
  },
  apiKeyModal: {
    title: "設定 API 伺服器金鑰",
    description:
      "Hermes 閘道需要 API_SERVER_KEY 才能驗證請求。請立即設定以啟用聊天功能。如果金鑰存放在密碼管理工具（如 KeePassXC 或 Bitwarden）中，且 Hermes 的 `secrets.provider` 已指向該工具，即可忽略此警告，因為金鑰會由該工具直接提供。",
    label: "API 伺服器金鑰",
    placeholder: "sk-… 或任意祕密字串",
    autoGenerate: "自動產生",
    hint: "可以貼上自己的金鑰，或產生隨機 UUID。",
  },
  fix: {
    apply: "套用修正",
    running: "套用中…",
    success: "已套用修正。",
    failure: "修正失敗。",
  },
} as const;
