import type { DownloadProgress } from "../../../../shared/update-progress";
import type { ProfileEditorTarget } from "../../../../shared/profile-editor-target";
import { useUpdateDownloadText } from "../../components/common/useUpdateDownloadText";
import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import Chat from "../Chat/Chat";
import type { ReportRequests, RequestSummary } from "../Review/reviewModel";
import BotGroups from "../BotGroups/BotGroups";
import {
  dbItemsToChatMessages,
  type DbHistoryItem,
} from "../Chat/sessionHistory";
import {
  type ChatRun,
  mintRun,
  patchRun,
  isScratchRun,
  openSessionRunTransition,
  selectProfileRunTransition,
  findRunByLocation,
  cycleRunId,
  runIdAtOrdinal,
  loadingSessionIds as deriveLoadingSessionIds,
  createdSessionIds as deriveCreatedSessionIds,
} from "./chatRuns";
import { ActiveSessionsBar } from "./ActiveSessionsBar";
import { StatusBar } from "./StatusBar";
import { useRemoteOnlyMode } from "./useRemoteOnlyMode";
import type { SessionUsage } from "./sessionUsage";
import Sessions from "../Sessions/Sessions";
import { useProfileEditorTarget } from "../../hooks/useProfileEditorTarget";
import Agents from "../Agents/Agents";
import Discover from "../Discover/Discover";
import ProfileSwitcher from "./ProfileSwitcher";
import SidebarRecentSessions from "./SidebarRecentSessions";
import Skills from "../Skills/Skills";
import Memory from "../Memory/Memory";
import Tools from "../Tools/Tools";
import Gateway from "../Gateway/Gateway";
import Providers from "../Providers/Providers";
import RemoteProviders from "../Providers/RemoteProviders";
import Schedules from "../Schedules/Schedules";
import { ScheduleInbox } from "../Schedules/ScheduleInbox";
import { useScheduleInbox } from "../Schedules/useScheduleInbox";
import Kanban from "../Kanban/Kanban";
import VerifyWarningBanner from "../../components/VerifyWarningBanner";
import { useSettingsModal } from "../../components/settings/SettingsModalContext";
import {
  Compass,
  Settings as SettingsIcon,
  Brain,
  Workflow,
  Signal,
  Building,
  Globe,
  KeyRound,
  Timer,
  Kanban as KanbanIcon,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Users,
} from "../../assets/icons";
import { Inbox, type LucideIcon } from "lucide-react";
import { useI18n } from "../../components/useI18n";
import { useConnectionTargetRevision } from "../../hooks/useConnectionTargetRevision";
import FloatingPet from "../../components/pet/FloatingPet";

const ReviewWorkspace = lazy(() => import("../Review/ReviewWorkspace"));
const reviewPilot =
  import.meta.env.DEV || import.meta.env.VITE_REVIEW_PILOT === "true";

// @lat: [[main-process#Deferred Office loading]]
const Office = lazy(() => import("../Office/Office"));
const World =
  import.meta.env.DEV || import.meta.env.VITE_WORLD_PREVIEW === "true"
    ? lazy(() => import("../World/WorldAccess"))
    : null;

type View =
  | "chat"
  | "botGroups"
  | "discover"
  | "agents"
  | "office"
  | "world"
  | "providers"
  | "skills"
  | "memory"
  | "tools"
  | "schedules"
  | "inbox"
  | "review"
  | "kanban"
  | "gateway";

const PINNED_NAV_ITEMS: { view: View; icon: LucideIcon; labelKey: string }[] = [
  { view: "botGroups", icon: Users, labelKey: "botGroups.title" },
  { view: "discover", icon: Compass, labelKey: "navigation.discover" },
  // "agents" (Profiles) is reached from the sidebar-footer ProfileSwitcher's
  // "Manage profiles" action rather than a top-level nav item.
  { view: "office", icon: Building, labelKey: "navigation.office" },
  { view: "world", icon: Globe, labelKey: "navigation.world" },
  { view: "kanban", icon: KanbanIcon, labelKey: "navigation.kanban" },
  // "skills" lives under the Discover tab (installed + community), so it's no
  // longer a top-level nav item.
  { view: "schedules", icon: Timer, labelKey: "navigation.schedules" },
  { view: "inbox", icon: Inbox, labelKey: "navigation.inbox" },
];

const FOOTER_NAV_ITEMS: { view: View; icon: LucideIcon; labelKey: string }[] = [
  { view: "providers", icon: KeyRound, labelKey: "navigation.providers" },
  { view: "gateway", icon: Signal, labelKey: "navigation.gateway" },
  { view: "tools", icon: Workflow, labelKey: "navigation.tools" },
  { view: "memory", icon: Brain, labelKey: "navigation.memory" },
];

const SIDEBAR_COLLAPSED_KEY = "hermes.sidebar.collapsed";
const SIDEBAR_SCROLLBAR_HIDE_MS = 700;

interface LayoutProps {
  connectionId: string;
  verifyWarning?: boolean;
  onReinstall?: () => void;
  onDismissVerifyWarning?: () => void;
}

function Layout({
  connectionId,
  verifyWarning,
  onReinstall,
  onDismissVerifyWarning,
}: LayoutProps): React.JSX.Element {
  const { t } = useI18n();
  const { openSettings } = useSettingsModal();
  const [view, setView] = useState<View>("chat");
  const [botGroupsEnabled, setBotGroupsEnabled] = useState(false);
  const connectionRevision = useConnectionTargetRevision();
  useEffect(() => {
    let alive = true;
    setBotGroupsEnabled(false);
    void window.hermesAPI
      .botGroups?.(connectionId, "capabilities")
      .then((status) => {
        if (alive) setBotGroupsEnabled(status.enabled);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [connectionId, connectionRevision]);
  // Multiple conversations coexist (background sessions + multi-agent). Each is
  // a ChatRun; all are mounted, only the active one is shown. Profile switches
  // preserve existing conversations and activate a scratch run for the selected
  // agent so `activeProfile` stays aligned with the visible chat transport.
  const [activeProfile, setActiveProfile] = useState("default");
  const { target: profileTarget, isCurrent: isProfileCurrent } =
    useProfileEditorTarget("default", connectionId);
  const scheduleInbox = useScheduleInbox(
    connectionId,
    activeProfile,
    profileTarget,
    isProfileCurrent,
  );
  function blockUnconfirmedToolsAction(event: React.SyntheticEvent): void {
    // A settings event invalidates the old target before React applies inert.
    if (profileTarget && isProfileCurrent(profileTarget)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  const profileChoiceRevision = useRef(0);
  const profileSettings = useRef({
    connectionId,
    target: null as ProfileEditorTarget | null,
  });
  const retainedProfileTarget =
    profileTarget ??
    (profileSettings.current.connectionId === connectionId
      ? profileSettings.current.target
      : null);
  const restoredProfileScope = useRef<string | null>(null);
  const [runs, setRuns] = useState<ChatRun[]>(() => [
    mintRun(connectionId, "default"),
  ]);
  const [requestsByRun, setRequestsByRun] = useState<
    Record<string, RequestSummary[]>
  >({});
  const reportRequests = useCallback<ReportRequests>((runId, requests) => {
    setRequestsByRun((old) => {
      if (!requests.length && !old[runId]) return old;
      const next = { ...old };
      if (requests.length) next[runId] = requests;
      else delete next[runId];
      return next;
    });
  }, []);
  const pendingRequests = useMemo(
    () => Object.values(requestsByRun).flat(),
    [requestsByRun],
  );
  const [reviewFocus, setReviewFocus] = useState<RequestSummary>();
  useEffect(() => {
    if (reviewFocus && !pendingRequests.includes(reviewFocus))
      setReviewFocus(undefined);
  }, [reviewFocus, pendingRequests]);
  const [activeRunId, setActiveRunId] = useState<string>(() => runs[0].runId);
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const activeRunRef = useRef(activeRunId);
  activeRunRef.current = activeRunId;
  // While a resume's history is loading, show its spinner immediately.
  const [resumingSessionId, setResumingSessionId] = useState<string | null>(
    null,
  );
  // Sessions whose resume is in flight — dedupes rapid double-clicks that would
  // otherwise mount two tabs for the same session (the live check straddles an
  // await, so it can't rely on `runs` state alone).
  const resumingRef = useRef<Set<string>>(new Set());
  const sidebarChatScrollRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollbarHideRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [sidebarScrollbar, setSidebarScrollbar] = useState({
    visible: false,
    scrollable: false,
    top: 0,
    height: 0,
  });

  const activeRun = runs.find((r) => r.runId === activeRunId);
  const currentSessionId = activeRun?.sessionId ?? null;

  const loadingSessionIds = useMemo(
    () => deriveLoadingSessionIds(runs),
    [runs],
  );
  const createdSessionIds = useMemo(
    () => deriveCreatedSessionIds(runs, connectionId, activeProfile),
    [runs, connectionId, activeProfile],
  );

  const updateSidebarScrollbar = useCallback((visible: boolean) => {
    const root = sidebarChatScrollRef.current;
    if (!root) {
      setSidebarScrollbar((prev) =>
        prev.scrollable || prev.visible
          ? { visible: false, scrollable: false, top: 0, height: 0 }
          : prev,
      );
      return;
    }

    const scrollable = root.scrollHeight > root.clientHeight + 1;
    if (!scrollable) {
      setSidebarScrollbar((prev) =>
        prev.scrollable || prev.visible
          ? { visible: false, scrollable: false, top: 0, height: 0 }
          : prev,
      );
      return;
    }

    const trackHeight = root.clientHeight;
    const thumbHeight = Math.max(
      32,
      Math.round((root.clientHeight / root.scrollHeight) * trackHeight),
    );
    const maxTop = Math.max(0, trackHeight - thumbHeight);
    const maxScroll = Math.max(1, root.scrollHeight - root.clientHeight);
    const top = Math.round((root.scrollTop / maxScroll) * maxTop);

    setSidebarScrollbar((prev) => {
      const next = { visible, scrollable, top, height: thumbHeight };
      return prev.visible === next.visible &&
        prev.scrollable === next.scrollable &&
        prev.top === next.top &&
        prev.height === next.height
        ? prev
        : next;
    });
  }, []);

  useEffect(() => {
    const root = sidebarChatScrollRef.current;
    if (!root) return;

    const showThenHide = (): void => {
      updateSidebarScrollbar(true);
      if (sidebarScrollbarHideRef.current) {
        clearTimeout(sidebarScrollbarHideRef.current);
      }
      sidebarScrollbarHideRef.current = setTimeout(() => {
        updateSidebarScrollbar(false);
      }, SIDEBAR_SCROLLBAR_HIDE_MS);
    };

    const updateHidden = (): void => updateSidebarScrollbar(false);
    root.addEventListener("scroll", showThenHide, { passive: true });
    window.addEventListener("resize", updateHidden);
    const observer = new ResizeObserver(updateHidden);
    observer.observe(root);

    updateHidden();
    return () => {
      root.removeEventListener("scroll", showThenHide);
      window.removeEventListener("resize", updateHidden);
      observer.disconnect();
      if (sidebarScrollbarHideRef.current) {
        clearTimeout(sidebarScrollbarHideRef.current);
      }
    };
  }, [updateSidebarScrollbar]);

  // Appearance is owned by both the machine and profile, so retained runs
  // cannot borrow a same-named agent's avatar from another connection. Refreshed when the selected
  // profile or the current view changes — e.g. after editing on the Agents page.
  const [profileAppearance, setProfileAppearance] = useState<
    Record<
      string,
      Record<string, { color?: string | null; avatar?: string | null }>
    >
  >({});
  useEffect(() => {
    if (!profileTarget) return;
    const captured = profileTarget;
    let cancelled = false;
    window.hermesAPI
      .listProfiles(profileTarget || undefined)
      .then((list) => {
        if (cancelled || !isProfileCurrent(captured)) return;
        const map: Record<string, { color?: string; avatar?: string | null }> =
          {};
        for (const p of list) map[p.id] = { color: p.color, avatar: p.avatar };
        setProfileAppearance((previous) => ({
          ...previous,
          [captured.connectionId]: map,
        }));
      })
      .catch(() => {
        /* keep last-known appearance */
      });
    return () => {
      cancelled = true;
    };
  }, [activeProfile, view, profileTarget, isProfileCurrent]);
  const getAppearance = useCallback(
    (profile: string, ownerConnectionId = connectionId) =>
      profileAppearance[ownerConnectionId]?.[profile] ?? {},
    [profileAppearance, connectionId],
  );

  // Per-run reporters wired into each <Chat>.
  const handleRunLoading = useCallback((runId: string, loading: boolean) => {
    setRuns((prev) => patchRun(prev, runId, { loading }));
  }, []);
  const handleRunSessionId = useCallback(
    (runId: string, sessionId: string | null) => {
      setRuns((prev) => patchRun(prev, runId, { sessionId }));
    },
    [],
  );
  const handleRunTitle = useCallback((runId: string, title: string) => {
    setRuns((prev) => patchRun(prev, runId, { title }));
  }, []);
  const handleRunUsage = useCallback(
    (runId: string, usage: SessionUsage | null) => {
      setRuns((prev) => patchRun(prev, runId, { usage }));
    },
    [],
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
    } catch {
      return false;
    }
  });
  // Full-list sessions modal (opened from the sidebar "Show more" affordance or
  // the Cmd/Ctrl+K menu action). Reuses the Sessions screen inside a modal —
  // there is no longer a top-level Sessions view.
  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  // Tabs lazy-mount on first visit, then stay mounted (display:none toggle).
  // Keeps IPC refetch / DOM rebuild off the tab-switch hot path.
  const [visitedViews, setVisitedViews] = useState<Set<View>>(
    () => new Set<View>(["chat"]),
  );
  // Remote-only mode — SSH tunnel has full access; only pure HTTP remote mode restricts screens
  const remoteMode = useRemoteOnlyMode(connectionId, view);
  // Set by the Capabilities screen's "Browse" actions to focus a Discover tab
  // (Skills → Community, or MCPs). The nonce re-fires Discover's effect.
  const [discoverFocus, setDiscoverFocus] = useState<{
    kind: "skills" | "mcps";
    nonce: number;
  } | null>(null);

  const paneStyle = (target: View): React.CSSProperties => ({
    display: view === target ? "flex" : "none",
    flex: 1,
    flexDirection: "column",
    overflow: "hidden",
  });

  const goTo = useCallback((v: View) => {
    setVisitedViews((prev) => (prev.has(v) ? prev : new Set(prev).add(v)));
    setView(v);
  }, []);

  useEffect(() => {
    const handleNavigation = (e: Event): void => {
      const targetView = (e as CustomEvent<View>).detail;
      if (targetView) goTo(targetView);
    };
    window.addEventListener("navigation:goto", handleNavigation);
    return () =>
      window.removeEventListener("navigation:goto", handleNavigation);
  }, [goTo]);

  // Cmd/Ctrl+, opens the settings modal from anywhere (the conventional
  // "preferences" shortcut).
  useEffect(() => {
    const handleKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        openSettings(undefined, {
          profile: activeProfile,
          connectionId: activeRun?.connectionId ?? connectionId,
        });
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [openSettings, activeProfile, activeRun?.connectionId, connectionId]);

  const focusDiscover = useCallback(
    (kind: "skills" | "mcps") => {
      setDiscoverFocus((prev) => ({ kind, nonce: (prev?.nonce ?? 0) + 1 }));
      goTo("discover");
    },
    [goTo],
  );

  useEffect(() => {
    const previous = profileSettings.current;
    if (previous.connectionId === connectionId) {
      // Notifications revoke request authority immediately, but display labels
      // and unrelated connections do not change this main-issued settings token.
      if (
        !profileTarget ||
        previous.target?.scopeToken === profileTarget.scopeToken
      )
        return;
      if (previous.target === null) {
        previous.target = profileTarget;
        return;
      }
    }
    profileSettings.current = { connectionId, target: profileTarget };
    restoredProfileScope.current = null;
    profileChoiceRevision.current += 1;
    setActiveProfile("default");
    setProfileAppearance((previous) => {
      if (!previous[connectionId]) return previous;
      const next = { ...previous };
      delete next[connectionId];
      return next;
    });
    // The fallback shell and visible chat must describe the same target even
    // when the subsequent profile restore fails.
    const next = selectProfileRunTransition(
      runsRef.current,
      activeRunRef.current,
      connectionId,
      "default",
    );
    // A no-op snapshot must not replace a queued Chat usage/title update.
    if (next.runs !== runsRef.current) setRuns(next.runs);
    setActiveRunId(next.activeRunId);
  }, [connectionId, profileTarget]);

  // Restore the selected profile for each captured connection. Remote uses a
  // desktop preference; Local/SSH retain their existing active-profile source.
  useEffect(() => {
    if (!profileTarget) return;
    const captured = profileTarget;
    const scope = JSON.stringify([connectionId, captured.scopeToken]);
    if (restoredProfileScope.current === scope) return;
    restoredProfileScope.current = scope;
    const choice = profileChoiceRevision.current;
    let cancelled = false;
    let settled = false;
    window.hermesAPI
      .listProfiles(profileTarget || undefined)
      .then((profiles) => {
        if (
          cancelled ||
          !isProfileCurrent(captured) ||
          profileChoiceRevision.current !== choice
        )
          return;
        settled = true;
        const active = profiles.find((p) => p.isActive);
        if (active) {
          setActiveProfile(active.id);
          const next = selectProfileRunTransition(
            runsRef.current,
            activeRunRef.current,
            connectionId,
            active.id,
          );
          // Keep concurrently reported run state when this restore is a no-op.
          if (next.runs !== runsRef.current) setRuns(next.runs);
          setActiveRunId(next.activeRunId);
        }
      })
      .catch(() => {
        if (
          cancelled ||
          !isProfileCurrent(captured) ||
          profileChoiceRevision.current !== choice
        )
          return;
        settled = true;
        /* fall back to the default profile */
      });
    return () => {
      cancelled = true;
      // An invalidated initial read can retry with fresh authority. A newer
      // user choice owns this scope and must not be undone by its retry.
      if (
        !settled &&
        profileChoiceRevision.current === choice &&
        restoredProfileScope.current === scope
      )
        restoredProfileScope.current = null;
    };
  }, [connectionId, profileTarget, isProfileCurrent]);

  // Auto-update state
  const [updateState, setUpdateState] = useState<
    "available" | "downloading" | "ready" | "error" | null
  >(null);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [updateProgress, setUpdateProgress] = useState<DownloadProgress | null>(
    null,
  );
  const updateDownloadText = useUpdateDownloadText(
    updateProgress,
    updateState === "downloading",
  );
  const [updateError, setUpdateError] = useState<string | null>(null);

  useEffect(() => {
    // Surface a startup upgrade button as soon as GitHub reports a newer
    // release. If auto-upgrade is enabled, electron-updater also downloads in
    // the background and this state advances to downloading/ready.
    const cleanupAvailable = window.hermesAPI.onUpdateAvailable((info) => {
      setUpdateState("available");
      setUpdateVersion(info.version);
      setUpdateError(null);
    });
    const cleanupProgress = window.hermesAPI.onUpdateDownloadProgress(
      (info) => {
        setUpdateState("downloading");
        setUpdateProgress(info);
        setUpdateError(null);
      },
    );
    const cleanupDownloaded = window.hermesAPI.onUpdateDownloaded(() => {
      setUpdateState("ready");
      setUpdateProgress(null);
      setUpdateError(null);
    });
    const cleanupError = window.hermesAPI.onUpdateError((message) => {
      setUpdateState("error");
      setUpdateError(message);
    });
    return () => {
      cleanupAvailable();
      cleanupProgress();
      cleanupDownloaded();
      cleanupError();
    };
  }, []);

  async function handleUpdate(): Promise<void> {
    if (updateState === "ready") {
      // The only user action: restart into the already-downloaded update.
      await window.hermesAPI.installUpdate();
    } else if (updateState === "available" || updateState === "error") {
      // Download the available update (or retry a failed auto-download).
      // Set downloading state immediately to prevent re-entrancy.
      setUpdateState("downloading");
      setUpdateProgress(null);
      setUpdateError(null);
      try {
        const ok = await window.hermesAPI.downloadUpdate();
        if (!ok) setUpdateState("error");
        // On success, we wait for the onUpdateDownloaded callback to set "ready"
      } catch (err) {
        setUpdateError(err instanceof Error ? err.message : String(err));
        setUpdateState("error");
      }
    }
  }

  const updateButtonTitle =
    updateError ??
    (updateState === "available" && updateVersion
      ? t("common.updateAvailable", { version: updateVersion })
      : updateState === "downloading"
        ? updateDownloadText.text
        : updateState === "ready"
          ? t("common.restartToUpdate")
          : updateState === "error"
            ? t("common.updateFailed")
            : undefined);

  const handleNewChat = useCallback(() => {
    // Open a fresh run WITHOUT aborting others — any in-flight session keeps
    // streaming in the background and stays reachable via the active bar. If the
    // current chat is already a blank scratch, reuse it instead of stacking
    // another empty tab.
    const active = runs.find((r) => r.runId === activeRunId);
    if (
      active?.connectionId === connectionId &&
      !active.sessionId &&
      !active.loading &&
      !active.title
    ) {
      goTo("chat");
      return;
    }
    const run = mintRun(connectionId, activeProfile);
    setRuns((prev) => [...prev, run]);
    setActiveRunId(run.runId);
    goTo("chat");
  }, [runs, activeRunId, connectionId, activeProfile, goTo]);

  // Listen for menu IPC events (Cmd+N, Cmd+K from app menu)
  useEffect(() => {
    const cleanupNewChat = window.hermesAPI.onMenuNewChat(() => {
      handleNewChat();
    });
    const cleanupSearch = window.hermesAPI.onMenuSearchSessions(() => {
      setSessionsModalOpen(true);
    });
    return () => {
      cleanupNewChat();
      cleanupSearch();
    };
  }, [handleNewChat]);

  // Esc closes the full-list sessions modal.
  useEffect(() => {
    if (!sessionsModalOpen) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setSessionsModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sessionsModalOpen]);

  const handleSelectProfile = useCallback(
    (name: string) => {
      // Selecting an agent is administrative: switch the active profile (the
      // component already started its gateway via setActiveProfile). Existing
      // chats remain on their original profile, but the visible chat must move
      // to a scratch run for the selected profile so the footer and transport
      // never point at different agents.
      profileChoiceRevision.current += 1;
      setActiveProfile(name);
      const next = selectProfileRunTransition(
        runs,
        activeRunId,
        connectionId,
        name,
      );
      setRuns(next.runs);
      setActiveRunId(next.activeRunId);
    },
    [runs, activeRunId, connectionId],
  );

  // The "Chat" affordance: start (or reuse a blank) conversation with an agent
  // and show it. This is the only path from the profile list that opens a chat.
  const handleChatWithProfile = useCallback(
    (name: string) => {
      profileChoiceRevision.current += 1;
      setActiveProfile(name);
      const active = runs.find((r) => r.runId === activeRunId);
      if (active?.connectionId === connectionId && isScratchRun(active)) {
        setRuns((prev) =>
          prev.map((r) =>
            r.runId === active.runId ? { ...r, profile: name } : r,
          ),
        );
      } else {
        const run = mintRun(connectionId, name);
        setRuns((prev) => [...prev, run]);
        setActiveRunId(run.runId);
      }
      goTo("chat");
    },
    [runs, activeRunId, connectionId, goTo],
  );

  // Jump to an already-open run (e.g. from the active-sessions bar), switching
  // the selected profile so the rest of the app follows the agent.
  const handleActivateRun = useCallback(
    (runId: string) => {
      const run = runs.find((r) => r.runId === runId);
      if (!run) return;
      setActiveRunId(runId);
      profileChoiceRevision.current += 1;
      setActiveProfile(run.profile);
      goTo("chat");
    },
    [runs, goTo],
  );

  // Close a conversation tab: stop it if it's running, drop it from the list,
  // and (if it was active) move to a neighbour. Always keep at least one chat
  // open so the chat view is never empty.
  const handleCloseRun = useCallback(
    (runId: string) => {
      const idx = runs.findIndex((r) => r.runId === runId);
      window.hermesAPI.abortChat(runId, runs[idx]?.connectionId);
      const remaining = runs.filter((r) => r.runId !== runId);
      if (remaining.length === 0) {
        const fresh = mintRun(connectionId, activeProfile);
        setRuns([fresh]);
        setActiveRunId(fresh.runId);
        return;
      }
      setRuns(remaining);
      if (runId === activeRunId) {
        const neighbour = remaining[Math.min(idx, remaining.length - 1)];
        setActiveRunId(neighbour.runId);
        profileChoiceRevision.current += 1;
        setActiveProfile(neighbour.profile);
      }
    },
    [runs, activeRunId, connectionId, activeProfile],
  );

  // Chrome/iTerm-style tab shortcuts for the conversation tabs: Ctrl+Tab /
  // Ctrl+Shift+Tab, Cmd/Ctrl+Shift+[ / ], Cmd/Ctrl+Option+←/→ and
  // Cmd/Ctrl+Shift+←/→ cycle; Cmd/Ctrl+1..8 jump to the Nth tab and 9 to the
  // last; Cmd/Ctrl+W closes the active tab. Matches on e.code so the
  // shortcuts keep working while a CJK IME is active. Cmd+Shift+arrow is
  // skipped inside editable fields where it means "select to line start/end".
  useEffect(() => {
    const isEditable = (t: EventTarget | null): boolean => {
      if (!(t instanceof HTMLElement)) return false;
      return (
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t.isContentEditable
      );
    };
    const handleKey = (e: KeyboardEvent): void => {
      const primary = e.metaKey || e.ctrlKey;
      let target: string | null = null;
      let matched = false;
      if (primary && !e.shiftKey && !e.altKey && e.code === "KeyW") {
        // Close the active conversation tab (iTerm/Chrome). handleCloseRun
        // keeps at least one chat open, so the window itself never closes.
        e.preventDefault();
        handleCloseRun(activeRunId);
        return;
      }
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === "Tab") {
        matched = true;
        target = cycleRunId(runs, activeRunId, e.shiftKey ? -1 : 1);
      } else if (
        primary &&
        e.shiftKey &&
        !e.altKey &&
        (e.code === "BracketRight" || e.code === "BracketLeft")
      ) {
        matched = true;
        target = cycleRunId(
          runs,
          activeRunId,
          e.code === "BracketRight" ? 1 : -1,
        );
      } else if (
        primary &&
        (e.code === "ArrowRight" || e.code === "ArrowLeft") &&
        // Cmd+Option+arrow (Chrome macOS) or Cmd+Shift+arrow — the latter
        // only outside editable fields, where it selects text instead.
        ((e.altKey && !e.shiftKey) ||
          (e.shiftKey && !e.altKey && !isEditable(e.target)))
      ) {
        matched = true;
        target = cycleRunId(
          runs,
          activeRunId,
          e.code === "ArrowRight" ? 1 : -1,
        );
      } else if (primary && !e.shiftKey && !e.altKey) {
        const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
        if (digit) {
          matched = true;
          target = runIdAtOrdinal(runs, Number(digit[1]));
        }
      }
      if (!matched) return;
      e.preventDefault();
      if (target) handleActivateRun(target);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [runs, activeRunId, handleActivateRun, handleCloseRun]);

  const handleResumeSession = useCallback(
    async (sessionId: string, isCurrent = (): boolean => true) => {
      if (!isCurrent()) return false;
      // Already open as a live run? Re-attach to it (keeps live streaming).
      const live = findRunByLocation(runs, {
        connectionId,
        profile: activeProfile,
        sessionId,
      });
      if (live) {
        handleActivateRun(live.runId);
        return true;
      }
      // Guard against a double-click resuming the same session twice: the live
      // check above and the setRuns below straddle an await, so without this a
      // second click would pass the stale guard and mount a duplicate tab.
      if (resumingRef.current.has(sessionId)) return false;
      resumingRef.current.add(sessionId);
      setResumingSessionId(sessionId);
      try {
        const items = (await window.hermesAPI.getSessionMessages(
          sessionId,
          connectionId,
          activeProfile,
        )) as DbHistoryItem[];
        if (!isCurrent()) return false;
        const run = mintRun(
          connectionId,
          activeProfile,
          dbItemsToChatMessages(items),
        );
        run.sessionId = sessionId;
        setRuns(
          (prev) => openSessionRunTransition(prev, activeRunId, run).runs,
        );
        setActiveRunId(run.runId);
        goTo("chat");
        return true;
      } finally {
        resumingRef.current.delete(sessionId);
        setResumingSessionId(null);
      }
    },
    [runs, activeRunId, handleActivateRun, connectionId, activeProfile, goTo],
  );

  const openInboxSession = useCallback(
    (sessionId: string): Promise<boolean> => {
      const choice = profileChoiceRevision.current;
      return handleResumeSession(
        sessionId,
        () =>
          !!profileTarget &&
          isProfileCurrent(profileTarget) &&
          profileChoiceRevision.current === choice,
      );
    },
    [handleResumeSession, isProfileCurrent, profileTarget],
  );

  const openReview = (request?: RequestSummary): void => {
    setReviewFocus(request);
    goTo("review");
  };
  const openReviewChat = (request: RequestSummary): boolean => {
    if (
      !requestsByRun[request.runId]?.includes(request) ||
      !runsRef.current.some(
        (run) =>
          run.runId === request.runId &&
          run.profile === request.profile &&
          run.connectionId === request.connectionId &&
          run.sessionId === request.sessionId,
      )
    )
      return false;
    setReviewFocus(request);
    handleActivateRun(request.runId);
    return true;
  };
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((collapsed) => {
      const next = !collapsed;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        /* ignore persistence failures */
      }
      return next;
    });
  }, []);

  const sidebarToggleLabel = sidebarCollapsed
    ? t("navigation.expandSidebar")
    : t("navigation.collapseSidebar");

  return (
    <div className="layout-shell">
      <div className={`layout ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
        <aside className="sidebar">
          <div className="sidebar-brand">
            <button
              className="sidebar-collapse-toggle"
              type="button"
              onClick={toggleSidebar}
              title={sidebarToggleLabel}
              aria-label={sidebarToggleLabel}
              aria-expanded={!sidebarCollapsed}
            >
              {sidebarCollapsed ? (
                // Collapsed: show the circular brand mark by default and swap to
                // the expand icon on hover/focus. Both sit in a fixed-size box so
                // the swap never changes the button's footprint.
                <span className="sidebar-collapse-swap">
                  <span className="sidebar-collapse-mark" aria-hidden="true" />
                  <PanelLeftOpen
                    size={16}
                    className="sidebar-collapse-expand-icon"
                  />
                </span>
              ) : (
                <PanelLeftClose size={16} />
              )}
            </button>
          </div>

          <nav className="sidebar-nav sidebar-nav-pinned">
            <button
              className={`sidebar-nav-item sidebar-new-chat ${
                view === "chat" && currentSessionId === null ? "active" : ""
              }`}
              onClick={handleNewChat}
              title={t("navigation.newChat")}
              aria-label={t("navigation.newChat")}
            >
              <Plus size={16} />
              <span className="sidebar-nav-label">
                {t("navigation.newChat")}
              </span>
            </button>
            {PINNED_NAV_ITEMS.filter(
              ({ view }) =>
                (view !== "botGroups" || botGroupsEnabled) &&
                (view !== "inbox" || scheduleInbox.available) &&
                (view !== "world" || World !== null),
            ).map(({ view: v, icon: Icon, labelKey }) => {
              const unread = v === "inbox" ? scheduleInbox.unread_count : 0;
              const label = t(labelKey);
              const accessibleLabel = unread
                ? `${label}, ${t("schedules.inbox.unreadCount", { count: unread })}`
                : label;
              return (
                <button
                  key={v}
                  className={`sidebar-nav-item ${view === v || (view === "review" && v === (scheduleInbox.available ? "inbox" : "schedules")) ? "active" : ""}`}
                  onClick={() => goTo(v)}
                  title={accessibleLabel}
                  aria-label={accessibleLabel}
                >
                  <Icon size={16} />
                  <span className="sidebar-nav-label">{label}</span>
                  {unread > 0 && (
                    <span
                      className="sidebar-nav-label schedule-inbox-unread-count"
                      aria-hidden="true"
                    >
                      {unread}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="sidebar-chat-section" hidden={view === "botGroups"}>
            <div className="sidebar-nav-sessions">
              <div className="sidebar-chat-scroll" ref={sidebarChatScrollRef}>
                <SidebarRecentSessions
                  open={!sidebarCollapsed}
                  connectionId={connectionId}
                  activeProfile={activeProfile}
                  currentSessionId={currentSessionId}
                  loadingSessionIds={loadingSessionIds}
                  createdSessionIds={createdSessionIds}
                  resumingSessionId={resumingSessionId}
                  onSelect={handleResumeSession}
                  onSessionDeleted={(id) => {
                    // If the open chat was the one deleted, drop to a fresh chat
                    // so the user isn't left viewing a now-gone conversation.
                    if (id === currentSessionId) handleNewChat();
                  }}
                  scrollRootRef={sidebarChatScrollRef}
                />
              </div>
              {sidebarScrollbar.scrollable && (
                <div
                  className={`sidebar-chat-scrollbar ${
                    sidebarScrollbar.visible ? "visible" : ""
                  }`}
                  aria-hidden="true"
                >
                  <div
                    className="sidebar-chat-scrollbar-thumb"
                    style={{
                      height: sidebarScrollbar.height,
                      transform: `translateY(${sidebarScrollbar.top}px)`,
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="sidebar-footer">
            {/* Show an upgrade affordance at startup when GitHub has a newer
              release; it becomes a restart action once downloaded. */}
            {updateState && (
              <button
                className={`sidebar-update-btn ${
                  updateState === "error" ? "error" : ""
                }`}
                onClick={handleUpdate}
                disabled={updateState === "downloading"}
                title={updateButtonTitle}
                aria-label={updateButtonTitle}
              >
                <Download size={13} />
                {updateState === "available" && (
                  <span>
                    {updateVersion
                      ? t("common.updateAvailable", { version: updateVersion })
                      : t("common.updateAvailable", { version: "" })}
                  </span>
                )}
                {updateState === "downloading" && (
                  <span className="sidebar-update-download">
                    <span>{updateDownloadText.title}</span>
                    {updateDownloadText.detail && (
                      <small dir="ltr">{updateDownloadText.detail}</small>
                    )}
                  </span>
                )}
                {updateState === "ready" && (
                  <span>{t("common.restartToUpdate")}</span>
                )}
                {updateState === "error" && (
                  <span>{t("common.updateFailed")}</span>
                )}
              </button>
            )}
            <div
              className="sidebar-footer-actions"
              aria-label={t("common.workspaceTools")}
            >
              {FOOTER_NAV_ITEMS.map(({ view: v, icon: Icon, labelKey }) => (
                <button
                  key={v}
                  className={`sidebar-footer-action ${view === v ? "active" : ""}`}
                  onClick={() => goTo(v)}
                  aria-label={t(labelKey)}
                  data-tooltip={t(labelKey)}
                >
                  <Icon size={16} />
                </button>
              ))}
              <button
                className="sidebar-footer-action"
                onClick={() =>
                  openSettings(undefined, {
                    profile: activeProfile,
                    connectionId: activeRun?.connectionId ?? connectionId,
                  })
                }
                aria-label={t("navigation.settings")}
                data-tooltip={t("navigation.settings")}
              >
                <SettingsIcon size={16} />
              </button>
            </div>
            <ProfileSwitcher
              connectionId={connectionId}
              activeProfile={activeProfile}
              onSwitch={handleSelectProfile}
              onManage={() => goTo("agents")}
              compact={sidebarCollapsed}
            />
          </div>
        </aside>

        <main className="content">
          {/* Doubles as the window drag strip — keep it first so it owns the top
            band; the warning banner (if any) sits just below it. */}
          <ActiveSessionsBar
            runs={runs}
            activeRunId={activeRunId}
            onSelect={handleActivateRun}
            onClose={handleCloseRun}
            onNew={handleNewChat}
            getAppearance={getAppearance}
          />
          {verifyWarning && onReinstall && onDismissVerifyWarning && (
            <VerifyWarningBanner
              onReinstall={onReinstall}
              onDismiss={onDismissVerifyWarning}
            />
          )}
          <div style={paneStyle("chat")}>
            {runs.map((run) => (
              <div
                key={run.runId}
                style={{
                  display:
                    view === "chat" && run.runId === activeRunId
                      ? "flex"
                      : "none",
                  flex: 1,
                  flexDirection: "column",
                  overflow: "hidden",
                }}
              >
                <Chat
                  runId={run.runId}
                  connectionId={run.connectionId}
                  initialMessages={run.seed}
                  initialSessionId={run.sessionId}
                  active={view === "chat" && run.runId === activeRunId}
                  profile={run.profile}
                  onNewChat={handleNewChat}
                  onOpenDiagnose={(section?: string) =>
                    openSettings(section, {
                      profile: run.profile,
                      connectionId: run.connectionId,
                    })
                  }
                  onReviewRequests={reportRequests}
                  reviewMessageId={
                    reviewFocus?.runId === run.runId &&
                    pendingRequests.includes(reviewFocus)
                      ? reviewFocus.messageId
                      : undefined
                  }
                  onLoadingChange={handleRunLoading}
                  onSessionIdChange={handleRunSessionId}
                  onTitleChange={handleRunTitle}
                  onUsageChange={handleRunUsage}
                  agentAppearance={getAppearance(run.profile, run.connectionId)}
                />
              </div>
            ))}
          </div>

          {sessionsModalOpen && (
            <div
              className="models-modal-overlay"
              onClick={() => setSessionsModalOpen(false)}
            >
              <div
                className="sessions-modal"
                onClick={(e) => e.stopPropagation()}
              >
                <Sessions
                  connectionId={connectionId}
                  profile={activeProfile}
                  onResumeSession={(id) => {
                    setSessionsModalOpen(false);
                    void handleResumeSession(id);
                  }}
                  onNewChat={() => {
                    setSessionsModalOpen(false);
                    handleNewChat();
                  }}
                  currentSessionId={currentSessionId}
                  visible={sessionsModalOpen}
                />
              </div>
            </div>
          )}

          {visitedViews.has("botGroups") && (
            <div style={paneStyle("botGroups")}>
              <BotGroups
                key={connectionId}
                connectionId={connectionId}
                visible={view === "botGroups"}
              />
            </div>
          )}

          {visitedViews.has("discover") && (
            <div style={paneStyle("discover")}>
              <Discover
                key={connectionId}
                browseOnly={remoteMode}
                profile={activeProfile}
                visible={view === "discover"}
                focusKind={discoverFocus ?? undefined}
              />
            </div>
          )}

          {visitedViews.has("agents") && (
            <div style={paneStyle("agents")}>
              <Agents
                connectionId={connectionId}
                key={connectionId}
                activeProfile={activeProfile}
                onSelectProfile={handleSelectProfile}
                onChatWith={handleChatWithProfile}
              />
            </div>
          )}

          {visitedViews.has("office") && (
            <div style={paneStyle("office")}>
              <Suspense fallback={null}>
                <Office
                  profile={activeProfile}
                  visible={view === "office"}
                  waitingProfiles={pendingRequests
                    .filter((request) => request.connectionId === connectionId)
                    .map((request) => request.profile)}
                  onReview={(id) => {
                    const request = pendingRequests.find(
                      (item) =>
                        item.connectionId === connectionId &&
                        item.profile === id,
                    );
                    if (request) openReview(request);
                  }}
                />
              </Suspense>
            </div>
          )}

          {World && visitedViews.has("world") && (
            <div style={paneStyle("world")}>
              <Suspense fallback={null}>
                <World visible={view === "world"} />
              </Suspense>
            </div>
          )}

          {visitedViews.has("providers") && (
            <div style={paneStyle("providers")}>
              {remoteMode ? (
                <RemoteProviders
                  connectionId={connectionId}
                  profile={activeProfile}
                />
              ) : (
                <Providers
                  key={JSON.stringify([connectionId, activeProfile])}
                  profile={activeProfile}
                  visible={view === "providers"}
                />
              )}
            </div>
          )}

          {visitedViews.has("skills") && (
            <div style={paneStyle("skills")}>
              {/* Keyed by connection and profile so a target
                  switch remounts it: its cached list and selection belong to
                  the previous target, and Uninstall would hit the new one. */}
              <Skills
                key={JSON.stringify([connectionId, activeProfile])}
                profile={activeProfile}
              />
            </div>
          )}

          {visitedViews.has("memory") && (
            <div style={paneStyle("memory")}>
              <Memory
                key={connectionId}
                profile={activeProfile}
                readOnly={remoteMode}
              />
            </div>
          )}

          {visitedViews.has("tools") && (
            <div
              style={paneStyle("tools")}
              inert={!profileTarget}
              onClickCapture={blockUnconfirmedToolsAction}
              onChangeCapture={blockUnconfirmedToolsAction}
            >
              <Tools
                key={JSON.stringify([
                  connectionId,
                  activeProfile,
                  retainedProfileTarget?.scopeToken,
                ])}
                connectionId={connectionId}
                profile={activeProfile}
                showPlatformToolsets={
                  retainedProfileTarget !== null &&
                  retainedProfileTarget.mode !== "remote"
                }
                visible={view === "tools" && retainedProfileTarget !== null}
                onBrowseSkills={() => focusDiscover("skills")}
                onBrowseMcps={() => focusDiscover("mcps")}
              />
            </div>
          )}

          {visitedViews.has("schedules") && (
            <div style={paneStyle("schedules")}>
              <Schedules
                key={JSON.stringify([
                  connectionId,
                  activeProfile,
                  profileTarget?.scopeToken ??
                    profileSettings.current.target?.scopeToken,
                ])}
                connectionId={connectionId}
                profile={activeProfile}
                onReview={() => openReview()}
                inboxAvailable={scheduleInbox.available}
              />
            </div>
          )}

          {view === "review" && (
            <div style={paneStyle("review")}>
              <Suspense fallback={null}>
                <ReviewWorkspace
                  key={JSON.stringify([
                    connectionId,
                    activeProfile,
                    connectionRevision,
                  ])}
                  connectionId={connectionId}
                  profile={
                    reviewFocus?.connectionId === connectionId
                      ? reviewFocus.profile
                      : activeProfile
                  }
                  requests={pendingRequests}
                  initialRequest={reviewFocus}
                  chatOwners={runs.filter((r) => r.sessionId || r.loading)}
                  multiple={reviewPilot}
                  inboxAvailable={scheduleInbox.available}
                  openChat={openReviewChat}
                  back={() =>
                    goTo(scheduleInbox.available ? "inbox" : "schedules")
                  }
                />
              </Suspense>
            </div>
          )}

          {visitedViews.has("inbox") && (
            <div style={paneStyle("inbox")}>
              <ScheduleInbox
                key={JSON.stringify([
                  connectionId,
                  activeProfile,
                  profileTarget?.scopeToken,
                ])}
                onReview={() => openReview()}
                inbox={scheduleInbox}
                openSession={openInboxSession}
              />
            </div>
          )}

          {visitedViews.has("kanban") && (
            <div style={paneStyle("kanban")}>
              <Kanban
                key={connectionId}
                profile={activeProfile}
                visible={view === "kanban"}
                remoteMode={remoteMode}
              />
            </div>
          )}

          {visitedViews.has("gateway") && (
            <div style={paneStyle("gateway")}>
              <Gateway
                key={`${connectionId}::${activeProfile}`}
                profile={activeProfile}
                connectionId={connectionId}
                remoteMode={remoteMode}
                delegationSettingsAvailable={scheduleInbox.available}
              />
            </div>
          )}
          {activeRun && (
            <FloatingPet
              key={`${activeRun.connectionId}:${activeRun.profile}`}
              connectionId={activeRun.connectionId}
              profile={activeRun.profile}
              runId={activeRun.runId}
              busy={activeRun.loading}
              onOpenSettings={() =>
                openSettings("pets", {
                  profile: activeRun.profile,
                  connectionId: activeRun.connectionId,
                })
              }
            />
          )}
        </main>
      </div>
      <StatusBar
        connectionId={
          view === "chat"
            ? (activeRun?.connectionId ?? connectionId)
            : connectionId
        }
        activeProfile={
          view === "chat"
            ? (activeRun?.profile ?? activeProfile)
            : activeProfile
        }
        sessionUsage={view === "chat" ? (activeRun?.usage ?? null) : null}
      />
    </div>
  );
}

export default Layout;
