export const CHAT_ROUTE_TIMEOUT_MS = 1800;

export interface ChatRoutingQuota {
  limit: number;
  remaining: number;
  /** Unix milliseconds for the next daily reset. */
  resetAt: number;
  /** False when the server has no provider configured. No live probe is made. */
  providerAvailable?: boolean;
}

export interface ChatRoutingConsent {
  accountId: string;
  enabled: boolean;
  quota?: ChatRoutingQuota;
}

export interface ChatCatalog {
  tools: string[];
  skills: string[];
}

export interface ChatRouteInput extends ChatCatalog {
  routingId: string;
  sessionId: string;
  text: string;
  budgetMs?: number;
}

const validName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,95}$/;

// @lat: [[chat-routing#Candidate names]]
// Session info includes the working directory, local config and model details.
// Extract only actual names from the two grouped catalogs.
export function chatCatalog(info: unknown): ChatCatalog | null {
  if (!info || typeof info !== "object") return null;
  const source = info as Record<string, unknown>;
  function names(groups: unknown): string[] {
    const result = new Set<string>();
    if (groups && typeof groups === "object" && !Array.isArray(groups)) {
      for (const group of Object.values(groups)) {
        if (!Array.isArray(group)) continue;
        for (const name of group) {
          if (typeof name === "string" && validName.test(name))
            result.add(name);
          if (result.size === 128) return [...result];
        }
      }
    }
    return [...result];
  }
  // Alternate so a large MCP inventory cannot crowd out every skill.
  const allTools = names(source.tools);
  const allSkills = names(source.skills);
  const tools: string[] = [];
  const skills: string[] = [];
  let remaining = 4096;
  function add(name: string | undefined, group: string[]): void {
    if (
      name &&
      name.length <= remaining &&
      tools.length + skills.length < 128
    ) {
      group.push(name);
      remaining -= name.length;
    }
  }
  for (let i = 0; i < Math.max(allTools.length, allSkills.length); i++) {
    add(allTools[i], tools);
    add(allSkills[i], skills);
  }
  return tools.length || skills.length ? { tools, skills } : null;
}

export function validCatalog(value: ChatCatalog): boolean {
  const { tools, skills } = value;
  return (
    Array.isArray(tools) &&
    Array.isArray(skills) &&
    tools.length + skills.length <= 128 &&
    [tools, skills].every(
      (group) =>
        group.length === new Set(group).size &&
        group.every((name) => typeof name === "string" && validName.test(name)),
    ) &&
    tools.join("").length + skills.join("").length <= 4096
  );
}
