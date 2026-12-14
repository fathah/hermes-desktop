import { getReviewTarget } from "../review-target";
import type { ProfileEditorTarget } from "../../shared/profile-editor-target";
import {
  captureProfileEditorTarget,
  resolveProfileEditorTarget,
} from "../profile-editor-target";
import {
  providerTargetRevision,
  beginProviderAuthChange,
  finishProviderAuthChange,
} from "../provider-request-target";
import type { ProviderRequestTarget } from "../../shared/provider-target";
import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  Menu,
  Notification,
  nativeTheme,
  dialog,
  clipboard,
  type IpcMainInvokeEvent,
} from "electron";
import { extname } from "path";
import { randomUUID } from "crypto";
import { botGroupsRequest } from "../bot-groups";
import { readdir, readFile, stat } from "fs/promises";
import {
  getActiveProfileNameSync,
  isValidProfileName,
  PROFILE_NAME_ERROR,
} from "../utils";
import {
  getRemoteSelectedProfile,
  setRemoteSelectedProfile,
} from "../remote-profile-selection";
import type { Attachment } from "../../shared/attachments";
import type { SessionModelOverride } from "../../shared/model-override";
import type { SessionLocation } from "../../shared/session-location";
import type { AppLocale } from "../../shared/i18n/types";
import { normalizeModelEndpointUrl } from "../../shared/model-endpoint";
import type {
  DesktopSessionContinuationItem,
  DesktopSessionLocalError,
} from "../../shared/session-continuation";
import { stageAttachment, clearStagedAttachments } from "../attachment-staging";
import { persistPromptImageAttachments } from "../session-attachment-store";
import {
  discoverProviderModels,
  getModelContextWindow,
} from "../model-discovery";
import { resolveActiveModelContextWindow } from "../model-context";
import {
  persistSessionContinuation,
  persistSessionLocalError,
} from "../session-continuation-store";
import {
  getSessionContextFolder,
  setSessionContextFolder,
  getRecentSessionContextFolders,
} from "../session-context-folder-store";
import {
  getSessionModelOverride,
  setSessionModelOverride,
} from "../session-model-override-store";
import { recordSessionLocation } from "../session-location-store";
import {
  materializeDataUrlToTemp,
  readMediaAsDataUrl,
  saveMedia,
  mediaFileExists,
} from "../media";
import { openTerminalInDirectory } from "../terminal-launcher";
import {
  getGpuStatus,
  reenableGpuAndRelaunch,
  setGpuPreference,
  relaunchApp,
} from "../gpu-fallback";
import type { GpuPreferenceMode } from "../../shared/gpu";
import { buildAgentCapabilitySnapshot } from "../../shared/agent-capabilities";
import { getConnectionStatuses } from "../connection-status";
import type { RemoteGatewayConnectResult } from "../../shared/gateway";
import {
  checkInstallStatus,
  verifyInstall,
  runInstall,
  inspectInstallTarget,
  validateHermesHome,
  setHermesHomeOverride,
  getHermesVersion,
  clearVersionCache,
  runHermesDoctor,
  runHermesUpdate,
  checkOpenClawExists,
  runClawMigrate,
  runHermesBackup,
  runHermesImport,
  runHermesDump,
  discoverMemoryProviders,
  readLogs,
  type InstallProgress,
} from "../installer";
import {
  ensureLocalDashboardCompatibility,
  ensureSshDashboardCompatibility,
} from "../hermes-agent-compat";
import {
  addMcpServer,
  updateMcpServer,
  installMcpCatalogEntry,
  listMcpCatalog,
  listMcpServers,
  removeMcpServer,
  setMcpServerEnabled,
  testMcpServer,
  type McpServerInput,
} from "../mcp-servers";
import {
  runHermesAuthLogin,
  cancelHermesAuthLogin,
  detectDeviceCode,
  OAUTH_LOGIN_PROVIDERS,
} from "../hermes-auth";
import { startDeviceLogin, cancelDeviceLogin } from "../hermes-account";
import {
  WorldSessionRequiredError,
  updateWorldConnection,
  worldAccess,
  worldConnections,
  worldOwnAgents,
  worldPetLibrary,
  worldPins,
  worldProfileSettings,
  worldSetPet,
  worldShare,
} from "../world";
import type { WorldSettingsUpdate } from "../../shared/world";
import {
  ensureHermesOneApiKey,
  fetchHermesOneCredits,
} from "../hermesone-provision";
import {
  syncAgents,
  deleteProfileWithSync,
  getAgentSyncStatus,
  getLinkedAgentId,
} from "../agent-sync";
import {
  getAccount,
  clearAllAccounts,
  findAccountProfile,
} from "../account-store";
import {
  isRemoteMode,
  isRemoteOnlyMode,
  sendMessage,
  transcribeAudio,
  startGateway,
  startGatewayDetailed,
  stopGateway,
  assertLocalGatewayKeyMutationAllowed,
  isGatewayRunning,
  testRemoteConnection,
  restartGateway,
  notifyProfileSwitched,
  setSshRemoteApiKey,
  bindPendingApproval,
  resolvePendingClarify,
  resolvePendingApproval,
  clearAgentCapabilityEvidence,
  getAgentCapabilityEvidence,
  recordAgentCommandInventory,
  recordAgentRuntimeInfo,
} from "../hermes";
import {
  runSpeechRequest,
  cancelSpeechRequest,
  getSpeechConfig,
  setSpeechConfig,
} from "../speech";
import type {
  SpeechRequest,
  SpeechConfigSetting,
} from "../../shared/minimax-speech";
import {
  freshDashboardWebSocketUrl,
  sshDashboardConnectionFromConfig,
  stopSshDashboard,
  disconnectSshTarget,
  resumeSshDashboard,
  getDashboardStatus,
  publicDashboardStatus,
  startDashboard,
  stopDashboard,
} from "../dashboard";
import { delegationAutoResume } from "../delegation-auto-resume";
import {
  clearRemoteOAuthSession,
  connectionConfigAfterRemoteOAuthLogin,
  openRemoteOAuthLogin,
  probeRemoteAuthMode,
  RemoteOAuthError,
  remoteOAuthSessionState,
} from "../remote-oauth";
import {
  startSshTunnel,
  ensureSshTunnel,
  getSshTunnelGeneration,
  stopSshTunnel,
  testSshConnection,
  isSshTunnelActive,
} from "../ssh-tunnel";
import { captureSelectedSsh } from "../ssh-identity";
import {
  getClaw3dStatus,
  setupClaw3d,
  startDevServer,
  stopDevServer,
  startAdapter,
  stopAdapter,
  startAll as startClaw3dAll,
  stopAll as stopClaw3d,
  getClaw3dLogs,
  setClaw3dPort,
  getClaw3dPort,
  setClaw3dWsUrl,
  getClaw3dWsUrl,
  waitForClaw3dReady,
  type Claw3dSetupProgress,
} from "../claw3d";
import { startOfficeStack } from "../office-start";
import {
  readEnv,
  setEnvValue,
  getConfigValue,
  setConfigValue,
  getHermesHome,
  getModelConfig,
  setModelConfig,
  getCredentialPool,
  hasOAuthCredentials,
  setCredentialPool,
  addCredentialPoolEntry,
  createConnection,
  getConnectionConfig,
  getActiveConnection,
  getPublicConnectionConfig,
  getPublicConnectionRegistry,
  normalizeRemoteChatTransport,
  removeConnection,
  renameConnection,
  resolveConnectionApiKeyUpdate,
  selectConnection,
  setConnectionConfig,
  getPlatformEnabled,
  setPlatformEnabled,
  getApiServerKeyStatus,
  invalidateSecretsCache,
  type ConnectionConfig,
} from "../config";
import {
  getAuxiliaryConfig,
  setAuxiliaryTask,
  resetAuxiliaryToAuto,
} from "../auxiliary-config";
import {
  applySessionLocalOverlays,
  listSessions,
  getSessionMessages,
  searchSessions,
  deleteSession,
  deleteSessions,
} from "../sessions";
import {
  syncSessionCache,
  listCachedSessions,
  updateSessionTitle,
} from "../session-cache";
import {
  remoteDeleteSession,
  remoteDeleteSessions,
  remoteGetSessionMessages,
  remoteListCachedSessions,
  remoteListSessions,
  remoteReadMediaAsDataUrl,
  remoteSearchSessions,
  remoteUpdateSessionTitle,
  type RemoteSessionConfig,
} from "../remote-sessions";
import { remoteGetSessionUsage } from "../remote-session-usage";
import {
  remoteGetHermesHome,
  remoteGetHermesVersion,
} from "../remote-metadata";
import { remoteCreateProfile, remoteListProfiles } from "../remote-profiles";
import {
  remoteGetSkillContent,
  remoteInstallSkill,
  remoteListInstalledSkills,
  remoteUninstallSkill,
} from "../remote-skills";
import {
  REMOTE_MEMORY_READ_ONLY_ERROR,
  remoteActiveMemoryProvider,
  remoteDiscoverMemoryProviders,
  remoteReadMemory,
  remoteReadSoul,
  remoteWriteSoul,
} from "../remote-memory";
import {
  remoteAddModel,
  remoteGetModelConfig,
  remoteListModels,
  remoteRemoveModel,
  remoteSetModelConfig,
  remoteUpdateModel,
} from "../remote-models";
import {
  discoverModelsRemote,
  remoteAddCredentialPoolEntry,
  remoteGetCredentialPool,
  remoteGetEnv,
  remoteSetCredentialPool,
  remoteSetEnv,
} from "../remote-providers";
import {
  emptyOAuthProviderStatuses,
  remoteGetOAuthProviderStatuses,
} from "../remote-provider-statuses";
import {
  remoteGatewayAction,
  remoteGatewayStatus,
  remoteRestartGateway,
  remoteGatewayCommandPending,
  remoteGatewayCommandStatus,
  remoteStartGateway,
  remoteStopGateway,
} from "../remote-gateway";
import {
  listModels,
  addModel,
  removeModel,
  updateModel,
  listModelDefinitions,
  getModelDefinition,
  setModelDefinition,
  removeModelDefinition,
  type SavedModel,
} from "../models";
import { validateChatReadiness } from "../validation";
import {
  runConfigHealthCheck,
  autoFixIssue,
  readConfigFixLog,
  type IssueCode,
} from "../config-health";
import { listProfiles, createProfile, setActiveProfile } from "../profiles";
import {
  setProfileColor,
  setProfileAvatar,
  removeProfileAvatar,
  setProfileName,
} from "../profile-meta";
import {
  createWallet,
  deleteWallet,
  importWallet,
  listWallets,
  renameWallet,
} from "../wallet-store";
import {
  listCustomProviders,
  removeCustomProvider,
  upsertCustomProvider,
} from "../providers-store";
import { syncWalletsForProfile } from "../wallet-sync";
import { getWalletPortfolio, provisionAgentWallet } from "../wallet-actions";
import { getTokenBalances } from "../wallet-balances";
import type { ImportWalletInput } from "../../shared/wallets";
import {
  readMemory,
  addMemoryEntry,
  updateMemoryEntry,
  removeMemoryEntry,
  writeUserProfile,
} from "../memory";
import { readSoul, writeSoul, resetSoul } from "../soul";
import {
  getPlatformToolsets,
  getToolsets,
  setMessagingPlatformToolsetEnabled,
  setToolsetEnabled,
} from "../tools";
import {
  fetchRegistry,
  fetchModelRegistry,
  fetchRegistryDetail,
  listInstalledRegistry,
  installRegistryItem,
  type RegistryKind,
  type RegistryItem,
} from "../registry";
import {
  remoteInstallRegistryItem,
  remoteListInstalledRegistry,
} from "../remote-discover";
import {
  listInstalledSkills,
  listBundledSkills,
  getSkillContent,
  installSkill,
  uninstallSkill,
} from "../skills";
import {
  listCronJobs,
  listCronRuns,
  getCronRunOutput,
  createCronJob,
  removeCronJob,
  pauseCronJob,
  resumeCronJob,
  triggerCronJob,
} from "../cronjobs";
import type { ReviewTarget } from "../../shared/review-target";
import {
  getReviewOutput,
  getReviewTask,
  listReviewBoards,
  listReviewRuns,
  listReviewTasks,
} from "../review";
import {
  applyMessagingPlatformUpdate,
  buildDesktopMessagingPlatforms,
  fetchRemoteMessagingPlatforms,
  readLocalGatewayPlatformStates,
  testDesktopMessagingPlatform,
  testRemoteMessagingPlatform,
  updateRemoteMessagingPlatform,
} from "../messaging-platforms";
import {
  listBoards as kanbanListBoards,
  currentBoard as kanbanCurrentBoard,
  switchBoard as kanbanSwitchBoard,
  createBoard as kanbanCreateBoard,
  removeBoard as kanbanRemoveBoard,
  listTasks as kanbanListTasks,
  getTask as kanbanGetTask,
  createTask as kanbanCreateTask,
  assignTask as kanbanAssignTask,
  completeTask as kanbanCompleteTask,
  blockTask as kanbanBlockTask,
  unblockTask as kanbanUnblockTask,
  archiveTask as kanbanArchiveTask,
  promoteTask as kanbanPromoteTask,
  scheduleTask as kanbanScheduleTask,
  specifyTask as kanbanSpecifyTask,
  reclaimTask as kanbanReclaimTask,
  commentTask as kanbanCommentTask,
  dispatchOnce as kanbanDispatchOnce,
  listClaw3dHqTasks as kanbanListClaw3dHqTasks,
  type CreateTaskInput,
} from "../kanban";
import { getAppLocale, setAppLocale } from "../locale";
import {
  sshListInstalledSkills,
  sshGetSkillContent,
  sshInstallSkill,
  sshUninstallSkill,
  sshListBundledSkills,
  sshReadMemory,
  sshAddMemoryEntry,
  sshUpdateMemoryEntry,
  sshRemoveMemoryEntry,
  sshWriteUserProfile,
  sshReadSoul,
  sshWriteSoul,
  sshResetSoul,
  sshGetToolsets,
  sshGetPlatformToolsets,
  sshSetToolsetEnabled,
  sshSetMessagingPlatformToolsetEnabled,
  sshReadEnv,
  sshGetOAuthProviderStatuses,
  sshSetEnvValue,
  sshGetConfigValue,
  sshSetConfigValue,
  sshGetHermesHome,
  sshGetModelConfig,
  sshSetModelConfig,
  sshListSessions,
  sshDeleteSession,
  sshDeleteSessions,
  sshGetSessionMessages,
  sshSearchSessions,
  sshListProfiles,
  sshCreateProfile,
  sshDeleteProfile,
  sshGatewayStatus,
  sshStartGateway,
  sshStopGateway,
  sshEnsureApiServerKey,
  sshWaitGatewayApiReady,
  resetSshDashboardAvailability,
  sshReadRemoteApiKey,
  sshResolveApiServerPort,
  sshReadDirectory,
  sshGetHermesVersion,
  sshReadLogs,
  sshGetPlatformEnabled,
  sshSetPlatformEnabled,
  sshListCachedSessions,
  sshRunDoctor,
  sshListModels,
  sshAddModel,
  sshRemoveModel,
  sshUpdateModel,
  sshRunUpdate,
  sshRunDump,
  sshDiscoverMemoryProviders,
} from "../ssh-remote";
import {
  sshInspectHermesTarget,
  sshProvisionDockerTarget,
} from "../ssh-docker";
import {
  cancelWebPreviewInspection,
  inspectWebPreview,
} from "../web-preview-inspector";

export interface IpcContext {
  activeRuns: Map<string, () => void>;
  getMainWindow: () => BrowserWindow | null;
  notifyConnectionConfigChanged: () => void;
  notifyModelLibraryChanged: () => void;
  notifyCustomProvidersChanged: () => void;
  notifyLocaleChanged: () => void;
  openExternalUrl: (rawUrl: unknown) => void;
}

const APP_NAME = process.env.HERMES_DESKTOP_APP_NAME?.trim() || "Hermes One";

type RemoteSessionBridgeConfig = RemoteSessionConfig;

async function getSshDashboardSessionConfig(
  conn: ConnectionConfig,
  profile?: string,
): Promise<RemoteSessionBridgeConfig> {
  if (conn.mode !== "ssh" || !conn.ssh)
    throw new Error("SSH connection is not configured.");
  const id = getActiveConnection().connectionId;
  const dash = await sshDashboardConnectionFromConfig(conn, profile, id);
  if (!dash)
    throw new Error(
      "Hermes dashboard is unavailable on this SSH remote (needs Node + the dashboard web dist).",
    );
  if (getActiveConnection().connectionId === id)
    setSshRemoteApiKey(dash.token, conn, id);
  return { remoteUrl: dash.baseUrl, apiKey: dash.token, profile };
}

// Most session/metadata IPC calls don't carry a profile, but the unified SSH
// machine dashboard serves EVERY profile — an unscoped request silently
// returns the DEFAULT profile's data (wrong session list / transcript for a
// named-profile user). Fall back to the locally persisted active profile so
// `dashboardApiUrl` appends `?profile=` ("default" needs no param and is
// skipped there; explicit params like `profile=all` are never overridden).
function activeSshProfile(profile?: string): string {
  return profile?.trim() || getActiveProfileNameSync();
}

function providerConnection(target?: ProviderRequestTarget): ConnectionConfig {
  const conn = getConnectionConfig(target?.connectionId);
  if (
    target &&
    (conn.mode !== target.mode ||
      (target.mode === "remote" && conn.remoteUrl !== target.remoteUrl) ||
      target.revision !== providerTargetRevision(conn))
  ) {
    throw new Error("Provider connection changed; reload and retry.");
  }
  return { ...conn, ssh: { ...conn.ssh } };
}

function sessionConnection(connectionId?: unknown): ConnectionConfig {
  const conn = getConnectionConfig(connectionId);
  if (
    conn.mode === "ssh" &&
    connectionId &&
    connectionId !== getActiveConnection().connectionId
  ) {
    throw new Error("Select this SSH connection before managing its sessions.");
  }
  return conn;
}

function scopedRemoteSessionConfig(
  conn: ConnectionConfig,
  profile?: string,
): ConnectionConfig & { profile: string } {
  return { ...conn, profile: activeSshProfile(profile) };
}

async function hermesVersionForConnection(
  conn: ConnectionConfig,
  profile?: string,
  refresh = false,
): Promise<string | null> {
  if (conn.mode === "remote") {
    return remoteGetHermesVersion({ ...conn, profile });
  }
  if (conn.mode === "ssh" && conn.ssh) {
    const sshProfile = activeSshProfile(profile);
    return withSshDashboardSessions(
      conn,
      (config) => remoteGetHermesVersion(config),
      () => sshGetHermesVersion(conn.ssh),
      sshProfile,
    );
  }
  if (refresh) clearVersionCache();
  return getHermesVersion();
}

/**
 * Establish the SSH tunnel to the correct endpoint and cache the matching
 * credential — the remote dashboard (/api/* + chat WS; dashboard-token auth)
 * when available, else the gateway api_server (/v1; api_server-key auth) —
 * the dashboard is NOT a /v1 superset. Dashboard forwards are named by
 * connection. The legacy gateway remains selected-only.
 */
async function prepareSshTunnel(
  conn: ConnectionConfig,
  profile?: string,
): Promise<void> {
  if (conn.mode !== "ssh" || !conn.ssh) return;
  const { connectionId: id, check } = captureSelectedSsh(
    conn,
    getActiveConnection,
    getSshTunnelGeneration,
  );
  const dash =
    conn.sshChatTransport === "legacy"
      ? null
      : await sshDashboardConnectionFromConfig(conn, profile, id);
  check();
  if (dash) {
    setSshRemoteApiKey(dash.token, conn, id);
    return;
  }
  // Gateway /v1 path — the no-build chat transport used when the remote has no
  // dashboard web dist (gateway-only installs) or when transport is "legacy".
  // SSH mode, unlike local mode, never provisioned the remote api_server, so a
  // fresh server had no /v1 endpoint at all (no API_SERVER_KEY → api_server
  // refuses to bind; API_SERVER_ENABLED unset → gateway never loads it). Ensure
  // both, then tunnel to the api_server and use that key.
  const { key, created } = await sshEnsureApiServerKey(conn.ssh, profile);
  check();
  const remotePort = await sshResolveApiServerPort(conn.ssh, profile);
  const running = await sshGatewayStatus(conn.ssh, profile);
  check();
  let apiReady = true;
  if (!running) {
    // Down → start it. (A cold tunnel must not take over a healthy gateway,
    // hence the status check; but a stopped gateway must be started.)
    await sshStartGateway(conn.ssh, profile);
    apiReady = await sshWaitGatewayApiReady(conn.ssh, remotePort);
  } else if (created) {
    // Up, but predates the key/enable we just wrote, so its api_server isn't
    // bound. Restart so it picks up the new env, then wait for /health.
    await sshStopGateway(conn.ssh, profile);
    await sshStartGateway(conn.ssh, profile);
    apiReady = await sshWaitGatewayApiReady(conn.ssh, remotePort);
  }
  // A false readiness result must FAIL setup — opening the tunnel and caching
  // the key anyway reports success while /v1 isn't bound, so the first chat
  // hits a confusing connection error later instead of a clear one here.
  if (!apiReady)
    throw new Error(
      `Remote gateway api_server did not become ready on port ${remotePort} ` +
        "(/health never answered). Check the gateway logs on the remote and retry.",
    );
  check();
  await ensureSshTunnel({ ...conn.ssh, remotePort });
  check();
  setSshRemoteApiKey(key, conn);
}

async function withSshDashboardSessions<T>(
  conn: ConnectionConfig,
  dashboardOperation: (config: RemoteSessionBridgeConfig) => Promise<T>,
  legacyOperation?: () => Promise<T> | T,
  profile?: string,
): Promise<T> {
  if (conn.sshChatTransport === "legacy") {
    if (legacyOperation) return legacyOperation();
    throw new Error("This SSH session operation requires dashboard transport.");
  }
  try {
    return await dashboardOperation(
      await getSshDashboardSessionConfig(conn, profile),
    );
  } catch (err) {
    if (conn.sshChatTransport === "auto" && legacyOperation)
      return legacyOperation();
    throw err;
  }
}

async function withSshDashboardModelLibrary<T>(
  conn: ConnectionConfig,
  dashboardOperation: (config: RemoteSessionBridgeConfig) => Promise<T>,
  legacyOperation: () => Promise<T> | T,
  profile?: string,
): Promise<T> {
  if (conn.mode !== "ssh" || !conn.ssh)
    throw new Error("SSH connection is not configured.");
  if (conn.sshChatTransport === "legacy") return legacyOperation();
  try {
    // getSshDashboardSessionConfig starts the remote dashboard (which natively
    // serves /api/model/*) and tunnels to it — no gateway web_server patch /
    // restart dance needed.
    return await dashboardOperation(
      await getSshDashboardSessionConfig(conn, profile),
    );
  } catch (err) {
    // Auto transport degrades to the legacy CLI/file path when the dashboard
    // can't be reached — e.g. a gateway-only remote that can't run the
    // dashboard (no Node / no web dist). A forced "dashboard" transport
    // rethrows so the failure is visible.
    if (conn.sshChatTransport === "auto") {
      console.warn(
        "[ssh-model-library] Dashboard unavailable; " +
          "falling back to legacy SSH transport",
        err,
      );
      return legacyOperation();
    }
    throw err;
  }
}

async function withRemoteDashboard<T>(
  conn: ConnectionConfig,
  dashboardOperation: () => Promise<T>,
  legacyOperation: () => Promise<T> | T,
): Promise<T> {
  if (conn.remoteAuthMode === "oauth") {
    if (conn.remoteChatTransport === "legacy") {
      throw new Error(
        "Legacy remote transport cannot authenticate to an OAuth gateway.",
      );
    }
    return dashboardOperation();
  }
  if (conn.remoteChatTransport === "legacy") return legacyOperation();
  try {
    return await dashboardOperation();
  } catch (err) {
    if (conn.remoteChatTransport === "auto") return legacyOperation();
    throw err;
  }
}

async function getActiveDashboardMediaConfig(): Promise<RemoteSessionBridgeConfig | null> {
  const conn = getConnectionConfig();
  if (conn.mode === "remote") {
    if (conn.remoteChatTransport === "legacy") return null;
    if (!conn.remoteUrl.trim() || !conn.apiKey.trim()) return null;
    return { remoteUrl: conn.remoteUrl, apiKey: conn.apiKey };
  }
  if (conn.mode === "ssh") {
    if (conn.sshChatTransport === "legacy") return null;
    try {
      return await getSshDashboardSessionConfig(conn);
    } catch {
      return null;
    }
  }
  return null;
}

async function readMediaForCurrentConnection(
  filePath: string,
): Promise<string | null> {
  const local = readMediaAsDataUrl(filePath);
  if (local) return local;
  const remote = await getActiveDashboardMediaConfig();
  return remote ? remoteReadMediaAsDataUrl(remote, filePath) : null;
}

async function mediaFileExistsForCurrentConnection(
  filePath: string,
): Promise<boolean> {
  if (mediaFileExists(filePath)) return true;
  const remote = await getActiveDashboardMediaConfig();
  if (!remote) return false;
  return (await remoteReadMediaAsDataUrl(remote, filePath)) !== null;
}

async function resolveMediaForSave(src: string): Promise<string> {
  if (src.startsWith("data:") || /^https?:\/\//i.test(src)) return src;
  return (await readMediaForCurrentConnection(src)) ?? src;
}

/**
 * Resolve the saved-model library entry for an activated (provider, model) so
 * its `apiMode`/`contextLength` can be mirrored into config.yaml. When several
 * entries share the same provider+model — e.g. two `custom` endpoints exposing
 * the same model id over different transports/base URLs — a bare provider+model
 * `find` would return the wrong one and persist its transport, routing requests
 * over the wrong protocol. Disambiguate by base URL in that case; fall back to
 * the first match when none align (single-entry activations are unaffected).
 */
function resolveLibraryModelEntry(
  provider: string,
  model: string,
  baseUrl: string,
): SavedModel | undefined {
  const matches = listModels().filter(
    (m) => m.provider === provider && m.model === model,
  );
  if (matches.length <= 1) return matches[0];
  const target = normalizeModelEndpointUrl(baseUrl);
  return (
    matches.find((m) => normalizeModelEndpointUrl(m.baseUrl) === target) ??
    matches[0]
  );
}

function withWorldSessionNotice<Args extends unknown[], Result>(
  handler: (...args: Args) => Promise<Result>,
): (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result> {
  return async (event, ...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (
        error instanceof WorldSessionRequiredError &&
        !event.sender.isDestroyed()
      ) {
        event.sender.send("world-session-required");
      }
      throw error;
    }
  };
}

export function registerIpcHandlers(context: IpcContext): void {
  ipcMain.handle(
    "bot-groups-request",
    (_event, connectionId: unknown, operation: string, params: unknown) =>
      botGroupsRequest(connectionId, operation, params),
  );
  const {
    activeRuns,
    getMainWindow,
    notifyConnectionConfigChanged,
    notifyModelLibraryChanged,
    notifyCustomProvidersChanged,
    notifyLocaleChanged,
    openExternalUrl,
  } = context;
  const mainWindow = getMainWindow();
  // Installation
  ipcMain.handle("check-install", () => {
    return checkInstallStatus();
  });

  ipcMain.handle("verify-install", () => verifyInstall());

  ipcMain.handle("start-install", async (event) => {
    try {
      await runInstall((progress: InstallProgress) => {
        event.sender.send("install-progress", progress);
      }, mainWindow);
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  });

  // Pre-install inspection + "use an existing installation" (issue #272).
  ipcMain.handle("inspect-install-target", () => inspectInstallTarget());
  ipcMain.handle("validate-hermes-home", (_event, dir: string) =>
    validateHermesHome(dir),
  );
  ipcMain.handle("adopt-hermes-home", (_event, dir: string) => {
    if (!validateHermesHome(dir)) return false;
    // Persist the choice only. HERMES_HOME is resolved once at module
    // load, so the override takes effect on the next launch — the renderer
    // asks the user to restart. (An app-driven relaunch is unreliable
    // under the dev server, which is torn down with the process.)
    setHermesHomeOverride(dir);
    return true;
  });
  ipcMain.handle("quit-app", () => app.quit());

  // GPU fallback visibility: lets the Office tab explain SwiftShader slowness
  // and offer a one-click recovery instead of silently rendering 3D on the CPU.
  ipcMain.handle("get-gpu-status", () => getGpuStatus());
  ipcMain.handle("reenable-gpu", () => reenableGpuAndRelaunch());
  // Settings → Appearance hardware-acceleration preference. Validated here
  // because the renderer is untrusted for main-process file writes.
  ipcMain.handle("set-gpu-preference", (_event, mode: GpuPreferenceMode) => {
    if (mode !== "auto" && mode !== "on" && mode !== "off") return false;
    return setGpuPreference(mode);
  });
  ipcMain.handle("relaunch-app", () => relaunchApp());

  // Hermes engine info
  ipcMain.handle("get-hermes-version", async (_event, profile?: string) => {
    const conn = getConnectionConfig();
    return hermesVersionForConnection(conn, profile);
  });
  ipcMain.handle("refresh-hermes-version", async (_event, profile?: string) => {
    const conn = getConnectionConfig();
    return hermesVersionForConnection(conn, profile, true);
  });
  // @lat: [[agent-capabilities#Compatibility policy]]
  ipcMain.handle("get-agent-capabilities", async (_event, profile?: string) => {
    const activeConnection = getActiveConnection();
    const conn = activeConnection.config;
    const [versionText, evidence] = await Promise.all([
      hermesVersionForConnection(conn, profile),
      getAgentCapabilityEvidence(profile, activeConnection.connectionId, conn),
    ]);
    return buildAgentCapabilitySnapshot({
      ...evidence,
      connectionMode: conn.mode,
      versionText,
    });
  });
  ipcMain.handle(
    "record-agent-runtime-info",
    (_event, info: unknown, profile?: string, connectionId?: string) =>
      recordAgentRuntimeInfo(info, profile, connectionId),
  );
  ipcMain.handle(
    "record-agent-command-inventory",
    (_event, catalog: unknown, profile?: string, connectionId?: string) =>
      recordAgentCommandInventory(catalog, profile, connectionId),
  );
  ipcMain.handle("run-hermes-doctor", () => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) return sshRunDoctor(conn.ssh);
    return runHermesDoctor();
  });
  ipcMain.handle("run-hermes-update", async (event, requestId?: string) => {
    try {
      const conn = getConnectionConfig();
      const owner =
        typeof requestId === "string" &&
        requestId.length > 0 &&
        requestId.length <= 128
          ? { requestId }
          : {};
      const sendProgress = (progress: InstallProgress): void => {
        // Progress is best effort: closing a window must not abort its update.
        try {
          if (!event.sender.isDestroyed())
            event.sender.send("install-progress", { ...progress, ...owner });
        } catch {
          // The receiver can disappear between the lifetime check and send.
        }
      };
      let updateLog = "";
      const phase = (title: string, detail: string): void => {
        updateLog += detail + "\n";
        sendProgress({
          operation: "update",
          step: 0,
          totalSteps: 0,
          title,
          detail,
          log: updateLog,
        });
      };
      if (conn.mode === "remote") {
        return {
          success: false,
          error:
            "Update this Hermes Agent on its remote host, then reconnect the desktop.",
        };
      }
      if (conn.mode === "ssh" && conn.ssh) {
        const selected = captureSelectedSsh(
          conn,
          getActiveConnection,
          getSshTunnelGeneration,
        );
        phase(
          "Updating remote Hermes Agent",
          "Running hermes update over SSH...",
        );
        await sshRunUpdate(conn.ssh);
        selected.check();
        phase(
          "Checking dashboard compatibility",
          "Validating the updated remote Agent...",
        );
        const compat = await ensureSshDashboardCompatibility(conn.ssh);
        selected.check();
        if (!compat.ok)
          phase(
            "Dashboard compatibility needs attention",
            compat.error ? `${compat.detail}: ${compat.error}` : compat.detail,
          );
        phase("Restarting gateway", "Starting the updated remote gateway...");
        await sshStartGateway(conn.ssh);
        selected.check();
        phase("Reconnecting tunnel", "Restoring the SSH connection...");
        await startSshTunnel(conn.ssh);
        selected.bindTunnel();
        // Authoritative SSH credential is the remote API_SERVER_KEY (see
        // getSshDashboardSessionConfig); conn.apiKey is remote-mode-only.
        phase(
          "Refreshing connection",
          "Reading the remote gateway credential...",
        );
        const key = (await sshReadRemoteApiKey(conn.ssh)).trim();
        selected.check();
        setSshRemoteApiKey(key, conn);
        clearAgentCapabilityEvidence(selected.connectionId);
        return { success: true };
      }
      await runHermesUpdate((progress: InstallProgress) => {
        updateLog = progress.log;
        sendProgress(progress);
      });
      phase(
        "Checking dashboard compatibility",
        "Validating the updated Agent...",
      );
      const compat = ensureLocalDashboardCompatibility();
      if (!compat.ok)
        phase(
          "Dashboard compatibility needs attention",
          compat.error ? `${compat.detail}: ${compat.error}` : compat.detail,
        );
      clearAgentCapabilityEvidence(getActiveConnection().connectionId);
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  });

  // OpenClaw migration
  ipcMain.handle("check-openclaw", () => checkOpenClawExists());
  ipcMain.handle("run-claw-migrate", async (event) => {
    try {
      await runClawMigrate((progress: InstallProgress) => {
        event.sender.send("install-progress", progress);
      });
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  });

  // OAuth provider sign-in — spawns `hermes auth add <provider> --type
  // oauth`, streaming the CLI's output to the renderer's sign-in modal.
  ipcMain.handle("oauth-login", (event, provider: string, profile?: string) => {
    // Codex uses a device-code flow: it prints a URL + code instead
    // of opening a browser. Watch the stream for that prompt, then
    // open the page and pre-copy the code so the user just pastes.
    let buffer = "";
    let deviceHandled = false;
    return runHermesAuthLogin(
      provider,
      (chunk) => {
        // The user can close the modal mid-flow before cancelHermesAuthLogin
        // tears down the subprocess; any send on a destroyed sender throws.
        if (event.sender.isDestroyed()) return;
        event.sender.send("oauth-login-progress", chunk);
        if (deviceHandled) return;
        buffer += chunk;
        const device = detectDeviceCode(buffer);
        if (device) {
          deviceHandled = true;
          openExternalUrl(device.url);
          clipboard.writeText(device.code);
          event.sender.send(
            "oauth-login-progress",
            `\n→ Code ${device.code} copied to clipboard — opening browser...\n`,
          );
        }
      },
      profile,
    );
  });
  ipcMain.handle("oauth-login-cancel", () => cancelHermesAuthLogin());
  ipcMain.handle(
    "get-oauth-provider-statuses",
    async (_event, profile?: string): Promise<Record<string, boolean>> => {
      const conn = getConnectionConfig();
      if (conn.mode === "remote") {
        return withRemoteDashboard(
          conn,
          () =>
            remoteGetOAuthProviderStatuses(
              conn,
              OAUTH_LOGIN_PROVIDERS,
              profile,
            ),
          () => emptyOAuthProviderStatuses(OAUTH_LOGIN_PROVIDERS),
        );
      }
      if (conn.mode === "ssh" && conn.ssh) {
        const sshProfile = activeSshProfile(profile);
        return withSshDashboardSessions(
          conn,
          (config) =>
            remoteGetOAuthProviderStatuses(config, OAUTH_LOGIN_PROVIDERS),
          () =>
            sshGetOAuthProviderStatuses(
              conn.ssh,
              OAUTH_LOGIN_PROVIDERS,
              sshProfile,
            ),
          sshProfile,
        );
      }
      return Object.fromEntries(
        OAUTH_LOGIN_PROVIDERS.map((provider) => [
          provider,
          hasOAuthCredentials(provider, profile),
        ]),
      );
    },
  );

  // Hermes account sign-in — OAuth 2.0 Device Authorization Grant against the
  // Hermes backend. Streams progress to the renderer's modal, opens the browser
  // approval page once the code is issued, and stores the encrypted session.
  ipcMain.handle("hermes-account-login", async (event, profile?: string) => {
    const result = await startDeviceLogin(profile, {
      onCode: (info) => {
        if (event.sender.isDestroyed()) return;
        // Show the code in the modal, then open the browser to approve it.
        event.sender.send("hermes-account-login-code", info);
        openExternalUrl(info.verificationUriComplete);
      },
      emit: (chunk) => {
        if (event.sender.isDestroyed()) return;
        event.sender.send("hermes-account-login-progress", chunk);
      },
    });
    // Convenience auto-provision: a fresh sign-in should yield model access
    // without hand-adding keys. Best-effort and local-only — the key lands in
    // the local profile `.env`, which remote/SSH chat doesn't read.
    if (result.success && getConnectionConfig().mode === "local") {
      void ensureHermesOneApiKey(profile).catch(() => {});
    }
    return result;
  });
  ipcMain.handle("hermes-account-login-cancel", () => cancelDeviceLogin());
  // The account is device-wide (one Hermes One login for the whole app), but
  // account.json lives under whichever profile was active at sign-in. Resolve
  // it app-wide so switching the active agent doesn't read as signed out, and
  // sign out wherever the file lives.
  ipcMain.handle("hermes-account-get", (_event, profile?: string) =>
    getAccount(findAccountProfile() ?? profile),
  );
  ipcMain.handle("hermes-account-logout", () => {
    clearAllAccounts();
    return { success: true };
  });
  // Auto-provision a Hermes One Inference key from the signed-in account when
  // the profile has none (idempotent — an existing key is never replaced, the
  // backend shows the raw key only once). Local mode only: the key is written
  // to the local profile `.env`, which remote/SSH chat doesn't read — issuing
  // one there would strand an orphan key on the backend every screen visit.
  ipcMain.handle("hermesone-ensure-key", (_event, profile?: string) => {
    if (getConnectionConfig().mode !== "local") {
      return { status: "error", error: "Local connections only." };
    }
    return ensureHermesOneApiKey(profile?.trim() || getActiveProfileNameSync());
  });
  // The signed-in account's AI-credit balance, shown on the account card.
  ipcMain.handle("hermesone-credits", () => fetchHermesOneCredits());

  ipcMain.handle("world-access", () => worldAccess());
  ipcMain.handle(
    "world-profile-settings",
    (_event, target: ProfileEditorTarget, update?: WorldSettingsUpdate) => {
      const { connection, profile } = resolveProfileEditorTarget(
        target?.profile,
        target,
      );
      if (connection.mode !== "local" || !profile) {
        throw new Error("World profile settings require a local profile.");
      }
      return worldProfileSettings(profile, update);
    },
  );

  ipcMain.handle("world-own-agents", withWorldSessionNotice(worldOwnAgents));
  ipcMain.handle("world-pet-library", withWorldSessionNotice(worldPetLibrary));
  ipcMain.handle("world-set-pet", withWorldSessionNotice(worldSetPet));
  ipcMain.handle("world-connections", withWorldSessionNotice(worldConnections));
  ipcMain.handle(
    "world-update-connection",
    withWorldSessionNotice(updateWorldConnection),
  );
  ipcMain.handle("world-pins", withWorldSessionNotice(worldPins));
  ipcMain.handle("world-share", withWorldSessionNotice(worldShare));

  // Cloud agent sync — reconciles local profiles with the signed-in Hermes One
  // account's cloud agents. `agent-sync-updated` tells the renderer to reload
  // its profile list (pull-created profiles appear without a manual refresh).
  ipcMain.handle(
    "agent-sync-run",
    async (event, target?: ProfileEditorTarget) => {
      const { connection } = resolveProfileEditorTarget(undefined, target);
      if (connection.mode !== "local")
        throw new Error(
          "Cloud agent sync is available only for Local connections.",
        );
      const result = await syncAgents();
      if (!event.sender.isDestroyed()) {
        event.sender.send("agent-sync-updated", result);
      }
      return result;
    },
  );
  ipcMain.handle("agent-sync-status", () => getAgentSyncStatus());
  // The cloud agent id a profile is currently linked to (null when unlinked),
  // for the per-profile Sync tab.
  ipcMain.handle("agent-sync-linked-id", (_event, profile: string) =>
    getLinkedAgentId(profile),
  );

  ipcMain.handle(
    "get-provider-request-target",
    (_event, connectionId: string): ProviderRequestTarget => {
      if (typeof connectionId !== "string" || !connectionId.trim()) {
        throw new Error("An explicit provider connection is required.");
      }
      const conn = getConnectionConfig(connectionId);
      return {
        connectionId,
        mode: conn.mode,
        remoteUrl: conn.remoteUrl,
        revision: providerTargetRevision(conn),
      };
    },
  );

  // Configuration (profile-aware)
  ipcMain.handle("get-locale", () => getAppLocale());
  ipcMain.handle("set-locale", (_event, locale: AppLocale) =>
    setAppLocale(locale, notifyLocaleChanged),
  );

  ipcMain.handle(
    "get-env",
    (_event, profile?: string, target?: ProviderRequestTarget) => {
      const conn = providerConnection(target);
      if (conn.mode === "ssh" && conn.ssh) return sshReadEnv(conn.ssh, profile);
      if (conn.mode === "remote") return remoteGetEnv(profile, conn);
      return readEnv(profile);
    },
  );

  // Pre-send chat readiness — answers "if Send is clicked right now,
  // will it work?". Fail-open semantics: any uncertain state returns
  // `ok: true`, so the renderer never false-blocks a Send.
  type ChatReadinessOverride = Parameters<typeof validateChatReadiness>[1];
  ipcMain.handle(
    "validate-chat-readiness",
    (
      _event,
      profile?: string,
      override?: ChatReadinessOverride,
      connectionId?: string,
    ) => {
      const conn = getConnectionConfig(connectionId);
      return validateChatReadiness(profile, override, {
        checkLocalConfig: conn.mode === "local",
      });
    },
  );

  // Config-health audit + per-issue auto-fix. The renderer renders a
  // dismissible banner above the chat input and a full report in the
  // Settings → Diagnose section. Auto-fixes are additive only — never
  // delete; always log to ~/.hermes/logs/config-fixes.log.
  ipcMain.handle("get-config-health", (_event, profile?: string) => {
    return runConfigHealthCheck(profile);
  });

  ipcMain.handle("rerun-config-health", (_event, profile?: string) => {
    return runConfigHealthCheck(profile);
  });

  ipcMain.handle(
    "autofix-config-issue",
    (
      _event,
      code: IssueCode,
      profile?: string,
      context?: Record<string, string>,
    ) => {
      return autoFixIssue(code, profile, context);
    },
  );

  ipcMain.handle("get-config-fix-log", (_event, maxEntries?: number) => {
    return readConfigFixLog(maxEntries);
  });

  ipcMain.handle(
    "set-env",
    async (
      _event,
      key: string,
      value: string,
      requestedProfile?: string,
      target?: ProfileEditorTarget | ProviderRequestTarget,
    ) => {
      const editorTarget =
        target && "scopeToken" in target ? target : undefined;
      const context = editorTarget
        ? resolveProfileEditorTarget(requestedProfile, editorTarget)
        : undefined;
      const conn =
        context?.connection ??
        providerConnection(target as ProviderRequestTarget | undefined);
      const profile = context?.profile ?? requestedProfile;
      if (editorTarget && conn.mode === "remote")
        throw new Error(REMOTE_MEMORY_READ_ONLY_ERROR);
      if (conn.mode === "ssh" && conn.ssh) {
        await sshSetEnvValue(conn.ssh, key, value, profile);
        return true;
      }
      if (conn.mode === "remote") {
        if (!target)
          throw new Error(
            "Remote credential writes require an explicit connection.",
          );
        return remoteSetEnv(key, value, profile, conn);
      }
      assertLocalGatewayKeyMutationAllowed(key, profile);
      setEnvValue(key, value, profile);
      // Restart gateway so it picks up the new API key.
      // The earlier condition had a precedence bug —
      //   `(isGatewayRunning() && _API_KEY) || _TOKEN || HF_TOKEN`
      // — that triggered a restart for `_TOKEN`/`HF_TOKEN` writes even
      // when no local gateway was running, which in remote mode hit the
      // `startGateway` path with no local install (issue #266).
      // restartGateway() now also self-gates on isRemoteMode(), so this
      // is belt-and-braces, but the condition is fixed too for clarity.
      const looksLikeCredential =
        key.endsWith("_API_KEY") ||
        key.endsWith("_TOKEN") ||
        key === "HF_TOKEN";
      if (isGatewayRunning(profile) && looksLikeCredential) {
        restartGateway(profile);
      }
      return true;
    },
  );

  ipcMain.handle(
    "get-config",
    (
      _event,
      key: string,
      requestedProfile?: string,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshGetConfigValue(conn.ssh, key, profile);
      if (conn.mode === "remote" && key === "memory.provider") {
        return remoteActiveMemoryProvider(profile, conn);
      }
      if (target && conn.mode === "remote")
        throw new Error(
          "This editor configuration is unavailable in remote mode.",
        );
      return getConfigValue(key, profile);
    },
  );

  ipcMain.handle(
    "set-config",
    async (
      _event,
      key: string,
      value: string,
      requestedProfile?: string,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh) {
        await sshSetConfigValue(conn.ssh, key, value, profile);
        return true;
      }
      if (conn.mode === "remote" && (target || key.startsWith("memory."))) {
        // Would write the LOCAL config.yaml while the screen shows the server.
        throw new Error(REMOTE_MEMORY_READ_ONLY_ERROR);
      }
      assertLocalGatewayKeyMutationAllowed(key, profile);
      setConfigValue(key, value, profile);
      return true;
    },
  );

  ipcMain.handle("get-hermes-home", (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "remote") return remoteGetHermesHome(conn);
    if (conn.mode === "ssh" && conn.ssh)
      return withSshDashboardSessions(
        conn,
        (config) => remoteGetHermesHome(config),
        () => sshGetHermesHome(conn.ssh, profile),
        activeSshProfile(profile),
      );
    return getHermesHome(profile);
  });

  ipcMain.handle("get-model-config", (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "remote")
      return withRemoteDashboard(
        conn,
        () => remoteGetModelConfig(conn),
        () => getModelConfig(profile),
      );
    if (conn.mode === "ssh" && conn.ssh)
      return withSshDashboardSessions(
        conn,
        (config) => remoteGetModelConfig(config),
        () => sshGetModelConfig(conn.ssh!, profile),
        activeSshProfile(profile),
      );
    return getModelConfig(profile);
  });

  ipcMain.handle(
    "set-model-config",
    async (
      _event,
      provider: string,
      model: string,
      baseUrl: string,
      profile?: string,
    ) => {
      const conn = getConnectionConfig();
      if (conn.mode === "remote") {
        return withRemoteDashboard(
          conn,
          () => remoteSetModelConfig(conn, provider, model, baseUrl),
          () => {
            const prev = getModelConfig(profile);
            // Same library-mirroring as the pure-local path below: carry the
            // activated model's context-window and api_mode into config.yaml
            // so this local fallback write doesn't leave a stale transport.
            const libEntry = resolveLibraryModelEntry(provider, model, baseUrl);
            setModelConfig(
              provider,
              model,
              baseUrl,
              profile,
              libEntry?.contextLength ?? null,
              libEntry?.apiMode ?? null,
            );
            if (
              isGatewayRunning(profile) &&
              (prev.provider !== provider ||
                prev.model !== model ||
                prev.baseUrl !== baseUrl)
            ) {
              restartGateway(profile);
            }
            return true;
          },
        );
      }
      if (conn.mode === "ssh" && conn.ssh) {
        return withSshDashboardSessions(
          conn,
          (config) => remoteSetModelConfig(config, provider, model, baseUrl),
          async () => {
            const prev = await sshGetModelConfig(conn.ssh!, profile);
            await sshSetModelConfig(
              conn.ssh!,
              provider,
              model,
              baseUrl,
              profile,
            );
            if (
              (await sshGatewayStatus(conn.ssh!)) &&
              (prev.provider !== provider ||
                prev.model !== model ||
                prev.baseUrl !== baseUrl)
            ) {
              await sshStopGateway(conn.ssh!);
              await sshStartGateway(conn.ssh!);
            }
            return true;
          },
          activeSshProfile(profile),
        );
      }
      const prev = getModelConfig(profile);
      // Mirror the activated model's context-window override and API-protocol
      // mode (if any) into config.yaml so the gauge, the agent's
      // auto-compaction threshold, and the runtime transport all match the
      // model being activated. Passing `null` when the library entry has none
      // clears any stale value left by a previously-active model — critical for
      // `api_mode`, since a leftover `anthropic_messages`/`chat_completions`
      // would otherwise route the new endpoint over the wrong protocol.
      const libEntry = resolveLibraryModelEntry(provider, model, baseUrl);
      setModelConfig(
        provider,
        model,
        baseUrl,
        profile,
        libEntry?.contextLength ?? null,
        libEntry?.apiMode ?? null,
      );

      // Restart gateway when provider, model, or endpoint changes so it picks up new config
      if (
        isGatewayRunning(profile) &&
        (prev.provider !== provider ||
          prev.model !== model ||
          prev.baseUrl !== baseUrl)
      ) {
        restartGateway(profile);
      }

      return true;
    },
  );

  // Auxiliary (side-task) model routing
  ipcMain.handle("get-auxiliary-config", (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) {
      // TODO: SSH path for auxiliary config (requires sshGetAuxiliaryConfig)
      return [];
    }
    return getAuxiliaryConfig(profile);
  });

  ipcMain.handle(
    "set-auxiliary-task",
    async (
      _event,
      task: string,
      cfg: { provider: string; model: string; baseUrl: string },
      profile?: string,
    ) => {
      const conn = getConnectionConfig();
      if (conn.mode === "ssh" && conn.ssh) {
        // TODO: SSH path for auxiliary config (requires sshSetAuxiliaryTask)
        return false;
      }
      setAuxiliaryTask(task, cfg, profile);

      // Restart gateway so it picks up the new auxiliary config
      if (isGatewayRunning(profile)) {
        restartGateway(profile);
      }

      return true;
    },
  );

  ipcMain.handle("reset-auxiliary-config", async (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) {
      // TODO: SSH path for auxiliary config (requires sshResetAuxiliaryConfig)
      return false;
    }
    resetAuxiliaryToAuto(profile);

    // Restart gateway so it picks up the reset
    if (isGatewayRunning(profile)) {
      restartGateway(profile);
    }

    return true;
  });

  // API_SERVER_KEY management — lets the renderer detect a missing key and
  // generate one with a button click (local mode) or show instructions (remote/SSH).
  // Additive shape: `hasKey` stays the required primary field; `providerId` /
  // `checkedAt` are optional extras for a follow-up Settings/Gateway UI.
  ipcMain.handle("get-api-server-key-status", (_event, profile?: string) =>
    getApiServerKeyStatus(profile),
  );

  // Drops the cached secrets-provider values so the next status check re-reads
  // the vault — lets the renderer's "Refresh from vault" button take effect
  // immediately instead of waiting out the cache TTL.
  ipcMain.handle("invalidate-secrets-cache", () => {
    invalidateSecretsCache();
  });

  ipcMain.handle(
    "generate-api-server-key",
    async (_event, profile?: string) => {
      // This action also writes the default home's key for named profiles.
      // Refuse before either write when a service owns the live gateway.
      assertLocalGatewayKeyMutationAllowed("API_SERVER_KEY", "default");
      const { randomUUID } = await import("crypto");
      const key = `desk-${randomUUID()}`;
      // Write to both the active profile .env and the default .env so the
      // gateway (which reads the profile .env) and the desktop (which reads
      // the default .env as fallback) both see the same key.
      setEnvValue("API_SERVER_KEY", key, profile);
      if (profile && profile !== "default") {
        setEnvValue("API_SERVER_KEY", key);
      }
      // Restart gateway so it picks up the new key immediately.
      if (isGatewayRunning(profile)) {
        stopGateway(profile, true);
        await new Promise<void>((r) => setTimeout(r, 800));
        startGateway(profile);
      }
      return { key };
    },
  );

  // Preserve connected dashboards while switching the sidebar. Only the
  // selected-only gateway/Office compatibility tunnel follows selection.
  function saveConnection(next: ConnectionConfig): void {
    const previous = getActiveConnection();
    setConnectionConfig(next);
    if (previous.config.mode !== "ssh") return;
    const current = getConnectionConfig(previous.connectionId);
    if (
      current.mode !== "ssh" ||
      providerTargetRevision(previous.config) !==
        providerTargetRevision(current)
    ) {
      stopSshDashboard(previous.connectionId);
      stopSshTunnel();
      resetSshDashboardAvailability(previous.config.ssh);
    }
  }

  // Connection mode (local / remote / ssh)
  ipcMain.handle("is-remote-mode", () => isRemoteMode());
  ipcMain.handle("is-remote-only-mode", () => isRemoteOnlyMode());
  ipcMain.handle("get-connection-config", (_event, connectionId?: unknown) =>
    getPublicConnectionConfig(connectionId),
  );
  ipcMain.handle("get-connection-registry", () =>
    getPublicConnectionRegistry(),
  );
  ipcMain.handle("get-connection-statuses", (_event, profile?: string) =>
    getConnectionStatuses(profile),
  );
  ipcMain.handle("create-connection", () => {
    stopSshTunnel();
    createConnection();
    notifyConnectionConfigChanged();
    return true;
  });
  ipcMain.handle("rename-connection", (_event, connectionId, name) => {
    renameConnection(connectionId, name);
    notifyConnectionConfigChanged();
    return true;
  });
  ipcMain.handle("select-connection", (_event, connectionId) => {
    const changed = getActiveConnection().connectionId !== connectionId;
    selectConnection(connectionId);
    if (changed) {
      stopSshTunnel();
      resumeSshDashboard(connectionId);
    }
    notifyConnectionConfigChanged();
    return true;
  });
  ipcMain.handle("remove-connection", (_event, connectionId) => {
    const removedActive = getActiveConnection().connectionId === connectionId;
    const removed = getConnectionConfig(connectionId);
    removeConnection(connectionId);
    if (removed.mode === "ssh") {
      stopSshDashboard(connectionId);
      resetSshDashboardAvailability(removed.ssh);
    }
    if (removedActive) stopSshTunnel();
    for (const [runKey, abort] of activeRuns) {
      if (!runKey.startsWith(`${connectionId}:`)) continue;
      abort();
      activeRuns.delete(runKey);
    }
    clearAgentCapabilityEvidence(connectionId);
    notifyConnectionConfigChanged();
    return true;
  });
  ipcMain.handle(
    "is-ssh-tunnel-active",
    () =>
      isSshTunnelActive() ||
      isSshTunnelActive(getActiveConnection().connectionId),
  );

  ipcMain.handle(
    "set-connection-config",
    (
      _event,
      mode: "local" | "remote" | "ssh",
      remoteUrl: string,
      apiKey?: string,
    ) => {
      const existing = getConnectionConfig();
      saveConnection({
        ...existing,
        mode,
        remoteUrl,
        remoteAuthMode:
          existing.remoteUrl === remoteUrl ? existing.remoteAuthMode : "auto",
        apiKey: resolveConnectionApiKeyUpdate(
          existing,
          mode,
          remoteUrl,
          apiKey,
        ),
      });
      clearAgentCapabilityEvidence(getActiveConnection().connectionId);
      notifyConnectionConfigChanged();
      return true;
    },
  );

  ipcMain.handle(
    "set-connection-chat-transports",
    (_event, remoteChatTransport: unknown, sshChatTransport: unknown) => {
      const current = getConnectionConfig();
      saveConnection({
        ...current,
        remoteChatTransport: normalizeRemoteChatTransport(remoteChatTransport),
        sshChatTransport: normalizeRemoteChatTransport(sshChatTransport),
      });
      clearAgentCapabilityEvidence(getActiveConnection().connectionId);
      notifyConnectionConfigChanged();
      return true;
    },
  );

  ipcMain.handle(
    "set-ssh-config",
    (
      _event,
      host: string,
      port: number,
      username: string,
      keyPath: string,
      remotePort: number,
      localPort: number,
      dockerContainerName?: string,
    ) => {
      const current = getConnectionConfig();
      saveConnection({
        ...current,
        mode: "ssh",
        ssh: {
          host,
          port,
          username,
          keyPath,
          remotePort,
          localPort,
          dockerContainerName: dockerContainerName?.trim() || "",
        },
      });
      clearAgentCapabilityEvidence(getActiveConnection().connectionId);
      notifyConnectionConfigChanged();
      return true;
    },
  );

  ipcMain.handle(
    "test-remote-connection",
    (_event, url: string, apiKey?: string) => testRemoteConnection(url, apiKey),
  );

  ipcMain.handle(
    "connect-remote-gateway",
    async (
      _event,
      remoteUrl: string,
      apiKey?: string,
    ): Promise<RemoteGatewayConnectResult> => {
      const url = remoteUrl.trim();
      if (!url) throw new Error("Enter a Remote gateway URL.");

      // Keep raw transport exceptions and URLs out of Welcome. Discovery can
      // fail before we know whether the gateway accepts a token or OAuth.
      let detected: Awaited<ReturnType<typeof probeRemoteAuthMode>>;
      try {
        detected = await probeRemoteAuthMode(url, fetch, apiKey?.trim());
      } catch (error) {
        return {
          connected: false,
          authMode: null,
          reason:
            error instanceof RemoteOAuthError ? "connection" : "unreachable",
        };
      }
      if (detected.authMode === "oauth") {
        try {
          await openRemoteOAuthLogin(url, context.getMainWindow());
        } catch (error) {
          return {
            connected: false,
            authMode: "oauth",
            reason:
              error instanceof RemoteOAuthError &&
              error.code === "oauth_cancelled"
                ? "cancelled"
                : "sign-in",
          };
        }
      } else if (!(await testRemoteConnection(url, apiKey?.trim()))) {
        return { connected: false, authMode: "token", reason: "connection" };
      }

      const current = getConnectionConfig();
      saveConnection({
        ...current,
        mode: "remote",
        remoteUrl: url,
        remoteAuthMode: detected.authMode,
        apiKey: resolveConnectionApiKeyUpdate(
          current,
          "remote",
          url,
          detected.authMode === "token" ? apiKey?.trim() : undefined,
        ),
      });
      clearAgentCapabilityEvidence(getActiveConnection().connectionId);
      notifyConnectionConfigChanged();
      return { connected: true, authMode: detected.authMode };
    },
  );

  ipcMain.handle(
    "probe-remote-auth-mode",
    async (_event, url: string, connectionId?: string) => {
      const conn = getConnectionConfig(connectionId);
      const storedKey =
        conn.mode === "remote" && conn.remoteUrl.trim() === url.trim()
          ? conn.apiKey
          : "";
      const result = await probeRemoteAuthMode(url, fetch, storedKey);
      if (
        conn.mode === "remote" &&
        conn.remoteUrl.trim() === url.trim() &&
        conn.remoteAuthMode !== result.authMode
      ) {
        // Explicit IDs are read-only probes for an existing chat. Settings calls
        // without an ID may update the active record's detected auth mode.
        if (connectionId === undefined) {
          setConnectionConfig({ ...conn, remoteAuthMode: result.authMode });
          notifyConnectionConfigChanged();
        }
      }
      return result;
    },
  );

  ipcMain.handle("remote-oauth-login", async () => {
    const loginConfig = getConnectionConfig();
    if (loginConfig.mode !== "remote" || !loginConfig.remoteUrl.trim()) {
      throw new Error("Configure a Remote gateway URL before signing in.");
    }
    beginProviderAuthChange(loginConfig.remoteUrl);
    notifyConnectionConfigChanged();
    let result: Awaited<ReturnType<typeof openRemoteOAuthLogin>>;
    try {
      result = await openRemoteOAuthLogin(
        loginConfig.remoteUrl,
        context.getMainWindow(),
      );
    } finally {
      finishProviderAuthChange(loginConfig.remoteUrl);
      notifyConnectionConfigChanged();
    }
    setConnectionConfig(
      connectionConfigAfterRemoteOAuthLogin(
        loginConfig.remoteUrl,
        getConnectionConfig(),
      ),
    );
    notifyConnectionConfigChanged();
    return result;
  });

  ipcMain.handle("remote-oauth-logout", async () => {
    const conn = getConnectionConfig();
    if (conn.mode !== "remote" || !conn.remoteUrl.trim()) {
      throw new Error("Remote gateway is not configured.");
    }
    beginProviderAuthChange(conn.remoteUrl);
    notifyConnectionConfigChanged();
    try {
      await clearRemoteOAuthSession(conn.remoteUrl);
    } finally {
      finishProviderAuthChange(conn.remoteUrl);
      notifyConnectionConfigChanged();
    }
    return { signedIn: false };
  });

  ipcMain.handle("remote-oauth-session-state", () => {
    const conn = getConnectionConfig();
    if (conn.mode !== "remote" || !conn.remoteUrl.trim()) {
      return { signedIn: false };
    }
    return remoteOAuthSessionState(conn.remoteUrl);
  });

  ipcMain.handle(
    "test-ssh-connection",
    (
      _event,
      host: string,
      port: number,
      username: string,
      keyPath: string,
      remotePort: number,
    ) =>
      testSshConnection({
        host,
        port,
        username,
        keyPath,
        remotePort,
        localPort: 19642,
      }),
  );

  // Docker-backed SSH targets (issue #432): survey the remote (host install,
  // ~/.hermes state, launcher hook, running Hermes containers) and provision
  // the launcher hook + ~/.hermes symlink for a selected container. Both take
  // explicit connection params so Settings/Welcome can inspect a draft config
  // before saving it.
  ipcMain.handle(
    "inspect-ssh-hermes-target",
    (
      _event,
      host: string,
      port: number,
      username: string,
      keyPath: string,
      remotePort: number,
      dockerContainerName?: string,
    ) =>
      sshInspectHermesTarget(
        { host, port, username, keyPath, remotePort, localPort: 19642 },
        dockerContainerName?.trim() || "",
      ),
  );

  ipcMain.handle(
    "provision-ssh-docker-target",
    async (
      _event,
      host: string,
      port: number,
      username: string,
      keyPath: string,
      remotePort: number,
      dockerContainerName: string,
    ) => {
      const result = await sshProvisionDockerTarget(
        { host, port, username, keyPath, remotePort, localPort: 19642 },
        dockerContainerName,
      );
      if (result.ok) {
        // The remote just gained a launcher/home it did not have — retry the
        // dashboard probe immediately instead of waiting out the negative TTL.
        resetSshDashboardAvailability();
      }
      return result;
    },
  );

  ipcMain.handle("start-ssh-tunnel", async () => {
    const conn = getConnectionConfig();
    if (conn.mode !== "ssh") return false;
    resumeSshDashboard(getActiveConnection().connectionId);
    await prepareSshTunnel(conn);
    return true;
  });

  ipcMain.handle(
    "stop-ssh-tunnel",
    (
      _event,
      connectionId?: string,
      expectedRevision?: string,
      profile?: string,
    ) => disconnectSshTarget(connectionId, expectedRevision, profile),
  );

  // Chat — lazy-start gateway on first message
  ipcMain.handle(
    "transcribe-audio",
    async (
      _event,
      audio: Uint8Array,
      mimeType: string,
      profile?: string,
    ): Promise<string> => transcribeAudio(audio, mimeType, profile),
  );

  ipcMain.handle("synthesize-speech", (event, request: SpeechRequest) =>
    runSpeechRequest(event.sender, request),
  );

  ipcMain.handle("cancel-speech", (event, requestId: string) =>
    cancelSpeechRequest(event.sender.id, requestId),
  );
  ipcMain.handle(
    "get-speech-config",
    (_event, profile: string, target: ProviderRequestTarget) =>
      getSpeechConfig(profile, target),
  );
  ipcMain.handle(
    "set-speech-config",
    (
      _event,
      setting: SpeechConfigSetting,
      value: string,
      profile: string,
      target: ProviderRequestTarget,
    ) => setSpeechConfig(setting, value, profile, target),
  );

  ipcMain.handle(
    "send-message",
    async (
      event,
      message: string,
      profile?: string,
      resumeSessionId?: string,
      history?: Array<{ role: string; content: string }>,
      attachments?: Attachment[],
      contextFolder?: string,
      runId?: string,
      modelOverride?: SessionModelOverride,
      connectionId?: string,
    ) => {
      // Each conversation has a stable runId minted by the renderer. Fall back
      // to a generated id for legacy callers so the run is still tracked.
      const chatRunId = runId || `run-${randomUUID()}`;
      const activeConnectionId = getActiveConnection().connectionId;
      const chatConnectionId = connectionId?.trim() || activeConnectionId;
      const conn = getConnectionConfig(chatConnectionId);
      if (conn.mode === "ssh" && chatConnectionId !== activeConnectionId) {
        throw new Error(
          "Select this SSH connection before sending via the legacy gateway.",
        );
      }
      const chatRunKey = `${chatConnectionId}:${chatRunId}`;
      if (conn.mode === "local" && !isGatewayRunning(profile)) {
        startGateway(profile);
      }

      if (conn.mode === "ssh" && conn.ssh) {
        // Tunnel to the dashboard (/api/* + chat WS; NOT /v1) and cache its
        // token, else the gateway api_server (/v1) — via the shared preparer
        // so all SSH paths agree on one tunnel target.
        await prepareSshTunnel(conn, profile);
      }

      // Abort only a prior run under the SAME runId (a re-send in the same
      // conversation). Sibling runs — other background sessions / agents —
      // keep streaming untouched.
      const existing = activeRuns.get(chatRunKey);
      if (existing) existing();

      let fullResponse = "";
      let chatSettled = false;
      const chatStartTime = Date.now();
      let resolveChat: (v: { response: string; sessionId?: string }) => void;
      let rejectChat!: (reason?: unknown) => void;
      const promise = new Promise<{ response: string; sessionId?: string }>(
        (res, rej) => {
          resolveChat = res;
          rejectChat = rej;
        },
      );

      // Streaming sends to `event.sender` will throw "Object has been
      // destroyed" if the renderer WebContents goes away mid-response
      // (window closed, reloaded, navigated away). Guard every send so a
      // dead sender doesn't crash the IPC handler, and abort the in-flight
      // chat the first time we see one — there's nobody listening anymore.
      // Every event carries the runId as its first arg so the renderer can
      // route it to the right conversation among several running at once.
      const safeSend = (channel: string, payload: unknown): boolean => {
        if (event.sender.isDestroyed()) return false;
        try {
          event.sender.send(channel, chatRunId, payload);
          return true;
        } catch {
          return false;
        }
      };
      const abortThisRun = (): void => {
        if (handle) abortRun();
      };
      const senderId = event.sender.id;
      let senderDestroyed = false;
      const handleSenderDestroyed = (): void => {
        senderDestroyed = true;
        abortThisRun();
      };
      event.sender.once("destroyed", handleSenderDestroyed);
      const cleanupSender = (): void => {
        if (!event.sender.isDestroyed()) {
          event.sender.removeListener("destroyed", handleSenderDestroyed);
        }
      };

      let handle: Awaited<ReturnType<typeof sendMessage>> | undefined;
      const abortRun = (): void => {
        cleanupSender();
        handle?.abort();
        chatSettled = true;
        if (activeRuns.get(chatRunKey) === abortRun)
          activeRuns.delete(chatRunKey);
        resolveChat({ response: fullResponse });
      };
      // A transport can reject before sendMessage returns its handle.
      void promise.catch(() => undefined);
      try {
        handle = await sendMessage(
          message,
          {
            onChunk: (chunk) => {
              fullResponse += chunk;
              if (!safeSend("chat-chunk", chunk)) {
                // Renderer is gone — stop generating and resolve with what we
                // have so the awaiting promise doesn't leak.
                abortThisRun();
              }
            },
            onReasoningChunk: (chunk) => {
              // Forward reasoning/thinking tokens on a dedicated channel so
              // the renderer can render the thinking bubble live during the
              // stream rather than waiting for a focus-change refresh (#352).
              // Same renderer-gone abort guard as the content channel.
              if (!safeSend("chat-reasoning-chunk", chunk)) {
                abortThisRun();
              }
            },
            onDone: (sessionId) => {
              chatSettled = true;
              cleanupSender();
              if (activeRuns.get(chatRunKey) === abortRun)
                activeRuns.delete(chatRunKey);
              try {
                persistPromptImageAttachments(sessionId, message, attachments);
              } catch (err) {
                console.warn(
                  "[sessions] Failed to persist prompt image attachments:",
                  err,
                );
              }
              safeSend("chat-done", sessionId || "");
              resolveChat({ response: fullResponse, sessionId });
              // Desktop notification when window is not focused and response took >10s
              if (
                mainWindow &&
                !mainWindow.isFocused() &&
                Date.now() - chatStartTime > 10000
              ) {
                const preview = fullResponse
                  .replace(/[#*_`~\n]+/g, " ")
                  .trim()
                  .slice(0, 80);
                new Notification({
                  title: APP_NAME,
                  body: preview || "Response ready",
                }).show();
              }
            },
            onSessionStarted: (sessionId) => {
              safeSend("chat-session-started", sessionId);
            },
            onError: (error) => {
              chatSettled = true;
              cleanupSender();
              if (activeRuns.get(chatRunKey) === abortRun)
                activeRuns.delete(chatRunKey);
              safeSend("chat-error", error);
              rejectChat(new Error(error));
              // Notify on error too if window not focused
              if (mainWindow && !mainWindow.isFocused()) {
                new Notification({
                  title: `${APP_NAME} — Error`,
                  body: error.slice(0, 100),
                }).show();
              }
            },
            onToolProgress: (tool) => {
              safeSend("chat-tool-progress", tool);
            },
            onToolEvent: (toolEvent) => {
              safeSend("chat-tool-event", toolEvent);
            },
            onUsage: (usage) => {
              safeSend("chat-usage", usage);
            },
            onClarify: (req) => {
              safeSend("chat-clarify-request", req);
            },
            onRequestCancelled: (req) => {
              safeSend("chat-request-cancelled", req);
            },
            onApproval: (req) => {
              // Office one-chat omits runId and has no approval UI.
              if (!runId) return false;
              if (
                !bindPendingApproval(req.requestId, {
                  ownerId: senderId,
                  runId: chatRunId,
                })
              ) {
                return false;
              }
              return safeSend("chat-approval-request", req);
            },
          },
          profile,
          resumeSessionId,
          history,
          attachments,
          contextFolder,
          modelOverride,
          conn,
          chatConnectionId,
        );
      } catch (error) {
        cleanupSender();
        throw error;
      }

      if (senderDestroyed) {
        abortRun();
        rejectChat(new Error("Chat renderer closed before the run started."));
        return promise;
      }
      if (!chatSettled) activeRuns.set(chatRunKey, abortRun);
      return promise;
    },
  );

  ipcMain.handle(
    "abort-chat",
    (_event, runId?: string, connectionId?: string) => {
      // Abort one run when given its id; with no id (legacy callers) abort all.
      if (runId) {
        const activeConnectionId = getActiveConnection().connectionId;
        const runKey = `${connectionId?.trim() || activeConnectionId}:${runId}`;
        activeRuns.get(runKey)?.();
        activeRuns.delete(runKey);
        return;
      }
      for (const abort of activeRuns.values()) abort();
      activeRuns.clear();
    },
  );

  ipcMain.handle(
    "record-session-location",
    (_event, location: SessionLocation) => recordSessionLocation(location),
  );

  // Renderer's answer to an inline clarify card. Resolves the pending gateway
  // request for this request_id, which forwards the answer to `clarify.respond`.
  ipcMain.handle(
    "clarify-respond",
    (_event, payload: { requestId: string; answer: string }) => {
      return resolvePendingClarify(
        payload?.requestId ?? "",
        payload?.answer ?? "",
      );
    },
  );

  ipcMain.handle(
    "approval-respond",
    async (
      _event,
      payload:
        | { requestId?: unknown; choice?: unknown; runId?: unknown }
        | undefined,
    ) => {
      return resolvePendingApproval(
        typeof payload?.requestId === "string" ? payload.requestId : "",
        payload?.choice,
        {
          ownerId: _event.sender.id,
          runId: typeof payload?.runId === "string" ? payload.runId : "",
        },
      );
    },
  );

  // Renderer-driven clipboard write (issue #298 — "Copy entire chat").
  // Routed through the main process so it doesn't depend on the renderer's
  // document being focused, which the navigator.clipboard API requires.
  ipcMain.handle("copy-to-clipboard", (_event, text: string) => {
    clipboard.writeText(typeof text === "string" ? text : "");
  });

  // Media — render agent-generated images and save them to disk (#299).
  ipcMain.handle("read-media-file", (_event, filePath: string) =>
    readMediaForCurrentConnection(filePath),
  );
  ipcMain.handle("save-media-file", async (event, src: string, name: string) =>
    saveMedia(
      await resolveMediaForSave(src),
      name,
      BrowserWindow.fromWebContents(event.sender),
    ),
  );
  ipcMain.handle("media-file-exists", (_event, filePath: string) =>
    mediaFileExistsForCurrentConnection(filePath),
  );

  // Native right-click menu for a rendered media element (#299): "Open"
  // hands the file to the OS default handler (or a web URL to the browser),
  // "Save as…" writes a copy elsewhere. Labels are passed in from the
  // renderer so the menu honours the active UI locale.
  ipcMain.on(
    "show-media-menu",
    (
      event,
      src: string,
      name: string,
      labels: { open: string; saveAs: string },
    ) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || !src) return;
      const isUrl = /^https?:\/\//i.test(src);
      const isData = src.startsWith("data:");
      const template: Electron.MenuItemConstructorOptions[] = [];
      template.push({
        label: labels.open,
        click: () => {
          if (isUrl) {
            openExternalUrl(src);
            return;
          }

          const target = isData ? materializeDataUrlToTemp(src, name) : src;
          if (!target) return;
          shell.openPath(target).then((err) => {
            if (err) console.error("[media] open failed:", err);
          });
        },
      });
      template.push({
        label: labels.saveAs,
        click: () => {
          void saveMedia(src, name, win);
        },
      });
      Menu.buildFromTemplate(template).popup({ window: win });
    },
  );

  // Attachment staging — for pasted blobs that have no filesystem origin.
  ipcMain.handle(
    "stage-attachment",
    (_event, sessionId: string, filename: string, base64Bytes: string) => {
      return stageAttachment(sessionId, filename, base64Bytes);
    },
  );
  ipcMain.handle("clear-staged-attachments", (_event, sessionId: string) => {
    clearStagedAttachments(sessionId);
  });

  // Model discovery — fetch the provider's /v1/models for autocomplete.
  ipcMain.handle(
    "discover-provider-models",
    (
      _event,
      provider: string,
      baseUrl: string | undefined,
      apiKey: string | undefined,
      profile?: string,
      target?: ProviderRequestTarget,
    ) => {
      const conn = providerConnection(target);
      if (conn.mode === "remote") {
        return discoverModelsRemote(provider, baseUrl, profile, conn);
      }
      return discoverProviderModels(provider, baseUrl, apiKey, profile);
    },
  );

  // Authoritative context-window size for the active model (issues #597/#918).
  // Remote/SSH connections consult their own active config first; local and
  // missing-override paths retain provider /models discovery. Returns null
  // when unavailable so the renderer falls back to its heuristic.
  ipcMain.handle(
    "get-model-context-window",
    (
      _event,
      provider: string,
      model: string,
      baseUrl: string | undefined,
      profile?: string,
    ) => {
      const fallback = (): Promise<number | null> =>
        getModelContextWindow(provider, model, baseUrl, undefined, profile);
      const conn = getConnectionConfig();
      if (conn.mode === "remote") {
        return withRemoteDashboard(
          conn,
          () =>
            resolveActiveModelContextWindow(
              model,
              () => remoteGetModelConfig(conn),
              fallback,
            ),
          fallback,
        );
      }
      if (conn.mode === "ssh" && conn.ssh) {
        const sshProfile = activeSshProfile(profile);
        const sshFallback = (): Promise<number | null> =>
          resolveActiveModelContextWindow(
            model,
            () => sshGetModelConfig(conn.ssh!, sshProfile),
            fallback,
          );
        return withSshDashboardSessions(
          conn,
          (config) =>
            resolveActiveModelContextWindow(
              model,
              () => remoteGetModelConfig(config),
              sshFallback,
            ),
          sshFallback,
          sshProfile,
        );
      }
      return fallback();
    },
  );

  // Gateway
  ipcMain.handle("gateway-command-status", async (_event, profile?: string) =>
    getConnectionConfig().mode === "remote"
      ? remoteGatewayCommandStatus(profile)
      : { pending: false },
  );
  ipcMain.handle(
    "remote-gateway-action",
    async (_event, action: unknown, profile?: string) => {
      if (
        getConnectionConfig().mode !== "remote" ||
        (action !== "start" && action !== "stop" && action !== "restart")
      ) {
        return {
          success: false,
          error: "Remote gateway action is unavailable for this connection.",
          failureKind: "failed",
        };
      }
      return remoteGatewayAction(action, profile);
    },
  );
  ipcMain.handle(
    "gateway-command-pending",
    async (_event, profile?: string) => {
      return getConnectionConfig().mode === "remote"
        ? remoteGatewayCommandPending(profile)
        : false;
    },
  );
  ipcMain.handle("start-gateway", async (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) {
      await sshStartGateway(conn.ssh);
      return { success: true, running: true };
    }
    if (conn.mode === "remote") {
      // The remote server runs its own gateway; ask the dashboard to start it.
      // Never fall through to `startGateway()` — that would spawn a
      // non-existent local hermes-agent (issue #266).
      const result = await remoteStartGateway(profile);
      return {
        success: result.success,
        running: result.success,
        ...(!result.success ? { error: result.error } : {}),
      };
    }
    return startGatewayDetailed();
  });
  ipcMain.handle("stop-gateway", async (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) {
      await sshStopGateway(conn.ssh);
      return true;
    }
    if (conn.mode === "remote") {
      const result = await remoteStopGateway(profile);
      if (!result.success) throw new Error(result.error);
      return true;
    }
    // No profile argument → stops the active profile's gateway, leaving any
    // other profiles' gateways running.
    if (!stopGateway(undefined, true)) {
      throw new Error(
        "This gateway is managed outside Hermes One. Stop it with the Hermes CLI or its service manager.",
      );
    }
    return true;
  });
  ipcMain.handle("restart-gateway", async (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) {
      await sshStopGateway(conn.ssh);
      await sshStartGateway(conn.ssh);
      return sshGatewayStatus(conn.ssh);
    }
    if (conn.mode === "remote") {
      const result = await remoteRestartGateway(profile);
      if (!result.success) throw new Error(result.error);
      return true;
    }
    return restartGateway(profile);
  });
  ipcMain.handle("gateway-status", (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) return sshGatewayStatus(conn.ssh);
    if (conn.mode === "remote") return remoteGatewayStatus(profile);
    return isGatewayRunning();
  });

  // Keep the native window appearance in step with the app's theme so the
  // macOS sidebar vibrancy material is dark under a dark theme (and light under
  // a light one) instead of following the system appearance — which is what
  // made a dark theme on a light-mode Mac render a milky sidebar. "system" is
  // passed through for the "System" theme so its `prefers-color-scheme` still
  // tracks the OS. See the renderer's ThemeProvider.
  ipcMain.handle("set-native-appearance", (_event, source: unknown) => {
    if (source === "dark" || source === "light" || source === "system") {
      nativeTheme.themeSource = source;
    }
  });

  ipcMain.handle("get-spell-checker-info", (event) => {
    const spellcheckSession = event.sender.session;
    const available = [...spellcheckSession.availableSpellCheckerLanguages];
    const availableByLowercase = new Map(
      available.map((language) => [language.toLowerCase(), language]),
    );
    const system: string[] = [];
    for (const preferred of app.getPreferredSystemLanguages()) {
      const normalized = preferred.toLowerCase();
      const exact = availableByLowercase.get(normalized);
      const base = normalized.split("-")[0];
      const regional = available.find((language) =>
        language.toLowerCase().startsWith(`${base}-`),
      );
      const match = exact || regional;
      if (match && !system.includes(match)) system.push(match);
    }
    return {
      available,
      selected: spellcheckSession.getSpellCheckerLanguages(),
      system,
    };
  });

  ipcMain.handle("set-spell-checker-languages", (event, value: unknown) => {
    const spellcheckSession = event.sender.session;
    const available = new Set(spellcheckSession.availableSpellCheckerLanguages);
    const languages = Array.isArray(value)
      ? Array.from(
          new Set(
            value.filter(
              (item): item is string =>
                typeof item === "string" && available.has(item),
            ),
          ),
        )
      : [];
    spellcheckSession.setSpellCheckerLanguages(languages);
    return languages;
  });

  // Dashboard/WebSocket transport probe. This is intentionally separate from
  // the current chat path while we validate the ordered event stream.
  ipcMain.handle(
    "dashboard-status",
    (_event, profile?: string, connectionId?: unknown) =>
      getDashboardStatus(profile, connectionId).then(publicDashboardStatus),
  );
  ipcMain.handle(
    "fresh-dashboard-ws-url",
    (
      _event,
      profile?: string,
      connectionId?: unknown,
      existingOnly?: unknown,
    ) =>
      freshDashboardWebSocketUrl(profile, connectionId, existingOnly === true),
  );
  ipcMain.handle(
    "start-dashboard",
    (
      _event,
      profile?: string,
      connectionId?: unknown,
      expectedRevision?: string,
    ) =>
      startDashboard(profile, connectionId, expectedRevision).then(
        publicDashboardStatus,
      ),
  );
  ipcMain.handle("stop-dashboard", (_event, profile?: string) =>
    stopDashboard(profile),
  );
  ipcMain.handle(
    "delegation-auto-resume",
    (_event, target: ProfileEditorTarget, enabled?: boolean) =>
      delegationAutoResume(target, enabled),
  );

  // Platform toggles (config.yaml platforms section)
  ipcMain.handle("get-platform-enabled", (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh)
      return sshGetPlatformEnabled(conn.ssh, profile);
    return getPlatformEnabled(profile);
  });
  ipcMain.handle(
    "set-platform-enabled",
    async (_event, platform: string, enabled: boolean, profile?: string) => {
      const conn = getConnectionConfig();
      if (conn.mode === "ssh" && conn.ssh) {
        await sshSetPlatformEnabled(conn.ssh, platform, enabled, profile);
        return true;
      }
      setPlatformEnabled(platform, enabled, profile);
      // Restart gateway so it picks up the new platform config
      if (isGatewayRunning(profile)) {
        restartGateway(profile);
      }
      return true;
    },
  );

  ipcMain.handle(
    "get-messaging-platforms",
    async (_event, profile?: string) => {
      const conn = getConnectionConfig();
      if (conn.mode === "remote") {
        return fetchRemoteMessagingPlatforms(profile);
      }
      if (conn.mode === "ssh" && conn.ssh) {
        const [envData, enabled, running, platformToolsets] = await Promise.all(
          [
            sshReadEnv(conn.ssh, profile),
            sshGetPlatformEnabled(conn.ssh, profile),
            sshGatewayStatus(conn.ssh),
            sshGetPlatformToolsets(conn.ssh, profile),
          ],
        );
        return buildDesktopMessagingPlatforms(
          envData,
          enabled,
          running,
          platformToolsets,
        );
      }
      const running = isGatewayRunning(profile);
      return buildDesktopMessagingPlatforms(
        readEnv(profile),
        getPlatformEnabled(profile),
        running,
        getPlatformToolsets(profile),
        readLocalGatewayPlatformStates(profile, running),
      );
    },
  );

  ipcMain.handle(
    "update-messaging-platform",
    async (_event, platform: string, update, profile?: string) => {
      const conn = getConnectionConfig();
      if (conn.mode === "remote") {
        return updateRemoteMessagingPlatform(platform, update, profile);
      }
      if (conn.mode === "ssh" && conn.ssh) {
        await applyMessagingPlatformUpdate(
          platform,
          update,
          (key, value) => sshSetEnvValue(conn.ssh!, key, value, profile),
          (key, enabled) =>
            sshSetPlatformEnabled(conn.ssh!, key, enabled, profile),
          (platformKey, toolsetKey, enabled) =>
            sshSetMessagingPlatformToolsetEnabled(
              conn.ssh!,
              platformKey,
              toolsetKey,
              enabled,
              profile,
            ),
        );
        return { ok: true, platform };
      }
      await applyMessagingPlatformUpdate(
        platform,
        update,
        (key, value) => setEnvValue(key, value, profile),
        (key, enabled) => setPlatformEnabled(key, enabled, profile),
        (platformKey, toolsetKey, enabled) =>
          setMessagingPlatformToolsetEnabled(
            platformKey,
            toolsetKey,
            enabled,
            profile,
          ),
      );
      if (isGatewayRunning(profile)) {
        restartGateway(profile);
      }
      return { ok: true, platform };
    },
  );

  ipcMain.handle(
    "test-messaging-platform",
    async (_event, platform: string, profile?: string) => {
      const conn = getConnectionConfig();
      if (conn.mode === "remote") {
        return testRemoteMessagingPlatform(platform, profile);
      }
      if (conn.mode === "ssh" && conn.ssh) {
        const [envData, enabled, running, platformToolsets] = await Promise.all(
          [
            sshReadEnv(conn.ssh, profile),
            sshGetPlatformEnabled(conn.ssh, profile),
            sshGatewayStatus(conn.ssh),
            sshGetPlatformToolsets(conn.ssh, profile),
          ],
        );
        return testDesktopMessagingPlatform(
          platform,
          buildDesktopMessagingPlatforms(
            envData,
            enabled,
            running,
            platformToolsets,
          ),
        );
      }
      const running = isGatewayRunning(profile);
      return testDesktopMessagingPlatform(
        platform,
        buildDesktopMessagingPlatforms(
          readEnv(profile),
          getPlatformEnabled(profile),
          running,
          getPlatformToolsets(profile),
          readLocalGatewayPlatformStates(profile, running),
        ),
      );
    },
  );

  // Sessions
  ipcMain.handle(
    "list-sessions",
    (
      _event,
      limit?: number,
      offset?: number,
      connectionId?: string,
      profile?: string,
    ) => {
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteListSessions(
          scopedRemoteSessionConfig(conn, scopedProfile),
          limit,
          offset,
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) => remoteListSessions(config, limit, offset),
          () => sshListSessions(conn.ssh!, limit, offset, scopedProfile),
          scopedProfile,
        );
      return listSessions(limit, offset, scopedProfile);
    },
  );

  // Server-side token/cost totals of one session. Remote only: a local chat
  // gets live usage events, and the totals are not stored in a form we read.
  ipcMain.handle(
    "get-session-usage",
    (_event, sessionId: string, connectionId?: string, profile?: string) => {
      const conn = sessionConnection(connectionId);
      if (conn.mode !== "remote") return null;
      return remoteGetSessionUsage(conn, sessionId, activeSshProfile(profile));
    },
  );
  ipcMain.handle(
    "get-session-messages",
    (_event, sessionId: string, connectionId?: string, profile?: string) => {
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteGetSessionMessages(
          scopedRemoteSessionConfig(conn, scopedProfile),
          sessionId,
        ).then((items) =>
          applySessionLocalOverlays(sessionId, items, undefined, scopedProfile),
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) =>
            remoteGetSessionMessages(config, sessionId).then((items) =>
              applySessionLocalOverlays(
                sessionId,
                items,
                undefined,
                scopedProfile,
              ),
            ),
          () =>
            sshGetSessionMessages(conn.ssh, sessionId, scopedProfile).then(
              (items) =>
                applySessionLocalOverlays(
                  sessionId,
                  items,
                  undefined,
                  scopedProfile,
                ),
            ),
          scopedProfile,
        );
      return getSessionMessages(sessionId, scopedProfile);
    },
  );

  ipcMain.handle(
    "record-session-continuation",
    (_event, sessionId: string, items: DesktopSessionContinuationItem[]) => {
      persistSessionContinuation(sessionId, items);
      return true;
    },
  );

  ipcMain.handle(
    "record-session-local-error",
    (_event, sessionId: string, error: DesktopSessionLocalError) => {
      persistSessionLocalError(sessionId, error?.error, error?.userContent);
      return true;
    },
  );

  // Per-session linked working folder (issue #27): a desktop-only binding
  // persisted in the local state.db so a re-opened session restores its folder.
  ipcMain.handle("get-session-context-folder", (_event, sessionId: string) => {
    return getSessionContextFolder(sessionId);
  });

  ipcMain.handle(
    "set-session-context-folder",
    (_event, sessionId: string, folder: string | null) => {
      setSessionContextFolder(sessionId, folder);
      return true;
    },
  );

  ipcMain.handle(
    "list-recent-session-context-folders",
    (_event, limit?: number) => {
      const lim = typeof limit === "number" && limit > 0 ? limit : 20;
      const folders = getRecentSessionContextFolders(lim);
      if (folders.length < lim) {
        const cached = listCachedSessions(100);
        const seen = new Set(folders);
        for (const s of cached) {
          if (s.contextFolder && !seen.has(s.contextFolder)) {
            seen.add(s.contextFolder);
            folders.push(s.contextFolder);
            if (folders.length >= lim) break;
          }
        }
      }
      return folders;
    },
  );

  // Per-session model/provider selected from the in-chat picker. This is a
  // desktop-only routing binding and intentionally stores no API keys.
  ipcMain.handle("get-session-model-override", (_event, sessionId: string) => {
    return getSessionModelOverride(sessionId);
  });

  ipcMain.handle(
    "set-session-model-override",
    (_event, sessionId: string, override: SessionModelOverride | null) => {
      setSessionModelOverride(sessionId, override);
      return true;
    },
  );

  ipcMain.handle(
    "delete-session",
    (_event, sessionId: string, connectionId?: string, profile?: string) => {
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteDeleteSession(
          scopedRemoteSessionConfig(conn, scopedProfile),
          sessionId,
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) => remoteDeleteSession(config, sessionId),
          () => sshDeleteSession(conn.ssh!, sessionId, scopedProfile),
          scopedProfile,
        );
      return deleteSession(sessionId, scopedProfile);
    },
  );

  ipcMain.handle(
    "delete-sessions",
    (_event, sessionIds: string[], connectionId?: string, profile?: string) => {
      const ids = Array.isArray(sessionIds) ? sessionIds : [];
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteDeleteSessions(
          scopedRemoteSessionConfig(conn, scopedProfile),
          ids,
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) => remoteDeleteSessions(config, ids),
          () => sshDeleteSessions(conn.ssh!, ids, scopedProfile),
          scopedProfile,
        );
      return deleteSessions(ids, scopedProfile);
    },
  );

  // Profiles: captured scope fences queued renderer actions and async SSH follow-ups.
  ipcMain.handle(
    "list-profiles",
    async (_event, target?: ProfileEditorTarget) => {
      const { connection: conn } = resolveProfileEditorTarget(
        undefined,
        target,
      );
      if (conn.mode === "remote") {
        const id = target?.connectionId || getActiveConnection().connectionId;
        return remoteListProfiles(getRemoteSelectedProfile(id, conn), conn);
      }
      if (conn.mode === "ssh" && conn.ssh) {
        const active = getActiveProfileNameSync();
        const list = await sshListProfiles(conn.ssh);
        return list.map((p) => ({
          ...p,
          id: p.name,
          isActive: p.name === active,
        }));
      }
      return listProfiles();
    },
  );
  ipcMain.handle(
    "create-profile",
    (
      _event,
      name: string,
      cloneFrom: string | null,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn } = resolveProfileEditorTarget(
        undefined,
        target,
      );
      if (conn.mode === "remote") {
        if (!target)
          throw new Error(
            "Remote profile creation requires an explicit target.",
          );
        return remoteCreateProfile(name, cloneFrom, conn);
      }
      if (conn.mode === "ssh" && conn.ssh)
        return sshCreateProfile(conn.ssh, name, cloneFrom);
      return createProfile(name, cloneFrom);
    },
  );
  ipcMain.handle(
    "delete-profile",
    (_event, name: string, target?: ProfileEditorTarget) => {
      const { connection: conn } = resolveProfileEditorTarget(
        undefined,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshDeleteProfile(conn.ssh, name);
      if (conn.mode !== "local")
        return {
          success: false,
          error:
            "Profile deletion is unavailable for this connection. Use the connected server's profile controls.",
        };
      return deleteProfileWithSync(name);
    },
  );
  ipcMain.handle(
    "set-active-profile",
    async (_event, name: string, target?: ProfileEditorTarget) => {
      const { connection: conn } = resolveProfileEditorTarget(
        undefined,
        target,
      );
      if (!isValidProfileName(name)) throw new Error(PROFILE_NAME_ERROR);
      if (conn.mode === "remote") {
        if (!target)
          throw new Error(
            "Remote profile selection requires an explicit target.",
          );
        setRemoteSelectedProfile(target.connectionId, conn, name);
        notifyProfileSwitched();
        return true;
      }
      setActiveProfile(name);
      notifyProfileSwitched();
      if (conn.mode === "ssh" && conn.ssh) {
        if (!(await sshGatewayStatus(conn.ssh, name))) {
          // Revalidate after status awaits so an obsolete UI cannot start a new target.
          resolveProfileEditorTarget(undefined, target);
          await sshStartGateway(conn.ssh, name);
        }
      } else if (!isGatewayRunning(name)) startGateway(name);
      return true;
    },
  );

  // Appearance is desktop-only. Remote rows never read or mutate local metadata.
  ipcMain.handle(
    "set-profile-color",
    (_event, name: string, color: string, target?: ProfileEditorTarget) => {
      const { connection } = resolveProfileEditorTarget(name, target);
      if (connection.mode === "remote")
        throw new Error("Remote profile appearance is unavailable.");
      return setProfileColor(name, color);
    },
  );
  ipcMain.handle(
    "set-profile-name",
    (_event, id: string, name: string, target?: ProfileEditorTarget) => {
      const { connection } = resolveProfileEditorTarget(id, target);
      if (connection.mode !== "local")
        return {
          success: false,
          error: "Agent renaming is only supported for local profiles",
        };
      return setProfileName(id, name);
    },
  );
  ipcMain.handle(
    "set-profile-avatar",
    (_event, name: string, dataUrl: string, target?: ProfileEditorTarget) => {
      const { connection } = resolveProfileEditorTarget(name, target);
      if (connection.mode === "remote")
        throw new Error("Remote profile appearance is unavailable.");
      return setProfileAvatar(name, dataUrl);
    },
  );
  ipcMain.handle(
    "remove-profile-avatar",
    (_event, name: string, target?: ProfileEditorTarget) => {
      const { connection } = resolveProfileEditorTarget(name, target);
      if (connection.mode === "remote")
        throw new Error("Remote profile appearance is unavailable.");
      return removeProfileAvatar(name);
    },
  );

  // Profile wallets are desktop-local and profile-scoped. The renderer only
  // receives public wallet metadata, plus a one-time recovery phrase immediately
  // after create/import.
  ipcMain.handle("list-wallets", (_event, profile?: string) =>
    listWallets(profile),
  );
  ipcMain.handle("create-wallet", (_event, profile?: string, name?: string) =>
    createWallet(profile, name),
  );
  ipcMain.handle("import-wallet", (_event, input: ImportWalletInput) =>
    importWallet(input),
  );
  ipcMain.handle(
    "rename-wallet",
    (_event, profile: string | undefined, id: string, name: string) =>
      renameWallet(profile, id, name),
  );
  ipcMain.handle(
    "delete-wallet",
    (_event, profile: string | undefined, id: string) =>
      deleteWallet(profile, id),
  );

  // Custom (OpenAI-compatible) providers are desktop-local and profile-scoped.
  // This store owns provider identity (name + base URL) so a configured
  // provider renders as a card independent of whether a model is added yet; the
  // key still lives in the profile `.env` and models in `models.json`.
  ipcMain.handle("list-custom-providers", (_event, profile?: string) =>
    listCustomProviders(profile),
  );
  ipcMain.handle(
    "upsert-custom-provider",
    (
      _event,
      profile: string | undefined,
      input: { name: string; baseUrl: string },
    ) => {
      const record = upsertCustomProvider(profile, input);
      notifyCustomProvidersChanged();
      return record;
    },
  );
  ipcMain.handle(
    "remove-custom-provider",
    (_event, profile: string | undefined, name: string) => {
      removeCustomProvider(profile, name);
      notifyCustomProvidersChanged();
    },
  );
  // Cloud wallets provisioned by the backend for the profile's linked agent.
  // Read-only here; the desktop no longer mints wallets locally.
  ipcMain.handle("wallet-sync", (_event, profile?: string) =>
    syncWalletsForProfile(profile),
  );
  // Backend-driven wallet ops used by the Office's space representatives
  // (bank tellers): balances and provisioning both live server-side.
  ipcMain.handle(
    "wallet-portfolio",
    (_event, profile: string | undefined, walletId: string) =>
      getWalletPortfolio(profile, walletId),
  );
  ipcMain.handle("wallet-provision", (_event, profile?: string) =>
    provisionAgentWallet(profile),
  );
  ipcMain.handle("get-token-balances", (_event, address: string) =>
    getTokenBalances(address),
  );

  ipcMain.handle(
    "get-profile-editor-target",
    (_event, profile?: string, connectionId?: string) =>
      captureProfileEditorTarget(profile, connectionId),
  );

  // Memory
  ipcMain.handle(
    "read-memory",
    (_event, requestedProfile?: string, target?: ProfileEditorTarget) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshReadMemory(conn.ssh, profile);
      if (conn.mode === "remote") return remoteReadMemory(profile, conn);
      return readMemory(profile);
    },
  );
  ipcMain.handle(
    "add-memory-entry",
    (
      _event,
      content: string,
      requestedProfile?: string,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshAddMemoryEntry(conn.ssh, content, profile);
      if (conn.mode === "remote") {
        return { success: false, error: REMOTE_MEMORY_READ_ONLY_ERROR };
      }
      return addMemoryEntry(content, profile);
    },
  );
  ipcMain.handle(
    "update-memory-entry",
    (
      _event,
      index: number,
      content: string,
      requestedProfile?: string,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshUpdateMemoryEntry(conn.ssh, index, content, profile);
      if (conn.mode === "remote") {
        return { success: false, error: REMOTE_MEMORY_READ_ONLY_ERROR };
      }
      return updateMemoryEntry(index, content, profile);
    },
  );
  ipcMain.handle(
    "remove-memory-entry",
    (
      _event,
      index: number,
      requestedProfile?: string,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshRemoveMemoryEntry(conn.ssh, index, profile);
      if (conn.mode === "remote") return false;
      return removeMemoryEntry(index, profile);
    },
  );
  ipcMain.handle(
    "write-user-profile",
    (
      _event,
      content: string,
      requestedProfile?: string,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshWriteUserProfile(conn.ssh, content, profile);
      if (conn.mode === "remote") {
        return { success: false, error: REMOTE_MEMORY_READ_ONLY_ERROR };
      }
      return writeUserProfile(content, profile);
    },
  );

  // Soul
  ipcMain.handle(
    "read-soul",
    (_event, requestedProfile?: string, target?: ProfileEditorTarget) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshReadSoul(conn.ssh, profile);
      if (conn.mode === "remote") return remoteReadSoul(profile, conn);
      return readSoul(profile);
    },
  );
  ipcMain.handle(
    "write-soul",
    (
      _event,
      content: string,
      requestedProfile?: string,
      target?: ProfileEditorTarget,
    ) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshWriteSoul(conn.ssh, content, profile);
      if (conn.mode === "remote")
        return remoteWriteSoul(content, profile, conn);
      return writeSoul(content, profile);
    },
  );
  ipcMain.handle(
    "reset-soul",
    (_event, requestedProfile?: string, target?: ProfileEditorTarget) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshResetSoul(conn.ssh, profile);
      if (conn.mode === "remote")
        throw new Error("Soul reset is unavailable in remote mode.");
      return resetSoul(profile);
    },
  );

  // Tools
  ipcMain.handle("get-toolsets", (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh)
      return sshGetToolsets(conn.ssh, profile);
    return getToolsets(profile);
  });
  ipcMain.handle(
    "set-toolset-enabled",
    (_event, key: string, enabled: boolean, profile?: string) => {
      const conn = getConnectionConfig();
      if (conn.mode === "ssh" && conn.ssh)
        return sshSetToolsetEnabled(conn.ssh, key, enabled, profile);
      return setToolsetEnabled(key, enabled, profile);
    },
  );

  // Skills. Remote (HTTP) mode routes to the dashboard's /api/skills* —
  // falling through to the local CLI there showed (and mutated) the LOCAL
  // machine's skills while connected to a remote (#578's report). Bundled
  // skills stay local in remote mode: that list is the shipped catalog, not
  // per-machine state.
  ipcMain.handle("list-installed-skills", (_event, profile?: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh)
      return sshListInstalledSkills(conn.ssh, profile);
    if (conn.mode === "remote")
      return remoteListInstalledSkills(activeSshProfile(profile));
    return listInstalledSkills(profile);
  });
  ipcMain.handle("list-bundled-skills", () => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) return sshListBundledSkills(conn.ssh);
    return listBundledSkills();
  });
  ipcMain.handle("get-skill-content", (_event, skillPath: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh)
      return sshGetSkillContent(conn.ssh, skillPath);
    if (conn.mode === "remote")
      return remoteGetSkillContent(skillPath, activeSshProfile());
    return getSkillContent(skillPath);
  });
  ipcMain.handle(
    "install-skill",
    (_event, identifier: string, _profile?: string) => {
      const conn = getConnectionConfig();
      if (conn.mode === "ssh" && conn.ssh)
        return sshInstallSkill(conn.ssh, identifier);
      if (conn.mode === "remote")
        return remoteInstallSkill(identifier, activeSshProfile(_profile));
      return installSkill(identifier, _profile);
    },
  );
  ipcMain.handle(
    "uninstall-skill",
    (_event, name: string, _profile?: string) => {
      const conn = getConnectionConfig();
      if (conn.mode === "ssh" && conn.ssh)
        return sshUninstallSkill(conn.ssh, name);
      if (conn.mode === "remote")
        return remoteUninstallSkill(name, activeSshProfile(_profile));
      return uninstallSkill(name, _profile);
    },
  );

  // Session cache (fast local cache with generated titles)
  ipcMain.handle(
    "list-cached-sessions",
    (
      _event,
      limit?: number,
      offset?: number,
      connectionId?: string,
      profile?: string,
    ) => {
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteListCachedSessions(
          scopedRemoteSessionConfig(conn, scopedProfile),
          limit,
          offset,
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) => remoteListCachedSessions(config, limit, offset),
          () => sshListCachedSessions(conn.ssh!, limit, offset, scopedProfile),
          scopedProfile,
        );
      return listCachedSessions(limit, offset, scopedProfile);
    },
  );
  ipcMain.handle(
    "sync-session-cache",
    (_event, connectionId?: string, profile?: string) => {
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteListCachedSessions(
          scopedRemoteSessionConfig(conn, scopedProfile),
          50,
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) => remoteListCachedSessions(config, 50),
          () => sshListCachedSessions(conn.ssh!, 50, 0, scopedProfile),
          scopedProfile,
        );
      try {
        return syncSessionCache(scopedProfile);
      } catch (error) {
        console.error("sync-session-cache failed; using local cache", error);
        return listCachedSessions(50, 0, scopedProfile);
      }
    },
  );
  ipcMain.handle(
    "update-session-title",
    (
      _event,
      sessionId: string,
      title: string,
      connectionId?: string,
      profile?: string,
    ) => {
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteUpdateSessionTitle(
          scopedRemoteSessionConfig(conn, scopedProfile),
          sessionId,
          title,
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) => remoteUpdateSessionTitle(config, sessionId, title),
          undefined,
          scopedProfile,
        );
      return updateSessionTitle(sessionId, title, scopedProfile);
    },
  );

  // Session search
  ipcMain.handle(
    "search-sessions",
    (
      _event,
      query: string,
      limit?: number,
      connectionId?: string,
      profile?: string,
    ) => {
      const conn = sessionConnection(connectionId);
      const scopedProfile = activeSshProfile(profile);
      if (conn.mode === "remote")
        return remoteSearchSessions(
          scopedRemoteSessionConfig(conn, scopedProfile),
          query,
          limit,
        );
      if (conn.mode === "ssh" && conn.ssh)
        return withSshDashboardSessions(
          conn,
          (config) => remoteSearchSessions(config, query, limit),
          () => sshSearchSessions(conn.ssh!, query, limit, scopedProfile),
          scopedProfile,
        );
      return searchSessions(query, limit, scopedProfile);
    },
  );

  // Credential Pool — profile-aware. When `profile` is omitted, the
  // credential pool helpers default to the currently active profile's
  // auth.json (see config.ts:authFilePath), so the renderer can pass an
  // explicit profile or rely on the active-profile fallback.
  ipcMain.handle(
    "get-credential-pool",
    (_event, profile?: string, target?: ProviderRequestTarget) => {
      const conn = providerConnection(target);
      if (conn.mode === "remote") return remoteGetCredentialPool(profile, conn);
      if (conn.mode === "ssh") return {};
      return getCredentialPool(profile);
    },
  );
  ipcMain.handle(
    "set-credential-pool",
    (
      _event,
      provider: string,
      entries: Array<Record<string, unknown>>,
      profile?: string,
      target?: ProviderRequestTarget,
    ) => {
      const conn = providerConnection(target);
      if (conn.mode === "remote")
        return remoteSetCredentialPool(provider, entries, profile, conn);
      if (conn.mode === "ssh")
        throw new Error("SSH credential pool operations are unavailable.");
      setCredentialPool(provider, entries, profile);
      return true;
    },
  );

  // Append a user-typed key as a properly-shaped credential pool
  // entry. Constructs the full upstream schema (id, label, auth_type,
  // priority, source, access_token, base_url, request_count) so the
  // engine's resolver can read it — issue #367 Bug 3.
  ipcMain.handle(
    "add-credential-pool-entry",
    (
      _event,
      provider: string,
      apiKey: string,
      label: string,
      profile?: string,
      target?: ProviderRequestTarget,
    ) => {
      const conn = providerConnection(target);
      if (conn.mode === "remote") {
        if (!target)
          throw new Error(
            "Remote credential writes require an explicit connection.",
          );
        return remoteAddCredentialPoolEntry(
          provider,
          apiKey,
          label,
          profile,
          conn,
        );
      }
      if (conn.mode === "ssh")
        throw new Error("SSH credential pool operations are unavailable.");
      return addCredentialPoolEntry(provider, apiKey, label, profile);
    },
  );

  // Models
  ipcMain.handle("list-models", () => {
    const conn = getConnectionConfig();
    if (conn.mode === "remote") {
      if (
        conn.remoteChatTransport === "legacy" &&
        getRemoteSelectedProfile(getActiveConnection().connectionId, conn) !==
          "default"
      ) {
        throw new Error(
          "Named Remote Legacy model library reads require dashboard transport.",
        );
      }
      return remoteListModels(conn);
    }
    if (conn.mode === "ssh" && conn.ssh) {
      if (conn.sshChatTransport === "legacy") {
        return sshListModels(conn.ssh);
      }
      return withSshDashboardModelLibrary(
        conn,
        (config) => remoteListModels(config),
        () => sshListModels(conn.ssh!),
        getActiveProfileNameSync(),
      );
    }
    // Pass the active profile so terminal-added `custom_providers:` entries in
    // that profile's config.yaml are merged into the library on read.
    return listModels(getActiveProfileNameSync());
  });
  ipcMain.handle(
    "add-model",
    async (
      _event,
      name: string,
      provider: string,
      model: string,
      baseUrl: string,
      contextLength?: number,
      providerLabel?: string,
    ) => {
      const conn = getConnectionConfig();
      let addedModel: Awaited<ReturnType<typeof addModel>>;
      if (conn.mode === "remote") {
        if (conn.remoteChatTransport === "legacy") {
          throw new Error(
            "Remote model library writes require dashboard transport.",
          );
        }
        // Remote/SSH library writes don't carry the context-length override
        // yet (local-mode feature for now); the local branch persists it.
        addedModel = await remoteAddModel(conn, name, provider, model, baseUrl);
      } else if (conn.mode === "ssh" && conn.ssh) {
        addedModel = await withSshDashboardModelLibrary(
          conn,
          (config) => remoteAddModel(config, name, provider, model, baseUrl),
          () => sshAddModel(conn.ssh!, name, provider, model, baseUrl),
          getActiveProfileNameSync(),
        );
      } else {
        addedModel = addModel(
          name,
          provider,
          model,
          baseUrl,
          contextLength,
          providerLabel,
        );
      }
      notifyModelLibraryChanged();
      return addedModel;
    },
  );
  ipcMain.handle("remove-model", async (_event, id: string) => {
    const conn = getConnectionConfig();
    let removed: boolean;
    if (conn.mode === "remote") {
      if (conn.remoteChatTransport === "legacy") {
        throw new Error(
          "Remote model library writes require dashboard transport.",
        );
      }
      removed = await remoteRemoveModel(conn, id);
    } else if (conn.mode === "ssh" && conn.ssh) {
      removed = await withSshDashboardModelLibrary(
        conn,
        (config) => remoteRemoveModel(config, id),
        () => sshRemoveModel(conn.ssh!, id),
        getActiveProfileNameSync(),
      );
    } else {
      removed = removeModel(id);
    }
    if (removed) notifyModelLibraryChanged();
    return removed;
  });
  ipcMain.handle(
    "update-model",
    async (
      _event,
      id: string,
      fields: Record<string, string>,
      // Context-length override travels as a separate arg (it's numeric, so it
      // can't ride inside the string-only `fields`). Local-mode only for now.
      contextLength?: number | null,
    ) => {
      const conn = getConnectionConfig();
      let updated: boolean;
      if (conn.mode === "remote") {
        if (conn.remoteChatTransport === "legacy") {
          throw new Error(
            "Remote model library writes require dashboard transport.",
          );
        }
        updated = await remoteUpdateModel(conn, id, fields);
      } else if (conn.mode === "ssh" && conn.ssh) {
        updated = await withSshDashboardModelLibrary(
          conn,
          (config) => remoteUpdateModel(config, id, fields),
          () => sshUpdateModel(conn.ssh!, id, fields),
          getActiveProfileNameSync(),
        );
      } else {
        updated = updateModel(
          id,
          contextLength === undefined ? fields : { ...fields, contextLength },
        );
      }
      if (updated) notifyModelLibraryChanged();
      return updated;
    },
  );

  // Shared model definitions — per-model-id metadata (display name, context
  // window, capabilities) reused across every provider that serves the model.
  // Local-only, mirroring the existing scoping of the context-length override
  // (the remote/SSH library paths never carried it); remote/ssh sessions get
  // inert no-op results rather than an error.
  ipcMain.handle("list-model-definitions", () => {
    const conn = getConnectionConfig();
    if (conn.mode === "remote" || conn.mode === "ssh") return [];
    return listModelDefinitions();
  });
  ipcMain.handle("get-model-definition", (_event, model: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "remote" || conn.mode === "ssh") return null;
    return getModelDefinition(model);
  });
  ipcMain.handle(
    "set-model-definition",
    (
      _event,
      model: string,
      patch: {
        name?: string;
        contextLength?: number | null;
        capabilities?: string[];
        modalities?: { input?: string[]; output?: string[] };
      },
    ) => {
      const conn = getConnectionConfig();
      if (conn.mode === "remote" || conn.mode === "ssh") return null;
      const def = setModelDefinition(model, patch);
      // The gauge/picker read the merged model shape, so a definition change is
      // a library change from the renderer's perspective.
      notifyModelLibraryChanged();
      return def;
    },
  );
  ipcMain.handle("remove-model-definition", (_event, model: string) => {
    const conn = getConnectionConfig();
    if (conn.mode === "remote" || conn.mode === "ssh") return false;
    const removed = removeModelDefinition(model);
    if (removed) notifyModelLibraryChanged();
    return removed;
  });

  // Claw3D
  ipcMain.handle("claw3d-status", () => getClaw3dStatus());

  ipcMain.handle("claw3d-setup", async (event) => {
    try {
      await setupClaw3d((progress: Claw3dSetupProgress) => {
        event.sender.send("claw3d-setup-progress", progress);
      });
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  });

  ipcMain.handle("claw3d-get-port", () => getClaw3dPort());
  ipcMain.handle("claw3d-set-port", (_event, port: number) => {
    setClaw3dPort(port);
    return true;
  });
  ipcMain.handle("claw3d-get-ws-url", () => getClaw3dWsUrl());
  ipcMain.handle("claw3d-set-ws-url", (_event, url: string) => {
    setClaw3dWsUrl(url);
    return true;
  });

  ipcMain.handle("claw3d-start-all", (_event, profile?: string) =>
    startOfficeStack(profile, {
      getActiveConnection,
      getSshTunnelGeneration,
      isGatewayRunning,
      startGateway,
      sshGatewayStatus,
      sshStartGateway,
      startSshTunnel,
      stopSshTunnel,
      sshReadRemoteApiKey,
      setSshRemoteApiKey,
      startClaw3dAll,
      stopClaw3dAll: stopClaw3d,
      waitForClaw3dReady,
    }),
  );
  ipcMain.handle("claw3d-stop-all", () => {
    stopClaw3d();
    return true;
  });
  ipcMain.handle("claw3d-get-logs", () => getClaw3dLogs());

  ipcMain.handle("claw3d-start-dev", () => startDevServer());
  ipcMain.handle("claw3d-stop-dev", () => {
    stopDevServer();
    return true;
  });
  ipcMain.handle("claw3d-start-adapter", () => startAdapter());
  ipcMain.handle("claw3d-stop-adapter", () => {
    stopAdapter();
    return true;
  });

  // Read-only work review
  ipcMain.handle(
    "get-review-target",
    (_event, connectionId: string, profile: string) =>
      getReviewTarget(connectionId, profile),
  );
  ipcMain.handle("list-review-runs", (_event, target: ReviewTarget) =>
    listReviewRuns(target),
  );
  ipcMain.handle(
    "get-review-output",
    (
      _event,
      target: ReviewTarget,
      jobId: string,
      runId: string,
      executionId: string,
    ) => getReviewOutput(target, jobId, runId, executionId),
  );
  ipcMain.handle("list-review-boards", (_event, target: ReviewTarget) =>
    listReviewBoards(target),
  );
  ipcMain.handle(
    "list-review-tasks",
    (_event, target: ReviewTarget, board: string) =>
      listReviewTasks(target, board),
  );
  ipcMain.handle(
    "get-review-task",
    (_event, target: ReviewTarget, board: string, taskId: string) =>
      getReviewTask(target, board, taskId),
  );

  // Cron Jobs
  ipcMain.handle(
    "list-cron-jobs",
    (_event, includeDisabled?: boolean, profile?: string) =>
      listCronJobs(includeDisabled, profile),
  );
  ipcMain.handle(
    "list-cron-runs",
    (
      _event,
      jobId: string,
      limit?: number,
      profile?: string,
      target?: ProfileEditorTarget,
    ) => listCronRuns(jobId, limit, profile, target),
  );
  ipcMain.handle(
    "get-cron-run-output",
    (
      _event,
      jobId: string,
      runId: string,
      profile?: string,
      target?: ProfileEditorTarget,
    ) => getCronRunOutput(jobId, runId, profile, target),
  );
  ipcMain.handle(
    "create-cron-job",
    (
      _event,
      schedule: string,
      prompt?: string,
      name?: string,
      deliver?: string,
      profile?: string,
    ) => createCronJob(schedule, prompt, name, deliver, profile),
  );
  ipcMain.handle("remove-cron-job", (_event, jobId: string, profile?: string) =>
    removeCronJob(jobId, profile),
  );
  ipcMain.handle("pause-cron-job", (_event, jobId: string, profile?: string) =>
    pauseCronJob(jobId, profile),
  );
  ipcMain.handle("resume-cron-job", (_event, jobId: string, profile?: string) =>
    resumeCronJob(jobId, profile),
  );
  ipcMain.handle(
    "trigger-cron-job",
    (_event, jobId: string, profile?: string) => triggerCronJob(jobId, profile),
  );

  // Kanban
  ipcMain.handle(
    "kanban-list-boards",
    (_event, includeArchived?: boolean, profile?: string) =>
      kanbanListBoards(includeArchived, profile),
  );
  ipcMain.handle("kanban-current-board", (_event, profile?: string) =>
    kanbanCurrentBoard(profile),
  );
  ipcMain.handle(
    "kanban-switch-board",
    (_event, slug: string, profile?: string) =>
      kanbanSwitchBoard(slug, profile),
  );
  ipcMain.handle(
    "kanban-create-board",
    (
      _event,
      slug: string,
      name?: string,
      switchAfter?: boolean,
      profile?: string,
    ) => kanbanCreateBoard(slug, name, switchAfter, profile),
  );
  ipcMain.handle(
    "kanban-remove-board",
    (_event, slug: string, hardDelete?: boolean, profile?: string) =>
      kanbanRemoveBoard(slug, hardDelete, profile),
  );
  ipcMain.handle(
    "kanban-list-tasks",
    (
      _event,
      filters?: {
        status?: string;
        assignee?: string;
        tenant?: string;
        includeArchived?: boolean;
        profile?: string;
      },
    ) => kanbanListTasks(filters || {}),
  );
  ipcMain.handle(
    "kanban-get-task",
    (_event, taskId: string, profile?: string) =>
      kanbanGetTask(taskId, profile),
  );
  ipcMain.handle(
    "kanban-create-task",
    (_event, input: CreateTaskInput, profile?: string) =>
      kanbanCreateTask(input, profile),
  );
  ipcMain.handle("select-folder", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ["openDirectory"] })
      : await dialog.showOpenDialog({ properties: ["openDirectory"] });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  // Read directory contents for worktree panel
  ipcMain.handle(
    "read-directory",
    async (
      _event,
      dirPath: string,
    ): Promise<{ name: string; isDirectory: boolean }[] | null> => {
      const conn = getConnectionConfig();
      if (conn.mode === "ssh" && conn.ssh) {
        return sshReadDirectory(conn.ssh, dirPath);
      }
      if (conn.mode === "remote") {
        return null;
      }
      try {
        const entries = await readdir(dirPath, { withFileTypes: true });
        return entries
          .map((entry) => ({
            name: entry.name,
            isDirectory: entry.isDirectory(),
          }))
          .sort(
            (a, b) =>
              Number(b.isDirectory) - Number(a.isDirectory) ||
              a.name.localeCompare(b.name),
          );
      } catch {
        return null;
      }
    },
  );

  // Read file contents for file viewer
  ipcMain.handle(
    "read-file",
    async (
      _event,
      filePath: string,
      maxBytes?: number,
    ): Promise<{ content: string; truncated: boolean } | null> => {
      try {
        const limit = maxBytes ?? 102400; // Default 100KB
        const buffer = await readFile(filePath);
        const truncated = buffer.byteLength > limit;
        const content = truncated
          ? buffer.subarray(0, limit).toString("utf-8")
          : buffer.toString("utf-8");
        return { content, truncated };
      } catch {
        return null;
      }
    },
  );

  // Open file in default application
  ipcMain.handle("open-file-in-editor", async (_event, filePath: string) => {
    try {
      await shell.openPath(filePath);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle("open-terminal", async (_event, dirPath: string) => {
    if (isRemoteOnlyMode()) return false;
    if (typeof dirPath !== "string" || dirPath.trim().length === 0)
      return false;
    try {
      const info = await stat(dirPath);
      if (!info.isDirectory()) return false;
      return await openTerminalInDirectory(dirPath);
    } catch {
      return false;
    }
  });

  // Read image file as data URL for preview
  ipcMain.handle(
    "read-image-file",
    async (_event, filePath: string): Promise<string | null> => {
      try {
        const buffer = await readFile(filePath);
        const ext = extname(filePath).toLowerCase().slice(1);
        const mimeType =
          ext === "png"
            ? "image/png"
            : ext === "jpg" || ext === "jpeg"
              ? "image/jpeg"
              : ext === "gif"
                ? "image/gif"
                : ext === "webp"
                  ? "image/webp"
                  : ext === "svg"
                    ? "image/svg+xml"
                    : ext === "bmp"
                      ? "image/bmp"
                      : ext === "ico"
                        ? "image/x-icon"
                        : "application/octet-stream";
        const base64 = buffer.toString("base64");
        return `data:${mimeType};base64,${base64}`;
      } catch {
        return null;
      }
    },
  );
  ipcMain.handle(
    "kanban-assign-task",
    (_event, taskId: string, assignee: string | null, profile?: string) =>
      kanbanAssignTask(taskId, assignee, profile),
  );
  ipcMain.handle(
    "kanban-complete-task",
    (_event, taskId: string, result?: string, profile?: string) =>
      kanbanCompleteTask(taskId, result, profile),
  );
  ipcMain.handle(
    "kanban-block-task",
    (_event, taskId: string, reason?: string, profile?: string) =>
      kanbanBlockTask(taskId, reason, profile),
  );
  ipcMain.handle(
    "kanban-unblock-task",
    (_event, taskId: string, profile?: string) =>
      kanbanUnblockTask(taskId, profile),
  );
  ipcMain.handle(
    "kanban-archive-task",
    (_event, taskId: string, profile?: string) =>
      kanbanArchiveTask(taskId, profile),
  );
  ipcMain.handle(
    "kanban-promote-task",
    (_event, taskId: string, profile?: string) =>
      kanbanPromoteTask(taskId, profile),
  );
  ipcMain.handle(
    "kanban-schedule-task",
    (_event, taskId: string, reason?: string, profile?: string) =>
      kanbanScheduleTask(taskId, reason, profile),
  );
  ipcMain.handle(
    "kanban-specify-task",
    (_event, taskId: string, profile?: string) =>
      kanbanSpecifyTask(taskId, profile),
  );
  ipcMain.handle(
    "kanban-reclaim-task",
    (_event, taskId: string, reason?: string, profile?: string) =>
      kanbanReclaimTask(taskId, reason, profile),
  );
  ipcMain.handle(
    "kanban-comment-task",
    (_event, taskId: string, body: string, profile?: string) =>
      kanbanCommentTask(taskId, body, profile),
  );
  ipcMain.handle(
    "kanban-dispatch-once",
    (_event, dryRun?: boolean, profile?: string) =>
      kanbanDispatchOnce(dryRun, profile),
  );
  ipcMain.handle("kanban-list-claw3d-hq-tasks", () =>
    kanbanListClaw3dHqTasks(),
  );

  // Shell
  ipcMain.handle("open-external", (_event, url: string) => {
    openExternalUrl(url);
  });
  ipcMain.handle("web-preview-inspect", (event, webContentsId: unknown) =>
    inspectWebPreview(event, webContentsId, getMainWindow),
  );
  ipcMain.handle(
    "web-preview-cancel-inspection",
    (event, webContentsId: unknown) =>
      cancelWebPreviewInspection(event, webContentsId, getMainWindow),
  );

  // Backup / Import
  ipcMain.handle("run-hermes-backup", (_event, profile?: string) =>
    runHermesBackup(profile),
  );
  ipcMain.handle(
    "run-hermes-import",
    (_event, archivePath: string, profile?: string) =>
      runHermesImport(archivePath, profile, getMainWindow()),
  );

  // Debug dump
  ipcMain.handle("run-hermes-dump", () => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh) return sshRunDump(conn.ssh);
    return runHermesDump();
  });

  // MCP servers
  ipcMain.handle("list-mcp-servers", (_event, profile?: string) =>
    listMcpServers(profile),
  );
  ipcMain.handle(
    "add-mcp-server",
    (
      _event,
      input: McpServerInput,
      profile?: string,
      target?: ProfileEditorTarget,
    ) => addMcpServer(input, profile, target),
  );
  ipcMain.handle(
    "update-mcp-server",
    (_event, originalName: string, input: McpServerInput, profile?: string) =>
      updateMcpServer(originalName, input, profile),
  );
  ipcMain.handle(
    "remove-mcp-server",
    (_event, name: string, profile?: string) => removeMcpServer(name, profile),
  );
  ipcMain.handle(
    "set-mcp-server-enabled",
    (_event, name: string, enabled: boolean, profile?: string) =>
      setMcpServerEnabled(name, enabled, profile),
  );
  ipcMain.handle("test-mcp-server", (_event, name: string, profile?: string) =>
    testMcpServer(name, profile),
  );
  ipcMain.handle("list-mcp-catalog", (_event, profile?: string) =>
    listMcpCatalog(profile),
  );
  ipcMain.handle(
    "install-mcp-catalog-entry",
    (_event, name: string, env?: Record<string, string>, profile?: string) =>
      installMcpCatalogEntry(name, env, profile),
  );

  // Discover marketplace (community registry)
  ipcMain.handle("registry-fetch", (_event, force?: boolean) =>
    fetchRegistry(!!force),
  );
  ipcMain.handle("registry-fetch-models", (_event, force?: boolean) =>
    fetchModelRegistry(!!force),
  );
  ipcMain.handle("registry-list-installed", (_event, profile?: string) =>
    getConnectionConfig().mode === "remote"
      ? remoteListInstalledRegistry(profile)
      : listInstalledRegistry(profile),
  );
  ipcMain.handle(
    "registry-detail",
    (_event, kind: RegistryKind, item: RegistryItem) =>
      fetchRegistryDetail(kind, item),
  );
  ipcMain.handle(
    "registry-install",
    (_event, kind: RegistryKind, item: RegistryItem, profile?: string) =>
      getConnectionConfig().mode === "remote"
        ? remoteInstallRegistryItem()
        : installRegistryItem(kind, item, profile),
  );

  // Memory providers
  ipcMain.handle(
    "discover-memory-providers",
    (_event, requestedProfile?: string, target?: ProfileEditorTarget) => {
      const { connection: conn, profile } = resolveProfileEditorTarget(
        requestedProfile,
        target,
      );
      if (conn.mode === "ssh" && conn.ssh)
        return sshDiscoverMemoryProviders(conn.ssh, profile);
      if (conn.mode === "remote")
        return remoteDiscoverMemoryProviders(profile, conn);
      return discoverMemoryProviders(profile);
    },
  );

  // Log viewer
  ipcMain.handle("read-logs", (_event, logFile?: string, lines?: number) => {
    const conn = getConnectionConfig();
    if (conn.mode === "ssh" && conn.ssh)
      return sshReadLogs(conn.ssh, logFile, lines);
    return readLogs(logFile, lines);
  });
}
