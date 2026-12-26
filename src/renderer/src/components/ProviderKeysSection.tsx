import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  Tag,
  X,
} from "lucide-react";
import type { FieldDef } from "../constants";
import {
  providerKeyRank,
  providerKeyUrlForEnvKey,
  providerNameForEnvKey,
  providerRouteForEnvKey,
} from "../constants";
import { useDiscoveredModels } from "../hooks/useDiscoveredModels";
import {
  CUSTOM_API_KEY_ENV,
  customProviderEnvKey,
  expectedEnvKeyForUrl,
} from "../../../shared/url-key-map";
import { useI18n } from "./useI18n";
import BrandLogo from "./common/BrandLogo";
import { normalizeModelEndpointUrl } from "../../../shared/model-endpoint";

// A route describes how a model saved "under" a provider is persisted:
// `{ provider, baseUrl }`. Native providers keep their slug; OpenAI-compatible
// and custom endpoints use `provider: "custom"` + an explicit base URL.
interface Route {
  provider: string;
  baseUrl: string;
}

// A library model as returned by `listModels()`.
interface LibModel {
  id: string;
  name: string;
  provider: string;
  model: string;
  baseUrl: string;
  providerLabel?: string;
  /** Context-window override, sourced from the shared model definition (keyed by
   *  model id), so editing it here reflects under every provider serving it. */
  contextLength?: number;
  createdAt: number;
}

// Host of a base URL, used as a fallback custom-provider title (raw URL if
// unparseable).
const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

// The LLM-providers key manager. Instead of rendering a static card for EVERY
// known provider (an overwhelming wall of empty inputs), it shows only the
// providers the user has actually configured, plus an "Add provider" action
// that opens a picker → per-provider config modal. Purely a presentation layer
// over the same env state + persistence handlers owned by Providers.tsx.

interface Props {
  items: FieldDef[];
  env: Record<string, string>;
  savedKey: string | null;
  visibleKeys: Set<string>;
  onChange: (key: string, value: string) => void;
  onBlur: (key: string) => void | Promise<void>;
  onToggleVisibility: (key: string) => void;
  onRemove: (key: string) => void | Promise<void>;
  /** Active profile — scopes the custom-provider store IPC calls. */
  profile?: string;
}

// Masked preview of a stored API key: keep the leading scheme segment (up to
// and including the first hyphen, e.g. `hs-`) and the last 4 chars, dots in
// between — enough to recognise the key without revealing it.
function maskKeyPreview(raw: string): string {
  const k = (raw || "").trim();
  if (!k) return "";
  if (k.length <= 8) return "•".repeat(Math.max(k.length, 6));
  const dash = k.indexOf("-");
  const prefix = dash > 0 && dash <= 6 ? k.slice(0, dash + 1) : k.slice(0, 2);
  return `${prefix}${"•".repeat(10)}${k.slice(-4)}`;
}

// Best-effort display name recovered from an orphaned `CUSTOM_PROVIDER_<X>_KEY`
// env var (a provider whose key was saved but whose identity record/models were
// never persisted). It round-trips: `customProviderEnvKey(envKeyToName(k)) === k`,
// so the recovered card's key field resolves to the same env var.
const envKeyToName = (envKey: string): string =>
  envKey
    .replace(/^CUSTOM_PROVIDER_/, "")
    .replace(/_KEY$/, "")
    .toLowerCase();

// Per-provider model manager, shown inside a provider's config modal — the
// OpenCode-style "models under a provider" surface. It lists the library models
// that route to this provider and lets the user add/remove more, persisting to
// the same `models.json` library the Models screen uses (so entries appear in
// the chat picker). Routing is derived from the env key via
// `providerRouteForEnvKey`: native providers keep their slug, OpenAI-compatible
// ones save as `custom` + base URL. Add-input autocompletes off live provider
// discovery when a key is present.
interface ProviderKeyStatus {
  tone: "ok" | "loading" | "muted";
  text: string;
}

function ProviderModelsManager({
  envKey,
  apiKey,
  route: routeOverride,
  providerLabel,
  showStatus = true,
  onStatusChange,
  onModelCountChange,
}: {
  // Anchor: either an LLM-provider env key (route derived) or an explicit route
  // (custom endpoints, where no fixed env key maps to the base URL).
  envKey?: string;
  apiKey: string;
  route?: Route;
  // Display name of the custom provider these models belong to. Groups them and
  // keys their API key (`CUSTOM_PROVIDER_<label>_KEY`) — only set for named
  // custom providers.
  providerLabel?: string;
  // When false, the inline status line is hidden (the branded config modal
  // lifts it into the header pill instead). Defaults to true for the custom
  // modal, which has no header pill.
  showStatus?: boolean;
  // Report the derived key-verification status / saved-model count up to the
  // parent so a header can render them without duplicating the discovery hook.
  onStatusChange?: (status: ProviderKeyStatus) => void;
  onModelCountChange?: (count: number) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const route = useMemo(
    () => routeOverride ?? providerRouteForEnvKey(envKey ?? ""),
    [routeOverride, envKey],
  );
  const [models, setModels] = useState<LibModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [modelId, setModelId] = useState("");
  const [busy, setBusy] = useState(false);
  // The add-input is revealed by the "+ Add model ID" pill; hidden by default
  // so the models row stays compact.
  const [adding, setAdding] = useState(false);
  // Only the first N models render by default; the rest collapse behind a
  // "+N more" toggle so a provider with a long catalog doesn't flood the modal.
  const [showAllModels, setShowAllModels] = useState(false);
  const MODELS_COLLAPSED = 10;
  // Per-model definition editor (display name + context window). Keyed by model
  // id, so a change here applies wherever that id is attached.
  const [editing, setEditing] = useState<LibModel | null>(null);
  const [editName, setEditName] = useState("");
  const [editContext, setEditContext] = useState("");

  const belongs = useCallback(
    (m: LibModel): boolean => {
      if (route.provider !== "custom") return m.provider === route.provider;
      if (m.provider !== "custom") return false;
      // Named custom provider: match by label, tolerating legacy unlabeled
      // models saved at the same base URL. Otherwise match by base URL.
      if (providerLabel)
        return (
          m.providerLabel === providerLabel ||
          (!m.providerLabel &&
            normalizeModelEndpointUrl(m.baseUrl) ===
              normalizeModelEndpointUrl(route.baseUrl))
        );
      return (
        normalizeModelEndpointUrl(m.baseUrl) ===
        normalizeModelEndpointUrl(route.baseUrl)
      );
    },
    [route, providerLabel],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const all = (await window.hermesAPI.listModels()) as LibModel[];
      setModels(all.filter(belongs));
    } finally {
      setLoading(false);
    }
  }, [belongs]);

  useEffect(() => {
    void reload();
  }, [reload]);
  // Keep in sync with adds/removes made elsewhere (Models screen, chat picker).
  useEffect(
    () => window.hermesAPI.onModelLibraryChanged(() => void reload()),
    [reload],
  );

  // Live model discovery drives the add-input's autocomplete. Custom endpoints
  // need the base URL; native providers resolve their list by id.
  const discovery = useDiscoveredModels({
    provider: route.provider,
    baseUrl: route.provider === "custom" ? route.baseUrl : undefined,
    apiKey: apiKey || undefined,
    enabled: true,
  });
  const listId = `provider-models-${envKey || normalizeModelEndpointUrl(route.baseUrl) || "custom"}`;

  async function add(): Promise<void> {
    const model = modelId.trim();
    if (!model || busy) return;
    setBusy(true);
    try {
      await window.hermesAPI.addModel(
        model,
        route.provider,
        model,
        route.baseUrl,
        undefined,
        providerLabel,
      );
      setModelId("");
      setAdding(false);
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string): Promise<void> {
    await window.hermesAPI.removeModel(id);
    await reload();
  }

  function openEditor(m: LibModel): void {
    setEditing(m);
    setEditName(m.name && m.name !== m.model ? m.name : "");
    setEditContext(m.contextLength ? String(m.contextLength) : "");
  }

  async function saveEditor(): Promise<void> {
    if (!editing) return;
    const ctxParsed = parseInt(editContext.trim(), 10);
    await window.hermesAPI.setModelDefinition(editing.model, {
      name: editName.trim() || undefined,
      // Positive value sets the shared override; empty/invalid clears it.
      contextLength:
        Number.isFinite(ctxParsed) && ctxParsed > 0 ? ctxParsed : null,
    });
    setEditing(null);
    await reload();
  }

  // Derive the key-status line from live discovery. `ok` means the endpoint
  // accepted the key and returned a model list, so "verified" is truthful;
  // providers that don't expose /models fall back to a plain "Connected".
  const hasKey = !!apiKey.trim();
  const status: ProviderKeyStatus = !hasKey
    ? { tone: "muted", text: t("providers.keys.status.needsKey") }
    : discovery.status === "loading"
      ? { tone: "loading", text: t("providers.keys.status.verifying") }
      : discovery.status === "ok"
        ? { tone: "ok", text: t("providers.keys.status.verified") }
        : discovery.status === "unsupported" ||
            discovery.status === "unknown-host"
          ? { tone: "ok", text: t("providers.keys.status.connected") }
          : discovery.status === "error"
            ? { tone: "muted", text: t("providers.keys.status.failed") }
            : { tone: "ok", text: t("providers.keys.status.connected") };

  // Report status + model count up to the config-modal header (which shows the
  // verification pill + "used by N models"). Destructure to primitives so the
  // effect only fires on real changes, not on every object re-creation.
  const { tone: statusTone, text: statusText } = status;
  useEffect(() => {
    onStatusChange?.({ tone: statusTone, text: statusText });
  }, [statusTone, statusText, onStatusChange]);
  useEffect(() => {
    if (!loading) onModelCountChange?.(models.length);
  }, [models.length, loading, onModelCountChange]);

  return (
    <>
      {showStatus && (
        <div
          className={`provider-key-status provider-key-status-${status.tone}`}
        >
          {status.tone === "loading" ? (
            <Loader2 size={12} className="spin" aria-hidden />
          ) : (
            <span className="provider-key-status-dot" aria-hidden />
          )}
          <span>{status.text}</span>
        </div>
      )}

      <div className="provider-models">
        <div className="provider-models-head">
          <span className="provider-models-title">
            {t("providers.models.title")}
          </span>
        </div>

        {loading ? (
          <p className="settings-field-hint">
            <Loader2 size={13} className="spin" /> {t("common.loading")}
          </p>
        ) : (
          <div className="provider-models-chips">
            {(showAllModels ? models : models.slice(0, MODELS_COLLAPSED)).map(
              (m) => (
                <span
                  key={m.id}
                  className="provider-model-chip"
                  title={
                    m.contextLength
                      ? `${m.model} · ${m.contextLength.toLocaleString()} ctx`
                      : m.model
                  }
                >
                  <button
                    type="button"
                    className="provider-model-chip-label"
                    onClick={() => openEditor(m)}
                    title={t("common.edit")}
                  >
                    {m.model}
                  </button>
                  <button
                    type="button"
                    className="provider-model-chip-del"
                    onClick={() => void remove(m.id)}
                    aria-label={t("common.remove")}
                  >
                    <X size={13} />
                  </button>
                </span>
              ),
            )}

            {/* Collapse a long catalog behind a "+N more" toggle. */}
            {!showAllModels && models.length > MODELS_COLLAPSED && (
              <button
                type="button"
                className="provider-model-more-pill"
                onClick={() => setShowAllModels(true)}
              >
                {t("providers.models.more", {
                  count: models.length - MODELS_COLLAPSED,
                })}
              </button>
            )}
            {showAllModels && models.length > MODELS_COLLAPSED && (
              <button
                type="button"
                className="provider-model-more-pill"
                onClick={() => setShowAllModels(false)}
              >
                {t("providers.models.less")}
              </button>
            )}

            {adding ? (
              <span className="provider-model-chip provider-model-chip-input">
                <input
                  className="provider-model-add-input"
                  list={listId}
                  autoFocus
                  value={modelId}
                  // Model IDs never contain whitespace — strip it as typed/
                  // pasted so "hello there" can't be saved as a bogus model.
                  onChange={(e) =>
                    setModelId(e.target.value.replace(/\s+/g, ""))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void add();
                    } else if (e.key === "Escape") {
                      setModelId("");
                      setAdding(false);
                    }
                  }}
                  onBlur={() => {
                    // Commit a typed id on blur; otherwise collapse the input.
                    if (modelId.trim()) void add();
                    else setAdding(false);
                  }}
                  placeholder={t("providers.models.addModelId")}
                />
                <datalist id={listId}>
                  {discovery.models.map((mm) => (
                    <option key={mm} value={mm} />
                  ))}
                </datalist>
                {busy && (
                  <Loader2
                    size={13}
                    className="spin provider-model-chip-busy"
                    aria-hidden
                  />
                )}
              </span>
            ) : (
              <button
                type="button"
                className="provider-model-add-pill"
                onClick={() => setAdding(true)}
              >
                <Plus size={13} aria-hidden />
                {t("providers.models.addModelId")}
              </button>
            )}
          </div>
        )}
      </div>

      {editing && (
        <div className="models-modal-overlay" onClick={() => setEditing(null)}>
          <div
            className="models-modal provider-model-edit-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="models-modal-header">
              <h2 className="models-modal-title">{editing.model}</h2>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setEditing(null)}
                aria-label={t("common.close")}
              >
                <X size={18} />
              </button>
            </div>
            <div className="models-modal-body">
              <div className="models-modal-field">
                <label className="models-modal-label">
                  {t("providers.models.displayName")}
                </label>
                <input
                  className="input"
                  type="text"
                  value={editName}
                  autoFocus
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder={editing.model}
                />
              </div>
              <div className="models-modal-field">
                <label className="models-modal-label">
                  {t("providers.models.contextWindow")}
                </label>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={1024}
                  value={editContext}
                  onChange={(e) => setEditContext(e.target.value)}
                  placeholder={t("providers.models.contextWindowPlaceholder")}
                />
                <span className="models-modal-hint">
                  {t("providers.models.contextWindowHint")}
                </span>
              </div>
            </div>
            <div className="models-modal-footer">
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setEditing(null)}
              >
                {t("common.cancel")}
              </button>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => void saveEditor()}
              >
                {t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function ProviderKeysSection({
  items,
  env,
  savedKey,
  visibleKeys,
  onChange,
  onBlur,
  onToggleVisibility,
  onRemove,
  profile,
}: Props): React.JSX.Element {
  const { t } = useI18n();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<FieldDef | null>(null);
  // Branded config modal: whether the API-key field is in edit mode (a fresh
  // provider with no key, or the user clicked Replace) vs. the masked preview.
  const [replacingKey, setReplacingKey] = useState(false);
  // Verification status + saved-model count reported up by the models manager,
  // shown in the modal header pill and the "used by N models" meta line.
  const [editStatus, setEditStatus] = useState<ProviderKeyStatus | null>(null);
  const [editModelCount, setEditModelCount] = useState(0);
  // Custom OpenAI-compatible provider being configured (null = closed).
  // Empty name+baseUrl = a brand-new custom provider.
  const [customEditing, setCustomEditing] = useState<{
    name: string;
    baseUrl: string;
  } | null>(null);
  // Configured custom providers loaded from the desktop's per-profile store
  // (`providers.json`) unioned with any legacy providers still only present as
  // `models.json` rows. `customProviders` (below) further folds in orphan
  // recovery from `env`.
  type ProviderIdentity = { name: string; baseUrl: string };
  const [stored, setStored] = useState<{
    profile?: string;
    providers: ProviderIdentity[];
  }>({ profile, providers: [] });
  const storedProviders = useMemo(
    () => (stored.profile === profile ? stored.providers : []),
    [stored, profile],
  );
  const providerLoad = useRef<{
    profile?: string;
    request: number;
    records: ProviderIdentity[];
    models: ProviderIdentity[];
  } | null>(null);

  // The generic "Custom" env key is handled by the dedicated custom flow, not
  // as a normal key card — drop it from the key-based lists. Well-known
  // providers are ordered first (Hermes One leads, AIML last) via a stable
  // sort on `providerKeyRank`, so the cards + Add-provider picker aren't
  // ordered by the FieldDef declaration order.
  const keyItems = useMemo(
    () =>
      items
        .filter((f) => f.key !== CUSTOM_API_KEY_ENV)
        .map((f, i) => ({ f, i }))
        .sort(
          (a, b) =>
            providerKeyRank(a.f.key) - providerKeyRank(b.f.key) || a.i - b.i,
        )
        .map((x) => x.f),
    [items],
  );
  const isSet = useCallback(
    (k: string): boolean => !!(env[k] && env[k].trim()),
    [env],
  );
  const configured = useMemo(
    () => keyItems.filter((f) => isSet(f.key)),
    [keyItems, isSet],
  );
  const available = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Match both the displayed provider name and the full FieldDef label, so
    // searching "hermes" or "api key" both work.
    const matches = (f: FieldDef): boolean => {
      if (!q) return true;
      const name = providerNameForEnvKey(f.key);
      return (
        (name !== null && t(name).toLowerCase().includes(q)) ||
        t(f.label).toLowerCase().includes(q)
      );
    };
    return keyItems.filter((f) => !isSet(f.key) && matches(f));
  }, [keyItems, isSet, search, t]);

  // Load configured custom providers: the authoritative `providers.json` records
  // (so a keyed provider shows even with zero models), unioned with legacy
  // providers that only exist as `models.json` rows (unknown host → CUSTOM_API_KEY;
  // known compat hosts like groq/hermesone own dedicated key cards and are
  // excluded). Deduped by the derived env-key anchor.
  const loadStored = useCallback(async () => {
    const scope = providerLoad.current;
    if (!scope || scope.profile !== profile) return;
    const request = ++scope.request;
    const [records, models] = await Promise.allSettled([
      window.hermesAPI.listCustomProviders(profile),
      window.hermesAPI.listModels(),
    ]);
    // A profile change, unmount, or newer refresh invalidates this result.
    if (providerLoad.current !== scope || scope.request !== request) return;

    // Preserve each source independently on failure. A successful empty read
    // must clear that source, so deleted identities are never resurrected by
    // falling back to a previous merged list.
    if (records.status === "fulfilled") scope.records = records.value;
    if (models.status === "fulfilled") {
      scope.models = (models.value as LibModel[])
        .filter(
          (m) =>
            m.provider === "custom" &&
            m.baseUrl &&
            expectedEnvKeyForUrl(m.baseUrl) === CUSTOM_API_KEY_ENV,
        )
        .map((m) => ({
          name: m.providerLabel || hostOf(m.baseUrl),
          baseUrl: m.baseUrl,
        }));
    }
    const seen = new Set<string>();
    const list: ProviderIdentity[] = [];
    for (const provider of [...scope.records, ...scope.models]) {
      if (!provider.name) continue;
      const anchor = customProviderEnvKey(provider.name);
      if (seen.has(anchor)) continue;
      seen.add(anchor);
      list.push(provider);
    }
    setStored({ profile, providers: list });
  }, [profile]);
  useEffect(() => {
    providerLoad.current = { profile, request: 0, records: [], models: [] };
    void loadStored();
    const offModels = window.hermesAPI.onModelLibraryChanged(
      () => void loadStored(),
    );
    const offProviders = window.hermesAPI.onCustomProvidersChanged(
      () => void loadStored(),
    );
    return () => {
      providerLoad.current = null;
      offModels();
      offProviders();
    };
  }, [loadStored, profile]);

  // Final card list: stored providers plus "orphan recovery" — any
  // `CUSTOM_PROVIDER_*_KEY` env var with a value but no matching record/model
  // (a provider whose key was saved before its identity was persisted). These
  // surface with an empty base URL so the user can complete or remove them.
  const customProviders = useMemo(() => {
    const seen = new Set(
      storedProviders.map((p) => customProviderEnvKey(p.name)),
    );
    const list = [...storedProviders];
    for (const key of Object.keys(env)) {
      if (!/^CUSTOM_PROVIDER_.+_KEY$/.test(key)) continue;
      if (!env[key] || !env[key].trim()) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ name: envKeyToName(key), baseUrl: "" });
    }
    return list;
  }, [storedProviders, env]);

  function openConfig(field: FieldDef): void {
    setPickerOpen(false);
    // Start in preview mode when a key already exists; in edit mode otherwise.
    setReplacingKey(!isSet(field.key));
    setEditStatus(null);
    setEditModelCount(0);
    setEditing(field);
  }

  function closeConfig(): void {
    if (editing) void onBlur(editing.key);
    setEditing(null);
    setReplacingKey(false);
  }

  function openCustom(name: string, baseUrl: string): void {
    setPickerOpen(false);
    setCustomEditing({ name, baseUrl });
  }

  async function removeAndClose(field: FieldDef): Promise<void> {
    await onRemove(field.key);
    setEditing(null);
  }

  // Remove a custom provider: delete its models (matched by label, or base URL
  // for legacy unlabeled ones), drop its identity record, then clear its key.
  async function removeCustomAndClose(
    name: string,
    baseUrl: string,
  ): Promise<void> {
    const all = (await window.hermesAPI.listModels()) as LibModel[];
    const target = normalizeModelEndpointUrl(baseUrl);
    for (const m of all) {
      if (m.provider !== "custom") continue;
      const match = name
        ? m.providerLabel === name ||
          (!m.providerLabel && normalizeModelEndpointUrl(m.baseUrl) === target)
        : normalizeModelEndpointUrl(m.baseUrl) === target;
      if (match) await window.hermesAPI.removeModel(m.id);
    }
    if (name) {
      await window.hermesAPI.removeCustomProvider(profile, name);
      await onRemove(customProviderEnvKey(name));
    }
    await loadStored();
    setCustomEditing(null);
  }

  return (
    <>
      {/* Configured providers + an Add tile */}
      <div className="provider-keys-grid">
        {configured.map((field) => (
          <button
            key={field.key}
            type="button"
            className="provider-config-card"
            onClick={() => openConfig(field)}
          >
            <BrandLogo provider={field.key} size={22} />
            <span className="provider-config-card-body">
              <span className="provider-config-card-title">
                {/* A list of providers, so just the name — the "API Key"
                    suffix of the FieldDef label is noise here. */}
                {t(providerNameForEnvKey(field.key) ?? field.label)}
              </span>
              <span className="provider-config-card-sub">
                {visibleKeys.has(field.key)
                  ? env[field.key]
                  : "•••••••• key set"}
              </span>
            </span>
            <Pencil
              className="provider-config-card-edit"
              size={15}
              aria-hidden
            />
          </button>
        ))}

        {customProviders.map((cp) => (
          <button
            key={cp.name + cp.baseUrl}
            type="button"
            className="provider-config-card"
            onClick={() => openCustom(cp.name, cp.baseUrl)}
          >
            <Globe size={22} aria-hidden />
            <span className="provider-config-card-body">
              <span className="provider-config-card-title">{cp.name}</span>
              <span className="provider-config-card-sub">{cp.baseUrl}</span>
            </span>
            <Pencil
              className="provider-config-card-edit"
              size={15}
              aria-hidden
            />
          </button>
        ))}

        <button
          type="button"
          className="provider-add-card"
          onClick={() => setPickerOpen(true)}
        >
          <Plus size={18} />
          <span>{t("providers.keys.addProvider")}</span>
        </button>
      </div>

      {configured.length === 0 && customProviders.length === 0 && (
        <p className="settings-section-hint">{t("providers.keys.emptyHint")}</p>
      )}

      {/* Picker: choose a provider to configure */}
      {pickerOpen && (
        <div
          className="models-modal-overlay"
          onClick={() => setPickerOpen(false)}
        >
          <div className="models-modal" onClick={(e) => e.stopPropagation()}>
            <div className="models-modal-header">
              <h2 className="models-modal-title">
                {t("providers.keys.addProvider")}
              </h2>
              <button
                className="btn-ghost"
                onClick={() => setPickerOpen(false)}
                aria-label={t("common.close")}
              >
                <X size={18} />
              </button>
            </div>
            <div className="models-modal-body">
              <div className="settings-input-row provider-picker-search">
                <Search size={16} aria-hidden />
                <input
                  className="input"
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("providers.keys.searchPlaceholder")}
                />
              </div>
              <div className="provider-picker-grid">
                {available.map((field) => (
                  <button
                    key={field.key}
                    type="button"
                    className="provider-picker-item"
                    onClick={() => openConfig(field)}
                  >
                    <BrandLogo provider={field.key} size={22} />
                    <span className="provider-picker-item-body">
                      <span className="provider-picker-item-title">
                        {t(providerNameForEnvKey(field.key) ?? field.label)}
                      </span>
                      <span className="provider-picker-item-hint">
                        {t(field.hint)}
                      </span>
                    </span>
                  </button>
                ))}
                {/* Custom OpenAI-compatible endpoint — offered last */}
                <button
                  type="button"
                  className="provider-picker-item"
                  onClick={() => openCustom("", "")}
                >
                  <Globe size={22} aria-hidden />
                  <span className="provider-picker-item-body">
                    <span className="provider-picker-item-title">
                      {t("providers.keys.custom.title")}
                    </span>
                    <span className="provider-picker-item-hint">
                      {t("providers.keys.custom.pickerHint")}
                    </span>
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Config: enter / edit / remove a provider's key */}
      {editing &&
        (() => {
          const key = env[editing.key] || "";
          const hasKey = !!key.trim();
          const keyVisible = visibleKeys.has(editing.key);
          const keyUrl = providerKeyUrlForEnvKey(editing.key);
          // Show the editable input when replacing or when there's no key yet;
          // otherwise a masked preview with Show / Replace actions.
          const showInput = replacingKey || !hasKey;
          const usedByText =
            editModelCount === 1
              ? t("providers.keys.usedByModel")
              : editModelCount > 0
                ? t("providers.keys.usedByModels", { count: editModelCount })
                : t("providers.keys.noModelsYet");
          return (
            <div className="models-modal-overlay" onClick={closeConfig}>
              <div
                className="models-modal provider-modal"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="models-modal-header provider-modal-header">
                  <div className="provider-modal-heading">
                    <span className="provider-modal-logo">
                      <BrandLogo provider={editing.key} size={24} />
                    </span>
                    <span className="provider-modal-name">
                      {t(providerNameForEnvKey(editing.key) ?? editing.label)}
                    </span>
                    {editStatus && (
                      <span
                        className={`provider-status-pill provider-status-pill-${editStatus.tone}`}
                      >
                        {editStatus.tone === "loading" ? (
                          <Loader2 size={11} className="spin" aria-hidden />
                        ) : (
                          <span
                            className="provider-status-pill-dot"
                            aria-hidden
                          />
                        )}
                        {editStatus.text}
                      </span>
                    )}
                  </div>
                  <button
                    className="btn-ghost"
                    onClick={closeConfig}
                    aria-label={t("common.close")}
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="models-modal-body">
                  <section className="provider-field-block">
                    <label className="provider-field-label">
                      {t("providers.keys.apiKeyLabel")}
                    </label>
                    <div className="provider-key-field">
                      {showInput ? (
                        <input
                          className="provider-key-input"
                          autoFocus
                          type={
                            editing.type === "password" && !keyVisible
                              ? "password"
                              : "text"
                          }
                          value={key}
                          onChange={(e) =>
                            onChange(editing.key, e.target.value)
                          }
                          onBlur={() => onBlur(editing.key)}
                          placeholder={t(editing.label)}
                        />
                      ) : (
                        <span className="provider-key-masked">
                          {keyVisible ? key : maskKeyPreview(key)}
                        </span>
                      )}
                      <div className="provider-key-actions">
                        {editing.type === "password" && (
                          <button
                            type="button"
                            className="provider-link-btn"
                            onClick={() => onToggleVisibility(editing.key)}
                          >
                            {keyVisible
                              ? t("providers.keys.hide")
                              : t("providers.keys.show")}
                          </button>
                        )}
                        {hasKey && !showInput && (
                          <>
                            <span className="provider-key-sep" aria-hidden>
                              |
                            </span>
                            <button
                              type="button"
                              className="provider-link-btn"
                              onClick={() => setReplacingKey(true)}
                            >
                              {t("providers.keys.replace")}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <p className="provider-field-meta">{usedByText}</p>
                    {keyUrl && (
                      <div>
                        <button
                          type="button"
                          className="provider-link-btn"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                          onClick={() => window.hermesAPI.openExternal(keyUrl)}
                        >
                          {t("setup.noKeyHint")}
                          <ExternalLink size={12} aria-hidden />
                        </button>
                      </div>
                    )}
                  </section>

                  <ProviderModelsManager
                    envKey={editing.key}
                    apiKey={key}
                    showStatus={false}
                    onStatusChange={setEditStatus}
                    onModelCountChange={setEditModelCount}
                  />
                </div>

                <div className="models-modal-footer">
                  {isSet(editing.key) && (
                    <button
                      className="btn btn-ghost btn-sm provider-remove-btn"
                      onClick={() => void removeAndClose(editing)}
                    >
                      {t("providers.keys.remove")}
                    </button>
                  )}
                  <button className="btn btn-primary" onClick={closeConfig}>
                    {t("common.done")}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Config: a named custom OpenAI-compatible provider (name + base URL + key + models) */}
      {customEditing &&
        (() => {
          const name = customEditing.name;
          const baseUrl = customEditing.baseUrl;
          // Named providers get a dedicated key; the runtime resolves the same
          // env var from the model's providerLabel.
          const keyEnv = name.trim()
            ? customProviderEnvKey(name)
            : CUSTOM_API_KEY_ENV;
          const ready = !!name.trim() && !!baseUrl.trim();
          const isExisting = customProviders.some(
            (cp) =>
              cp.name === name &&
              normalizeModelEndpointUrl(cp.baseUrl) ===
                normalizeModelEndpointUrl(baseUrl),
          );
          const keyType = !visibleKeys.has(keyEnv) ? "password" : "text";
          // Persist the provider's identity (name + base URL) to providers.json
          // so its card survives even with no models added, then refresh + close.
          const close = (): void => {
            const finish = (): Promise<void> =>
              loadStored().then(() => setCustomEditing(null));
            if (ready) {
              void window.hermesAPI
                .upsertCustomProvider(profile, { name, baseUrl })
                .then(finish, finish);
            } else {
              void finish();
            }
          };
          return (
            <div className="models-modal-overlay" onClick={close}>
              <div
                className="models-modal provider-modal"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="models-modal-header">
                  <h2 className="models-modal-title provider-modal-title">
                    <span className="provider-modal-logo">
                      <Globe size={22} aria-hidden />
                    </span>
                    {t("providers.keys.custom.title")}
                    {savedKey === keyEnv && (
                      <span className="settings-saved">
                        {t("common.saved")}
                      </span>
                    )}
                  </h2>
                  <button
                    className="btn-ghost"
                    onClick={close}
                    aria-label={t("common.close")}
                  >
                    <X size={18} />
                  </button>
                </div>
                <div className="models-modal-body">
                  <div className="provider-key-group">
                    <div className="settings-input-row provider-key-row">
                      <Tag
                        className="provider-key-icon"
                        size={16}
                        aria-hidden
                      />
                      <input
                        className="input"
                        autoFocus
                        type="text"
                        value={name}
                        onChange={(e) =>
                          setCustomEditing({ name: e.target.value, baseUrl })
                        }
                        placeholder={t("providers.keys.custom.namePlaceholder")}
                      />
                    </div>
                    <div className="settings-input-row provider-key-row">
                      <Globe
                        className="provider-key-icon"
                        size={16}
                        aria-hidden
                      />
                      <input
                        className="input"
                        type="text"
                        value={baseUrl}
                        onChange={(e) =>
                          setCustomEditing({
                            name,
                            baseUrl: e.target.value.trim(),
                          })
                        }
                        placeholder={t(
                          "providers.keys.custom.baseUrlPlaceholder",
                        )}
                      />
                    </div>
                    <div className="settings-input-row provider-key-row">
                      <KeyRound
                        className="provider-key-icon"
                        size={16}
                        aria-hidden
                      />
                      <input
                        className="input"
                        type={keyType}
                        value={env[keyEnv] || ""}
                        onChange={(e) => onChange(keyEnv, e.target.value)}
                        onBlur={() => onBlur(keyEnv)}
                        placeholder={t("providers.keys.custom.keyPlaceholder")}
                      />
                      <button
                        className="btn-ghost settings-toggle-btn"
                        onClick={() => onToggleVisibility(keyEnv)}
                      >
                        {visibleKeys.has(keyEnv)
                          ? t("common.hide")
                          : t("common.show")}
                      </button>
                    </div>
                  </div>

                  {ready ? (
                    <ProviderModelsManager
                      route={{ provider: "custom", baseUrl }}
                      providerLabel={name}
                      apiKey={env[keyEnv] || ""}
                    />
                  ) : (
                    <p className="settings-field-hint provider-custom-hint">
                      {t("providers.keys.custom.baseUrlNeeded")}
                    </p>
                  )}
                </div>
                <div className="models-modal-footer">
                  {isExisting && (
                    <button
                      className="btn btn-ghost btn-sm provider-remove-btn"
                      onClick={() => void removeCustomAndClose(name, baseUrl)}
                    >
                      {t("providers.keys.remove")}
                    </button>
                  )}
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      void onBlur(keyEnv);
                      close();
                    }}
                  >
                    {t("common.done")}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </>
  );
}

export default ProviderKeysSection;
