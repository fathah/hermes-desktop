import { app } from "electron";
import { createHash, randomUUID } from "crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  CHAT_ROUTE_TIMEOUT_MS,
  validCatalog,
  type ChatCatalog,
  type ChatRouteInput,
  type ChatRoutingQuota,
} from "../shared/chat-routing";
import {
  currentChatRoutingQuota,
  getChatRoutingSession,
  rememberChatRoutingQuota,
} from "./account-store";
import { planChatRoute } from "../shared/chat-route-policy";
import { getApiUrl } from "./api-url";
import { apiHeaders } from "./hermes-account";
import {
  hermesCliArgs,
  hermesPythonArgs,
  hermesRuntimeKind,
} from "./installer";

const directories = new Map<string, string>();
const pending = new Map<
  string,
  { routingId: string; file: string; cancel: () => void }
>();
const ticketLifetime = 30_000;

// @lat: [[chat-routing#Dashboard plugin]]
export function createRoutingBridge(cliArgs: string[]):
  | {
      id: string;
      directory: string;
      args: string[];
      dispose: () => void;
    }
  | undefined {
  try {
    const root = app.isPackaged
      ? join(process.resourcesPath, "app.asar.unpacked")
      : app.getAppPath();
    const plugin = join(
      root,
      "resources",
      "hermes-one-routing",
      "bootstrap.py",
    );
    if (!existsSync(plugin)) return;
    const entry =
      hermesRuntimeKind() === "managed"
        ? ["-m", "hermes_cli.main", ...cliArgs]
        : hermesCliArgs(cliArgs);
    const args = hermesPythonArgs([plugin, ...entry]);
    const id = randomUUID();
    const directory = mkdtempSync(join(tmpdir(), "hermes-one-routes-"));
    directories.set(id, directory);
    return {
      id,
      directory,
      args,
      dispose() {
        if (!directories.delete(id)) return;
        clearChatRoutes(id);
        try {
          rmSync(directory, { force: true, recursive: true });
        } catch {
          // The process is gone and a subsequent launch gets a fresh directory.
        }
      },
    };
  } catch {
    // A missing bundled helper or unwritable temp directory must not block chat.
    return;
  }
}

export function clearChatRoutes(routingId?: string): void {
  for (const entry of pending.values()) {
    if (routingId === undefined || entry.routingId === routingId)
      entry.cancel();
  }
}

export function cancelChatRoute(ticket: string): void {
  pending.get(ticket)?.cancel();
}

// @lat: [[chat-routing#Allowance lookup]]
export async function getChatRoutingQuota(
  accountId: string,
): Promise<ChatRoutingQuota | null> {
  const session = getChatRoutingSession(false);
  if (!session || session.accountId !== accountId) return null;
  try {
    const result = await fetch(getApiUrl() + "/api/chat/route/quota", {
      headers: {
        ...apiHeaders(false),
        authorization: "Bearer " + session.token,
      },
      redirect: "error",
      signal: AbortSignal.timeout(CHAT_ROUTE_TIMEOUT_MS),
    });
    if (!result.ok) {
      await result.body?.cancel();
      return null;
    }
    const status = await result.json();
    const quota = currentChatRoutingQuota(status);
    if (!quota) return null;
    const current = rememberChatRoutingQuota(session.token, quota);
    // Provider configuration can change independently of the daily counter.
    // Report it to Settings without persisting an outage as a daily pause.
    return current && status.providerAvailable === false
      ? { ...current, providerAvailable: false }
      : current;
  } catch {
    return null;
  }
}

function quotaFromHeaders(headers: Headers): ChatRoutingQuota | null {
  const value = (name: string): number => {
    const raw = headers.get("x-chat-route-" + name);
    return raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
  };
  return currentChatRoutingQuota({
    limit: value("limit"),
    remaining: value("remaining"),
    resetAt: value("reset-at"),
  });
}

function selection(value: unknown, catalog: ChatCatalog): ChatCatalog | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3)
    return null;
  const { type, tools, skills } = value as ChatCatalog & { type: string };
  if (
    !["chat", "code", "research", "task"].includes(type) ||
    !validCatalog({ tools, skills }) ||
    (!tools.length && !skills.length) ||
    !tools.every((name) => catalog.tools.includes(name)) ||
    !skills.every((name) => catalog.skills.includes(name))
  )
    return null;
  return { tools, skills };
}

// @lat: [[chat-routing#One shot handoff]]
export async function prepareChatRoute(
  input: ChatRouteInput,
): Promise<string | null> {
  let ticket: string | undefined;
  try {
    const { routingId, sessionId, text, tools, skills } = input;
    const directory = directories.get(routingId);
    if (
      !directory ||
      typeof sessionId !== "string" ||
      !sessionId ||
      sessionId.includes("\0") ||
      typeof text !== "string" ||
      !text.trim() ||
      text.trimStart().startsWith("/") ||
      !validCatalog(input) ||
      (!tools.length && !skills.length)
    )
      return null;
    const consent = getChatRoutingSession();
    if (
      !consent ||
      readFileSync(join(directory, "ready"), "utf8").trim() !== "1"
    )
      return null;
    const digest = createHash("sha256")
      .update(sessionId)
      .update("\0")
      .update(text)
      .digest("hex");
    const file = join(directory, digest + ".json");
    // An expired timer for a previous identical prompt must never delete its retry.
    for (const entry of pending.values()) {
      if (entry.file === file) entry.cancel();
    }
    const route = planChatRoute(
      text,
      { tools, skills },
      consent.quota?.remaining !== 0,
    );
    if (!route) return null;
    const { candidates } = route;
    const controller = new AbortController();
    const { signal } = controller;
    const id = randomUUID();
    ticket = id;
    let written = false;
    const cancel = (): void => {
      if (!pending.delete(id)) return;
      clearTimeout(timer);
      controller.abort();
      if (written) {
        try {
          unlinkSync(file);
        } catch {
          /* already consumed */
        }
      }
    };
    pending.set(id, { routingId, file, cancel });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let response: ChatCatalog | null;
    if (route.kind === "local") {
      response = route.selected;
    } else {
      timer = setTimeout(
        cancel,
        Math.min(
          input.budgetMs ?? CHAT_ROUTE_TIMEOUT_MS,
          CHAT_ROUTE_TIMEOUT_MS,
        ),
      );
      response = await Promise.race([
        fetch(getApiUrl() + "/api/chat/route", {
          method: "POST",
          headers: {
            ...apiHeaders(),
            authorization: "Bearer " + consent.token,
          },
          redirect: "error",
          signal,
          body: JSON.stringify({ message: route.message, ...candidates }),
        }).then(async (result) => {
          // The last available attempt can still yield a valid selection. Pause
          // only subsequent requests, including after a low-confidence answer.
          const quota = quotaFromHeaders(result.headers);
          if (!signal.aborted && quota?.remaining === 0)
            rememberChatRoutingQuota(consent.token, quota);
          if (!result.ok) {
            await result.body?.cancel();
            return null;
          }
          return selection(await result.json(), candidates);
        }),
        new Promise<null>((resolve) =>
          signal.addEventListener("abort", () => resolve(null), { once: true }),
        ),
      ]);
    }
    const current = getChatRoutingSession();
    if (signal.aborted || !response || current?.token !== consent.token) {
      cancel();
      return null;
    }
    writeFileSync(
      file,
      JSON.stringify({
        ...response,
        candidates,
        expiresAt: Date.now() + ticketLifetime,
      }),
      {
        mode: 0o600,
        flag: "wx",
      },
    );
    written = true;
    clearTimeout(timer);
    timer = setTimeout(cancel, ticketLifetime);
    timer.unref();
    return id;
  } catch {
    if (ticket) cancelChatRoute(ticket);
    return null;
  }
}
