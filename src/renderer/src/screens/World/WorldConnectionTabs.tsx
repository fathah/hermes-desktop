import { useId, useRef, type ReactElement, type ReactNode } from "react";
import { Search } from "lucide-react";
import type {
  WorldConnectionGroup,
  WorldOwnAgent,
} from "../../../../shared/world";
import { useI18n } from "../../components/useI18n";
import WorldAgentAvatar from "./WorldAgentAvatar";

const groups = ["connected", "incoming", "outgoing"] as const;

export function WorldConnectionTabs({
  value,
  counts,
  onChange,
  children,
}: {
  value: WorldConnectionGroup;
  counts: Partial<Record<WorldConnectionGroup, number>>;
  onChange: (group: WorldConnectionGroup) => void;
  children: ReactNode;
}): ReactElement {
  const { t } = useI18n();
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const activeIndex = groups.indexOf(value);
  return (
    <>
      <div
        className="world-connection-tabs"
        role="tablist"
        aria-label={t("navigation.worldConnections.title")}
        onKeyDown={(event) => {
          let next: number;
          const reverse =
            getComputedStyle(event.currentTarget).direction === "rtl";
          switch (event.key) {
            case "Home":
              next = 0;
              break;
            case "End":
              next = groups.length - 1;
              break;
            case "ArrowLeft":
            case "ArrowRight": {
              const forward = (event.key === "ArrowRight") !== reverse;
              next =
                (activeIndex + (forward ? 1 : -1) + groups.length) %
                groups.length;
              break;
            }
            default:
              return;
          }
          event.preventDefault();
          onChange(groups[next]);
          buttons.current[next]?.focus();
        }}
      >
        {groups.map((group, index) => (
          <button
            key={group}
            ref={(button) => {
              buttons.current[index] = button;
            }}
            id={`${id}-tab-${group}`}
            type="button"
            role="tab"
            aria-selected={group === value}
            aria-controls={`${id}-panel-${group}`}
            tabIndex={group === value ? 0 : -1}
            onClick={() => onChange(group)}
          >
            <span>{t(`navigation.worldConnections.tabs.${group}`)}</span>
            {counts[group] !== undefined && (
              <span className="world-connection-tab-count">
                {counts[group]}
              </span>
            )}
          </button>
        ))}
      </div>
      {groups.map((group) => (
        <div
          key={group}
          id={`${id}-panel-${group}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${group}`}
          hidden={group !== value}
          tabIndex={group === value ? 0 : undefined}
          className="world-connection-tab-panel"
        >
          {group === value && children}
        </div>
      ))}
    </>
  );
}

export function WorldConnectionEmpty({
  group,
  agent,
  findNearby,
}: {
  group: WorldConnectionGroup;
  agent: WorldOwnAgent;
  findNearby?: () => void;
}): ReactElement {
  const { t } = useI18n();
  const path = `navigation.worldConnections.emptyStates.${group}`;
  return (
    <div className="world-connection-empty">
      <div className="world-connection-empty-art" aria-hidden>
        <WorldAgentAvatar petId={agent.petId} color={agent.color} />
        <span className="world-connection-empty-line" />
        <span className="world-connection-empty-peer">?</span>
      </div>
      <h3>{t(`${path}.title`, { name: agent.name })}</h3>
      <p>{t(`${path}.description`, { name: agent.name })}</p>
      {group === "connected" && findNearby && (
        <button
          type="button"
          className="world-connection-find"
          onClick={findNearby}
        >
          <Search size={15} aria-hidden />
          {t("navigation.worldConnections.findNearby")}
        </button>
      )}
    </div>
  );
}
