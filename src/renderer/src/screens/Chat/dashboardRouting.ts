import { routeIntent } from "../../../../shared/chat-route-policy";
import {
  chatCatalog,
  CHAT_ROUTE_TIMEOUT_MS,
  type ChatCatalog,
} from "../../../../shared/chat-routing";

// Created only for a local Dashboard with the bundled plugin. Never retain the
// full session.info payload, message text or account between submissions.
export class DashboardRouting {
  private sessionId?: string;
  private storedId?: string;
  private names: ChatCatalog | null = null;
  private lazy = false;
  private wake?: () => void;

  constructor(private readonly routingId: string) {}

  update(sessionId: string, info: unknown): void {
    const names = chatCatalog(info);
    const lazy =
      !!info &&
      typeof info === "object" &&
      "lazy" in info &&
      info.lazy === true;
    // A fast session.info notification can beat the session.create reply.
    if (lazy && !names && sessionId === this.sessionId && this.names) return;
    if (sessionId !== this.sessionId) this.storedId = undefined;
    if (
      info &&
      typeof info === "object" &&
      "stored_session_id" in info &&
      typeof info.stored_session_id === "string" &&
      info.stored_session_id
    ) {
      // Compaction can change the stored key without replacing the live socket.
      this.storedId = info.stored_session_id;
    }
    this.sessionId = sessionId;
    this.names = names;
    this.lazy = lazy;
    if (names || !lazy) this.wake?.();
  }

  // @lat: [[chat-routing#Lazy inventory]]
  async prepare(
    sessionId: string,
    storedId: string,
    text: string,
    current: () => boolean,
  ): Promise<string | null> {
    if (sessionId !== this.sessionId || !text || text.startsWith("/"))
      return null;
    const started = performance.now();
    if (!this.names && this.lazy) {
      const intent = routeIntent(text);
      if (intent === "direct") return null;
      const consent = await window.hermesAPI.getChatRoutingConsent();
      if (
        !consent?.enabled ||
        (consent.quota?.remaining === 0 && intent === "shortlist") ||
        !current()
      )
        return null;
      if (!this.names && this.lazy && sessionId === this.sessionId) {
        await new Promise<void>((resolve) => {
          this.wake?.();
          const finish = (): void => {
            clearTimeout(timer);
            this.wake = undefined;
            resolve();
          };
          const timer = setTimeout(finish, 1000);
          this.wake = finish;
        });
      }
    }
    const budgetMs =
      CHAT_ROUTE_TIMEOUT_MS - Math.ceil(performance.now() - started);
    if (
      !current() ||
      !this.names ||
      this.sessionId !== sessionId ||
      budgetMs <= 0
    )
      return null;
    return window.hermesAPI.prepareChatRoute({
      routingId: this.routingId,
      sessionId: this.storedId ?? storedId,
      text,
      budgetMs,
      ...this.names,
    });
  }
}
