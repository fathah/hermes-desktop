export default {
  title: "Sağlayıcılar",
  subtitle:
    "LLM sağlayıcılarını, API anahtarlarını ve kimlik bilgisi havuzlarını yapılandırın",
  oauth: {
    sectionTitle: "Abonelik / OAuth Planları",
    sectionHint:
      "API anahtarı yerine bir sağlayıcı aboneliği ile oturum açın. Yetkilendirme tarayıcınızda gerçekleşir.",
    signIn: "Oturum aç",
    signedIn: "Oturum açıldı",
    reconnect: "Yeniden bağlan",
    statusUnavailable: "Oturum durumu kontrol edilemedi.",
    sshHint: "Bu planlar için SSH sunucusunda oturum açın.",
    runningHint: "Oturum açmayı tamamlamak için aşağıdaki adımları izleyin.",
    successHint:
      "Başarıyla oturum açıldı. Artık bu sağlayıcıyı seçebilirsiniz.",
    failed: "Oturum açma başarısız.",
    codexDesc: "ChatGPT Codex planınızı kullanın",
    xaiDesc: "xAI Grok aboneliğinizi kullanın",
    qwenDesc: "Qwen aboneliğinizi kullanın",
    geminiDesc: "Google AI Pro / Gemini planınızı kullanın",
    minimaxDesc: "MiniMax aboneliğinizi kullanın",
    nousDesc: "Nous Portal aboneliğinizle oturum açın",
  },
} as const;
