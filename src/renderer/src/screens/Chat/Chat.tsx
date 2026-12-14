import { useReviewRequests } from "../Review/useReviewRequests";
import type { ReportRequests } from "../Review/reviewModel";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import toast from "react-hot-toast";
import { Zap, Globe } from "lucide-react";
import { ChatInput, type ChatInputHandle } from "./ChatInput";
import { ChatEmptyState } from "./ChatEmptyState";
import { ChatSearchBar } from "./ChatSearchBar";
import { findChatMatch, highlightChatMatch } from "./chatSearch";
import { MessageList } from "./MessageList";
import { ModelPicker } from "./ModelPicker";
import { ReasoningEffortPicker } from "./ReasoningEffortPicker";
import { ContextFolderChip } from "./ContextFolderChip";
import { WorktreePanel } from "./WorktreePanel";
import { RemoteFolderPicker } from "./RemoteFolderPicker";
import { WebPreviewPanel } from "./WebPreviewPanel";
import { useChatScroll } from "./hooks/useChatScroll";
import { useTranscriptState } from "./hooks/useTranscriptState";
import { useChatIPC } from "./hooks/useChatIPC";
import { useChatActions, parseBackgroundCommand } from "./hooks/useChatActions";
import {
  useModelConfig,
  effectiveOverrideBaseUrl,
} from "./hooks/useModelConfig";
import { useFastMode } from "./hooks/useFastMode";
import { useReasoningEffort } from "./hooks/useReasoningEffort";
import { useLocalCommands } from "./hooks/useLocalCommands";
import {
  dashboardChatEnabledForConnection,
  useDashboardChatTransport,
  completionFailed,
  estimateTranscriptTokens,
} from "./hooks/useDashboardChatTransport";
import { useI18n } from "../../components/useI18n";
import { useChatPreferences } from "../../components/ChatPreferencesProvider";
import { buildChatTranscript } from "./transcriptUtils";
import { isBubbleMessage } from "./chatMessages";
import { ConfigHealthBanner } from "../../components/ConfigHealthBanner";
import FollowUsModal from "../../components/FollowUsModal";
import type { Attachment } from "../../../../shared/attachments";
import type { ApprovalChoice } from "../../../../shared/chat-approval";
import type { SessionModelOverride } from "../../../../shared/model-override";
import type {
  ActiveTurn,
  ApprovalMessage,
  ClarifyMessage,
  ChatMessage,
  UsageState,
} from "./types";
import type { ContextUsage } from "./ContextGauge";
import {
  combineUsageTotals,
  type SessionUsage,
  type UsageCounters,
} from "../Layout/sessionUsage";
import { contextWindowForModel } from "./contextWindows";
import { QueuedMessages } from "./QueuedMessages";
import { SubagentSection } from "./SubagentSection";
import { SLASH_COMMANDS, type SlashCommand } from "./slashCommands";
import { reconcileSlashCatalog } from "./slash/commandCatalog";
import {
  DESKTOP_SLASH_COMMANDS,
  LOCAL_DESKTOP_SLASH_COMMANDS,
} from "./slash/desktopCommands";
import type {
  AgentCommandsCatalogResponse,
  AgentSlashCommand,
} from "./slash/types";
import { shouldPlayCompletionSound } from "./chatNotifications";
import type { DashboardRpcEvent } from "./dashboardGatewayClient";

interface QueuedMessage {
  text: string;
  attachments: Attachment[];
}

export type { ChatMessage } from "./types";

// A single shared AudioContext for the "agent finished" chime. Creating a new
// context per turn leaks them — Chromium caps concurrent contexts (~6) and
// never reclaims unclosed ones, after which construction throws and the chime
// silently dies. One lazily-created, reused context avoids the leak entirely.
let finishChimeCtx: AudioContext | null = null;
function playFinishChime(): void {
  try {
    finishChimeCtx ??= new AudioContext();
    const ctx = finishChimeCtx;
    // Autoplay policy may park the context as "suspended"; the user has been
    // interacting with the composer, so resuming is permitted.
    if (ctx.state === "suspended") void ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    // Two quick ascending tones.
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.2);
  } catch {
    // AudioContext may be unavailable in some environments — ignore.
  }
}

interface ChatProps {
  onReviewRequests?: ReportRequests;
  reviewMessageId?: string;
  /** Stable id for this conversation/run. One <Chat> is mounted per run; all
   *  remain mounted (background sessions) and only the active one is shown. */
  runId: string;
  /** Stable Hermes machine identity for this run. */
  connectionId: string;
  /** Seed transcript when re-opening a session from history; empty for new chats. */
  initialMessages?: ChatMessage[];
  /** Gateway session id when resuming a known session; null for a new chat. */
  initialSessionId?: string | null;
  /** Whether this run is the one currently shown (drives keyboard handlers). */
  active?: boolean;
  profile?: string;
  onSessionStarted?: () => void;
  onNewChat?: () => void;
  /** Optional callback to open Settings — from the config-health banner's
   *  "Show details" (no section) or a `/settings <section>` command, which
   *  passes the section name to scroll to. */
  onOpenDiagnose?: (section?: string) => void;
  /** Reports the agent generating state so the sidebar / active-sessions bar
   *  can show a spinner on each running session. */
  onLoadingChange?: (runId: string, loading: boolean) => void;
  /** Reports the gateway session id once known, so the parent can map
   *  runId ↔ sessionId (live re-attach, spinners, titles). */
  onSessionIdChange?: (runId: string, sessionId: string | null) => void;
  /** Reports the first user message as a best-effort conversation title. */
  onTitleChange?: (runId: string, title: string) => void;
  /** Reports token usage (context occupancy + session totals) so the shell's
   *  status bar can show it for the active run. */
  onUsageChange?: (runId: string, usage: SessionUsage | null) => void;
  /** Resolved avatar/colour of `profile`, so idle agent avatars in the
   *  transcript show the agent's profile picture instead of the loading gif. */
  agentAppearance?: { color?: string | null; avatar?: string | null };
}

function Chat({
  onReviewRequests,
  reviewMessageId,
  runId,
  connectionId,
  initialMessages,
  initialSessionId,
  active = true,
  profile,
  onSessionStarted,
  onNewChat,
  onOpenDiagnose,
  onLoadingChange,
  onSessionIdChange,
  onTitleChange,
  onUsageChange,
  agentAppearance,
}: ChatProps): React.JSX.Element {
  const { t } = useI18n();
  const { completionSoundEnabled } = useChatPreferences();
  // Identity + appearance of the agent this conversation is with. Passed to the
  // transcript so idle avatars render the agent's profile picture (the loading
  // gif is only shown while a turn is generating).
  const agentAvatar = useMemo(
    () => ({
      name: profile ?? "default",
      color: agentAppearance?.color,
      avatar: agentAppearance?.avatar,
    }),
    [profile, agentAppearance?.color, agentAppearance?.avatar],
  );
  // Write-through transcript state: `messagesRef` is the synchronous source
  // of truth shared with the transports; see useTranscriptState for the
  // invariants the streaming coalescing depends on.
  const { messages, setMessages, messagesRef } =
    useTranscriptState(initialMessages);
  const [isLoading, setIsLoading] = useState(false);
  useEffect(() => {
    onLoadingChange?.(runId, isLoading);
  }, [runId, isLoading, onLoadingChange]);

  // Play a notification sound when the agent finishes responding
  const prevLoadingRef = useRef(isLoading);
  useEffect(() => {
    const wasLoading = prevLoadingRef.current;
    prevLoadingRef.current = isLoading;
    if (
      !shouldPlayCompletionSound(wasLoading, isLoading, completionSoundEnabled)
    ) {
      return;
    }
    // Agent just finished — play a short notification chime (shared context).
    playFinishChime();
  }, [completionSoundEnabled, isLoading]);
  const [hermesSessionId, setHermesSessionId] = useState<string | null>(
    initialSessionId ?? null,
  );
  // Surface the gateway session id upward whenever it resolves/changes.
  useEffect(() => {
    onSessionIdChange?.(runId, hermesSessionId);
  }, [runId, hermesSessionId, onSessionIdChange]);
  useEffect(() => {
    if (!hermesSessionId) return;
    void window.hermesAPI
      .recordSessionLocation({
        connectionId,
        profile: profile ?? "default",
        sessionId: hermesSessionId,
      })
      .catch(() => undefined);
  }, [connectionId, profile, hermesSessionId]);
  // Best-effort title from the first user bubble (for the active-sessions bar).
  const reportedTitleRef = useRef(false);
  useEffect(() => {
    if (reportedTitleRef.current) return;
    const firstUser = messages.find(
      (m) => m.role === "user" && "content" in m && m.content.trim(),
    );
    if (firstUser && "content" in firstUser) {
      reportedTitleRef.current = true;
      onTitleChange?.(runId, firstUser.content.slice(0, 60));
    }
  }, [runId, messages, onTitleChange]);
  const [toolProgress, setToolProgress] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsageState | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [remoteMode, setRemoteMode] = useState(false);
  const [connectionMode, setConnectionMode] = useState<
    "local" | "remote" | "ssh"
  >("local");
  const [chatTransportPreference, setChatTransportPreference] = useState<
    "auto" | "dashboard" | "legacy"
  >("auto");
  const [connectionModeLoaded, setConnectionModeLoaded] = useState(false);
  const [connectionRevision, setConnectionRevision] = useState(0);
  // Working folder bound to this conversation (issue #27). Per-conversation;
  // persisted per session so a re-opened conversation restores its folder, and
  // reset on new chat below.
  const [contextFolder, setContextFolder] = useState<string | null>(null);
  // The legacy folder cache is keyed by session ID alone. Only show folders
  // explicitly picked for this chat and authority in cross-machine review.
  const [folderAuthority, setFolderAuthority] = useState<string | null>(null);
  // Gate folder persistence until the stored value for a resumed session has
  // been loaded — otherwise the initial null would overwrite the saved folder
  // before the load resolves. A brand-new chat (no initialSessionId) has
  // nothing to load, so it starts unblocked.
  const contextFolderLoadedRef = useRef<boolean>(!initialSessionId);

  // Restore the folder linked to a resumed session (once, on mount).
  useEffect(() => {
    if (!initialSessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const folder =
          await window.hermesAPI.getSessionContextFolder(initialSessionId);
        if (!cancelled && folder) {
          setFolderAuthority(null);
          setContextFolder(folder);
        }
      } catch {
        /* best-effort — a missing folder just leaves the session unlinked */
      } finally {
        if (!cancelled) contextFolderLoadedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialSessionId]);

  // Persist the linked folder for this session whenever it changes, once a
  // gateway session id exists. Gated on the load above so a resumed session's
  // stored folder is never clobbered by the initial null.
  useEffect(() => {
    if (!hermesSessionId || !contextFolderLoadedRef.current) return;
    void window.hermesAPI
      .setSessionContextFolder(hermesSessionId, contextFolder)
      .then(() => {
        window.dispatchEvent(
          new CustomEvent("hermes-session-context-folder-changed", {
            detail: { sessionId: hermesSessionId },
          }),
        );
      })
      .catch(() => {
        /* best-effort sidebar refresh signal */
      });
  }, [hermesSessionId, contextFolder]);
  // Whether the worktree panel is visible (only applies when contextFolder is set)
  // Default false so the panel doesn't open automatically and interfere with scrolling
  const [worktreeVisible, setWorktreeVisible] = useState<boolean>(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState<boolean>(false);
  const [webPreviewVisible, setWebPreviewVisible] = useState<boolean>(false);
  const [webPreviewUrl, setWebPreviewUrl] =
    useState<string>("https://google.com");
  // Explicit session-scoped model override — set only when the user picks
  // from the chat-screen picker (persist:false). Undefined until then so the
  // TUI gateway bypass in sendMessageViaBestApi is not triggered for normal
  // chats where the user never changed the model (issue #688).
  const [sessionModelOverride, setSessionModelOverride] = useState<
    SessionModelOverride | undefined
  >(undefined);
  const sessionModelOverrideLoadedRef = useRef<boolean>(!initialSessionId);
  const dragCounter = useRef(0);
  const chatInputRef = useRef<ChatInputHandle>(null);
  const queueRef = useRef<QueuedMessage[]>([]);
  const queueOwner = JSON.stringify([runId, connectionId, profile]);
  const queueOwnerRef = useRef(queueOwner);
  queueOwnerRef.current = queueOwner;
  const queueMountedRef = useRef(true);
  useEffect(() => {
    queueMountedRef.current = true;
    return () => {
      queueMountedRef.current = false;
    };
  }, []);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);
  // Session search (Ctrl+F / Cmd+F)
  const searchInput = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const activeTurnRef = useRef<ActiveTurn | null>(null);
  const dashboardChatEnabled = dashboardChatEnabledForConnection(
    import.meta.env.VITE_HERMES_DESKTOP_DASHBOARD_CHAT,
    connectionModeLoaded,
    connectionMode,
    chatTransportPreference,
  );

  const connectionAuthorityRef = useRef<{
    pending: Promise<string | null | undefined>;
    supersede: () => void;
  } | null>(null);
  const setConnectionAuthority = useCallback(
    (read: Promise<string | null>): void => {
      let supersede!: () => void;
      const obsolete = new Promise<undefined>((resolve) => {
        supersede = () => resolve(undefined);
      });
      const previous = connectionAuthorityRef.current;
      connectionAuthorityRef.current = {
        pending: Promise.race([read, obsolete]),
        supersede,
      };
      previous?.supersede();
    },
    [],
  );
  const [acceptedAuthority, setAcceptedAuthority] = useState<string | null>(
    null,
  );
  const getConnectionAuthority = useCallback(async (): Promise<
    string | null
  > => {
    for (;;) {
      const pending = connectionAuthorityRef.current;
      if (!pending) return null;
      const revision = await pending.pending;
      if (pending === connectionAuthorityRef.current) return revision ?? null;
    }
  }, []);
  const authorizeSend = useCallback(async (): Promise<boolean> => {
    const revision = await getConnectionAuthority();
    return !!revision && revision === acceptedAuthority;
  }, [acceptedAuthority, getConnectionAuthority]);

  const readAuthorityRevision = useCallback(async (): Promise<
    string | null
  > => {
    if (!connectionId) return null;
    try {
      const target =
        await window.hermesAPI.getProviderRequestTarget(connectionId);
      return target?.connectionId === connectionId && target.revision
        ? target.revision
        : null;
    } catch {
      // An unknown or changing account must still invalidate old transport.
      return null;
    }
  }, [connectionId]);
  const reviewAuthority = useCallback(async (): Promise<string | null> => {
    const fresh = await readAuthorityRevision();
    return fresh && fresh === (await getConnectionAuthority()) ? fresh : null;
  }, [readAuthorityRevision, getConnectionAuthority]);
  useEffect(() => {
    let cancelled = false;
    let readGeneration = 0;
    let authorityRevision: string | null = null;
    const loadConnectionConfig = async (): Promise<void> => {
      const generation = ++readGeneration;
      const revisionRead = readAuthorityRevision();
      setConnectionAuthority(revisionRead);
      try {
        const conn = await window.hermesAPI.getConnectionConfig(connectionId);
        let remoteAuthMode = conn.remoteAuthMode ?? "auto";
        if (conn.mode === "remote" && conn.remoteUrl.trim()) {
          try {
            remoteAuthMode = (
              await window.hermesAPI.probeRemoteAuthMode(
                conn.remoteUrl,
                connectionId,
              )
            ).authMode;
          } catch {
            // Keep stored transport choice when public status is unreachable.
          }
        }
        const revision = await revisionRead;
        if (!cancelled && generation === readGeneration) {
          authorityRevision = revision;
          setAcceptedAuthority(revision);
          setConnectionMode(conn.mode);
          setRemoteMode(conn.mode !== "local");
          setChatTransportPreference(
            conn.mode === "local"
              ? "auto"
              : conn.mode === "ssh"
                ? (conn.sshChatTransport ?? "auto")
                : remoteAuthMode === "oauth"
                  ? "dashboard"
                  : (conn.remoteChatTransport ?? "auto"),
          );
        }
      } catch {
        if (!cancelled && generation === readGeneration) {
          setConnectionMode("ssh");
          setRemoteMode(true);
          setChatTransportPreference("legacy");
        }
      } finally {
        if (!cancelled && generation === readGeneration)
          setConnectionModeLoaded(true);
      }
    };
    void loadConnectionConfig();
    const unsubscribe = window.hermesAPI.onConnectionConfigChanged((conn) => {
      const generation = ++readGeneration;
      const revisionRead = readAuthorityRevision();
      setConnectionAuthority(revisionRead);
      void revisionRead.then(async (revision) => {
        if (cancelled || generation !== readGeneration) return;
        // Display names are outside the main-issued config/auth revision.
        // Public fields alone cannot detect same-length keys or cookie changes.
        if (revision && revision === authorityRevision) return;
        // Registry notifications describe the selected connection; a retained
        // tab must read its own public settings when a different target changed.
        let ownConfig: typeof conn | null =
          conn.connectionId === connectionId ? conn : null;
        if (conn.connectionId !== connectionId) {
          try {
            ownConfig =
              await window.hermesAPI.getConnectionConfig(connectionId);
          } catch {
            revision = null;
            if (!cancelled && generation === readGeneration)
              setConnectionAuthority(Promise.resolve(null));
          }
          if (cancelled || generation !== readGeneration) return;
        }
        authorityRevision = revision;
        setAcceptedAuthority(revision);
        setConnectionRevision((current) => current + 1);
        setConnectionModeLoaded(true);
        if (!ownConfig) return;
        setConnectionMode(ownConfig.mode);
        setRemoteMode(ownConfig.mode !== "local");
        setChatTransportPreference(
          ownConfig.mode === "local"
            ? "auto"
            : ownConfig.mode === "ssh"
              ? (ownConfig.sshChatTransport ?? "auto")
              : ownConfig.remoteAuthMode === "oauth"
                ? "dashboard"
                : (ownConfig.remoteChatTransport ?? "auto"),
        );
      });
    });
    return (): void => {
      cancelled = true;
      setConnectionAuthority(Promise.resolve(null));
      unsubscribe();
    };
  }, [connectionId, setConnectionAuthority, readAuthorityRevision]);

  const {
    containerRef,
    contentRef,
    bottomRef,
    isFollowing,
    jumpToLatest,
    pauseFollowing,
  } = useChatScroll(
    messages,
    JSON.stringify([
      runId,
      connectionId,
      profile,
      hermesSessionId,
      connectionRevision,
    ]),
  );
  const modelConfig = useModelConfig(profile);
  const { reload: reloadModelConfig, selectModel } = modelConfig;
  const chatCurrentModel =
    sessionModelOverride?.model ?? modelConfig.currentModel;
  const chatCurrentProvider =
    sessionModelOverride?.provider ?? modelConfig.currentProvider;
  const chatCurrentBaseUrl =
    sessionModelOverride?.baseUrl ?? modelConfig.currentBaseUrl;
  const chatDisplayModel = sessionModelOverride?.model
    ? sessionModelOverride.model.split("/").pop() || sessionModelOverride.model
    : modelConfig.displayModel;

  // Restore the model/provider linked to a resumed session. The saved value is
  // applied only to this chat's local picker state (`persist:false`) so it never
  // rewrites the global config.yaml default.
  useEffect(() => {
    if (!initialSessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const override =
          await window.hermesAPI.getSessionModelOverride(initialSessionId);
        if (!cancelled && override) {
          setSessionModelOverride(override);
          await selectModel(
            override.provider,
            override.model,
            override.baseUrl,
            { persist: false },
          );
        }
      } catch {
        /* best-effort — sessions without a saved pick use the global default */
      } finally {
        if (!cancelled) sessionModelOverrideLoadedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialSessionId, selectModel]);

  // Persist the chat-local model/provider once a session exists. This stores
  // only routing identity, never API keys, and is gated so a resumed session's
  // initial undefined state cannot erase its saved model before restore.
  useEffect(() => {
    if (!hermesSessionId || !sessionModelOverrideLoadedRef.current) return;
    void window.hermesAPI.setSessionModelOverride(
      hermesSessionId,
      sessionModelOverride ?? null,
    );
  }, [hermesSessionId, sessionModelOverride]);

  const {
    fastMode,
    toggle: toggleFastMode,
    set: setFastTier,
  } = useFastMode(profile);
  const { reasoningEffort, setReasoningEffort } = useReasoningEffort(profile);

  // Pre-send readiness — fail-open check that disables Send + shows
  // an inline banner when the desktop can predict that the gateway
  // will reject the request (e.g. provider configured but its API
  // key is missing from .env). Re-runs on profile/model/baseUrl
  // change so the banner reflects the current state.
  const [readiness, setReadiness] = useState<{
    ok: boolean;
    code?: string;
    message?: string;
    fixLocation?: string;
    expectedEnvKey?: string;
  }>({ ok: true });
  useEffect(() => {
    let cancelled = false;
    (async (): Promise<void> => {
      try {
        const r = await window.hermesAPI.validateChatReadiness(
          profile,
          {
            provider: chatCurrentProvider,
            model: chatCurrentModel,
            baseUrl: chatCurrentBaseUrl,
          },
          connectionId,
        );
        if (!cancelled) setReadiness(r);
      } catch {
        // Fail open on IPC error — never block Send on validation failure
        if (!cancelled) setReadiness({ ok: true });
      }
    })();
    return (): void => {
      cancelled = true;
    };
  }, [
    profile,
    chatCurrentModel,
    chatCurrentProvider,
    chatCurrentBaseUrl,
    connectionId,
    connectionMode,
  ]);

  // Authoritative context-window size for the active model, resolved from the
  // provider's /models catalogue (issue #597). Null until/unless the provider
  // advertises it — the gauge then falls back to the static heuristic.
  const [realContextWindow, setRealContextWindow] = useState<number | null>(
    null,
  );
  useEffect(() => {
    let cancelled = false;
    setRealContextWindow(null);
    if (!chatCurrentModel) return;
    window.hermesAPI
      .getModelContextWindow(
        chatCurrentProvider,
        chatCurrentModel,
        chatCurrentBaseUrl,
        profile,
      )
      .then((w) => {
        if (!cancelled && typeof w === "number" && w > 0) {
          setRealContextWindow(w);
        }
      })
      .catch(() => {
        /* fall back to heuristic */
      });
    return (): void => {
      cancelled = true;
    };
  }, [profile, chatCurrentModel, chatCurrentProvider, chatCurrentBaseUrl]);

  const visibleSessionScopeId = messages.length === 0 ? null : hermesSessionId;

  const notifyPetFailure = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent("hermes-pet-activity", {
        detail: {
          connectionId,
          profile: profile ?? "default",
          runId,
          type: "turn.failed",
          failed: true,
        },
      }),
    );
  }, [connectionId, profile, runId]);

  useChatIPC({
    runId,
    connectionId,
    profile,
    sessionScopeId: visibleSessionScopeId,
    setMessages,
    setHermesSessionId,
    setToolProgress,
    setIsLoading,
    setUsage,
    activeTurnRef,
    onPetFailure: notifyPetFailure,
  });

  // No parent-driven reset effects: each run is its own <Chat key={runId}>
  // instance. A new chat is a fresh mount, and switching sessions just flips
  // which mounted instance is shown — local state (session id, context folder,
  // queue) belongs to this run and persists while it streams in the background.

  // Cmd/Ctrl+N → new chat. Only the active (visible) run handles it; otherwise
  // every mounted background Chat would fire onNewChat in parallel.
  useEffect(() => {
    if (!active) return;
    function onKey(e: KeyboardEvent): void {
      if ((e.metaKey || e.ctrlKey) && e.key === "n") {
        e.preventDefault();
        onNewChat?.();
      }
      // Ctrl/Cmd+F — open in-session search
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key?.toLowerCase() === "f" &&
        !e.altKey &&
        !e.shiftKey &&
        !e.isComposing &&
        !e.defaultPrevented &&
        !Array.from(
          document.querySelectorAll(
            '.models-modal-overlay, .app-modal-content, [role="dialog"][aria-modal="true"]',
          ),
        ).some((dialog) => dialog.getClientRects().length > 0)
      ) {
        e.preventDefault();
        setSearchOpen(true);
        searchInput.current?.focus();
        searchInput.current?.select();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, onNewChat]);

  // Listen for in-app link clicks to load in the split-screen Web Preview panel
  useEffect(() => {
    if (!active) return;
    const handleNavigate = (e: Event): void => {
      const customEvent = e as CustomEvent<string>;
      const url = customEvent.detail;
      if (url) {
        setWebPreviewUrl(url);
        setWebPreviewVisible(true);
      }
    };
    document.addEventListener("web-preview:navigate", handleNavigate);
    return () => {
      document.removeEventListener("web-preview:navigate", handleNavigate);
    };
  }, [active]);

  // "Copy entire chat" context-menu items (issue #298) — serialise the whole
  // conversation in the requested format and copy it. The transcript ref keeps
  // the latest messages without re-registering the IPC listener on every chunk.
  useEffect(() => {
    if (!active) return;
    return window.hermesAPI.onContextMenuCopyChat((format) => {
      const msgs = messagesRef.current;
      if (msgs.length === 0) return;
      void window.hermesAPI.copyToClipboard(buildChatTranscript(msgs, format));
    });
  }, [active, messagesRef]);

  // Capture the original bubble before Electron opens the native menu. A
  // streaming transcript can move another row under the pointer in the meantime.
  useEffect(() => {
    if (!active) return;
    let pending: { bubble: HTMLElement; id: string; text: string } | null =
      null;
    const onContextMenu = (e: MouseEvent): void => {
      pending = null;
      const target = e.target as Element | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      const bubble = target?.closest<HTMLElement>(".chat-bubble");
      const id = bubble?.dataset.chatMessageId;
      if (!bubble || !id || !containerRef.current?.contains(bubble)) {
        e.preventDefault();
        return;
      }
      const message = messagesRef.current.find((row) => row.id === id);
      if (message && isBubbleMessage(message))
        pending = { bubble, id, text: message.content || message.error || "" };
    };
    const takeTarget = (): typeof pending => {
      const current = pending;
      pending = null;
      if (
        !current ||
        !containerRef.current?.contains(current.bubble) ||
        current.bubble.dataset.chatMessageId !== current.id
      )
        return null;
      return current;
    };
    const stopCopy = window.hermesAPI.onContextMenuCopyMessage(() => {
      const text = takeTarget()?.text;
      if (text)
        void window.hermesAPI
          .copyToClipboard(text)
          .catch(() => toast.error(t("common.errorTitle")));
    });
    const stopSelect = window.hermesAPI.onContextMenuSelectBubble(() => {
      const target = takeTarget();
      if (target) window.getSelection()?.selectAllChildren(target.bubble);
    });
    document.addEventListener("contextmenu", onContextMenu);
    return () => {
      pending = null;
      stopCopy();
      stopSelect();
      document.removeEventListener("contextmenu", onContextMenu);
    };
  }, [
    active,
    containerRef,
    messagesRef,
    connectionRevision,
    hermesSessionId,
    t,
  ]);

  const addAgentMessage = useCallback(
    (content: string) => {
      setMessages((prev) => [
        ...prev,
        { id: `agent-local-${Date.now()}`, role: "agent", content },
      ]);
    },
    [setMessages],
  );

  // Flip an inline clarify card to its resolved (read-only) state once the user
  // has answered or skipped. The gateway resumes the turn from here, so loading
  // stays active until the next onChatDone.
  const handleClarifyResolved = useCallback(
    (requestId: string, answer: string) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.kind === "clarify" && m.requestId === requestId
            ? { ...m, answer, resolved: true }
            : m,
        ),
      );
    },
    [setMessages],
  );

  const handleClear = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchMatchIndex(0);
    if (isLoading) {
      window.hermesAPI.abortChat(runId, connectionId);
      setIsLoading(false);
    }
    const idToDelete = hermesSessionId;
    if (idToDelete) {
      void window.hermesAPI.deleteSession(idToDelete, connectionId, profile);
      void window.hermesAPI.clearStagedAttachments(idToDelete);
    }
    setMessages([]);
    setHermesSessionId(null);
    setContextFolder(null);
    // Clearing the conversation reverts to the global default model — the
    // session-scoped pick belongs to the conversation being cleared (#688).
    setSessionModelOverride(undefined);
    void reloadModelConfig();
    activeTurnRef.current = null;
    setUsage(null);
    setToolProgress(null);
    queueRef.current = [];
    setQueuedMessages([]);
  }, [
    isLoading,
    runId,
    connectionId,
    profile,
    hermesSessionId,
    setMessages,
    reloadModelConfig,
  ]);

  const localCommands = useLocalCommands({
    profile,
    usage,
    setFastMode: setFastTier,
    onNewChat,
    onClear: handleClear,
    addAgentMessage,
  });

  // Fired once per connection when the dashboard WebSocket transport can't
  // connect (e.g. SSH tunnel → `hermes gateway`, which has no `/api/ws`, issue
  // #667) and we fall back to legacy chat. A fixed toast id dedupes.
  const handleDashboardUnavailable = useCallback(() => {
    toast(t("chat.dashboardUnavailableFallback"), {
      id: "dashboard-unavailable-fallback",
      icon: "ℹ️",
      duration: 8000,
    });
  }, [t]);

  const handlePetEvent = useCallback(
    (event: DashboardRpcEvent) => {
      window.dispatchEvent(
        new CustomEvent("hermes-pet-activity", {
          detail: {
            connectionId,
            profile: profile ?? "default",
            runId,
            type: event.type,
            payload: event.payload,
            failed:
              event.type === "message.complete" &&
              completionFailed(event.payload),
          },
        }),
      );
    },
    [connectionId, profile, runId],
  );

  const dashboardTransport = useDashboardChatTransport({
    activeTurnRef,
    getConnectionAuthority,
    connectionId,
    connectionRevision,
    contextFolder,
    connectionMode,
    enabled: dashboardChatEnabled,
    fallbackOnUnavailable: chatTransportPreference === "auto",
    hermesSessionId,
    messagesRef,
    model: chatCurrentModel,
    modelBaseUrl: chatCurrentBaseUrl,
    profile,
    provider: chatCurrentProvider,
    setHermesSessionId,
    setIsLoading,
    setMessages,
    setToolProgress,
    setUsage,
    onDashboardUnavailable: handleDashboardUnavailable,
    onPetEvent: handlePetEvent,
    onPetFailure: notifyPetFailure,
  });
  const {
    agentQueue,
    agentQueueHeld,
    enqueueOnAgent,
    cancelAgentInput,
    resumeAgentQueue,
  } = dashboardTransport;

  const respondDashboardClarify = dashboardTransport.respondClarify;
  const handleClarifyRespond = useCallback(
    (msg: ClarifyMessage, answer: string): Promise<boolean> =>
      msg.responsePath === "dashboard"
        ? respondDashboardClarify(msg.requestId, answer)
        : window.hermesAPI.respondClarify(msg.requestId, answer),
    [respondDashboardClarify],
  );

  const respondDashboardApproval = dashboardTransport.respondApproval;
  const handleApprovalRespond = useCallback(
    (msg: ApprovalMessage, choice: ApprovalChoice): Promise<boolean> =>
      msg.responsePath === "dashboard"
        ? respondDashboardApproval(msg.requestId, choice)
        : window.hermesAPI.respondApproval(
            msg.requestId,
            choice,
            msg.runId || "",
          ),
    [respondDashboardApproval],
  );

  const handleApprovalResolved = useCallback(
    (msg: ApprovalMessage, choice: ApprovalChoice) => {
      setMessages((prev) =>
        prev.map((candidate) =>
          candidate.kind === "approval" && candidate.id === msg.id
            ? { ...candidate, choice, resolved: true }
            : candidate,
        ),
      );
    },
    [setMessages],
  );

  const [agentCommandCatalog, setAgentCommandCatalog] =
    useState<AgentCommandsCatalogResponse | null>(null);
  const getCommandCatalog = dashboardTransport.getCommandCatalog;
  const commandCatalogEnabled = dashboardTransport.enabled;

  useEffect(() => {
    if (!commandCatalogEnabled) {
      setAgentCommandCatalog(null);
      return;
    }
    if (!active) return;
    let cancelled = false;
    void getCommandCatalog()
      .then((catalog) => {
        if (cancelled) return;
        setAgentCommandCatalog(catalog);
        const recordInventory = window.hermesAPI.recordAgentCommandInventory;
        if (typeof recordInventory === "function") {
          void recordInventory(catalog, profile, connectionId).catch(
            () => undefined,
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        setAgentCommandCatalog(null);
        const recordInventory = window.hermesAPI.recordAgentCommandInventory;
        if (typeof recordInventory === "function") {
          void recordInventory(null, profile, connectionId).catch(
            () => undefined,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, commandCatalogEnabled, connectionId, getCommandCatalog, profile]);

  const slashCatalog = useMemo(() => {
    const desktopCommands = [
      ...DESKTOP_SLASH_COMMANDS,
      ...LOCAL_DESKTOP_SLASH_COMMANDS,
    ];
    const desktopNames = new Set(
      desktopCommands.map((command) => command.name),
    );
    const fallbackAgentCommands: AgentSlashCommand[] = SLASH_COMMANDS.filter(
      (command) => !desktopNames.has(command.name.replace(/^\//, "")),
    ).map((command) => ({
      name: command.name,
      description: command.description,
      category: command.category,
      source: "agent",
      target: "agent",
      allowWhileBusy: true,
      supportsAttachments: false,
    }));

    return reconcileSlashCatalog({
      catalog: agentCommandCatalog,
      desktopCommands,
      fallbackAgentCommands,
    });
  }, [agentCommandCatalog]);

  const slashMenuCommands = useMemo<SlashCommand[]>(
    () =>
      slashCatalog.commands.map((command) => ({
        name: `/${command.name}`,
        description: command.description,
        category:
          command.target === "desktop"
            ? "info"
            : command.target === "model"
              ? "tools"
              : "agent",
        local: command.target === "desktop",
        takesArgs:
          command.target === "agent" ||
          command.target === "model" ||
          Boolean(command.argsHint),
      })),
    [slashCatalog],
  );

  // Defer a message onto the busy queue (used when a slash command resolves to
  // an agent prompt while a turn is already in flight).
  const enqueueMessage = useCallback(
    (text: string, attachments: Attachment[] = []) => {
      queueRef.current.push({ text, attachments });
      setQueuedMessages([...queueRef.current]);
    },
    [],
  );

  const actions = useChatActions({
    authorizeSend,
    runId,
    connectionId,
    profile,
    hermesSessionId,
    messages,
    isLoading,
    setIsLoading,
    setMessages,
    onSessionStarted,
    chatInputRef,
    localCommands,
    slashCatalog,
    onOpenSettings: onOpenDiagnose,
    activeTurnRef,
    contextFolder,
    sessionModel: sessionModelOverride,
    sendViaDashboard: dashboardTransport.enabled
      ? dashboardTransport.sendMessage
      : undefined,
    execSlashViaDashboard: dashboardTransport.enabled
      ? dashboardTransport.execSlash
      : undefined,
    runBackgroundViaDashboard: dashboardTransport.enabled
      ? dashboardTransport.runBackground
      : undefined,
    addAgentMessage,
    enqueueMessage,
    abortDashboard: dashboardTransport.enabled
      ? dashboardTransport.abort
      : undefined,
  });

  // Stable ref to handleSend so the drain effect doesn't re-trigger on
  // identity changes (regression #5 from PR #315).
  const handleSendRef = useRef(actions.handleSend);
  const handleBackgroundRef = useRef(actions.handleBackground);
  useEffect(() => {
    handleSendRef.current = actions.handleSend;
    handleBackgroundRef.current = actions.handleBackground;
  });

  // Drain queued messages one at a time when the agent finishes.
  useEffect(() => {
    if (isLoading || agentQueue.length > 0) return;
    const queue = queueRef.current;
    const owner = queueOwnerRef.current;
    const next = queue.shift();
    if (!next) return;
    setQueuedMessages([...queueRef.current]);
    handleSendRef.current(next.text, next.attachments, true).catch((error) => {
      // Put the message back at the front so it isn't silently lost if
      // the send fails (e.g. IPC error before onChatError fires).
      if (
        !queueMountedRef.current ||
        queueRef.current !== queue ||
        queueOwnerRef.current !== owner
      )
        return;
      queue.unshift(next);
      setQueuedMessages([...queueRef.current]);
      addAgentMessage(
        `error: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }, [isLoading, agentQueue.length, addAgentMessage]);

  const handleRemoveQueued = useCallback((index: number) => {
    queueRef.current.splice(index, 1);
    setQueuedMessages([...queueRef.current]);
  }, []);

  const handleSubmitOrQueue = useCallback(
    async (text: string, attachments: Attachment[]): Promise<void> => {
      // Side questions (`/btw`) run on a concurrent background agent, so they
      // must never queue — fire them immediately even while the main turn is in
      // flight. This is the whole point of "ask without affecting context".
      const bgQuestion = parseBackgroundCommand(text);
      if (bgQuestion !== null) {
        if (bgQuestion)
          await handleBackgroundRef.current(bgQuestion, attachments);
        return;
      }
      // The central slash router owns queueing policy. Dispatch every slash
      // command immediately so Desktop commands can run, Agent commands can use
      // the concurrent worker, and model-bound commands can format once before
      // they are queued.
      if (text.startsWith("/")) {
        await handleSendRef.current(text, attachments, true);
        return;
      }
      if (isLoading) {
        // Local drafts drain after the Agent queue. Keep their follow-ups
        // behind them even when the follow-up itself has no attachments.
        if (
          queueRef.current.length === 0 &&
          attachments.length === 0 &&
          (await enqueueOnAgent(text))
        )
          return;
        queueRef.current.push({ text, attachments });
        setQueuedMessages([...queueRef.current]);
        return;
      }
      await handleSendRef.current(text, attachments);
    },
    [isLoading, enqueueOnAgent],
  );

  const handleSuggestion = useCallback((text: string) => {
    chatInputRef.current?.setText(text);
  }, []);

  const { count: totalMatches, match } = useMemo(
    () =>
      findChatMatch(
        messages,
        active && searchOpen ? searchQuery : "",
        searchMatchIndex,
      ),
    [messages, active, searchOpen, searchQuery, searchMatchIndex],
  );
  const safeMatchIndex = Math.min(
    searchMatchIndex,
    Math.max(0, totalMatches - 1),
  );
  const matchId = match?.id;
  const ordinal = match?.ordinal;
  const matchText = match?.text;
  const sourceCount = match?.sourceCount;
  useLayoutEffect(() => {
    if (
      matchId === undefined ||
      ordinal === undefined ||
      sourceCount === undefined
    )
      return;
    const bubble = Array.from(
      contentRef.current?.querySelectorAll<HTMLElement>(
        "[data-chat-message-id]",
      ) ?? [],
    ).find((element) => element.dataset.chatMessageId === matchId);
    if (!bubble) return;
    pauseFollowing();
    bubble.scrollIntoView({ block: "center", behavior: "instant" });
    return highlightChatMatch(bubble, searchQuery, ordinal, sourceCount);
  }, [
    contentRef,
    matchId,
    ordinal,
    matchText,
    sourceCount,
    searchQuery,
    pauseFollowing,
  ]);

  useReviewRequests({
    connectionId,
    profile: profile ?? "default",
    runId,
    sessionId: hermesSessionId,
    authority: acceptedAuthority,
    getAuthority: reviewAuthority,
    folder:
      folderAuthority && folderAuthority === acceptedAuthority
        ? contextFolder
        : null,
    messages,
    messagesRef,
    report: onReviewRequests,
  });
  useLayoutEffect(() => {
    if (!active || !reviewMessageId) return;
    const card = Array.from(
      contentRef.current?.querySelectorAll<HTMLElement>(
        "[data-review-message]",
      ) ?? [],
    ).find((element) => element.dataset.reviewMessage === reviewMessageId);
    if (!card) return;
    pauseFollowing();
    card.scrollIntoView({ block: "center", behavior: "instant" });
    card.focus({ preventScroll: true });
  }, [active, reviewMessageId, contentRef, pauseFollowing]);

  const handleSearchClose = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchMatchIndex(0);
    chatInputRef.current?.focus();
  }, []);

  const handleSearchPrev = useCallback(() => {
    if (totalMatches)
      setSearchMatchIndex((safeMatchIndex + totalMatches - 1) % totalMatches);
  }, [safeMatchIndex, totalMatches]);

  const handleSearchNext = useCallback(() => {
    if (totalMatches) setSearchMatchIndex((safeMatchIndex + 1) % totalMatches);
  }, [safeMatchIndex, totalMatches]);

  const handleSearchQueryChange = useCallback((q: string) => {
    setSearchQuery(q);
    setSearchMatchIndex(0);
  }, []);

  const handleSelectRecentFolder = useCallback(
    (path: string) => {
      setFolderAuthority(acceptedAuthority);
      setContextFolder(path);
    },
    [acceptedAuthority],
  );

  const handlePickFolder = useCallback(async () => {
    if (remoteMode) {
      setFolderPickerOpen(true);
      return;
    }
    const path = await window.hermesAPI.selectFolder();
    if (path) handleSelectRecentFolder(path);
  }, [remoteMode, handleSelectRecentFolder]);

  const handleClearFolder = useCallback(() => {
    setContextFolder(null);
  }, []);

  // Stable toolbar callbacks so the memoized ModelPicker / ContextFolderChip
  // don't re-render on every streaming chunk (each chunk re-renders <Chat>).
  const handleSelectModel = useCallback(
    (provider: string, model: string, baseUrl: string) => {
      void selectModel(provider, model, baseUrl, {
        persist: false,
      });
      // Carry the full identity (not just the model name) so a cross-provider
      // switch reaches the right backend. Mirror the baseUrl rule selectModel
      // applies so they can't drift.
      setSessionModelOverride(
        model
          ? {
              provider,
              model,
              baseUrl: effectiveOverrideBaseUrl(provider, baseUrl),
            }
          : undefined,
      );
    },
    [selectModel],
  );

  const handleToggleWorktree = useCallback(() => {
    setWorktreeVisible((v) => !v);
  }, []);

  // Drag-and-drop: filter for dragenter events carrying files (suppresses
  // text-drag noise from the textarea autocomplete and other in-app drags).
  const eventHasFiles = useCallback((e: React.DragEvent): boolean => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    for (let i = 0; i < types.length; i++) {
      if (types[i] === "Files") return true;
    }
    return false;
  }, []);

  const handleDragEnter = useCallback(
    (e: React.DragEvent) => {
      if (!eventHasFiles(e)) return;
      e.preventDefault();
      dragCounter.current += 1;
      if (dragCounter.current === 1) setDragActive(true);
    },
    [eventHasFiles],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (!eventHasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    },
    [eventHasFiles],
  );

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setDragActive(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      if (!eventHasFiles(e)) return;
      e.preventDefault();
      dragCounter.current = 0;
      setDragActive(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length === 0) return;
      void chatInputRef.current?.addFiles(files);
    },
    [eventHasFiles],
  );

  const usageScope = JSON.stringify([
    connectionId,
    profile,
    connectionRevision,
  ]);
  const liveUsageScope = useRef(usageScope);
  const scopedUsage = liveUsageScope.current === usageScope ? usage : null;
  useEffect(() => {
    liveUsageScope.current = usageScope;
    setUsage(null);
  }, [usageScope]);

  // Context-gauge data: the latest turn's prompt tokens vs the model's window.
  // Denominator priority: gateway-reported context_max (authoritative — knows
  // the actual model config) > provider /models catalogue > static heuristic.
  // Before any live turn has reported usage (a conversation opened from
  // history, or one still on its first turn) fall back to a transcript
  // estimate so the occupancy is visible straight away.
  const estimatedContext = useMemo(
    () => (scopedUsage?.contextTokens ? 0 : estimateTranscriptTokens(messages)),
    [scopedUsage?.contextTokens, messages],
  );
  const contextWindow =
    scopedUsage?.contextWindowTokens ??
    realContextWindow ??
    contextWindowForModel(chatCurrentModel);
  // The count is a guess when nothing live reported it, and also when the turn
  // that set it fell back to the transcript estimate (scopedUsage.contextEstimated).
  const contextEstimated = scopedUsage?.contextTokens
    ? Boolean(scopedUsage.contextEstimated)
    : estimatedContext > 0;
  const contextUsage: ContextUsage | null = scopedUsage?.contextTokens
    ? {
        used: scopedUsage.contextTokens,
        window: contextWindow,
        cacheReadTokens: scopedUsage.cacheReadTokens,
        cacheWriteTokens: scopedUsage.cacheWriteTokens,
        estimated: contextEstimated,
      }
    : estimatedContext > 0
      ? { used: estimatedContext, window: contextWindow, estimated: true }
      : null;

  // A conversation opened from history has no live usage events, so read the
  // totals the server has recorded for the session. They are kept SEPARATE from
  // the live additions and combined below: seeding `usage` itself would be
  // skipped whenever a live reply happened to finish first.
  //
  // Read while the turn is idle and capture the live baseline at admission.
  // A completion invalidates an in-flight read and starts a fresh snapshot;
  // response arrival alone says nothing about which turns its row includes.
  const [savedUsage, setSavedUsage] = useState<{
    owner: string;
    totals: NonNullable<
      Awaited<ReturnType<typeof window.hermesAPI.getSessionUsage>>
    >;
    liveBase: UsageCounters;
  } | null>(null);
  const usageOwner = JSON.stringify([usageScope, hermesSessionId]);
  const livePrompt = scopedUsage?.promptTokens ?? 0;
  const liveCompletion = scopedUsage?.completionTokens ?? 0;
  const liveTotal = scopedUsage?.totalTokens ?? 0;
  const liveCost = scopedUsage?.cost;
  useEffect(() => {
    if (!hermesSessionId || isLoading) return;
    let cancelled = false;
    const liveBase: UsageCounters = {
      promptTokens: livePrompt,
      completionTokens: liveCompletion,
      totalTokens: liveTotal,
      cost: liveCost,
    };
    window.hermesAPI
      .getSessionUsage(hermesSessionId, connectionId, profile)
      .then((totals) => {
        if (cancelled || !totals) return;
        setSavedUsage({
          owner: usageOwner,
          totals,
          liveBase,
        });
      })
      .catch(() => {
        /* usage is informational; ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [
    hermesSessionId,
    connectionId,
    profile,
    connectionRevision,
    usageOwner,
    livePrompt,
    liveCompletion,
    liveTotal,
    liveCost,
    isLoading,
  ]);

  // Surface usage upward for the status bar. Depend on primitives (not the
  // freshly-built contextUsage object) so this only fires when a number moves.
  const scopedSavedUsage = savedUsage?.owner === usageOwner ? savedUsage : null;
  const combined = combineUsageTotals(
    scopedSavedUsage?.totals,
    scopedSavedUsage?.liveBase,
    scopedUsage,
  );
  const usagePrompt = combined.promptTokens;
  const usageCompletion = combined.completionTokens;
  const usageTotal = combined.totalTokens;
  const usageCost = combined.cost;
  const saved = scopedSavedUsage?.totals;
  const usageCacheRead = scopedUsage?.cacheReadTokens ?? saved?.cacheReadTokens;
  const usageCacheWrite =
    scopedUsage?.cacheWriteTokens ?? saved?.cacheWriteTokens;
  const usageContext = contextUsage?.used ?? 0;
  const usageWindow = contextUsage?.window ?? 0;
  const hasUsage =
    scopedUsage !== null || scopedSavedUsage !== null || contextUsage !== null;
  useEffect(() => {
    if (!onUsageChange) return;
    if (!hasUsage) {
      onUsageChange(runId, null);
      return;
    }
    onUsageChange(runId, {
      contextTokens: usageContext,
      contextWindow: usageWindow,
      promptTokens: usagePrompt,
      completionTokens: usageCompletion,
      totalTokens: usageTotal,
      cost: usageCost,
      cacheReadTokens: usageCacheRead,
      cacheWriteTokens: usageCacheWrite,
      ...(contextEstimated ? { estimated: true } : {}),
    });
  }, [
    contextEstimated,
    runId,
    onUsageChange,
    hasUsage,
    usageContext,
    usageWindow,
    usagePrompt,
    usageCompletion,
    usageTotal,
    usageCost,
    usageCacheRead,
    usageCacheWrite,
  ]);

  const handleInspectElement = useCallback(
    (payload: { selector: string; comment: string }) => {
      chatInputRef.current?.appendText(
        `Element: \`${payload.selector}\`\nComment: ${payload.comment}`,
      );
    },
    [],
  );

  return (
    <div
      className="chat-container"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <ConfigHealthBanner profile={profile} onOpenDiagnose={onOpenDiagnose} />

      {active && searchOpen && (
        <ChatSearchBar
          inputRef={searchInput}
          query={searchQuery}
          onQueryChange={handleSearchQueryChange}
          onClose={handleSearchClose}
          match={match}
          matchIndex={safeMatchIndex}
          totalMatches={totalMatches}
          onPrev={handleSearchPrev}
          onNext={handleSearchNext}
        />
      )}
      <div className="chat-body">
        <div className="chat-transcript-pane">
          <div className="chat-messages" ref={containerRef}>
            <div className="chat-transcript" ref={contentRef}>
              {messages.length === 0 ? (
                <ChatEmptyState
                  onSelectSuggestion={handleSuggestion}
                  agent={agentAvatar}
                />
              ) : (
                <MessageList
                  searchMatchId={matchId}
                  messages={messages}
                  isLoading={isLoading}
                  toolProgress={toolProgress}
                  onApprove={actions.handleApprove}
                  onDeny={actions.handleDeny}
                  onClarifyResolved={handleClarifyResolved}
                  onClarifyRespond={handleClarifyRespond}
                  onApprovalRespond={handleApprovalRespond}
                  onApprovalResolved={handleApprovalResolved}
                  agentAvatar={agentAvatar}
                  profile={profile}
                  connectionId={connectionId}
                  speechEnabled={active && connectionMode === "local"}
                />
              )}
              <div ref={bottomRef} />
            </div>
          </div>
          {!isFollowing && messages.length > 0 && (
            <button className="chat-jump-latest" onClick={jumpToLatest}>
              {t("chat.jumpToLatest")}
            </button>
          )}
        </div>

        {contextFolder && worktreeVisible && (
          <WorktreePanel folderPath={contextFolder} />
        )}

        {webPreviewVisible && (
          <WebPreviewPanel
            initialUrl={webPreviewUrl}
            onClose={() => setWebPreviewVisible(false)}
            onInspectElement={handleInspectElement}
          />
        )}
      </div>

      <div className="chat-input-area">
        <SubagentSection
          controls={dashboardTransport.subagents}
          sessionId={dashboardTransport.subagentScopeKey}
        />
        <QueuedMessages
          messages={queuedMessages}
          onRemove={handleRemoveQueued}
        />
        <QueuedMessages
          messages={agentQueue.map((input) => ({
            id: input.admission_id,
            text: input.text ?? "",
            attachments: [],
          }))}
          onRemove={(index) => {
            const id = agentQueue[index]?.admission_id;
            if (id)
              void cancelAgentInput(id).catch((error: Error) =>
                addAgentMessage(error.message),
              );
          }}
        />
        {agentQueueHeld && agentQueue.length > 0 && (
          <div className="chat-queue-indicator">
            <button
              type="button"
              className="chat-queue-toggle"
              onClick={() =>
                void resumeAgentQueue().catch((error: Error) =>
                  addAgentMessage(error.message),
                )
              }
            >
              {t("chat.queuedResume")}
            </button>
          </div>
        )}
        <ChatInput
          ref={chatInputRef}
          isLoading={isLoading}
          hasSession={!!hermesSessionId}
          sessionId={hermesSessionId}
          remoteMode={remoteMode}
          profile={profile}
          submissionScope={queueOwner}
          contextUsage={contextUsage}
          readiness={readiness}
          slashCommands={slashMenuCommands}
          onSubmit={handleSubmitOrQueue}
          onQuickAsk={actions.handleQuickAsk}
          onAbort={actions.handleAbort}
          toolbarExtras={
            <>
              <ModelPicker
                active={active}
                currentModel={chatCurrentModel}
                currentProvider={chatCurrentProvider}
                currentBaseUrl={chatCurrentBaseUrl}
                modelGroups={modelConfig.modelGroups}
                displayModel={chatDisplayModel}
                onOpen={reloadModelConfig}
                onSelectModel={handleSelectModel}
              />
              <ReasoningEffortPicker
                value={reasoningEffort}
                onChange={setReasoningEffort}
              />
              <div className="chat-fast-wrapper">
                <button
                  type="button"
                  className={`btn-ghost chat-fast-btn ${fastMode ? "chat-fast-active" : ""}`}
                  onClick={toggleFastMode}
                >
                  <Zap size={14} />
                </button>
                <div
                  className={`chat-fast-popover ${fastMode ? "chat-fast-active-popover" : ""}`}
                >
                  <div className="chat-fast-popover-head">
                    <span className="chat-fast-popover-icon" aria-hidden="true">
                      <Zap size={13} />
                    </span>
                    <strong>
                      {fastMode ? t("chat.fastModeOn") : t("chat.fastMode")}
                    </strong>
                  </div>
                  <span>
                    {fastMode
                      ? t("chat.fastModeActive")
                      : t("chat.fastModeInactive")}
                  </span>
                </div>
              </div>
              <ContextFolderChip
                contextFolder={contextFolder}
                show
                worktreeVisible={worktreeVisible}
                onPickFolder={handlePickFolder}
                onClearFolder={handleClearFolder}
                onToggleWorktree={handleToggleWorktree}
                onSelectRecentFolder={handleSelectRecentFolder}
              />
              <button
                type="button"
                className={`btn-ghost chat-tool-btn ${webPreviewVisible ? "chat-tool-btn-active" : ""}`}
                onClick={() => setWebPreviewVisible((v) => !v)}
                title={
                  webPreviewVisible ? "Hide web preview" : "Show web preview"
                }
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 28,
                  height: 28,
                  padding: 0,
                  borderRadius: 6,
                  color: webPreviewVisible
                    ? "var(--accent-text)"
                    : "var(--text-secondary)",
                  background: webPreviewVisible
                    ? "color-mix(in srgb, var(--accent-text) 10%, transparent)"
                    : "transparent",
                }}
              >
                <Globe size={14} />
              </button>
            </>
          }
        />
      </div>
      {dragActive && (
        <div className="chat-drop-overlay" aria-hidden>
          <div className="chat-drop-overlay-inner">
            {t("chat.dropToAttach")}
          </div>
        </div>
      )}
      <RemoteFolderPicker
        initialPath={contextFolder}
        open={folderPickerOpen}
        onCancel={() => setFolderPickerOpen(false)}
        onSelect={(path) => {
          handleSelectRecentFolder(path);
          setFolderPickerOpen(false);
        }}
      />
      {/* Show follow-us modal only after setup is complete */}
      {active && connectionModeLoaded && readiness.ok && <FollowUsModal />}
    </div>
  );
}

export default Chat;
