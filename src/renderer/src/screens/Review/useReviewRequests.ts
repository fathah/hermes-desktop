import { useEffect, useRef, type MutableRefObject } from "react";
import type {
  ChatMessage,
  ApprovalMessage,
  ClarifyMessage,
} from "../Chat/types";
import type { Owner, ReportRequests, RequestSummary } from "./reviewModel";

function pending(
  message: ChatMessage,
): message is ApprovalMessage | ClarifyMessage {
  return (
    (message.kind === "approval" || message.kind === "clarify") &&
    !message.unavailable &&
    !message.resolved
  );
}

interface ChatOwner extends Owner {
  runId: string;
  sessionId: string | null;
  authority: string | null;
  getAuthority: () => Promise<string | null>;
  folder: string | null;
  messages: ChatMessage[];
  messagesRef: MutableRefObject<ChatMessage[]>;
  report?: ReportRequests;
}

// The shell receives identifiers only. Text stays in the owning chat and
// can be inspected only while the original request and authority still match.
export function useReviewRequests({
  connectionId,
  profile,
  runId,
  sessionId,
  authority,
  getAuthority,
  folder,
  messages,
  messagesRef,
  report,
}: ChatOwner): void {
  const current = useRef({
    folder,
    sessionId,
    authority,
    connectionId,
    profile,
  });
  current.current = { folder, sessionId, authority, connectionId, profile };
  const published = useRef("");
  const timestamps = useRef(new Map<string, number>());
  useEffect(() => {
    published.current = "";
    return () => {
      published.current = "";
      report?.(runId, []);
    };
  }, [runId, report]);
  useEffect(() => {
    if (!report) return;
    const cards = messages.filter(pending);
    const signature = JSON.stringify([
      connectionId,
      profile,
      sessionId,
      authority,
      cards.map((m) => [m.kind, m.id, m.requestId]),
    ]);
    if (published.current === signature) return;
    published.current = signature;
    const times = new Map<string, number>();
    const requests: RequestSummary[] = cards.map(
      ({ kind, id: messageId, requestId }) => {
        const token = JSON.stringify([
          connectionId,
          profile,
          sessionId,
          authority,
          kind,
          messageId,
          requestId,
        ]);
        const observedAt = timestamps.current.get(token) ?? Date.now();
        times.set(token, observedAt);
        return {
          kind,
          messageId,
          requestId,
          connectionId,
          profile,
          runId,
          sessionId,
          observedAt,
          inspect: async () => {
            if (!authority || (await getAuthority()) !== authority) return null;
            const live = current.current;
            if (
              live.connectionId !== connectionId ||
              live.profile !== profile ||
              live.sessionId !== sessionId ||
              live.authority !== authority ||
              published.current !== signature
            )
              return null;
            const card = messagesRef.current.find((m) => m.id === messageId);
            if (
              !card ||
              !pending(card) ||
              card.requestId !== requestId ||
              kind !== card.kind
            )
              return null;
            return card.kind === "approval"
              ? {
                  text: card.description,
                  command: card.command,
                  folder: live.folder,
                }
              : {
                  text:
                    card.questions?.map((q) => q.question).join("\n") ||
                    card.question,
                  folder: live.folder,
                };
          },
        };
      },
    );
    timestamps.current = times;
    report(runId, requests);
  }, [
    connectionId,
    profile,
    runId,
    sessionId,
    authority,
    getAuthority,
    messages,
    messagesRef,
    report,
  ]);
}
