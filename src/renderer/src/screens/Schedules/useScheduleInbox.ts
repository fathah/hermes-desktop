import { useEffect, useRef, useState } from "react";
import type { ProfileEditorTarget } from "../../../../shared/profile-editor-target";
import { DashboardGatewayClient } from "../Chat/dashboardGatewayClient";

export interface ScheduleInboxItem {
  session_id: string;
  job_id: string;
  job_name: string;
  delivered_at: number;
  preview: string;
  unread: boolean;
  running: boolean;
}

interface InboxPage {
  items: ScheduleInboxItem[];
  unread_count: number;
}

interface InboxState {
  scope: string;
  page?: InboxPage;
  error: boolean;
}

interface InboxActions {
  refresh: () => void;
  read: (item: ScheduleInboxItem) => Promise<void>;
}

const POLL_MS = 60_000;
const CHANGE_DELAY_MS = 1_500;

function isInboxItem(value: unknown): value is ScheduleInboxItem {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.session_id === "string" &&
    row.session_id.length > 0 &&
    typeof row.job_id === "string" &&
    typeof row.job_name === "string" &&
    typeof row.delivered_at === "number" &&
    row.delivered_at >= 0 &&
    row.delivered_at <= 8_640_000_000_000 &&
    typeof row.preview === "string" &&
    typeof row.unread === "boolean" &&
    typeof row.running === "boolean"
  );
}

function inboxPage(value: unknown): InboxPage {
  const page = value as Partial<InboxPage> | null;
  if (
    !page ||
    !Array.isArray(page.items) ||
    !page.items.every(isInboxItem) ||
    typeof page.unread_count !== "number" ||
    !Number.isSafeInteger(page.unread_count) ||
    page.unread_count < 0
  ) {
    throw new Error("The gateway returned an invalid Inbox page.");
  }
  return { items: page.items, unread_count: page.unread_count };
}

// @lat: [[scheduled-jobs#Inbox delivery]]
export function useScheduleInbox(
  connectionId: string,
  profile: string,
  target: ProfileEditorTarget | null,
  isCurrent: (target: ProfileEditorTarget) => boolean,
): InboxPage & { available: boolean; error: boolean; actions?: InboxActions } {
  const scope = JSON.stringify([connectionId, profile, target?.scopeToken]);
  const [state, setState] = useState<InboxState>();
  const actionsRef = useRef<{ scope: string; actions: InboxActions } | null>(
    null,
  );

  useEffect(() => {
    if (!target || !window.hermesAPI?.freshDashboardWsUrl) return;
    let alive = true;
    let refreshing = false;
    let dirty = false;
    let unsupported = false;
    let changeTimer: number | undefined;
    let client: DashboardGatewayClient | undefined;
    let page: InboxPage | undefined;
    const confirmedReads = new Set<string>();
    const activeTarget = target;
    const current = (): boolean => alive && isCurrent(activeTarget);

    function refresh(): void {
      if (!current() || unsupported) return;
      if (refreshing) {
        dirty = true;
        return;
      }
      refreshing = true;
      void load()
        .catch((error: unknown) => {
          if (!current()) return;
          unsupported = (error as { code?: number })?.code === -32601;
          if (unsupported) {
            page = undefined;
            client?.close();
            client = undefined;
          }
          setState({ scope, page, error: !unsupported });
        })
        .finally(() => {
          refreshing = false;
          if (dirty) {
            dirty = false;
            refresh();
          }
        });
    }

    async function load(): Promise<void> {
      if (!client?.connected) {
        const wsUrl = await window.hermesAPI.freshDashboardWsUrl(
          profile,
          connectionId,
          true,
        );
        if (!current() || !wsUrl) return;
        client = new DashboardGatewayClient({
          profile,
          waitForGatewayReady: true,
          onEvent: (event) => {
            if (
              !current() ||
              event.type !== "sessions.changed" ||
              changeTimer !== undefined
            )
              return;
            changeTimer = window.setTimeout(() => {
              changeTimer = undefined;
              refresh();
            }, CHANGE_DELAY_MS);
          },
        });
        try {
          await client.connect(wsUrl);
        } catch (error) {
          client.close();
          client = undefined;
          throw error;
        }
      }
      const socket = client;
      if (!current() || !socket.connected) return;
      confirmedReads.clear();
      const next = inboxPage(
        await socket.request("inbox.list", { profile, limit: 200 }),
      );
      if (!current() || socket !== client || !socket.connected) return;
      const items = next.items.map((item) => {
        if (!confirmedReads.has(item.session_id)) return item;
        return item.unread ? { ...item, unread: false } : item;
      });
      // Once a request observes the write, a subsequent read can display a
      // mark-unread from another client again.
      const adjustedReads = next.items.filter(
        (row) => row.unread && confirmedReads.has(row.session_id),
      ).length;
      page = {
        items,
        unread_count: Math.max(0, next.unread_count - adjustedReads),
      };
      setState({ scope, page, error: false });
    }

    const actions: InboxActions = {
      refresh,
      async read(item) {
        if (!current() || !item.unread || !page || !client?.connected) return;
        const socket = client;
        const result = await socket.request<{
          session_id: string;
          unread: boolean;
        }>("inbox.read", { profile, session_id: item.session_id, read: true });
        if (!current() || socket !== client || !page) return;
        if (result.session_id !== item.session_id || result.unread !== false) {
          throw new Error("The gateway did not confirm the Inbox read.");
        }
        if (refreshing) confirmedReads.add(item.session_id);
        const wasUnread = page.items.some(
          (row) => row.session_id === item.session_id && row.unread,
        );
        if (wasUnread) {
          page = {
            items: page.items.map((row) =>
              row.session_id === item.session_id
                ? { ...row, unread: false }
                : row,
            ),
            unread_count: Math.max(0, page.unread_count - 1),
          };
          setState({ scope, page, error: false });
        }
        if (refreshing) dirty = true;
      },
    };
    actionsRef.current = { scope, actions };
    refresh();
    const warmup = window.setTimeout(refresh, 4_000);
    const interval = window.setInterval(refresh, POLL_MS);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      actionsRef.current = null;
      window.clearInterval(interval);
      window.clearTimeout(warmup);
      window.clearTimeout(changeTimer);
      window.removeEventListener("focus", refresh);
      client?.close();
    };
  }, [connectionId, profile, scope, target, isCurrent]);

  const current = state?.scope === scope ? state : undefined;
  return {
    items: current?.page?.items ?? [],
    unread_count: current?.page?.unread_count ?? 0,
    available: !!current?.page,
    error: current?.error ?? false,
    actions:
      actionsRef.current?.scope === scope
        ? actionsRef.current.actions
        : undefined,
  };
}
