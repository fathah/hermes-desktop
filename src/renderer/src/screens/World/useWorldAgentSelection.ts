import { useCallback, useEffect, useRef, useState } from "react";
import type { WorldOwnAgent } from "../../../../shared/world";

const storageKey = "hermes.world.selected-agent.v1";

export type WorldRosterState = "loading" | "ready" | "error";
export type WorldAgentPatch = Partial<Pick<WorldOwnAgent, "petId" | "shared">>;

function readSelection(): string {
  try {
    return localStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

// @lat: [[world-preview#Agent integration#Current World agent]]
export function useWorldAgentSelection(
  enabled: boolean,
  refreshPins: () => void,
): {
  agents: WorldOwnAgent[] | null;
  agent: WorldOwnAgent | undefined;
  rosterState: WorldRosterState;
  selectAgent: (id: string) => void;
  reloadAgents: () => void;
  updateAgent: (id: string, patch: WorldAgentPatch) => void;
} {
  const [agents, setAgents] = useState<WorldOwnAgent[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selectedId, setSelectedId] = useState(readSelection);
  const request = useRef<AbortController | null>(null);
  const agent = agents?.find(({ id }) => id === selectedId) ?? agents?.[0];
  const rosterState = agents ? "ready" : loadError ? "error" : "loading";

  const cancelRequest = useCallback((): void => {
    request.current?.abort();
    request.current = null;
  }, []);

  const reloadAgents = useCallback((): void => {
    cancelRequest();
    const controller = new AbortController();
    request.current = controller;
    setLoadError(false);
    void (async () => {
      try {
        const roster = await window.hermesAPI.worldOwnAgents();
        if (!controller.signal.aborted) setAgents(roster);
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      } finally {
        if (request.current === controller) request.current = null;
      }
    })();
  }, [cancelRequest]);

  useEffect(() => {
    if (!enabled) return;
    reloadAgents();
    function refresh(): void {
      refreshPins();
      reloadAgents();
    }
    window.addEventListener("world:presence-updated", refresh);
    const unsubscribe = window.hermesAPI.onAgentSyncUpdated?.(
      ({ outcomes }) => {
        if (
          outcomes.some(
            ({ action }) => action === "pushed" || action === "created-remote",
          )
        ) {
          refresh();
        }
      },
    );
    return () => {
      cancelRequest();
      setAgents(null);
      unsubscribe?.();
      window.removeEventListener("world:presence-updated", refresh);
    };
  }, [cancelRequest, enabled, refreshPins, reloadAgents]);

  function selectAgent(id: string): void {
    if (!agents?.some((entry) => entry.id === id)) return;
    setSelectedId(id);
    try {
      localStorage.setItem(storageKey, id);
    } catch {
      // The selection still applies to the open World tab.
    }
  }

  function updateAgent(id: string, patch: WorldAgentPatch): void {
    refreshPins();
    setAgents(
      (current) =>
        current?.map((entry) =>
          entry.id === id ? { ...entry, ...patch } : entry,
        ) ?? null,
    );
    if (request.current) reloadAgents();
  }

  return { agents, agent, rosterState, selectAgent, reloadAgents, updateAgent };
}
