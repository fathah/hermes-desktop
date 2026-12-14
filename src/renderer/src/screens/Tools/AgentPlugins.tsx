import { useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";
import {
  requestCapabilityGateway,
  type CapabilityTarget,
} from "./capabilityGateway";

interface PluginRow {
  key?: string;
  name: string;
  version: string;
  description: string;
  source: string;
  status: string;
  servers?: Array<{ name: string; sentence: string }>;
}

interface PluginInspection {
  ok: boolean;
  agent: boolean;
  agent_name?: string;
  sha?: string;
  warnings?: string[];
  capabilities?: {
    declared: string[];
    descriptions: Record<string, string>;
    hash: string;
  };
  error?: string;
}

interface PluginMutation {
  ok: boolean;
  error?: string;
  restart_required?: boolean;
  warnings?: string[];
  missing_env?: string[];
}

function pluginSource(source: string): Record<string, string> | null {
  const input = source.trim();
  if (/^[a-z0-9][a-z0-9_-]*$/i.test(input)) {
    return { catalog_name: input };
  }
  if (/^[a-z\d][a-z\d-]*\/[a-z\d][\w.-]*$/i.test(input)) {
    return { identifier: input };
  }
  try {
    const url = new URL(input);
    if (url.protocol === "https:" && !url.username && !url.password) {
      return { identifier: input };
    }
  } catch {
    return null;
  }
  return null;
}

// @lat: [[mcp-servers#Agent plugin lifecycle]]
export function AgentPlugins({
  connectionId,
  profile,
}: CapabilityTarget): React.JSX.Element {
  const { t } = useI18n();
  const [rows, setRows] = useState<PluginRow[] | null>(null);
  const [source, setSource] = useState("");
  const [review, setReview] = useState<PluginInspection | null>(null);
  const [enable, setEnable] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const target = { connectionId, profile };

  useEffect(() => {
    let active = true;
    setBusy(true);
    requestCapabilityGateway<{ plugins: PluginRow[] }>(
      { connectionId, profile },
      "plugins.manage",
      { action: "list" },
    )
      .then(({ plugins }) => {
        if (active) setRows(plugins);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [connectionId, profile]);

  async function run(operation: () => Promise<void>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessages([]);
    try {
      await operation();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function refresh(): Promise<void> {
    const result = await requestCapabilityGateway<{ plugins: PluginRow[] }>(
      target,
      "plugins.manage",
      { action: "list" },
    );
    setRows(result.plugins);
  }

  async function inspect(): Promise<void> {
    const selected = pluginSource(source);
    setReview(null);
    setEnable(false);
    setConsent(false);
    if (!selected) throw new Error(t("tools.pluginInvalidSource"));
    const result = await requestCapabilityGateway<PluginInspection>(
      target,
      "plugins.manage",
      { action: "inspect", ...selected },
    );
    if (!result.ok) {
      throw new Error(result.error || t("tools.pluginInspectFailed"));
    }
    if (!result.agent || !result.sha || !/^[a-f\d]{40}$/i.test(result.sha)) {
      throw new Error(t("tools.pluginReviewUnavailable"));
    }
    setReview(result);
  }

  async function mutate(params: Record<string, unknown>): Promise<void> {
    const result = await requestCapabilityGateway<PluginMutation>(
      target,
      "plugins.manage",
      params,
    );
    if (!result.ok) {
      throw new Error(result.error || t("tools.pluginChangeFailed"));
    }
    setMessages([
      t("tools.pluginChangeSaved"),
      ...(result.restart_required ? [t("tools.pluginRestartRequired")] : []),
      ...(result.missing_env?.length
        ? [
            t("tools.pluginMissingEnv", {
              names: result.missing_env.join(", "),
            }),
          ]
        : []),
      ...(result.warnings ?? []),
    ]);
    await refresh();
  }

  async function install(): Promise<void> {
    const selected = pluginSource(source);
    if (!selected || !review?.sha) return;
    const { sha, capabilities } = review;
    setReview(null);
    await mutate({
      action: "install",
      ...selected,
      inspected_sha: sha,
      enable,
      ...(consent && capabilities
        ? { capability_consent: { sha, hash: capabilities.hash } }
        : {}),
    });
    setSource("");
  }

  return (
    <div className="tools-section" aria-busy={busy}>
      <div className="tools-header tools-header-row">
        <h2 className="tools-title">{t("tools.plugins")}</h2>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => void run(refresh)}
        >
          {t("tools.refresh")}
        </button>
      </div>
      {error && (
        <div className="tools-error" role="alert">
          {error}
        </div>
      )}
      {messages.length > 0 && (
        <div className="tools-success" role="status">
          {messages.join(" ")}
        </div>
      )}
      {rows && (
        <>
          <form
            className="models-modal-field"
            onSubmit={(event) => {
              event.preventDefault();
              void run(inspect);
            }}
          >
            <label htmlFor="agent-plugin-source" className="models-modal-label">
              {t("tools.pluginSource")}
            </label>
            <input
              id="agent-plugin-source"
              className="input"
              value={source}
              disabled={busy}
              onChange={(event) => {
                setSource(event.target.value);
                setReview(null);
              }}
            />
            <div>
              <button
                type="submit"
                className="btn btn-secondary btn-sm"
                disabled={busy || !source.trim()}
              >
                {t("tools.pluginReview")}
              </button>
            </div>
          </form>
          {review && (
            <section
              className="models-modal-field"
              aria-label={t("tools.pluginReview")}
            >
              <strong>{review.agent_name || source}</strong>
              <code>{review.sha}</code>
              {review.warnings?.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
              {review.capabilities?.declared.length ? (
                <>
                  <ul>
                    {review.capabilities.declared.map((capability) => (
                      <li key={capability}>
                        <strong>{capability}</strong>{" "}
                        {review.capabilities?.descriptions[capability]}
                      </li>
                    ))}
                  </ul>
                  <label>
                    <input
                      type="checkbox"
                      checked={consent}
                      disabled={busy}
                      onChange={(event) => setConsent(event.target.checked)}
                    />
                    {t("tools.pluginGrantCapabilities")}
                  </label>
                </>
              ) : null}
              <label>
                <input
                  type="checkbox"
                  checked={enable}
                  disabled={busy}
                  onChange={(event) => setEnable(event.target.checked)}
                />
                {t("tools.pluginEnableOnInstall")}
              </label>
              <div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy}
                  onClick={() => void run(install)}
                >
                  {t("tools.mcpInstall")}
                </button>
              </div>
            </section>
          )}
          {rows.length === 0 && <p>{t("tools.pluginEmpty")}</p>}
          <div className="tools-grid">
            {rows.map((row, index) => (
              <article
                className="tools-card"
                key={row.key ?? `${row.name}:${index}`}
              >
                <h3 className="tools-card-label">{row.name}</h3>
                <p className="tools-card-description">
                  {[row.version, row.source, row.status]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {row.description && (
                  <p className="tools-card-description">{row.description}</p>
                )}
                {row.servers?.map(({ name, sentence }) => (
                  <p className="tools-card-description" key={name}>
                    {name} · {sentence}
                  </p>
                ))}
                {row.key && (
                  <div className="tools-header-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          mutate({
                            action: "toggle",
                            key: row.key,
                            enable: row.status !== "enabled",
                          }),
                        )
                      }
                    >
                      {t(
                        row.status === "enabled"
                          ? "tools.pluginDisable"
                          : "tools.pluginEnable",
                      )}
                    </button>
                    {(row.source === "user" || row.source === "git") && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              t("tools.pluginRemoveConfirm", {
                                name: row.name,
                              }),
                            )
                          ) {
                            void run(() =>
                              mutate({ action: "remove", name: row.key }),
                            );
                          }
                        }}
                      >
                        {t("tools.pluginRemove")}
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
