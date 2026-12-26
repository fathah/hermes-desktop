import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LOCAL_PRESETS } from "../../../constants";
import {
  isBubbleMessage,
  markActiveTurnFailed,
  normalizeMessageText,
} from "../chatMessages";
import {
  applyDashboardStreamEvent,
  mergeStreamedWithFinal,
  dashboardApprovalRequestId,
  type DashboardStreamEvent,
} from "../dashboardEventAdapter";
import {
  DashboardGatewayClient,
  normalizeDashboardNotification,
  type DashboardPendingInput,
  type DashboardRpcEvent,
  type DashboardSessionSnapshot,
} from "../dashboardGatewayClient";
import { executeSlash, type SlashExecOutcome } from "../slashExec";
import {
  dbItemsToChatMessages,
  reconcileAfterDbRefresh,
  type DbHistoryItem,
} from "../sessionHistory";
import {
  applySubagentEvent,
  subagentScopeKey,
  isSubagentEvent,
  pruneFinishedSubagents,
  type SubagentControls,
  type SubagentSnapshotEntry,
  type SubagentTail,
} from "../subagents";
import type { AgentCommandsCatalogResponse } from "../slash/types";
import type { ActiveTurn, Attachment, ChatMessage, UsageState } from "../types";
import {
  REASONING_LEVELS,
  type ReasoningEffort,
} from "../../../../../shared/reasoning-effort";
import { DashboardRouting } from "../dashboardRouting";
import type { DesktopSessionContinuationItem } from "../../../../../shared/session-continuation";
import {
  gatewayApprovalRequestId,
  normalizeApprovalRequest,
  type ApprovalChoice,
} from "../../../../../shared/chat-approval";

interface SessionResponse extends DashboardSessionSnapshot {
  message_count?: number;
  resumed?: string;
  stored_session_id?: string | null;
}

interface ModelOptionsResponse {
  model?: string;
  provider?: string;
  providers?: ModelOptionProvider[];
}

interface ModelOptionProvider {
  aliases?: string[];
  capabilities?: Record<
    string,
    { reasoning?: boolean; configured_effort?: unknown }
  >;
  api_url?: string;
  base_url?: string;
  baseUrl?: string;
  is_current?: boolean;
  models?: string[];
  name?: string;
  slug: string;
}

interface ModelSelectionResponse {
  status?: string;
  confirm?: string;
  confirm_message?: string;
}

interface SlashExecResponse {
  output?: string;
  warning?: string;
}

interface ImageAttachBytesResponse {
  attached?: boolean;
  message?: string;
  path?: string;
}

interface FileAttachResponse {
  attached?: boolean;
  message?: string;
  path?: string;
  ref_text?: string;
}

function readEffectiveReasoningEffort(
  info: unknown,
): ReasoningEffort | undefined {
  if (!info || typeof info !== "object") return undefined;
  const effort = (info as Record<string, unknown>).reasoning_effort;
  return REASONING_LEVELS.find((level) => level === effort);
}

interface DashboardPromptClient {
  readonly usesSessionAuthority?: boolean;
  readonly replayEpoch?: string | null;
  activateServerRequests?(sessionId: string): void;
  request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T>;
}

interface EnsureDashboardRuntimeSessionParams {
  client: DashboardPromptClient;
  contextFolder?: string | null;
  excludeSeedUserId?: string | null;
  forceCreate?: boolean;
  resumeOnly?: boolean;
  messages: ReadonlyArray<ChatMessage>;
  profile?: string;
  storedSessionId?: string | null;
}

interface EnsureDashboardRuntimeSessionResult {
  created: boolean;
  info?: unknown;
  runtimeSessionId: string;
  storedSessionId: string;
  snapshot?: DashboardSessionSnapshot;
}

interface UseDashboardChatTransportArgs {
  activeTurnRef: React.MutableRefObject<ActiveTurn | null>;
  connectionId?: string;
  connectionRevision?: number;
  /** Waits for pending private-authority classification without closing an equal client. */
  getConnectionAuthority?: () => Promise<string | null>;
  contextFolder: string | null;
  connectionMode: DashboardConnectionMode;
  enabled: boolean;
  fallbackOnUnavailable: boolean;
  hermesSessionId: string | null;
  /** Write-through transcript ref from useTranscriptState — the synchronous
   *  source of truth this hook applies stream deltas to. Must be the same ref
   *  the provided `setMessages` maintains, or coalesced deltas can be lost. */
  messagesRef: React.MutableRefObject<ChatMessage[]>;
  model?: string;
  modelBaseUrl?: string;
  profile?: string;
  provider?: string;
  /** Only a user choice in this conversation may replace a resumed session's pin. */
  reasoningEffort?: ReasoningEffort;
  setHermesSessionId: (id: string) => void;
  setIsLoading: (loading: boolean) => void;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setToolProgress: (tool: string | null) => void;
  setUsage: React.Dispatch<React.SetStateAction<UsageState | null>>;
  /** Called once per connection when the dashboard transport is found to be
   *  unavailable on a remote/SSH connection and the renderer is falling back to
   *  the legacy HTTP transport. Lets the UI surface a one-time notice. */
  onDashboardUnavailable?: (reason: string) => void;
  /** Cosmetic activity for the visible pet; only accepted session events. */
  onPetEvent?: (event: DashboardStreamEvent) => void;
  onPetFailure?: () => void;
}

interface UseDashboardChatTransportResult {
  abort: () => void;
  enabled: boolean;
  agentQueue: DashboardPendingInput[];
  agentQueueHeld: boolean;
  enqueueOnAgent: (text: string) => Promise<boolean>;
  cancelAgentInput: (admissionId: string) => Promise<void>;
  resumeAgentQueue: () => Promise<void>;
  respondClarify: (requestId: string, answer: string) => Promise<boolean>;
  respondApproval: (
    requestId: string,
    choice: ApprovalChoice,
  ) => Promise<boolean>;
  sendMessage: (text: string, attachments?: Attachment[]) => Promise<boolean>;
  /**
   * Run a slash command through the gateway's `slash.exec` pipeline instead of
   * submitting it to the model as a literal prompt. `sys` renders command
   * output into the transcript; a `send` outcome hands an agent prompt back to
   * the caller so it can run a normal streaming turn.
   */
  execSlash: (
    command: string,
    sys: (text: string) => void,
  ) => Promise<SlashExecOutcome>;
  getCommandCatalog: () => Promise<AgentCommandsCatalogResponse>;
  getConfiguredReasoningEffort: () => Promise<ReasoningEffort | undefined>;
  /**
   * Launch a background (`/btw`, `/bg`, `/background`) prompt via the gateway's
   * `prompt.background` RPC. It runs a separate agent concurrently with the
   * main turn — so it never blocks or queues — and the answer arrives later as
   * a `background.complete` event rendered into the transcript.
   */
  runBackground: (text: string) => Promise<{ taskId?: string; error?: string }>;
  /**
   * In-chat subagent roster for THIS conversation (`subagent.list`/`steer`/
   * `interrupt`/`tail`), or null when the transport is disabled. Delegated
   * children stay inside the chat that spawned them; they are never a separate
   * conversation the user has to hunt down in the sidebar.
   */
  subagents: SubagentControls | null;
  effectiveReasoningEffort: ReasoningEffort | undefined;
  subagentScopeKey: string | null;
}

interface PendingDashboardApproval {
  choices: ApprovalChoice[];
  gatewayRequestId: string | null;
  requestId: string;
  responding: boolean;
  completed?: boolean;
  settled?: boolean;
  sessionId: string;
}

interface DashboardSeedMessage {
  content: string;
  role: "assistant" | "user";
}

interface DashboardSeedOptions {
  excludeUserId?: string | null;
}

type DashboardConnectionMode = "local" | "remote" | "ssh";

export function dashboardChatEnabledFromEnv(
  value: string | undefined,
): boolean {
  return value !== "0" && value?.toLowerCase() !== "false";
}

export function dashboardChatEnabledForConnection(
  envValue: string | undefined,
  connectionModeLoaded: boolean,
  mode: "local" | "remote" | "ssh",
  preference: "auto" | "dashboard" | "legacy",
): boolean {
  if (!dashboardChatEnabledFromEnv(envValue) || !connectionModeLoaded) {
    return false;
  }
  if (preference === "legacy") return false;
  if (mode === "local") return true;
  if (mode === "remote") return true;
  return mode === "ssh";
}

export function dashboardShouldPersistLocalOverlays(
  _mode: DashboardConnectionMode,
): boolean {
  return true;
}

export function isDashboardSessionNotFoundError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /session not found/i.test(message);
}

// @lat: [[chat-commands#Busy refusal preserves conversation]]
function isDashboardSessionBusyError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /\bsession (?:is )?busy\b/i.test(message);
}

export function isDashboardSlashWorkerExitError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /slash worker exited/i.test(message);
}

export async function submitDashboardPromptWithRecovery(
  client: DashboardPromptClient,
  params: {
    onRecoveredSessionId?: (
      sessionId: string,
      info?: unknown,
    ) => void | Promise<void>;
    canRecover?: () => boolean;
    sessionId: string;
    storedSessionId?: string | null;
    text: string;
    /** Scopes the turn to this profile on the UNIFIED machine dashboard. Without
     *  it, prompt.submit runs in the dashboard's launch profile (default), so a
     *  named profile's chat would answer as `default`. session create/resume
     *  already pass it; prompt.submit must too. */
    profile?: string;
  },
): Promise<string> {
  const profileParam =
    params.profile && params.profile !== "default"
      ? { profile: params.profile }
      : {};
  const submission = client.usesSessionAuthority
    ? { submission_id: crypto.randomUUID() }
    : {};
  try {
    await client.request("prompt.submit", {
      session_id: params.sessionId,
      text: params.text,
      ...submission,
      ...profileParam,
    });
    return params.sessionId;
  } catch (err) {
    if (
      params.canRecover?.() === false ||
      !params.storedSessionId ||
      !isDashboardSessionNotFoundError(err)
    ) {
      throw err;
    }

    const resumed = await client.request<SessionResponse>("session.resume", {
      session_id: params.storedSessionId,
      ...profileParam,
    });
    const recoveredSessionId = resumed?.session_id;
    if (!recoveredSessionId) {
      throw err;
    }

    await params.onRecoveredSessionId?.(recoveredSessionId, resumed.info);
    await client.request("prompt.submit", {
      session_id: recoveredSessionId,
      text: params.text,
      ...submission,
      ...profileParam,
    });
    return recoveredSessionId;
  }
}

export async function ensureDashboardRuntimeSession(
  params: EnsureDashboardRuntimeSessionParams,
): Promise<EnsureDashboardRuntimeSessionResult> {
  const cols = 96;
  const stored =
    params.forceCreate && !params.client.usesSessionAuthority
      ? null
      : params.storedSessionId || null;

  if (stored) {
    try {
      const resumed = await params.client.request<SessionResponse>(
        "session.resume",
        {
          session_id: stored,
          cols,
          ...(params.profile ? { profile: params.profile } : {}),
        },
      );
      if (!resumed.session_id) {
        throw new Error("session.resume returned no session_id");
      }
      return {
        created: false,
        ...(resumed.info !== undefined ? { info: resumed.info } : {}),
        runtimeSessionId: resumed.session_id,
        storedSessionId: resumed.stored_session_id || resumed.resumed || stored,
        ...(params.client.usesSessionAuthority || params.client.replayEpoch
          ? { snapshot: resumed }
          : {}),
      };
    } catch (err) {
      if (
        params.resumeOnly ||
        !isDashboardSessionNotFoundError(err) ||
        params.client.usesSessionAuthority
      ) {
        throw err;
      }
    }
  }

  if (params.resumeOnly) throw new Error("Missing saved session for reconnect");
  const seedMessages = dashboardSeedMessagesFromTranscript(params.messages, {
    excludeUserId: params.excludeSeedUserId ?? null,
  });
  const created = await params.client.request<SessionResponse>(
    "session.create",
    {
      cols,
      ...(seedMessages.length > 0 ? { messages: seedMessages } : {}),
      ...(params.contextFolder ? { cwd: params.contextFolder } : {}),
      ...(params.profile ? { profile: params.profile } : {}),
      ...(params.client.usesSessionAuthority
        ? { request_id: crypto.randomUUID() }
        : {}),
    },
  );

  return {
    created: true,
    ...(created.info !== undefined ? { info: created.info } : {}),
    runtimeSessionId: created.session_id,
    storedSessionId: created.stored_session_id || created.session_id,
    ...(params.client.usesSessionAuthority ? { snapshot: created } : {}),
  };
}

export function dashboardModelCommand(
  provider: string | undefined,
  model: string | undefined,
): string | null {
  if (!provider || provider === "auto" || !model) return null;
  return `/model ${model} --provider ${provider}`;
}

function normalizeBaseUrl(value: string | undefined): string {
  return (value || "").trim().replace(/\/+$/, "").toLowerCase();
}

function providerBaseUrl(provider: ModelOptionProvider): string {
  return provider.api_url || provider.base_url || provider.baseUrl || "";
}

function modelIsListedByProvider(
  provider: ModelOptionProvider,
  model: string,
): boolean {
  return (provider.models ?? []).some((candidate) => candidate === model);
}

function builtInProviderForCustomBaseUrl(
  requestedBaseUrl: string,
  requestedModel: string,
  live: ModelOptionsResponse | null | undefined,
): string | null {
  const normalizedBaseUrl = normalizeBaseUrl(requestedBaseUrl);
  if (!normalizedBaseUrl) return null;

  const preset = LOCAL_PRESETS.find(
    (candidate) => normalizeBaseUrl(candidate.baseUrl) === normalizedBaseUrl,
  );
  if (!preset) return null;

  const provider = (live?.providers ?? []).find(
    (candidate) => candidate.slug === preset.id,
  );
  if (!provider || !modelIsListedByProvider(provider, requestedModel)) {
    return null;
  }

  return preset.id;
}

function modelOptionsSummary(
  live: ModelOptionsResponse | null | undefined,
): string {
  const providers = live?.providers ?? [];
  const custom = providers
    .filter((provider) => provider.slug?.toLowerCase().startsWith("custom:"))
    .slice(0, 8)
    .map((provider) => {
      const models = (provider.models ?? []).slice(0, 3).join(", ");
      const modelSuffix = models ? ` models=[${models}]` : "";
      const url = normalizeBaseUrl(providerBaseUrl(provider));
      const urlSuffix = url ? ` url=${url}` : "";
      return `${provider.slug}${urlSuffix}${modelSuffix}`;
    });

  return custom.length ? custom.join("; ") : "no custom providers listed";
}

function base64FromDataUrl(dataUrl: string | undefined): string {
  if (!dataUrl) return "";
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : "";
}

function safeAttachmentFilename(
  name: string | undefined,
  index: number,
): string {
  const trimmed = (name || "").trim();
  return trimmed || `image-${index + 1}.png`;
}

function safeFileAttachmentName(attachment: Attachment, index: number): string {
  const trimmed = (attachment.name || "").trim();
  if (trimmed) return trimmed;
  return `attachment-${index + 1}`;
}

function base64EncodeUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function dashboardDataUrlForTextAttachment(
  attachment: Attachment,
): string | null {
  if (attachment.kind !== "text-file" || typeof attachment.text !== "string") {
    return null;
  }
  const mime = attachment.mime || "text/plain";
  return `data:${mime};base64,${base64EncodeUtf8(attachment.text)}`;
}

function dashboardAttachmentUnsupportedError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /unknown method|method not found|not found|unsupported/i.test(message);
}

export function dashboardPromptTextForAttachments(
  text: string,
  attachments?: Attachment[],
): string | null {
  if (!attachments?.length) return text;
  const supported = attachments.every(
    (attachment) =>
      attachment.kind === "image" ||
      attachment.kind === "text-file" ||
      attachment.kind === "path-ref",
  );
  if (!supported) return null;
  const images = attachments.filter(
    (attachment) => attachment.kind === "image",
  );
  if (images.some((image) => !base64FromDataUrl(image.dataUrl))) return null;
  const files = attachments.filter((attachment) => attachment.kind !== "image");
  const hasAttachableFiles = files.every((attachment) => {
    if (attachment.kind === "text-file") {
      return typeof attachment.text === "string";
    }
    return attachment.kind === "path-ref" && !!attachment.path;
  });
  if (!hasAttachableFiles) return null;
  if (text.trim()) return text;
  return images.length > 0 ? "What do you see in this image?" : "";
}

export function dashboardPromptTextWithAttachmentRefs(
  text: string,
  refs: string[],
): string {
  return [refs.join("\n").trim(), text.trim()].filter(Boolean).join("\n\n");
}

export async function syncDashboardAttachmentsForSubmit(
  client: DashboardPromptClient,
  sessionId: string,
  attachments?: Attachment[],
): Promise<{ handled: boolean; refs: string[] }> {
  const images = (attachments ?? []).filter(
    (attachment) => attachment.kind === "image",
  );
  const files = (attachments ?? []).filter(
    (attachment) => attachment.kind !== "image",
  );
  if (images.length === 0 && files.length === 0) {
    return { handled: true, refs: [] };
  }

  let attachedCount = 0;
  for (let index = 0; index < images.length; index++) {
    const image = images[index];
    const contentBase64 = base64FromDataUrl(image.dataUrl);
    if (!contentBase64) return { handled: false, refs: [] };

    try {
      const result = await client.request<ImageAttachBytesResponse>(
        "image.attach_bytes",
        {
          session_id: sessionId,
          content_base64: contentBase64,
          filename: safeAttachmentFilename(image.name, index),
        },
      );
      if (!result?.attached) {
        throw new Error(result?.message || `Could not attach ${image.name}`);
      }
      attachedCount += 1;
    } catch (err) {
      if (attachedCount === 0 && dashboardAttachmentUnsupportedError(err)) {
        return { handled: false, refs: [] };
      }
      throw err;
    }
  }

  const refs: string[] = [];
  for (let index = 0; index < files.length; index++) {
    const attachment = files[index];
    const name = safeFileAttachmentName(attachment, index);
    const params: Record<string, unknown> = {
      session_id: sessionId,
      name,
    };

    if (attachment.kind === "text-file") {
      const dataUrl = dashboardDataUrlForTextAttachment(attachment);
      if (!dataUrl) return { handled: false, refs: [] };
      params.data_url = dataUrl;
    } else if (attachment.kind === "path-ref" && attachment.path) {
      params.path = attachment.path;
    } else {
      return { handled: false, refs: [] };
    }

    try {
      const result = await client.request<FileAttachResponse>(
        "file.attach",
        params,
      );
      if (!result?.attached || !result.ref_text) {
        throw new Error(result?.message || `Could not attach ${name}`);
      }
      refs.push(result.ref_text);
      attachedCount += 1;
    } catch (err) {
      if (attachedCount === 0 && dashboardAttachmentUnsupportedError(err)) {
        return { handled: false, refs: [] };
      }
      throw err;
    }
  }

  return { handled: true, refs };
}

export function resolveDashboardProviderForModel(
  requestedProvider: string | undefined,
  requestedModel: string | undefined,
  modelBaseUrl: string | undefined,
  live: ModelOptionsResponse | null | undefined,
): string | undefined {
  if (requestedProvider !== "custom" || !requestedModel) {
    return requestedProvider;
  }

  const providers = live?.providers ?? [];
  const requestedBaseUrl = normalizeBaseUrl(modelBaseUrl);
  const model = requestedModel.trim();

  if (requestedBaseUrl) {
    const builtInProvider = builtInProviderForCustomBaseUrl(
      modelBaseUrl || "",
      model,
      live,
    );
    if (builtInProvider) return builtInProvider;
  }

  const customProviders = providers.filter((provider) =>
    provider.slug?.toLowerCase().startsWith("custom:"),
  );

  if (requestedBaseUrl) {
    // Match ANY provider row on the requested endpoint — named user providers
    // from config.yaml `providers:` (e.g. the mirrored `hermesone` entry) as
    // well as legacy `custom:<name>` rows. Falling through to bare "custom"
    // is the failure mode this avoids: the agent resolves `--provider custom`
    // against the session's *current* base URL, so a session sitting on
    // another provider would send this model to the wrong endpoint (the
    // hermesone-swift → Nous-proxy 404).
    const baseMatches = providers.filter(
      (provider) =>
        !!provider.slug &&
        normalizeBaseUrl(providerBaseUrl(provider)) === requestedBaseUrl,
    );
    return (
      baseMatches.find((provider) => modelIsListedByProvider(provider, model))
        ?.slug ||
      baseMatches.find((provider) => provider.is_current)?.slug ||
      baseMatches[0]?.slug ||
      requestedProvider
    );
  }

  return (
    customProviders.find((provider) => modelIsListedByProvider(provider, model))
      ?.slug ||
    customProviders.find((provider) => provider.is_current)?.slug ||
    requestedProvider
  );
}

export function dashboardModelMatches(
  requestedProvider: string | undefined,
  requestedModel: string | undefined,
  live: ModelOptionsResponse | null | undefined,
): boolean {
  if (!requestedProvider || requestedProvider === "auto" || !requestedModel) {
    return true;
  }

  const liveProvider = (live?.provider || "").trim().toLowerCase();
  const liveModel = (live?.model || "").trim();
  const provider = requestedProvider.trim().toLowerCase();
  const model = requestedModel.trim();

  if (!liveProvider || !liveModel) return false;
  if (liveModel !== model) return false;
  if (liveProvider === provider) return true;

  // Named custom providers can be reported by Hermes Agent as custom:<slug>
  // while Hermes One's older model config still treats them as custom rows.
  if (provider === "custom" && liveProvider.startsWith("custom:")) return true;

  // The reverse direction: a named providers: entry (e.g. "omlx") comes
  // back normalized to the bare custom namespace; accept only the row the
  // server marks current, not merely one that lists the same model.
  if (liveProvider === "custom" || liveProvider.startsWith("custom:")) {
    const namedRow = (live?.providers ?? []).find(
      (row) =>
        row.is_current &&
        ((row.slug || "").toLowerCase() === provider ||
          (row.slug || "").toLowerCase() === `custom:${provider}`),
    );
    if (namedRow) return true;
  }

  return false;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Agent can encode the stored user row's display metadata as either a JSON
// string or an object. Equal text alone never proves which viewer sent it.
function storedSubmissionId(value: unknown): unknown {
  const row = asRecord(value);
  if (row.role !== "user") return;
  let metadata = row.display_metadata;
  if (typeof metadata === "string") {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      return;
    }
  }
  return asRecord(metadata).submission_id;
}

function payloadTextLength(
  payload: Record<string, unknown>,
  key: string,
): number {
  return typeof payload[key] === "string" ? payload[key].length : 0;
}

interface DashboardEventSummary {
  eventSessionId: string | null;
  hasUsage: boolean;
  payloadKeys: string[];
  reasoningLength: number;
  renderedLength: number;
  runtimeSessionId: string | null;
  status: "accepted" | "dropped";
  textLength: number;
  timestamp: string;
  type: string;
}

declare global {
  interface Window {
    __HERMES_DASHBOARD_EVENTS__?: DashboardEventSummary[];
  }
}

function logDashboardEvent(
  event: DashboardStreamEvent,
  status: "accepted" | "dropped",
  runtimeSessionId: string | null,
): void {
  if (import.meta.env.VITE_HERMES_DESKTOP_DASHBOARD_EVENT_LOG !== "1") return;
  const payload = asRecord(event.payload);
  const summary: DashboardEventSummary = {
    timestamp: new Date().toISOString(),
    status,
    type: event.type,
    eventSessionId: event.session_id || null,
    runtimeSessionId,
    payloadKeys: Object.keys(payload).sort(),
    textLength: payloadTextLength(payload, "text"),
    renderedLength: payloadTextLength(payload, "rendered"),
    reasoningLength: payloadTextLength(payload, "reasoning"),
    hasUsage: !!payload.usage,
  };

  const events = window.__HERMES_DASHBOARD_EVENTS__ ?? [];
  events.push(summary);
  window.__HERMES_DASHBOARD_EVENTS__ = events.slice(-200);
  console.info("[Hermes dashboard event]", summary);
}

export function usageFromPayload(payload: unknown): Partial<UsageState> | null {
  const usage = asRecord(asRecord(payload).usage);
  // The Hermes gateway (`_get_usage` in tui_gateway/server.py) emits
  // snake-case, non-`_tokens` keys: input/output/prompt/completion/total plus
  // context_used/context_max/context_percent when the context compressor is
  // active. Older OpenAI-style payloads use prompt_tokens/promptTokens. Read
  // every spelling so the context gauge works regardless of which backend/
  // provider produced the usage record — no chars/4 estimate needed because
  // the gateway already reports exact counts.
  const promptTokens = Number(
    usage.input ??
      usage.prompt ??
      usage.prompt_tokens ??
      usage.promptTokens ??
      0,
  );
  const completionTokens = Number(
    usage.output ??
      usage.completion ??
      usage.completion_tokens ??
      usage.completionTokens ??
      0,
  );
  const totalTokens = Number(
    usage.total ??
      usage.total_tokens ??
      usage.totalTokens ??
      promptTokens + completionTokens,
  );
  // context_used = the current turn's prompt-token occupancy of the context
  // window (compressor's last_prompt_tokens), which is exactly what the gauge
  // wants — a live snapshot, not a cross-turn sum. Fall back to the latest
  // prompt count when the compressor hasn't reported yet.
  const contextUsed = Number(usage.context_used ?? 0);
  const contextMax = Number(usage.context_max ?? 0);
  if (!promptTokens && !completionTokens && !totalTokens && !contextUsed) {
    return null;
  }
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    contextTokens: contextUsed || promptTokens || undefined,
    contextWindowTokens: contextMax || undefined,
  };
}

function cumulativeUsagePayload(payload: unknown): boolean {
  const record = asRecord(asRecord(payload).usage);
  return "input" in record || "output" in record;
}

/** Native Hermes counters are runtime-session snapshots; OpenAI counts are turn deltas. */
export function dashboardUsageDelta(
  payload: unknown,
  sessionId: string,
  snapshots: Map<string, Partial<UsageState>>,
): Partial<UsageState> | null {
  const usage = usageFromPayload(payload);
  if (!usage || !cumulativeUsagePayload(payload)) return usage;
  const previous = snapshots.get(sessionId);
  snapshots.set(sessionId, usage);
  const delta = (current = 0, before = 0): number =>
    current >= before ? current - before : current;
  return {
    ...usage,
    promptTokens: delta(usage.promptTokens, previous?.promptTokens),
    completionTokens: delta(usage.completionTokens, previous?.completionTokens),
    totalTokens: delta(usage.totalTokens, previous?.totalTokens),
  };
}

function messageChars(message: ChatMessage): number {
  if ("content" in message) return message.content?.length ?? 0;
  switch (message.kind) {
    case "reasoning":
      return message.text.length;
    case "tool_call":
      return message.name.length + message.args.length;
    case "clarify":
      return message.question.length;
    case "approval":
      return message.description.length + message.command.length;
    default:
      return 0;
  }
}

/**
 * Rough context-occupancy estimate (~4 chars/token) from the transcript, used
 * as a last resort when the provider omits usage counts so the context gauge
 * still renders (it only shows when `contextTokens` is set — see Chat.tsx).
 *
 * `contextTokens` means the turn's PROMPT-side occupancy, and by the time
 * `message.complete` is handled the just-finished assistant reply has already
 * been reconciled into `messagesRef.current` — so the last assistant bubble
 * (specifically the bubble, not trailing tool/reasoning sub-rows, which were
 * part of the prompt loop) is subtracted back out.
 *
 * Inherently a floor: system prompt, tool schemas, and attachments aren't
 * visible to the renderer.
 */
export function estimateContextTokens(
  messages: ReadonlyArray<ChatMessage>,
): number {
  let totalChars = 0;
  let lastAssistantBubbleChars = 0;
  for (const message of messages) {
    const chars = messageChars(message);
    totalChars += chars;
    const isBubble = message.kind === undefined || message.kind === "assistant";
    if (message.role === "agent" && isBubble) {
      lastAssistantBubbleChars = chars;
    }
  }
  return Math.max(Math.round((totalChars - lastAssistantBubbleChars) / 4), 0);
}

/**
 * Rough size of a whole transcript as the NEXT turn's context (chars / 4).
 * Unlike estimateContextTokens (which drops the latest reply because it is the
 * turn's output), a finished/loaded conversation is all context for what comes
 * next. Used to show an occupancy before the first live turn reports usage.
 */
export function estimateTranscriptTokens(
  messages: ReadonlyArray<ChatMessage>,
): number {
  let totalChars = 0;
  for (const message of messages) totalChars += messageChars(message);
  return Math.round(totalChars / 4);
}

export function completionFailed(payload: unknown): boolean {
  const row = asRecord(payload);
  const status = String(row.status || "").toLowerCase();
  if (status === "error" || status === "failed") return true;
  if (typeof row.error === "string" && row.error.trim()) return true;
  if (row.ok === false || row.success === false) return true;
  const text = String(row.text || row.rendered || "").trim();
  return /^(error:\s*)?(error code:\s*\d+|api call failed after \d+ retries|hermes dashboard did not switch\b)/i.test(
    text,
  );
}

function completionErrorMessage(payload: unknown): string {
  const row = asRecord(payload);
  const raw = String(row.error || row.text || row.rendered || "").trim();
  return raw.replace(/^error\s*:\s*/i, "") || "Hermes reported an error";
}

function userContentById(
  messages: ReadonlyArray<ChatMessage>,
  userId: string | null | undefined,
): string {
  if (!userId) return "";
  const message = messages.find(
    (candidate) =>
      isBubbleMessage(candidate) &&
      candidate.role === "user" &&
      candidate.id === userId,
  );
  return message && isBubbleMessage(message) ? message.content || "" : "";
}

// A resume snapshot contains whole messages. Only repair the active reply.
// A transcript for an earlier turn must never replace the current draft.
function restoreSnapshotReply(
  messages: ChatMessage[],
  turn: ActiveTurn | null,
  snapshot: DashboardSessionSnapshot,
  running: boolean,
): ChatMessage[] {
  if (!turn) return messages;
  const userIndex = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const user = messages[userIndex];
  if (!user || user.id !== turn.userId || !isBubbleMessage(user))
    return messages;

  let text = snapshot.inflight?.assistant;
  if (!running) {
    const rows = snapshot.messages;
    if (!Array.isArray(rows)) return messages;
    const prompt = rows.findLastIndex((row) => asRecord(row).role === "user");
    if (prompt < 0) return messages;
    const input = asRecord(rows[prompt]).content;
    if (
      typeof input !== "string" ||
      !(
        input.trim() === user.content.trim() ||
        (user.attachments?.length &&
          input.endsWith("\n\n" + user.content.trim()))
      )
    )
      return messages;
    const reply = rows.slice(prompt + 1).findLast((value) => {
      const row = asRecord(value);
      return (
        row.role === "assistant" &&
        typeof row.content === "string" &&
        row.content.trim()
      );
    });
    const content = asRecord(reply).content;
    if (typeof content !== "string") return messages;
    text = content;
  }
  if (typeof text !== "string" || !text.trim()) return messages;
  const index = messages.findLastIndex(
    (m, i) =>
      i > userIndex &&
      isBubbleMessage(m) &&
      m.role === "agent" &&
      !m.localOnly &&
      !m.error &&
      (!m.turnId || m.turnId === turn.turnId),
  );
  const current = messages[index];
  if (current && isBubbleMessage(current)) {
    // A tool boundary can produce a separate final segment. Preserve earlier
    // streamed text while replacing any overlapping prefix exactly once.
    const content = text.startsWith(current.content)
      ? text
      : current.content.startsWith(text)
        ? current.content
        : mergeStreamedWithFinal(current.content, text);
    return messages.with(index, { ...current, content, pending: running });
  }
  return [
    ...messages,
    {
      id: `recovered-${turn.turnId}`,
      role: "agent",
      content: text,
      turnId: turn.turnId,
      pending: running,
    },
  ];
}

function previousUserIdBefore(
  messages: ReadonlyArray<ChatMessage>,
  beforeIndex: number,
): string | null {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    const message = messages[i];
    if (isBubbleMessage(message) && message.role === "user") return message.id;
    if (
      isBubbleMessage(message) &&
      message.role === "agent" &&
      !message.error
    ) {
      return null;
    }
  }
  return null;
}

export function dashboardSeedMessagesFromTranscript(
  messages: ReadonlyArray<ChatMessage>,
  options: DashboardSeedOptions = {},
): DashboardSeedMessage[] {
  const failedUserIds = new Set<string>();
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (isBubbleMessage(message) && message.role === "agent" && message.error) {
      const userId = previousUserIdBefore(messages, i);
      if (userId) failedUserIds.add(userId);
    }
  }

  const seed: DashboardSeedMessage[] = [];
  for (const message of messages) {
    if (!isBubbleMessage(message)) continue;
    if (message.role === "user" && message.id === options.excludeUserId)
      continue;
    if (message.localOnly || message.error || message.pending) continue;
    if (failedUserIds.has(message.id)) continue;
    const content = normalizeMessageText(message.content);
    if (!content) continue;
    seed.push({
      role: message.role === "agent" ? "assistant" : "user",
      content,
    });
  }
  return seed;
}

export function dashboardContinuationItemsFromTranscript(
  messages: ReadonlyArray<ChatMessage>,
  options: DashboardSeedOptions = {},
): DesktopSessionContinuationItem[] {
  const items: DesktopSessionContinuationItem[] = [];

  for (const message of messages) {
    if (isBubbleMessage(message)) {
      if (message.role === "user" && message.id === options.excludeUserId) {
        continue;
      }

      if (message.role === "user") {
        const content = message.content || "";
        if (!normalizeMessageText(content) && !message.attachments?.length) {
          continue;
        }
        items.push({
          kind: "user",
          content,
          ...(message.attachments?.length
            ? { attachments: message.attachments }
            : {}),
        });
        continue;
      }

      const content = message.content || "";
      const error = message.error || "";
      if (
        !normalizeMessageText(content) &&
        !normalizeMessageText(error) &&
        !message.attachments?.length
      ) {
        continue;
      }
      items.push({
        kind: "assistant",
        content,
        ...(error ? { error } : {}),
        ...(message.attachments?.length
          ? { attachments: message.attachments }
          : {}),
      });
      continue;
    }

    if (message.kind === "reasoning") {
      if (!normalizeMessageText(message.text)) continue;
      items.push({ kind: "reasoning", text: message.text });
      continue;
    }

    if (message.kind === "tool_call") {
      items.push({
        kind: "tool_call",
        callId: message.callId,
        name: message.name,
        args: message.args,
      });
      continue;
    }

    if (message.kind === "tool_result") {
      const content = message.content || "";
      if (!normalizeMessageText(content) && !message.attachments?.length) {
        continue;
      }
      items.push({
        kind: "tool_result",
        callId: message.callId,
        name: message.name,
        content,
        ...(message.attachments?.length
          ? { attachments: message.attachments }
          : {}),
      });
    }
  }

  return items;
}

export function useDashboardChatTransport({
  activeTurnRef,
  connectionId,
  connectionRevision,
  getConnectionAuthority,
  contextFolder,
  connectionMode,
  enabled,
  fallbackOnUnavailable,
  hermesSessionId,
  messagesRef,
  model,
  modelBaseUrl,
  profile,
  provider,
  reasoningEffort,
  setHermesSessionId,
  setIsLoading,
  setMessages,
  setToolProgress,
  setUsage,
  onDashboardUnavailable,
  onPetEvent,
  onPetFailure,
}: UseDashboardChatTransportArgs): UseDashboardChatTransportResult {
  const clientRef = useRef<DashboardGatewayClient | null>(null);
  const routingRef = useRef<DashboardRouting | null>(null);
  const connectingRef = useRef<Promise<DashboardGatewayClient> | null>(null);
  const clientGenerationRef = useRef(0);
  const recoveryRef = useRef<symbol | null>(null);
  const eventTailRef = useRef<Promise<void> | null>(null);
  const reconnectRef = useRef<(runtimeId: string) => void>(() => undefined);
  const replayCursorRef = useRef<{ epoch: string; sequence: number } | null>(
    null,
  );
  const unconfirmedSubmissionRef = useRef<{
    client: DashboardGatewayClient;
    id?: string;
    turnId?: string;
  } | null>(null);
  const finishUnconfirmedSubmission = (): void => {
    const attempt = unconfirmedSubmissionRef.current;
    if (!attempt || attempt.client.connected) return;
    unconfirmedSubmissionRef.current = null;
    // A disconnect can lose either the request or its acknowledgement. Don't
    // mutate another viewer's reply or resubmit an uncertain prompt.
    setMessages((rows) => [
      ...rows,
      {
        id: `unconfirmed-${attempt.id ?? crypto.randomUUID()}`,
        role: "agent",
        content: "",
        error:
          "Could not confirm that Hermes received your message. Check the conversation before sending it again.",
        localOnly: true,
        turnId: attempt.turnId,
      },
    ]);
  };
  const [agentQueue, setAgentQueue] = useState<DashboardPendingInput[]>([]);
  const [agentQueueHeld, setAgentQueueHeld] = useState(false);
  const applyAgentQueue = useCallback(
    (snapshot: DashboardSessionSnapshot): void => {
      const id = unconfirmedSubmissionRef.current?.id;
      if (
        id &&
        ((Array.isArray(snapshot.pending) &&
          snapshot.pending.some((item) => item.input_id === id)) ||
          (Array.isArray(snapshot.messages) &&
            snapshot.messages.some((row) => storedSubmissionId(row) === id)))
      )
        unconfirmedSubmissionRef.current = null;
      if (!Array.isArray(snapshot.pending)) return;
      setAgentQueue(
        snapshot.pending.filter(
          (item) => item.status === "queued" && item.display_kind !== "hidden",
        ),
      );
      setAgentQueueHeld(snapshot.queue_held === true);
      if (!snapshot.running || activeTurnRef.current) return;
      const input = snapshot.pending.find(
        (item) =>
          item.status === "started" &&
          item.display_kind !== "hidden" &&
          typeof item.input_id === "string" &&
          typeof item.text === "string",
      );
      if (!input?.input_id || !input.text) return;
      const userId = `gateway-input-${input.input_id}`;
      setMessages((current) =>
        current.some((message) => message.id === userId)
          ? current
          : [...current, { id: userId, role: "user", content: input.text! }],
      );
      activeTurnRef.current = {
        turnId: userId,
        userId,
        startIndex: messagesRef.current.length,
        status: "running",
      };
      setIsLoading(true);
    },
    [activeTurnRef, messagesRef, setIsLoading, setMessages],
  );
  const submissionGenerationRef = useRef(0);
  const retireSupersededSubmissionRef = useRef<(() => true) | null>(null);
  // Sticky "dashboard transport can't connect on this remote/SSH connection"
  // flag. The dashboard WebSocket (`/api/ws`) never connects against a tunneled
  // `hermes gateway` (issue #667), so once we've learned it's unavailable we
  // fail `ensureClient` fast on every later message instead of re-running the
  // multi-second status+probe — letting the caller fall back to legacy HTTP
  // immediately. Reset on connection change (see the effect below).
  const dashboardUnavailableRef = useRef(false);
  const runtimeSessionIdRef = useRef<string | null>(null);
  const cumulativeUsageRef = useRef(new Map<string, Partial<UsageState>>());
  const storedSessionIdRef = useRef<string | null>(hermesSessionId);
  const [reasoningSnapshot, setReasoningSnapshot] = useState<{
    effort: ReasoningEffort;
    model?: string;
    provider?: string;
  }>();
  const selectionKey = JSON.stringify([
    model,
    provider,
    modelBaseUrl,
    connectionId,
    connectionMode,
    connectionRevision,
    profile,
  ]);
  const [reasoningSelection, setReasoningSelection] = useState(selectionKey);
  if (reasoningSelection !== selectionKey) {
    setReasoningSelection(selectionKey);
    // Complete runtime metadata remains authoritative for its own route.
    // A temporary UI selection must not erase it before the runtime changes.
    // Unscoped metadata cannot safely survive a selection change.
    if (!reasoningSnapshot?.model || !reasoningSnapshot.provider ||
        reasoningSnapshot.provider === "custom") {
      setReasoningSnapshot(undefined);
    }
  }
  const [resolvedReasoningRoute, setResolvedReasoningRoute] = useState<{
    selection: string;
    provider: string | undefined;
    aliases?: string[];
  }>();
  const effectiveReasoningEffort =
    reasoningSnapshot &&
    (!reasoningSnapshot.model || reasoningSnapshot.model === model) &&
    (!reasoningSnapshot.provider ||
      reasoningSnapshot.provider === provider ||
      (resolvedReasoningRoute?.selection === selectionKey &&
        (reasoningSnapshot.provider === resolvedReasoningRoute.provider ||
          resolvedReasoningRoute.aliases?.includes(reasoningSnapshot.provider))))
      ? reasoningSnapshot.effort
      : undefined;
  const setEffectiveReasoningEffort = useCallback((info: unknown) => {
    const effort = readEffectiveReasoningEffort(info);
    const metadata = info as Record<string, unknown> | undefined;
    setReasoningSnapshot(
      effort === undefined || metadata?.model_switch_pending === true
        ? undefined
        : {
            effort,
            model:
              typeof metadata?.model === "string" ? metadata.model : undefined,
            provider:
              typeof metadata?.provider === "string"
                ? metadata.provider
                : undefined,
          },
    );
  }, []);

  const conversationGenerationRef = useRef(0);
  const subagentResumeRef = useRef<{
    generation: number;
    promise: Promise<string>;
    scope: string | null;
  } | null>(null);
  const reasoningSegmentClosedRef = useRef(false);
  const appliedModelRef = useRef<string | null>(null);
  const appliedReasoningRef = useRef<{
    sessionId: string;
    effort: ReasoningEffort;
  } | null>(null);
  const recreateRuntimeSessionRef = useRef(false);
  const lastRuntimeSessionWasCreatedRef = useRef(false);
  const pendingClarifyRef = useRef<{
    requestId: string;
    sessionId: string | null;
    responding: boolean;
    settled?: boolean;
    activeTurn: ActiveTurn | null;
  } | null>(null);
  const pendingApprovalsRef = useRef<PendingDashboardApproval[]>([]);
  const approvalNonceRef = useRef(0);
  const pendingRecoveredContinuationRef = useRef<
    DesktopSessionContinuationItem[]
  >([]);
  const lastSyncedCwdRef = useRef<string | null>(null);
  // Delta coalescing: streaming events arrive many times per second, and each
  // `setMessages` costs a full transcript reconciliation. Deltas are applied
  // to `messagesRef` synchronously — the write-through ref from
  // useTranscriptState is the source of truth every transcript writer builds
  // on — while the React commit is batched to one per animation frame. The
  // flush publishes whatever the ref holds at frame time, so a frame that
  // fires after another writer took over simply republishes (or advances to)
  // that newer state; it can never resurrect an older transcript. That
  // one-way property is what previously required a pinned-array guard here,
  // and it dropped chunks when a functional writer forked from a pre-delta
  // commit (#757's coalesced twin).
  const deltaFlushHandleRef = useRef<number | null>(null);

  const cancelScheduledFlush = useCallback((): void => {
    if (deltaFlushHandleRef.current === null) return;
    const cancel =
      typeof cancelAnimationFrame === "function"
        ? cancelAnimationFrame
        : clearTimeout;
    cancel(deltaFlushHandleRef.current);
    deltaFlushHandleRef.current = null;
  }, []);

  // Coalesced commit for high-frequency streaming events; at most one
  // `setMessages` per animation frame while a burst of deltas lands.
  const scheduleDeltaFlush = useCallback((): void => {
    if (deltaFlushHandleRef.current !== null) return;
    const raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (cb: FrameRequestCallback): number =>
            setTimeout(() => cb(0), 16) as unknown as number;
    deltaFlushHandleRef.current = raf(() => {
      deltaFlushHandleRef.current = null;
      setMessages(messagesRef.current);
    });
  }, [setMessages, messagesRef]);

  // Immediate commit for lifecycle events, superseding any pending frame.
  const flushDeltasNow = useCallback(
    (next: ChatMessage[]): void => {
      cancelScheduledFlush();
      setMessages(next);
    },
    [cancelScheduledFlush, setMessages],
  );

  const expirePendingClarifyRef = useRef<(failActiveTurn?: boolean) => void>(
    () => undefined,
  );
  expirePendingClarifyRef.current = (failActiveTurn = false): void => {
    const pending = pendingClarifyRef.current;
    pendingClarifyRef.current = null;
    if (!pending) return;
    if (
      failActiveTurn &&
      pending.responding &&
      activeTurnRef.current === pending.activeTurn
    ) {
      if (activeTurnRef.current) activeTurnRef.current.status = "failed";
      activeTurnRef.current = null;
      setToolProgress(null);
      setIsLoading(false);
    }
    setMessages((current) =>
      current.map((message) =>
        message.kind === "clarify" &&
        message.responsePath === "dashboard" &&
        message.requestId === pending.requestId &&
        !message.resolved
          ? { ...message, unavailable: true }
          : message,
      ),
    );
  };

  const expirePendingApprovalsRef = useRef<
    (failActiveTurn?: boolean, preserveResponding?: boolean) => void
  >(() => undefined);
  expirePendingApprovalsRef.current = (
    failActiveTurn = false,
    preserveResponding = false,
  ): void => {
    if (pendingApprovalsRef.current.length === 0) return;
    const pendingIds = new Set<string>();
    pendingApprovalsRef.current = pendingApprovalsRef.current.filter(
      (pending) => {
        // Turn completion can precede the response RPC acknowledgement. Keep
        // only decisions already in flight; unanswered requests still expire.
        if (preserveResponding && pending.responding) {
          pending.completed = true;
          return true;
        }
        pendingIds.add(pending.requestId);
        return false;
      },
    );
    setMessages((current) => {
      const unavailable = current.map((message) =>
        message.kind === "approval" &&
        pendingIds.has(message.requestId) &&
        !message.resolved
          ? { ...message, unavailable: true }
          : message,
      );
      messagesRef.current = unavailable;
      return unavailable;
    });
    if (failActiveTurn) {
      const activeTurn = activeTurnRef.current;
      if (activeTurn) activeTurn.status = "failed";
      activeTurnRef.current = null;
      setToolProgress(null);
      setIsLoading(false);
    }
  };

  useEffect(() => {
    // Cancel any pending coalesced flush on unmount/teardown — just avoids a
    // setState-after-unmount; nothing is lost, the ref stays the truth.
    return cancelScheduledFlush;
  }, [cancelScheduledFlush]);

  useEffect(() => {
    // Clearing the transcript invalidates pending cards without copying a
    // potentially stale React snapshot back over coalesced stream deltas.
    if (messagesRef.current.length === 0) {
      pendingApprovalsRef.current = [];
      pendingClarifyRef.current = null;
    }
  });

  useEffect(() => {
    if (hermesSessionId === storedSessionIdRef.current) return;
    const client = clientRef.current;
    const previousRuntime = runtimeSessionIdRef.current;
    if (client?.usesSessionAuthority && previousRuntime) {
      void client
        .request("session.close", { session_id: previousRuntime })
        .catch(() => undefined);
    }
    conversationGenerationRef.current += 1;
    appliedReasoningRef.current = null;
    setEffectiveReasoningEffort(undefined);
    recoveryRef.current = null;
    replayCursorRef.current = null;
    unconfirmedSubmissionRef.current = null;
    setAgentQueue([]);
    setAgentQueueHeld(false);
    subagentResumeRef.current = null;
    expirePendingApprovalsRef.current();
    storedSessionIdRef.current = hermesSessionId;
    runtimeSessionIdRef.current = null;
    reasoningSegmentClosedRef.current = false;
    appliedModelRef.current = null;
    recreateRuntimeSessionRef.current = false;
    lastRuntimeSessionWasCreatedRef.current = false;
    expirePendingClarifyRef.current();
    lastSyncedCwdRef.current = null;
  }, [setEffectiveReasoningEffort, hermesSessionId]);

  useEffect(() => {
    appliedModelRef.current = null;
  }, [model, provider]);

  useEffect(() => {
    clientGenerationRef.current += 1;
    appliedReasoningRef.current = null;
    setEffectiveReasoningEffort(undefined);
    recoveryRef.current = null;
    replayCursorRef.current = null;
    unconfirmedSubmissionRef.current = null;
    setAgentQueue([]);
    setAgentQueueHeld(false);
    retireSupersededSubmissionRef.current?.();
    retireSupersededSubmissionRef.current = null;
    cumulativeUsageRef.current.clear();
    subagentResumeRef.current = null;
    dashboardUnavailableRef.current = false;
    expirePendingApprovalsRef.current(true);
    clientRef.current?.close();
    clientRef.current = null;
    connectingRef.current = null;
    runtimeSessionIdRef.current = null;
    reasoningSegmentClosedRef.current = false;
    appliedModelRef.current = null;
    recreateRuntimeSessionRef.current = false;
    lastRuntimeSessionWasCreatedRef.current = false;
    expirePendingClarifyRef.current();
    pendingRecoveredContinuationRef.current = [];
    lastSyncedCwdRef.current = null;
  }, [
    setEffectiveReasoningEffort,
    connectionId,
    connectionMode,
    connectionRevision,
    profile,
  ]);

  // Subagent state is keyed by the conversation the user is looking at: the
  // durable session id once it exists, else the runtime id the events carry.
  const subagentSessionKey = useCallback(
    (): string | null =>
      subagentScopeKey(
        connectionId,
        profile,
        storedSessionIdRef.current ??
          hermesSessionId ??
          runtimeSessionIdRef.current,
        connectionRevision,
      ),
    [connectionId, profile, connectionRevision, hermesSessionId],
  );

  const retireApproval = useCallback(
    (requestId: string): void => {
      pendingApprovalsRef.current = pendingApprovalsRef.current.filter(
        (pending) => pending.requestId !== requestId,
      );
      setMessages((current) =>
        current.map((message) =>
          message.kind === "approval" &&
          message.responsePath === "dashboard" &&
          message.requestId === requestId &&
          !message.resolved
            ? { ...message, unavailable: true }
            : message,
        ),
      );
    },
    [setMessages],
  );

  const handleGatewayEvent = useCallback(
    (event: DashboardRpcEvent): void => {
      const runtimeSessionId = runtimeSessionIdRef.current;
      if (
        event.session_id &&
        runtimeSessionId &&
        event.session_id !== runtimeSessionId
      ) {
        logDashboardEvent(event, "dropped", runtimeSessionId);
        return;
      }
      const epoch = event.replay_epoch ?? clientRef.current?.replayEpoch;
      if (event.session_id && epoch && typeof event.seq === "number") {
        const previous = replayCursorRef.current;
        if (previous?.epoch === epoch && previous.sequence >= event.seq) return;
        replayCursorRef.current = {
          epoch,
          sequence: event.seq,
        };
      }
      if (
        event.type === "session.info" &&
        event.payload &&
        typeof event.payload === "object"
      ) {
        if (runtimeSessionId && event.session_id === runtimeSessionId) {
          const effort = readEffectiveReasoningEffort(event.payload);
          if (
            effort !== undefined ||
            (event.payload as Record<string, unknown>).model_switch_pending ===
              true
          )
            setEffectiveReasoningEffort(event.payload);
        }
        const snapshot = event.payload as DashboardSessionSnapshot;
        applyAgentQueue(snapshot);
      }
      const attempt = unconfirmedSubmissionRef.current;
      if (
        attempt &&
        event.type === "message.complete" &&
        (!attempt.id ||
          asRecord(asRecord(event.payload).persisted_turn).submission_id ===
            attempt.id)
      ) {
        unconfirmedSubmissionRef.current = null;
      }
      logDashboardEvent(event, "accepted", runtimeSessionId);
      if (
        onPetEvent &&
        [
          "tool.start",
          "tool.generating",
          "tool.complete",
          "thinking.delta",
          "reasoning.delta",
          "approval.request",
          "clarify.request",
          "clarify.expire",
          "message.complete",
        ].includes(event.type)
      )
        onPetEvent(event);

      // A delegated child relays its activity into THIS conversation as
      // `subagent.*` events. That is application state for the in-chat roster
      // (what is running, and steering it), not transcript content, so it must
      // never reach the message-stream adapter.
      // @lat: [[subagents#Transport wiring]]
      if (isSubagentEvent(event.type)) {
        const key = subagentSessionKey();
        if (!key) return;
        applySubagentEvent(key, event);
        return;
      }

      // A new turn retires the previous turn's finished rows; children that
      // outlived the turn that spawned them stay visible.
      if (event.type === "message.start") {
        const key = subagentSessionKey();
        if (key) pruneFinishedSubagents(key);
      }

      if (event.type === "session.info") {
        if (event.session_id)
          routingRef.current?.update(event.session_id, event.payload);
        const recordRuntimeInfo = window.hermesAPI.recordAgentRuntimeInfo;
        if (typeof recordRuntimeInfo === "function") {
          void recordRuntimeInfo(event.payload, profile, connectionId).catch(
            () => undefined,
          );
        }
        return;
      }

      // Background (`/btw`) prompts run on a separate agent and report back via
      // `background.complete` — outside the main turn lifecycle, so render the
      // answer as a standalone agent message without touching isLoading or the
      // active turn.
      if (event.type === "background.complete") {
        const p =
          event.payload && typeof event.payload === "object"
            ? (event.payload as { task_id?: string; text?: string })
            : {};
        const label = p.task_id ? `[bg ${p.task_id}] ` : "[bg] ";
        const body = String(p.text ?? "").trim() || "(no output)";
        const appended: ChatMessage[] = [
          ...messagesRef.current,
          {
            id: `bg-${p.task_id || Date.now()}`,
            role: "agent",
            content: `${label}${body}`,
          },
        ];
        flushDeltasNow(appended);
        return;
      }

      const failed =
        event.type === "message.complete" && completionFailed(event.payload);
      if (event.type === "approval.expire") {
        const requestId = gatewayApprovalRequestId(event.payload);
        if (!requestId) return;
        const pending = pendingApprovalsRef.current.find(
          (entry) => entry.requestId === requestId,
        );
        if (pending?.responding) {
          pending.settled = true;
          return;
        }
        retireApproval(requestId);
        return;
      }
      const approvalRequestId =
        event.type === "approval.request"
          ? dashboardApprovalRequestId(
              event,
              Date.now(),
              ++approvalNonceRef.current,
            )
          : undefined;
      if (approvalRequestId) {
        // Replayed terminal cards must not re-enter the FIFO queue: their UI
        // cannot be answered again, so they would block every later request.
        const previous = messagesRef.current.find(
          (message) =>
            message.kind === "approval" &&
            message.responsePath === "dashboard" &&
            message.requestId === approvalRequestId,
        );
        if (
          previous?.kind === "approval" &&
          !(
            event.payload &&
            typeof event.payload === "object" &&
            (event.payload as Record<string, unknown>).server_request_replay ===
              true
          ) &&
          (previous.resolved || previous.unavailable)
        )
          return;
        const sessionId = event.session_id || runtimeSessionId;
        if (sessionId) {
          if (
            !pendingApprovalsRef.current.some(
              (pending) => pending.requestId === approvalRequestId,
            )
          ) {
            pendingApprovalsRef.current = [
              ...pendingApprovalsRef.current,
              {
                requestId: approvalRequestId,
                gatewayRequestId: gatewayApprovalRequestId(event.payload),
                responding: false,
                sessionId,
                choices: normalizeApprovalRequest(
                  event.payload,
                  approvalRequestId,
                ).choices,
              },
            ];
          }
        }
      }
      const next = applyDashboardStreamEvent(
        {
          messages: messagesRef.current,
          reasoningSegmentClosed: reasoningSegmentClosedRef.current,
        },
        event,
        {
          activeTurn: activeTurnRef.current,
          approvalRequestId,
          renderAssistantDeltas:
            connectionMode === "local" ||
            clientRef.current?.usesSessionAuthority === true,
        },
      );
      reasoningSegmentClosedRef.current = next.reasoningSegmentClosed;
      const nextMessages = failed
        ? markActiveTurnFailed(
            next.messages,
            completionErrorMessage(event.payload),
            activeTurnRef.current,
          )
        : next.messages;
      messagesRef.current = nextMessages;
      // High-frequency stream events coalesce into one commit per frame;
      // lifecycle events (start/complete/clarify/tool boundaries) commit
      // immediately so dependent state (isLoading, toolProgress, approval
      // cards) can't observe a stale transcript.
      const isCoalescableDelta =
        event.type === "message.delta" ||
        event.type === "thinking.delta" ||
        event.type === "reasoning.delta" ||
        event.type === "tool.progress" ||
        event.type === "tool.generating";
      if (isCoalescableDelta) {
        scheduleDeltaFlush();
      } else {
        flushDeltasNow(nextMessages);
      }

      if (
        event.type === "approval.request" &&
        !gatewayApprovalRequestId(event.payload)
      ) {
        // A local display ID cannot safely select a command in an upstream
        // FIFO queue. Stop instead of asking the user to approve an unknown target.
        expirePendingApprovalsRef.current(true);
        if (runtimeSessionId) {
          void clientRef.current
            ?.request("session.interrupt", { session_id: runtimeSessionId })
            .catch(() => undefined);
        }
        return;
      }

      if (event.type === "message.complete") {
        // A reply RPC can be acknowledged after the resumed turn finishes.
        if (!pendingClarifyRef.current?.responding)
          expirePendingClarifyRef.current();
        expirePendingApprovalsRef.current(false, true);
        if (failed) {
          appliedModelRef.current = null;
          recreateRuntimeSessionRef.current = true;
          const storedSessionId = storedSessionIdRef.current;
          const userContent = userContentById(
            messagesRef.current,
            activeTurnRef.current?.userId,
          );
          const recordLocalError = window.hermesAPI.recordSessionLocalError;
          if (
            dashboardShouldPersistLocalOverlays(connectionMode) &&
            storedSessionId &&
            userContent &&
            typeof recordLocalError === "function"
          ) {
            void recordLocalError(storedSessionId, {
              userContent,
              error: completionErrorMessage(event.payload),
            }).catch(() => undefined);
          }
        }
        const activeTurn = activeTurnRef.current;
        if (activeTurn) activeTurn.status = failed ? "failed" : "completed";
        activeTurnRef.current = null;
        setToolProgress(null);
        setIsLoading(false);
        const usage = dashboardUsageDelta(
          event.payload,
          runtimeSessionId || event.session_id || "pending",
          cumulativeUsageRef.current,
        );
        if (usage || !failed) {
          // The gauge only renders when `contextTokens` is set, so it must be
          // populated even when the provider omits usage — entirely
          // (usageFromPayload → null) or just the prompt-side counts. Exact
          // payload values win; otherwise fall back to the chars/4 transcript
          // estimate, then to the previous turn's value. A failed turn with no
          // usage doesn't fabricate one — nothing new entered the context.
          const estimatedContextTokens = estimateContextTokens(
            messagesRef.current,
          );
          setUsage((prev) => ({
            promptTokens:
              (prev?.promptTokens || 0) + (usage?.promptTokens || 0),
            completionTokens:
              (prev?.completionTokens || 0) + (usage?.completionTokens || 0),
            totalTokens: (prev?.totalTokens || 0) + (usage?.totalTokens || 0),
            cost: prev?.cost,
            contextTokens:
              usage?.contextTokens ||
              estimatedContextTokens ||
              prev?.contextTokens,
            // Exact when the provider reported it; an estimate when we fell back
            // to the transcript; otherwise whatever the previous turn had.
            contextEstimated: usage?.contextTokens
              ? false
              : estimatedContextTokens
                ? true
                : prev?.contextEstimated,
            contextWindowTokens:
              usage?.contextWindowTokens || prev?.contextWindowTokens,
            cacheReadTokens: prev?.cacheReadTokens,
            cacheWriteTokens: prev?.cacheWriteTokens,
          }));
        }
      }

      if (event.type === "clarify.expire" || event.type === "clarify.request") {
        const payload =
          event.payload && typeof event.payload === "object"
            ? (event.payload as { request_id?: unknown; settled?: boolean })
            : {};
        const requestId =
          typeof payload.request_id === "string" ? payload.request_id : "";
        const pending = pendingClarifyRef.current;
        if (event.type === "clarify.expire") {
          if (!requestId || pending?.requestId !== requestId) return;
          // The shared owner broadcasts settlement before acknowledging the
          // winning response. Only the receipt identifies which viewer won.
          if (pending.responding && payload.settled) {
            pending.settled = true;
            return;
          }
          expirePendingClarifyRef.current();
          // The Agent's blocking prompt returns on timeout and the original
          // turn resumes. Keep tracking it until message.complete arrives.
          if (pending.activeTurn?.status === "running") {
            activeTurnRef.current = pending.activeTurn;
            setIsLoading(true);
          }
          return;
        }
        // Replays must not retire a newer question or clear a turn that has
        // already resumed while its answer RPC is still being acknowledged.
        if (!requestId || pending?.requestId === requestId) return;
        const card = messagesRef.current.find(
          (message) =>
            message.kind === "clarify" &&
            message.responsePath === "dashboard" &&
            message.requestId === requestId,
        );
        if (card?.kind !== "clarify" || card.resolved || card.unavailable)
          return;
        expirePendingClarifyRef.current();
        pendingClarifyRef.current = {
          requestId,
          sessionId: runtimeSessionId,
          responding: false,
          activeTurn: activeTurnRef.current,
        };
        activeTurnRef.current = null;
        setToolProgress(null);
        setIsLoading(false);
      }
    },
    [
      setEffectiveReasoningEffort,
      activeTurnRef,
      applyAgentQueue,
      connectionId,
      connectionMode,
      flushDeltasNow,
      messagesRef,
      onPetEvent,
      retireApproval,
      scheduleDeltaFlush,
      profile,
      subagentSessionKey,
      setIsLoading,
      setToolProgress,
      setUsage,
    ],
  );

  const ensureClient =
    useCallback(async (): Promise<DashboardGatewayClient> => {
      const existing = clientRef.current;
      if (existing?.connected) return existing;
      // Already known unavailable on this remote/SSH connection — fail fast so the
      // caller falls back to legacy without re-running the slow status+probe.
      if (dashboardUnavailableRef.current) {
        throw new Error("Hermes dashboard transport is unavailable");
      }
      if (connectingRef.current) return connectingRef.current;

      const generation = clientGenerationRef.current;
      const pending = (async () => {
        const authority = getConnectionAuthority
          ? await getConnectionAuthority()
          : null;
        const assertAuthority = async (
          isClosed?: () => boolean,
        ): Promise<void> => {
          const currentAuthority = getConnectionAuthority
            ? await getConnectionAuthority()
            : null;
          if (
            clientGenerationRef.current !== generation ||
            isClosed?.() ||
            (getConnectionAuthority &&
              (!authority || currentAuthority !== authority))
          ) {
            const error = new Error(
              "Hermes dashboard connection authority changed. Retry on the current chat.",
            ) as Error & { dashboardWasReachable?: boolean };
            error.dashboardWasReachable = true;
            throw error;
          }
        };
        if (getConnectionAuthority) await assertAuthority();
        // The dashboard `/api/ws` is the ONLY chat transport when a dashboard is
        // available (matching apps/desktop, which has no /v1 chat path). A WS
        // drop / "socket hang up" — e.g. a momentary SSH tunnel blip — is
        // TRANSIENT and must reconnect, NOT fall back to the main-process /v1
        // path: over the dashboard tunnel /v1 doesn't exist and 405s. So retry
        // the connect (re-running startDashboard each attempt to re-establish the
        // tunnel). Only a genuinely-absent dashboard (running=false) latches the
        // negative flag and lets the caller drop to legacy gateway /v1.
        let lastConnectErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const status = await window.hermesAPI.startDashboard(
            profile,
            connectionId,
          );
          if (clientGenerationRef.current !== generation) {
            throw new Error("Hermes dashboard connection was superseded");
          }
          if (!status.running || !status.connection) {
            if (status.needsOAuthLogin) {
              const error = new Error(
                status.error || "Remote gateway sign-in is required",
              ) as Error & { dashboardWasReachable?: boolean };
              error.dashboardWasReachable = true;
              throw error;
            }
            // No dashboard on this remote (gateway-only install). Latch + notify
            // only in auto mode where we actually fall back to legacy.
            if (
              !recoveryRef.current &&
              connectionMode !== "local" &&
              fallbackOnUnavailable &&
              !dashboardUnavailableRef.current
            ) {
              dashboardUnavailableRef.current = true;
              onDashboardUnavailable?.(
                status.error || "Hermes dashboard transport is unavailable",
              );
            }
            throw new Error(
              status.error || "Hermes dashboard transport is unavailable",
            );
          }
          let clientClosed = false;
          let eventTail = Promise.resolve();
          const client: DashboardGatewayClient = new DashboardGatewayClient({
            profile,
            waitForGatewayReady: true,
            onEvent: (event) => {
              if (!getConnectionAuthority) {
                handleGatewayEvent(event);
                return;
              }
              eventTail = eventTail
                .then(async () => {
                  await assertAuthority(() => clientClosed);
                  if (
                    !clientClosed &&
                    clientGenerationRef.current === generation
                  )
                    handleGatewayEvent(event);
                })
                .catch(() => undefined);
              if (clientRef.current === client)
                eventTailRef.current = eventTail;
            },
            onClose: () => {
              clientClosed = true;
              if (clientRef.current === client) {
                const disconnectedRuntime = runtimeSessionIdRef.current;
                const recover =
                  disconnectedRuntime &&
                  (client.usesSessionAuthority || !!client.replayEpoch);
                expirePendingClarifyRef.current(!recover);
                expirePendingApprovalsRef.current(!recover);
                runtimeSessionIdRef.current = null;
                setEffectiveReasoningEffort(undefined);
                appliedModelRef.current = null;
                clientRef.current = null;
                if (recover && disconnectedRuntime)
                  reconnectRef.current(disconnectedRuntime);
              }
            },
          });
          if (getConnectionAuthority) {
            const nativeRequest = client.request.bind(client);
            client.request = async <T>(
              method: string,
              params: Record<string, unknown> = {},
            ): Promise<T> => {
              await assertAuthority(() => clientClosed);
              const result = await nativeRequest<T>(method, params);
              await assertAuthority(() => clientClosed);
              return result;
            };
          }
          try {
            if (getConnectionAuthority)
              await assertAuthority(() => clientClosed);
            const freshUrl = window.hermesAPI.freshDashboardWsUrl
              ? await window.hermesAPI.freshDashboardWsUrl(
                  profile,
                  connectionId,
                )
              : status.connection.wsUrl;
            if (!freshUrl) {
              throw new Error("Hermes dashboard WebSocket URL is unavailable");
            }
            if (getConnectionAuthority)
              await assertAuthority(() => clientClosed);
            await client.connect(freshUrl);
            if (getConnectionAuthority) {
              await assertAuthority(() => clientClosed);
              // connect() begins with close() to clean up a prior socket. Only
              // intercept explicit teardown after this new socket is admitted.
              const nativeClose = client.close.bind(client);
              client.close = () => {
                clientClosed = true;
                nativeClose();
              };
            }
          } catch (err) {
            clientClosed = true;
            lastConnectErr = err;
            client.close();
            if (clientGenerationRef.current !== generation) {
              throw new Error("Hermes dashboard connection was superseded");
            }
            if (recoveryRef.current) break; // Recovery owns the retry budget.
            // Transient connect failure while the dashboard IS up — back off and
            // retry (the tunnel may be re-establishing).
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
            continue;
          }
          if (clientGenerationRef.current !== generation) {
            client.close();
            throw new Error("Hermes dashboard connection was superseded");
          }
          clientRef.current = client;
          routingRef.current =
            status.connection.mode === "local" && status.connection.routingId
              ? new DashboardRouting(status.connection.routingId)
              : null;
          eventTailRef.current = eventTail;
          return client;
        }
        // Dashboard was up but the WS wouldn't stay connected. Tag the error so
        // the caller fails the turn (and lets the user retry) instead of POSTing
        // /v1 to the dashboard tunnel (which 405s).
        const err = new Error(
          lastConnectErr instanceof Error
            ? `Hermes dashboard chat connection failed: ${lastConnectErr.message}`
            : "Hermes dashboard chat connection failed",
        ) as Error & { dashboardWasReachable?: boolean };
        err.dashboardWasReachable = true;
        throw err;
      })();
      connectingRef.current = pending;

      try {
        return await pending;
      } finally {
        if (connectingRef.current === pending) {
          connectingRef.current = null;
        }
      }
    }, [
      setEffectiveReasoningEffort,
      handleGatewayEvent,
      getConnectionAuthority,
      profile,
      connectionId,
      connectionMode,
      fallbackOnUnavailable,
      onDashboardUnavailable,
    ]);

  const ensureRuntimeSession = useCallback(
    async (
      client: DashboardPromptClient,
      options: {
        excludeSeedUserId?: string | null;
        forceCreate?: boolean;
        assertCurrent?: () => void;
        resumeOnly?: boolean;
        beforeActivate?: (snapshot: DashboardSessionSnapshot) => void;
      } = {},
    ): Promise<string> => {
      options.assertCurrent?.();
      const passive = subagentResumeRef.current;
      if (!options.forceCreate && passive && passive.generation === clientGenerationRef.current) {
        await passive.promise.catch(() => undefined);
        options.assertCurrent?.();
      }
      let targetSessionId = runtimeSessionIdRef.current;
      let justCreated = false;

      if (!targetSessionId) {
        const stored = storedSessionIdRef.current;
        const excludeSeedUserId =
          options.excludeSeedUserId ?? activeTurnRef.current?.userId ?? null;
        const response = await ensureDashboardRuntimeSession({
          client,
          contextFolder,
          excludeSeedUserId,
          forceCreate: options.forceCreate ?? false,
          resumeOnly: options.resumeOnly,
          messages: messagesRef.current,
          profile,
          storedSessionId: stored,
        });
        options.assertCurrent?.();
        if (
          options.resumeOnly &&
          (response.storedSessionId !== stored || !response.snapshot)
        )
          throw new Error("Could not resume the original Hermes session");
        const recordRuntimeInfo = window.hermesAPI.recordAgentRuntimeInfo;
        if (typeof recordRuntimeInfo === "function") {
          void recordRuntimeInfo(response.info, profile, connectionId).catch(
            () => undefined,
          );
        }

        if (stored && response.created) {
          pendingRecoveredContinuationRef.current =
            dashboardContinuationItemsFromTranscript(messagesRef.current, {
              excludeUserId: excludeSeedUserId,
            });
        }

        targetSessionId = response.runtimeSessionId;
        routingRef.current?.update(targetSessionId, response.info);
        // A resumed live runtime may already have counters. Its response is
        // captured before this prompt; do not count those historical tokens again.
        if (cumulativeUsagePayload(response.info))
          cumulativeUsageRef.current.set(
            targetSessionId,
            usageFromPayload(response.info) || {},
          );
        runtimeSessionIdRef.current = targetSessionId;
        setEffectiveReasoningEffort(response.info);
        lastRuntimeSessionWasCreatedRef.current = response.created;
        justCreated = response.created;
        if (justCreated && contextFolder) {
          lastSyncedCwdRef.current = contextFolder;
        }
        const storedId = response.storedSessionId;
        storedSessionIdRef.current = storedId;
        const snapshot = response.snapshot;
        if (snapshot) {
          options.beforeActivate?.(snapshot);
          const cursor = replayCursorRef.current;
          if (
            !cursor &&
            snapshot.replay_epoch &&
            typeof snapshot.last_sequence === "number"
          )
            replayCursorRef.current = {
              epoch: snapshot.replay_epoch,
              sequence: snapshot.last_sequence,
            };
          applyAgentQueue(snapshot);
        }
        recreateRuntimeSessionRef.current = false;
        setHermesSessionId(storedId);
      }

      client.activateServerRequests?.(targetSessionId);

      if (
        contextFolder &&
        targetSessionId &&
        lastSyncedCwdRef.current !== contextFolder
      ) {
        lastSyncedCwdRef.current = contextFolder;
        await client
          .request("session.cwd.set", {
            session_id: targetSessionId,
            cwd: contextFolder,
          })
          .catch((err) => {
            options.assertCurrent?.();
            lastSyncedCwdRef.current = null;
            console.warn("Failed to sync dashboard CWD:", err);
          });
      }

      options.assertCurrent?.();
      return targetSessionId;
    },
    [
      setEffectiveReasoningEffort,
      activeTurnRef,
      applyAgentQueue,
      connectionId,
      contextFolder,
      messagesRef,
      profile,
      setHermesSessionId,
    ],
  );

  // @lat: [[server-requests#Gateway reconnect]]
  reconnectRef.current = (runtimeId): void => {
    const stored = storedSessionIdRef.current;
    if (!enabled || !stored) return;
    const recovery = Symbol();
    recoveryRef.current = recovery;
    const generation = clientGenerationRef.current;
    const conversation = conversationGenerationRef.current;
    const current = (): boolean =>
      recoveryRef.current === recovery &&
      generation === clientGenerationRef.current &&
      conversation === conversationGenerationRef.current &&
      stored === storedSessionIdRef.current;
    const assertCurrent = (): void => {
      if (!current()) throw new Error("Hermes conversation changed");
    };
    setIsLoading(true);
    const resume = async (): Promise<void> => {
      const cursor = replayCursorRef.current;
      const client = await ensureClient();
      assertCurrent();
      const replay =
        cursor &&
        (client.usesSessionAuthority || cursor.epoch === client.replayEpoch)
          ? await client.request<{
              events?: unknown[];
              snapshot_required?: boolean;
              truncated?: boolean;
            }>(
              "session.events.since",
              client.usesSessionAuthority
                ? {
                    session_id: stored,
                    replay_epoch: cursor.epoch,
                    last_sequence: cursor.sequence,
                  }
                : {
                    session_id: runtimeId,
                    last_seen: cursor.sequence,
                    ...(profile ? { profile } : {}),
                  },
            )
          : null;
      assertCurrent();
      const replayGap =
        !!cursor && (!replay || replay.snapshot_required || replay.truncated);
      const rows =
        replayGap && window.hermesAPI.getSessionMessages
          ? await window.hermesAPI
              .getSessionMessages(stored, connectionId, profile)
              .catch(() => [])
          : [];
      assertCurrent();
      const withHistory = (messages: ChatMessage[]): ChatMessage[] =>
        rows?.length
          ? reconcileAfterDbRefresh(
              messages,
              dbItemsToChatMessages(rows as DbHistoryItem[]),
              { activeTurn: activeTurnRef.current },
            )
          : messages;
      let idleSnapshot: DashboardSessionSnapshot | undefined;
      const turn = activeTurnRef.current;
      await ensureRuntimeSession(client, {
        assertCurrent,
        resumeOnly: true,
        beforeActivate: (snapshot) => {
          const pending = snapshot.pending ?? [];
          const isRunning =
            !!snapshot.running ||
            !!snapshot.inflight?.streaming ||
            pending.some((item) => item.status === "started");
          if (isRunning && !activeTurnRef.current) {
            const index = messagesRef.current.findLastIndex(
              (message) => message.role === "user",
            );
            const user = messagesRef.current[index];
            if (user)
              activeTurnRef.current = {
                turnId: `gateway-${snapshot.execution_generation ?? user.id}`,
                userId: user.id,
                startIndex: index + 1,
                status: "running",
              };
          }
          if (replayGap) {
            replayCursorRef.current = null;
          } else {
            for (const value of replay?.events ?? []) {
              const event = normalizeDashboardNotification(value);
              if (
                event?.session_id === snapshot.session_id &&
                !/^(approval|clarify)\./.test(event.type)
              )
                handleGatewayEvent(event);
            }
          }
          if (!isRunning) {
            idleSnapshot = snapshot;
            return;
          }
          if (replayGap || !cursor) {
            // History reconciliation clears pending flags. Restore live text last.
            flushDeltasNow(
              restoreSnapshotReply(
                withHistory(messagesRef.current),
                activeTurnRef.current,
                snapshot,
                true,
              ),
            );
          }
          setIsLoading(true);
        },
      });
      // A shared owner can flush events between events.since and resume. Let
      // those events (including async authority checks) finish before using
      // the transcript as a fallback for a missing completion.
      await eventTailRef.current;
      assertCurrent();
      if (idleSnapshot && activeTurnRef.current === turn) {
        // Complete the streamed prefix before matching it to any saved reply.
        const messages = withHistory(
          restoreSnapshotReply(messagesRef.current, turn, idleSnapshot, false),
        );
        if (messages !== messagesRef.current) flushDeltasNow(messages);
        activeTurnRef.current = null;
        setToolProgress(null);
        setIsLoading(false);
      }
    };

    void (async () => {
      for (const delay of [0, 500, 1500, 4000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (!current()) return;
        try {
          await resume();
          if (!current()) return;
          recoveryRef.current = null;
          finishUnconfirmedSubmission();
          return;
        } catch {
          if (!current()) return;
        }
      }
      recoveryRef.current = null;
      if (unconfirmedSubmissionRef.current) {
        finishUnconfirmedSubmission();
      } else {
        const turn = activeTurnRef.current;
        const error =
          "Lost connection to Hermes. Reopen this chat to recover the latest messages.";
        setMessages((messages) =>
          turn
            ? markActiveTurnFailed(messages, error, turn)
            : [
                ...messages,
                {
                  id: crypto.randomUUID(),
                  role: "agent",
                  content: "",
                  error,
                  localOnly: true,
                },
              ],
        );
      }
      activeTurnRef.current = null;
      setToolProgress(null);
      setIsLoading(false);
    })();
  };

  const ensureSelectedModel = useCallback(
    async (
      client: DashboardPromptClient,
      sessionId: string,
      assertCurrent?: () => void,
    ): Promise<string> => {
      const command = dashboardModelCommand(provider, model);
      if (!command) return sessionId;
      if (client.usesSessionAuthority && model) {
        const before = await client.request<ModelOptionsResponse>(
          "model.options",
          { session_id: sessionId },
        );
        const selectedProvider = resolveDashboardProviderForModel(
          provider,
          model,
          modelBaseUrl,
          before,
        );
        assertCurrent?.();
        setResolvedReasoningRoute({
          selection: selectionKey,
          provider: selectedProvider,
          aliases: before.providers?.find((row) => row.slug === selectedProvider)?.aliases,
        });
        if (!dashboardModelMatches(selectedProvider, model, before)) {
          await client.request("session.info", { session_id: sessionId });
          const selectModel = (
            confirm?: string,
          ): Promise<ModelSelectionResponse> =>
            client.request("session.model", {
              session_id: sessionId,
              payload: {
                provider: selectedProvider,
                model,
                ...(confirm ? { confirm } : {}),
              },
            });
          const result = await selectModel();
          assertCurrent?.();
          if (result?.status === "confirmation_required") {
            if (
              !result.confirm ||
              typeof result.confirm_message !== "string" ||
              !window.confirm(result.confirm_message)
            )
              throw new Error(
                "The selected model change needs approval before sending.",
              );
            assertCurrent?.();
            const confirmed = await selectModel(result.confirm);
            if (confirmed?.status === "confirmation_required")
              throw new Error(
                "The model approval expired. Choose the model again to retry.",
              );
          }
        }
        assertCurrent?.();
        return sessionId;
      }
      const resetRuntimeSession = async (
        targetSessionId: string,
      ): Promise<string> => {
        const storedSessionId = storedSessionIdRef.current;
        await client
          .request("session.close", { session_id: targetSessionId })
          .catch(() => undefined);
        assertCurrent?.();
        runtimeSessionIdRef.current = null;
        replayCursorRef.current = null;
        setEffectiveReasoningEffort(undefined);
        pendingApprovalsRef.current = [];
        storedSessionIdRef.current = storedSessionId;
        reasoningSegmentClosedRef.current = false;
        appliedModelRef.current = null;
        return ensureRuntimeSession(client, { assertCurrent });
      };

      const switchAndValidate = async (
        targetSessionId: string,
      ): Promise<string> => {
        let before = await client.request<ModelOptionsResponse>(
          "model.options",
          {
            session_id: targetSessionId,
          },
        );
        let dashboardProvider = resolveDashboardProviderForModel(
          provider,
          model,
          modelBaseUrl,
          before,
        );

        if (
          storedSessionIdRef.current &&
          !dashboardModelMatches(dashboardProvider, model, before) &&
          (provider === "custom" ||
            (before.provider || "").toLowerCase().startsWith("custom"))
        ) {
          targetSessionId = await resetRuntimeSession(targetSessionId);
          before = await client.request<ModelOptionsResponse>("model.options", {
            session_id: targetSessionId,
          });
          dashboardProvider = resolveDashboardProviderForModel(
            provider,
            model,
            modelBaseUrl,
            before,
          );
          if (dashboardModelMatches(dashboardProvider, model, before)) {
            setResolvedReasoningRoute({
              selection: selectionKey,
              provider: dashboardProvider,
              aliases: before.providers?.find((row) => row.slug === dashboardProvider)?.aliases,
            });
            appliedModelRef.current = `${targetSessionId}\n${dashboardProvider}\n${model}`;
            return targetSessionId;
          }
        }

        if (
          provider === "custom" &&
          dashboardProvider === "custom" &&
          storedSessionIdRef.current
        ) {
          targetSessionId = await resetRuntimeSession(targetSessionId);

          const rebuilt = await client.request<ModelOptionsResponse>(
            "model.options",
            {
              session_id: targetSessionId,
            },
          );
          if (dashboardModelMatches("custom", model, rebuilt)) {
            appliedModelRef.current = `${targetSessionId}\ncustom\n${model}`;
            return targetSessionId;
          }
        }

        assertCurrent?.();
        setResolvedReasoningRoute({
          selection: selectionKey,
          provider: dashboardProvider,
          aliases: before.providers?.find((row) => row.slug === dashboardProvider)?.aliases,
        });
        const resolvedCommand = dashboardModelCommand(dashboardProvider, model);
        if (!resolvedCommand) return targetSessionId;
        const key = `${targetSessionId}\n${dashboardProvider}\n${model}`;
        let slashResponse: SlashExecResponse | null = null;
        // The runtime can fall back to another model after a successful turn.
        // A previous application is reusable only while fresh options agree.
        if (
          appliedModelRef.current !== key ||
          !dashboardModelMatches(dashboardProvider, model, before)
        ) {
          slashResponse = await client.request<SlashExecResponse>(
            "slash.exec",
            {
              session_id: targetSessionId,
              command: resolvedCommand,
            },
          );
        }

        // `before` is already the live state for this send. Only re-read after
        // slash.exec, which is the sole operation above that can change it.
        // This avoids a duplicate model.options round-trip on every later turn.
        const live = slashResponse
          ? await client.request<ModelOptionsResponse>("model.options", {
              session_id: targetSessionId,
            })
          : before;
        if (!dashboardModelMatches(dashboardProvider, model, live)) {
          appliedModelRef.current = null;
          const warning = slashResponse?.warning
            ? `; /model warning: ${slashResponse.warning}`
            : "";
          const output = slashResponse?.output
            ? `; /model output: ${slashResponse.output}`
            : "";
          throw new Error(
            `Hermes dashboard did not switch to ${dashboardProvider}/${model}; live model is ${live.provider || "unknown"}/${live.model || "unknown"}${warning}${output}; custom inventory: ${modelOptionsSummary(before)}`,
          );
        }
        appliedModelRef.current = key;
        return targetSessionId;
      };

      try {
        return await switchAndValidate(sessionId);
      } catch (err) {
        assertCurrent?.();
        if (!isDashboardSlashWorkerExitError(err)) throw err;
        appliedModelRef.current = null;
        const freshSessionId = await resetRuntimeSession(sessionId);
        return switchAndValidate(freshSessionId);
      }
    },
    [
      setEffectiveReasoningEffort,
      ensureRuntimeSession,
      model,
      modelBaseUrl,
      provider,
      selectionKey,
    ],
  );

  const ensureSelectedReasoning = useCallback(
    async (client: DashboardPromptClient, sessionId: string): Promise<void> => {
      const applied = appliedReasoningRef.current;
      if (
        reasoningEffort === undefined ||
        (client.usesSessionAuthority &&
          applied?.sessionId === sessionId &&
          applied.effort === reasoningEffort)
      )
        return;

      const owner = clientRef.current;

      if (client.usesSessionAuthority) {
        // Auto releases a shared session pin to the current profile default.
        await client.request("session.reasoning", {
          session_id: sessionId,
          payload: {
            effort: reasoningEffort === "auto" ? null : reasoningEffort,
          },
        });
      } else {
        // Standalone Dashboard servers expose the legacy session-scoped setter.
        // Explicit Auto releases the session pin; older servers may reject it.
        await client.request("config.set", {
          session_id: sessionId,
          key: "reasoning",
          value: reasoningEffort,
          scope: "session",
        });
      }

      if (
        clientRef.current === owner &&
        runtimeSessionIdRef.current === sessionId
      )
        appliedReasoningRef.current = { sessionId, effort: reasoningEffort };
    },
    [reasoningEffort],
  );

  const enqueueOnAgent = useCallback(
    async (text: string): Promise<boolean> => {
      const client = clientRef.current;
      const sessionId = runtimeSessionIdRef.current;
      if (!client?.connected || !client.usesSessionAuthority || !sessionId)
        return false;
      // The gateway defers a pick while a turn is running to the next claim.
      await ensureSelectedReasoning(client, sessionId);
      if (
        client !== clientRef.current ||
        sessionId !== runtimeSessionIdRef.current
      )
        throw new Error(
          "The Hermes conversation changed before queueing this message.",
        );
      await client.request("prompt.submit", {
        session_id: sessionId,
        text,
        submission_id: crypto.randomUUID(),
        queued: true,
      });
      return true;
    },
    [ensureSelectedReasoning],
  );
  const cancelAgentInput = useCallback(
    async (admissionId: string): Promise<void> => {
      const client = clientRef.current;
      const sessionId = runtimeSessionIdRef.current;
      if (!client?.connected || !client.usesSessionAuthority || !sessionId)
        return;
      await client.request("prompt.cancel", {
        session_id: sessionId,
        admission_id: admissionId,
      });
    },
    [],
  );
  const resumeAgentQueue = useCallback(async (): Promise<void> => {
    const client = clientRef.current;
    const sessionId = runtimeSessionIdRef.current;
    if (!client?.connected || !client.usesSessionAuthority || !sessionId)
      return;
    await client.request("prompt.resume_queue", { session_id: sessionId });
  }, []);

  const syncDashboardAttachments = useCallback(
    async (
      client: DashboardPromptClient,
      sessionId: string,
      attachments?: Attachment[],
    ): Promise<{ handled: boolean; refs: string[] }> => {
      return syncDashboardAttachmentsForSubmit(client, sessionId, attachments);
    },
    [],
  );

  const respondClarify = useCallback(
    async (requestId: string, answer: string): Promise<boolean> => {
      const pending = pendingClarifyRef.current;
      const client = clientRef.current;
      if (
        !enabled ||
        !pending ||
        pending.requestId !== requestId ||
        pending.responding ||
        pending.sessionId !== runtimeSessionIdRef.current ||
        !client?.connected
      )
        return false;
      pending.responding = true;
      activeTurnRef.current = pending.activeTurn;
      setIsLoading(true);
      try {
        const result = await client.request<{ status?: string }>(
          "clarify.respond",
          { request_id: requestId, answer },
        );
        if (
          !pendingClarifyRef.current ||
          pending.sessionId !== runtimeSessionIdRef.current ||
          clientRef.current !== client
        )
          return false;
        if (result?.status !== "ok") {
          if (pendingClarifyRef.current === pending) {
            if (result?.status === "already_resolved") pending.settled = true;
            if (!pending.settled) {
              setIsLoading(false);
              activeTurnRef.current = null;
            }
            expirePendingClarifyRef.current();
          }
          return false;
        }
        if (pendingClarifyRef.current === pending)
          pendingClarifyRef.current = null;
        setMessages((current) =>
          current.map((message) =>
            message.kind === "clarify" &&
            message.responsePath === "dashboard" &&
            message.requestId === requestId
              ? { ...message, answer, resolved: true, unavailable: false }
              : message,
          ),
        );
        return true;
      } catch {
        if (pendingClarifyRef.current === pending) {
          if (pending.settled) expirePendingClarifyRef.current();
          else {
            setIsLoading(false);
            activeTurnRef.current = null;
          }
        }
        return false;
      } finally {
        pending.responding = false;
      }
    },
    [enabled, setMessages, activeTurnRef, setIsLoading],
  );

  const sendMessage = useCallback(
    async (text: string, attachments?: Attachment[]): Promise<boolean> => {
      if (!enabled) return false;
      const submissionGeneration = ++submissionGenerationRef.current;
      const clientGeneration = clientGenerationRef.current;
      const conversationGeneration = conversationGenerationRef.current;
      const submittedTurn =
        pendingClarifyRef.current?.activeTurn ?? activeTurnRef.current;
      const ownsLifetime = (): boolean =>
        submissionGenerationRef.current === submissionGeneration &&
        clientGenerationRef.current === clientGeneration &&
        conversationGenerationRef.current === conversationGeneration;
      const ownsSubmission = (): boolean =>
        ownsLifetime() && activeTurnRef.current === submittedTurn;
      const retireSupersededSubmission = (): true => {
        // Teardown may invalidate the socket while this exact originating turn
        // still owns the UI. Retire only that turn; never touch current runtime
        // refs, persist an old-target error or project into a new pet authority.
        if (
          retireSupersededSubmissionRef.current ===
            retireSupersededSubmission &&
          submittedTurn &&
          submissionGenerationRef.current === submissionGeneration &&
          conversationGenerationRef.current === conversationGeneration &&
          activeTurnRef.current === submittedTurn
        ) {
          submittedTurn.status = "failed";
          setMessages((messages) =>
            markActiveTurnFailed(
              messages,
              "Dashboard connection changed during this turn. Retry on the current chat.",
              submittedTurn,
            ),
          );
          activeTurnRef.current = null;
          setToolProgress(null);
          setIsLoading(false);
        }
        return true;
      };
      retireSupersededSubmissionRef.current = retireSupersededSubmission;
      const handoffToLegacy = (): false => {
        // Only this invocation can release its Dashboard retirement authority.
        // A late handoff must never disarm a newer Dashboard-owned turn.
        if (
          retireSupersededSubmissionRef.current === retireSupersededSubmission
        )
          retireSupersededSubmissionRef.current = null;
        return false;
      };
      const assertSubmission = (): void => {
        if (!ownsSubmission())
          throw new Error("Hermes dashboard submission was superseded");
      };
      const pendingClarify = pendingClarifyRef.current;
      if (pendingClarify) {
        try {
          if (
            !(await respondClarify(pendingClarify.requestId, text)) &&
            !pendingClarify.settled
          ) {
            throw new Error(
              "Could not deliver the clarification answer. Retry from the question card.",
            );
          }
          return true;
        } catch (err) {
          if (
            !ownsLifetime() ||
            (activeTurnRef.current && activeTurnRef.current !== submittedTurn)
          )
            return retireSupersededSubmission();
          const message = err instanceof Error ? err.message : String(err);
          const activeTurn = submittedTurn;
          if (activeTurn) activeTurn.status = "failed";
          setMessages((prev) =>
            markActiveTurnFailed(prev, message, activeTurn),
          );
          activeTurnRef.current = null;
          setToolProgress(null);
          setIsLoading(false);
          return true;
        }
      }
      // A late reply from the completed turn must not affect a new prompt
      // using the same runtime session, especially on an unresolved ACK.
      if (pendingApprovalsRef.current.some((pending) => pending.completed)) {
        expirePendingApprovalsRef.current();
      }
      const dashboardText = dashboardPromptTextForAttachments(
        text,
        attachments,
      );
      const mergePendingRecoveredContinuation = (
        existing: DesktopSessionContinuationItem[],
      ): DesktopSessionContinuationItem[] => {
        if (pendingRecoveredContinuationRef.current.length === 0) {
          return existing;
        }
        const pending = pendingRecoveredContinuationRef.current;
        pendingRecoveredContinuationRef.current = [];
        return existing.length > 0 ? existing : pending;
      };
      const recordContinuationItems = async (
        items: DesktopSessionContinuationItem[],
      ): Promise<void> => {
        const storedSessionId = storedSessionIdRef.current;
        const recordContinuation = window.hermesAPI.recordSessionContinuation;
        if (
          dashboardShouldPersistLocalOverlays(connectionMode) &&
          storedSessionId &&
          items.length > 0 &&
          typeof recordContinuation === "function"
        ) {
          await recordContinuation(storedSessionId, items).catch(
            () => undefined,
          );
          assertSubmission();
        }
      };
      const failActiveTurn = (message: string): true => {
        // The native request is already handled; an obsolete reply must not
        // fail a replacement turn or send it through the legacy fallback.
        if (!ownsSubmission()) return retireSupersededSubmission();
        onPetFailure?.();
        const activeTurn = submittedTurn;
        if (activeTurn) activeTurn.status = "failed";
        if (pendingApprovalsRef.current.length) {
          expirePendingApprovalsRef.current();
          // A busy refusal did not admit this turn. Do not interrupt the
          // upstream work that owns the runtime merely to retire our UI error.
          if (!isDashboardSessionBusyError(message)) {
            void clientRef.current
              ?.request("session.interrupt", {
                session_id: runtimeSessionIdRef.current,
              })
              .catch(() => undefined);
          }
        }
        setMessages((prev) => markActiveTurnFailed(prev, message, activeTurn));
        const storedSessionId = storedSessionIdRef.current;
        const userContent = userContentById(
          messagesRef.current,
          activeTurn?.userId,
        );
        const recordLocalError = window.hermesAPI.recordSessionLocalError;
        if (
          dashboardShouldPersistLocalOverlays(connectionMode) &&
          storedSessionId &&
          userContent &&
          typeof recordLocalError === "function"
        ) {
          void recordLocalError(storedSessionId, {
            userContent,
            error: message,
          }).catch(() => undefined);
        }
        activeTurnRef.current = null;
        setToolProgress(null);
        setIsLoading(false);
        return true;
      };
      if (dashboardText === null) {
        if (fallbackOnUnavailable) {
          if (reasoningEffort !== undefined) {
            return failActiveTurn(
              "Legacy fallback cannot preserve the selected session reasoning. Retry with Dashboard available.",
            );
          }
          return handoffToLegacy();
        }
        return failActiveTurn(
          "Dashboard chat supports image attachments only in this build. Use Auto or Legacy for mixed file attachments.",
        );
      }

      let client: DashboardGatewayClient;
      try {
        client = await ensureClient();
      } catch (err) {
        if (!ownsSubmission()) return retireSupersededSubmission();
        // Dashboard was reachable but the chat WS wouldn't connect: do NOT fall
        // back to the /v1 path — over the dashboard tunnel /v1 doesn't exist and
        // 405s. Surface the error so the user retries on the same transport.
        if (
          (err as { dashboardWasReachable?: boolean })?.dashboardWasReachable
        ) {
          const message = err instanceof Error ? err.message : String(err);
          return failActiveTurn(message);
        }
        if (fallbackOnUnavailable) {
          if (reasoningEffort !== undefined) {
            return failActiveTurn(
              "Legacy fallback cannot preserve the selected session reasoning. Retry with Dashboard available.",
            );
          }
          console.warn("Falling back to legacy chat transport.", err);
          return handoffToLegacy();
        }
        const message = err instanceof Error ? err.message : String(err);
        return failActiveTurn(message);
      }

      if (!ownsSubmission()) return retireSupersededSubmission();
      // Session/model/attachment helpers may mutate runtime refs after their
      // awaits. Admit each response only while this submission still owns them.
      const submissionClient: DashboardPromptClient = {
        usesSessionAuthority: client.usesSessionAuthority,
        replayEpoch: client.replayEpoch,
        // @lat: [[server-requests#Submission runtime ownership]]
        activateServerRequests(sessionId: string): void {
          assertSubmission();
          client.activateServerRequests(sessionId);
        },
        async request<T = unknown>(
          method: string,
          params?: Record<string, unknown>,
        ): Promise<T> {
          assertSubmission();
          const attempt =
            method === "prompt.submit" &&
            (client.usesSessionAuthority || client.replayEpoch)
              ? {
                  client,
                  id:
                    typeof params?.submission_id === "string"
                      ? params.submission_id
                      : undefined,
                  turnId: submittedTurn?.turnId,
                }
              : null;
          if (attempt) unconfirmedSubmissionRef.current = attempt;
          try {
            const result = await client.request<T>(method, params);
            if (attempt && unconfirmedSubmissionRef.current === attempt)
              unconfirmedSubmissionRef.current = null;
            assertSubmission();
            return result;
          } catch (error) {
            if (
              attempt &&
              client.connected &&
              unconfirmedSubmissionRef.current === attempt
            )
              unconfirmedSubmissionRef.current = null;
            throw error;
          }
        },
      };
      let submitAttempted = false;
      let routingTicket: string | null = null;
      try {
        let continuationItems: DesktopSessionContinuationItem[] = [];
        const forceCreateRuntime = recreateRuntimeSessionRef.current;
        if (recreateRuntimeSessionRef.current) {
          continuationItems = dashboardContinuationItemsFromTranscript(
            messagesRef.current,
            { excludeUserId: activeTurnRef.current?.userId ?? null },
          );
          const staleRuntimeSessionId = runtimeSessionIdRef.current;
          if (staleRuntimeSessionId) {
            await submissionClient
              .request("session.close", { session_id: staleRuntimeSessionId })
              .catch(() => undefined);
            assertSubmission();
          }
          runtimeSessionIdRef.current = null;
          setEffectiveReasoningEffort(undefined);
          pendingApprovalsRef.current = [];
          reasoningSegmentClosedRef.current = false;
          appliedModelRef.current = null;
        }
        const runtimeSessionId = await ensureRuntimeSession(submissionClient, {
          forceCreate: forceCreateRuntime,
          assertCurrent: assertSubmission,
        });
        assertSubmission();
        if (
          lastRuntimeSessionWasCreatedRef.current ||
          pendingRecoveredContinuationRef.current.length > 0
        ) {
          continuationItems =
            mergePendingRecoveredContinuation(continuationItems);
        } else {
          continuationItems = [];
        }
        await recordContinuationItems(continuationItems);
        const selectedSessionId = await ensureSelectedModel(
          submissionClient,
          runtimeSessionId,
          assertSubmission,
        );
        assertSubmission();
        await ensureSelectedReasoning(submissionClient, selectedSessionId);
        assertSubmission();
        await recordContinuationItems(mergePendingRecoveredContinuation([]));
        const syncedAttachments = await syncDashboardAttachments(
          submissionClient,
          selectedSessionId,
          attachments,
        );
        assertSubmission();
        if (!syncedAttachments.handled) {
          if (!ownsSubmission()) return retireSupersededSubmission();
          if (fallbackOnUnavailable) {
            if (reasoningEffort !== undefined) {
              return failActiveTurn(
                "Legacy fallback cannot preserve the selected session reasoning. Retry with Dashboard available.",
              );
            }
            return handoffToLegacy();
          }
          return failActiveTurn(
            "Hermes dashboard could not attach the selected file. Use Auto or Legacy to fall back to the legacy attachment path.",
          );
        }
        const submitText = dashboardPromptTextWithAttachmentRefs(
          dashboardText,
          syncedAttachments.refs,
        );
        // @lat: [[chat-routing#Prompt admission]]
        const routing = routingRef.current;
        const storedId = storedSessionIdRef.current;
        if (
          connectionMode === "local" &&
          routing &&
          submittedTurn?.routeEligible &&
          storedId &&
          !attachments?.length
        ) {
          routingTicket = await routing
            .prepare(selectedSessionId, storedId, submitText, ownsSubmission)
            .catch(() => null);
          assertSubmission();
        }
        const approvalNonceBeforeSubmit = approvalNonceRef.current;
        submitAttempted = true;
        await submitDashboardPromptWithRecovery(submissionClient, {
          canRecover: () =>
            ownsSubmission() &&
            approvalNonceRef.current === approvalNonceBeforeSubmit,
          sessionId: selectedSessionId,
          storedSessionId: storedSessionIdRef.current,
          text: submitText,
          profile,
          onRecoveredSessionId: async (recoveredSessionId, info) => {
            assertSubmission();
            runtimeSessionIdRef.current = recoveredSessionId;
            setEffectiveReasoningEffort(info);
            routingRef.current?.update(recoveredSessionId, info);
            client?.activateServerRequests?.(recoveredSessionId);
            if (cumulativeUsagePayload(info))
              cumulativeUsageRef.current.set(
                recoveredSessionId,
                usageFromPayload(info) || {},
              );
            appliedReasoningRef.current = null;
            await ensureSelectedReasoning(submissionClient, recoveredSessionId);
            assertSubmission();
          },
        });
        return true;
      } catch (err) {
        if (routingTicket) {
          void window.hermesAPI
            .cancelChatRoute(routingTicket)
            .catch(() => undefined);
        }
        if (!ownsSubmission()) return retireSupersededSubmission();
        if (
          (client.usesSessionAuthority || client.replayEpoch) &&
          submitAttempted &&
          !client.connected
        )
          return true;
        appliedModelRef.current = null;
        // Busy is an admission refusal, not a failed provider runtime. Keep
        // the resumed conversation so a later retry cannot fork its history.
        recreateRuntimeSessionRef.current = !isDashboardSessionBusyError(err);
        const message = err instanceof Error ? err.message : String(err);
        return failActiveTurn(message);
      }
    },
    [
      setEffectiveReasoningEffort,
      activeTurnRef,
      respondClarify,
      connectionMode,
      enabled,
      fallbackOnUnavailable,
      ensureClient,
      ensureRuntimeSession,
      ensureSelectedModel,
      ensureSelectedReasoning,
      reasoningEffort,
      syncDashboardAttachments,
      messagesRef,
      onPetFailure,
      setIsLoading,
      setMessages,
      setToolProgress,
      profile,
    ],
  );

  const respondApproval = useCallback(
    async (requestId: string, choice: ApprovalChoice): Promise<boolean> => {
      const pending = pendingApprovalsRef.current[0];
      const runtimeSessionId = runtimeSessionIdRef.current;
      if (
        !enabled ||
        !pending ||
        pending.responding ||
        !pending.gatewayRequestId ||
        pending.requestId !== requestId ||
        pending.sessionId !== runtimeSessionId ||
        !pending.choices.includes(choice)
      ) {
        return false;
      }

      const client = clientRef.current;
      if (!client?.connected) return false;
      pending.responding = true;
      try {
        const result = await client.request<{
          resolved?: unknown;
          status?: string;
        }>("approval.respond", {
          session_id: pending.sessionId,
          request_id: pending.gatewayRequestId,
          choice,
          all: false,
        });
        if (pendingApprovalsRef.current[0] !== pending) return false;
        if (result?.resolved !== 1) {
          if (pending.settled || result?.status === "already_resolved") {
            retireApproval(requestId);
            return false;
          }
          expirePendingApprovalsRef.current(true);
          void client
            .request("session.interrupt", { session_id: pending.sessionId })
            .catch(() => undefined);
          return false;
        }
        pendingApprovalsRef.current = pendingApprovalsRef.current.slice(1);
        // Record the acknowledgement before a replay can arrive, rather than
        // waiting for the card's asynchronous onResolved callback.
        setMessages((current) =>
          current.map((message) =>
            message.kind === "approval" &&
            message.responsePath === "dashboard" &&
            message.requestId === requestId
              ? { ...message, choice, resolved: true }
              : message,
          ),
        );
        return true;
      } catch {
        if (
          (pending.completed || pending.settled) &&
          pendingApprovalsRef.current[0] === pending
        )
          retireApproval(requestId);
        return false;
      } finally {
        if (pendingApprovalsRef.current[0] === pending) {
          pending.responding = false;
        }
      }
    },
    [enabled, retireApproval, setMessages],
  );

  const execSlash = useCallback(
    async (
      command: string,
      sys: (text: string) => void,
    ): Promise<SlashExecOutcome> => {
      if (!enabled) {
        return { kind: "error", message: "dashboard transport disabled" };
      }
      try {
        const client = await ensureClient();
        const runtimeSessionId = await ensureRuntimeSession(client);
        const sessionId = await ensureSelectedModel(client, runtimeSessionId);
        return await executeSlash({
          command,
          sessionId,
          request: (method, params) => client.request(method, params),
          sys,
        });
      } catch (err) {
        return {
          kind: "error",
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },
    [enabled, ensureClient, ensureRuntimeSession, ensureSelectedModel],
  );

  const getCommandCatalog =
    useCallback(async (): Promise<AgentCommandsCatalogResponse> => {
      if (!enabled) {
        throw new Error("dashboard transport disabled");
      }
      const client = await ensureClient();
      return client.request<AgentCommandsCatalogResponse>(
        "commands.catalog",
        {},
      );
    }, [enabled, ensureClient]);

  const runBackground = useCallback(
    async (text: string): Promise<{ taskId?: string; error?: string }> => {
      if (!enabled) return { error: "dashboard transport disabled" };
      try {
        const client = await ensureClient();
        const runtimeSessionId = await ensureRuntimeSession(client);
        const sessionId = await ensureSelectedModel(client, runtimeSessionId);
        const r = await client.request<{ task_id?: string }>(
          "prompt.background",
          {
            session_id: sessionId,
            text,
            ...(profile && profile !== "default" ? { profile } : {}),
          },
        );
        return { taskId: r?.task_id };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    [enabled, ensureClient, ensureRuntimeSession, ensureSelectedModel, profile],
  );

  const abort = useCallback(() => {
    expirePendingClarifyRef.current();
    expirePendingApprovalsRef.current();
    const client = clientRef.current;
    const sessionId = runtimeSessionIdRef.current;
    if (!enabled || !client || !sessionId) return;
    void client
      .request(
        client.usesSessionAuthority ? "session.stop" : "session.interrupt",
        {
          session_id: sessionId,
        },
      )
      .catch(() => {
        client.close();
      });
  }, [enabled]);

  useEffect(
    () => () => {
      retireSupersededSubmissionRef.current = null;
      recoveryRef.current = null;
      clientGenerationRef.current += 1;
      subagentResumeRef.current = null;
      expirePendingClarifyRef.current();
      expirePendingApprovalsRef.current();
      clientRef.current?.close();
      clientRef.current = null;
    },
    [],
  );

  /**
   * Subagent RPCs are always scoped to THIS conversation's runtime session —
   * a child control must never address whichever session happens to be active.
   */
  const ensurePassiveSession = useCallback(
    async () => {
      if (!enabled) throw new Error("dashboard transport disabled");
      const generation = clientGenerationRef.current;
      const conversationGeneration = conversationGenerationRef.current;
      const scope = subagentSessionKey();
      const storedSessionId = storedSessionIdRef.current;
      const assertCurrent = (): void => {
        if (
          generation !== clientGenerationRef.current ||
          conversationGeneration !== conversationGenerationRef.current ||
          scope !== subagentSessionKey() ||
          storedSessionId !== storedSessionIdRef.current
        )
          throw new Error(
            "The conversation changed. Retry on the current chat.",
          );
      };
      if (recoveryRef.current) throw new Error("The chat is reconnecting.");
      const client = await ensureClient();
      assertCurrent();
      let runtimeSessionId = runtimeSessionIdRef.current;
      if (!runtimeSessionId && storedSessionId) {
        // A roster poll must not adopt the session before replay has run.
        if (recoveryRef.current) throw new Error("The chat is reconnecting.");
        let pending = subagentResumeRef.current;
        if (
          !pending ||
          pending.generation !== generation ||
          pending.scope !== scope
        ) {
          const promise = (async (): Promise<string> => {
            // Roster reads resume a saved chat without sending a message or
            // creating a replacement session when its durable ID is missing.
            const resumed = await client.request<SessionResponse>(
              "session.resume",
              {
                session_id: storedSessionId,
                cols: 96,
                ...(client.usesSessionAuthority ? {} : { lazy: true }),
                ...(profile ? { profile } : {}),
              },
            );
            assertCurrent();
            if (clientRef.current !== client)
              throw new Error(
                "The dashboard connection changed. Retry on the current chat.",
              );
            if (!resumed?.session_id)
              throw new Error("session.resume returned no runtime session id");
            // A passive resume must resolve the selected custom route too,
            // before interpreting the session's effective reasoning metadata.
            if (provider === "custom" && model && modelBaseUrl) {
              const options = await client.request<ModelOptionsResponse>("model.options", {
                session_id: resumed.session_id,
              }).catch(() => undefined);
              assertCurrent();
              if (clientRef.current !== client)
                throw new Error("The dashboard connection changed. Retry on the current chat.");
              const resolved = resolveDashboardProviderForModel(provider, model, modelBaseUrl, options);
              if (resolved !== "custom")
                setResolvedReasoningRoute({
                  selection: selectionKey,
                  provider: resolved,
                  aliases: options?.providers?.find((row) => row.slug === resolved)?.aliases,
                });
            }
            if (!runtimeSessionIdRef.current) {
              if (cumulativeUsagePayload(resumed.info))
                cumulativeUsageRef.current.set(
                  resumed.session_id,
                  usageFromPayload(resumed.info) || {},
                );
              runtimeSessionIdRef.current = resumed.session_id;
              setEffectiveReasoningEffort(resumed.info);
              routingRef.current?.update(resumed.session_id, resumed.info);
              if (client.usesSessionAuthority) applyAgentQueue(resumed);
            }
            client.activateServerRequests?.(runtimeSessionIdRef.current);
            return runtimeSessionIdRef.current;
          })();
          pending = { generation, promise, scope };
          subagentResumeRef.current = pending;
        }
        try {
          runtimeSessionId = await pending.promise;
        } finally {
          if (subagentResumeRef.current === pending)
            subagentResumeRef.current = null;
        }
      }
      assertCurrent();
      if (!runtimeSessionId) throw new Error("no active session");
      return { client, runtimeSessionId };
    },
    [
      setEffectiveReasoningEffort,
      applyAgentQueue,
      enabled,
      ensureClient,
      profile,
      subagentSessionKey,
      model,
      provider,
      modelBaseUrl,
      selectionKey,
    ],
  );

  const subagentRequest = useCallback(
    async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
      const { client, runtimeSessionId } = await ensurePassiveSession();
      return client.request<T>(method, { session_id: runtimeSessionId, ...params });
    },
    [ensurePassiveSession],
  );

  const getConfiguredReasoningEffort = useCallback(async (): Promise<
    ReasoningEffort | undefined
  > => {
    if (!enabled || !model || !provider) return undefined;
    const generation = clientGenerationRef.current;
    const client = await ensureClient();
    if (storedSessionIdRef.current && !runtimeSessionIdRef.current && !client.usesSessionAuthority) {
      await ensurePassiveSession().catch(() => undefined);
    }
    if (generation !== clientGenerationRef.current) return undefined;
    const live = await client.request<ModelOptionsResponse>("model.options", {
      ...(profile && profile !== "default" ? { profile } : {}),
    });
    if (generation !== clientGenerationRef.current) return undefined;
    const slug = resolveDashboardProviderForModel(
      provider,
      model,
      modelBaseUrl,
      live,
    );
    const row = live?.providers?.find(
      (candidate) =>
        candidate.slug === slug && modelIsListedByProvider(candidate, model),
    );
    const caps = row?.capabilities?.[model];
    if (caps?.reasoning !== true) return undefined;
    return REASONING_LEVELS.find(
      (level) => level !== "auto" && level === caps.configured_effort,
    );
  }, [enabled, ensureClient, ensurePassiveSession, model, modelBaseUrl, profile, provider, hermesSessionId]);

  const subagents = useMemo<SubagentControls | null>(() => {
    if (!enabled) return null;
    return {
      interrupt: (subagentId) =>
        subagentRequest<{ found?: boolean }>("subagent.interrupt", {
          subagent_id: subagentId,
        }),
      list: async () => {
        // Only a genuinely new chat has neither a runtime nor a durable ID.
        if (!runtimeSessionIdRef.current && !storedSessionIdRef.current)
          return [];
        const result = await subagentRequest<{
          subagents?: SubagentSnapshotEntry[];
        }>("subagent.list", {});
        return Array.isArray(result?.subagents) ? result.subagents : [];
      },
      steer: (subagentId, text) =>
        subagentRequest<{ status?: string }>("subagent.steer", {
          subagent_id: subagentId,
          text,
        }),
      tail: async (subagentId) => {
        const result = await subagentRequest<SubagentTail>("subagent.tail", {
          subagent_id: subagentId,
        });
        return {
          available: result?.available === true,
          text: typeof result?.text === "string" ? result.text : "",
          truncated: result?.truncated === true,
        };
      },
    };
  }, [enabled, subagentRequest]);

  return {
    abort,
    enabled,
    agentQueue,
    agentQueueHeld,
    enqueueOnAgent,
    cancelAgentInput,
    resumeAgentQueue,
    respondApproval,
    respondClarify,
    sendMessage,
    execSlash,
    getCommandCatalog,
    getConfiguredReasoningEffort,
    runBackground,
    subagents,
    effectiveReasoningEffort,
    subagentScopeKey: subagentSessionKey(),
  };
}
