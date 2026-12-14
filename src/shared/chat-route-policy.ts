import type { ChatCatalog } from "./chat-routing";

// Keep the full inventory on this device. The API allows ten names total.
const maxCandidates = 10;
type Intent = "chat" | "read_file" | "web_search" | "shortlist" | "direct";
type Route =
  | { kind: "local"; selected: ChatCatalog; candidates: ChatCatalog }
  | { kind: "jev"; message: string; candidates: ChatCatalog };

// @lat: [[chat-routing#Message sampling]]
export function routingSample(text: string): string {
  if (text.length <= 512) return text;
  if (text.length <= 1024 && Array.from(text).length <= 512) return text;
  return (
    Array.from(text.slice(0, 512)).slice(0, 256).join("") +
    Array.from(text.slice(-512)).slice(-256).join("")
  );
}

const greeting =
  /^(?:hey|hi|hello|hiya|hi there|hello there|hey there|good (?:morning|afternoon|evening|night)|thanks(?: a lot)?|thank you(?: so much)?|hola|gracias|bonjour|merci|hallo|danke|oi|olá|obrigad[oa]|ciao|grazie|你好|谢谢|謝謝|こんにちは|ありがとう|안녕하세요|مرحبا|شكرا|नमस्ते|നമസ്കാരം|👋|🙏)$/u;
const smallTalk =
  /^(?:(?:hey|hello|hi)(?: there)? )?(?:how are you(?: doing)?|how(?:'s| is) it going?|how(?:'s| are) things(?: going?)?|what's up|wa+s+u+p+)$/;
const fileRead =
  /^(?:read|show me the contents of) (?:the file )?(?:[\w./~-]+[\\/])?(?:readme|license|dockerfile|makefile|[\w.-]+\.(?:md|txt|toml|yaml|yml|json|ts|tsx|js|jsx|py|go|rs|css|html|log|csv))$/;
const webSearch =
  /^(?:search (?:the )?(?:web|internet|online)|web search) (?:for )?(.+)$/;
const followUp =
  /\b(?:it|that|these|those|them|again|previous|above|same)\b|\bthis(?: (?:one|file|issue|code|error|instead))?$/;
const action =
  /^(?:analy[sz]e|audit|build|check|compare|configure|create|debug|deploy|diagnose|edit|extract|fetch|find|fix|implement|inspect|install|investigate|list|look up|monitor|open|patch|read|research|review|run|schedule|search|send|summari[sz]e|test|troubleshoot|update|use|verify|write)\s+/;
const credentials =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_ -]?key|access[_ -]?token|password|secret|authorization)\s*[:=]|\bbearer\s+\S+|\b(?:sk-|ghp_|github_pat_)\w{8}/i;

// @lat: [[chat-routing#Local decisions]]
// Only whole, single-purpose messages can restrict the full catalog locally.
// A prefix of a longer prompt must never qualify, even after sampling.
export function routeIntent(text: string): Intent {
  const sample = routingSample(text);
  if (credentials.test(sample) || /[\uD800-\uDFFF]/u.test(sample))
    return "direct";
  const normalized = sample
    .trim()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[ \t]+/g, " ");
  const task = normalized
    .replace(/^(?:(?:can|could|would) you )?(?:please )?/, "")
    .replace(/[.?!]+$/, "");
  if (text.length === sample.length && !/[\r\n]/.test(normalized)) {
    const conversational = normalized
      .replace(/[,.!?，。！？]+/g, " ")
      .replace(/ +/g, " ")
      .trim();
    if (greeting.test(conversational) || smallTalk.test(conversational))
      return "chat";
    if (fileRead.test(task)) return "read_file";
    const query = webSearch.exec(task)?.[1];
    if (
      query &&
      query !== "for" &&
      !followUp.test(query) &&
      !/[,;:&|?!]|\.\s|\b(?:and|then|also|after|before|this|using|save|send|email|write|schedule)\b/.test(
        query,
      )
    )
      return "web_search";
  }

  // A standalone action can benefit from Jev. A reply depending on history,
  // an unrecognized question or an unstructured paste goes directly to Hermes.
  if (!action.test(task) || followUp.test(task)) return "direct";
  return "shortlist";
}

// These groups supply related names for ranking, never permission to use a
// tool. Only exact names from the live Agent inventory can leave Desktop.
const relatedTools: [RegExp, string[]][] = [
  [
    /\b(?:file|files|folder|directory|readme|config|logs?)\b/,
    ["read_file", "search_files"],
  ],
  [
    /\b(?:code|codebase|repo|repository|git|github|commit|pull request|tests?|build|deploy|deployment|debug|bug|crash|stack trace|pipeline|docker|kubernetes)\b/,
    ["read_file", "search_files", "terminal", "patch", "execute_code"],
  ],
  [
    /\b(?:write|edit|modify|patch|refactor)\b/,
    ["read_file", "write_file", "patch"],
  ],
  [
    /\b(?:web|online|internet|news|research|sources|https?|website)\b/,
    ["web_search", "web_extract", "browser_navigate"],
  ],
  [/\b(?:schedule|cron|remind|reminder)\b/, ["cronjob", "send_message"]],
];

function terms(text: string): string[] {
  // Keep "GitHub" as a match for "github" as well as recognizing camelCase.
  const split = text.replace(/([a-z])([A-Z])/g, "$1 $2");
  const both = split === text ? text : text + " " + split;
  return [...new Set(both.toLowerCase().match(/[a-z0-9]{3,}/g))];
}

// @lat: [[chat-routing#Jev shortlist]]
function shortlist(message: string, catalog: ChatCatalog): ChatCatalog | null {
  const lower = message.toLowerCase();
  const related = new Set(
    relatedTools.flatMap(([pattern, names]) =>
      pattern.test(lower) ? names : [],
    ),
  );
  const words = new Set(
    terms(message).filter(
      (word) =>
        !/^(?:the|and|with|for|from|this|you|can|could|would|please|use|using|tool|skill|mcp)$/.test(
          word,
        ),
    ),
  );
  function ranked(names: string[], tools: boolean): string[] {
    return names
      .map((name) => {
        const hits = terms(name).filter((word) => words.has(word)).length;
        return { name, score: 2 * hits + Number(tools && related.has(name)) };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.name);
  }
  const tools = ranked(catalog.tools, true);
  const skills = ranked(catalog.skills, false);
  if (tools.length + skills.length < 2) return null;
  // Reserve space for both groups without padding with unrelated names.
  const toolCount = Math.max(maxCandidates / 2, maxCandidates - skills.length);
  const picked = tools.slice(0, toolCount);
  return {
    tools: picked,
    skills: skills.slice(0, maxCandidates - picked.length),
  };
}

export function planChatRoute(
  text: string,
  catalog: ChatCatalog,
  allowJev: boolean,
): Route | null {
  const intent = routeIntent(text);
  if (intent === "direct") return null;
  if (intent === "shortlist") {
    if (!allowJev) return null;
    const message = routingSample(text);
    const candidates = shortlist(message, catalog);
    return candidates && { kind: "jev", message, candidates };
  }
  if (intent !== "chat" && !catalog.tools.includes(intent)) return null;
  const tools: string[] = intent === "chat" ? [] : [intent];
  if (intent === "web_search" && catalog.tools.includes("web_extract"))
    tools.push("web_extract");
  return {
    kind: "local",
    selected: { tools, skills: [] },
    candidates: { tools: catalog.tools, skills: catalog.skills },
  };
}
