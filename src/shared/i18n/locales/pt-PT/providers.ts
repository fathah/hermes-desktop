export default {
  title: "Fornecedores",
  subtitle:
    "Configure fornecedores de LLM, chaves de API e pools de credenciais",
  oauth: {
    sectionTitle: "Subscrições / Planos OAuth",
    sectionHint:
      "Inicie sessão com uma subscrição do fornecedor em vez de uma chave de API. A autorização é feita no navegador.",
    signIn: "Iniciar sessão",
    signedIn: "Sessão iniciada",
    reconnect: "Voltar a ligar",
    statusUnavailable: "Não foi possível verificar o estado da sessão.",
    sshHint: "Inicie sessão nestes planos no servidor SSH.",
    runningHint: "Siga os passos abaixo para concluir o início de sessão.",
    successHint:
      "Sessão iniciada com sucesso. Já pode seleccionar este fornecedor.",
    failed: "Falha ao iniciar sessão.",
    codexDesc: "Use o seu plano ChatGPT Codex",
    xaiDesc: "Use a sua subscrição do xAI Grok",
    qwenDesc: "Use a sua subscrição do Qwen",
    geminiDesc: "Use o seu plano Google AI Pro / Gemini",
    minimaxDesc: "Use a sua subscrição do MiniMax",
    nousDesc: "Inicie sessão com a sua subscrição do Nous Portal",
  },
} as const;
