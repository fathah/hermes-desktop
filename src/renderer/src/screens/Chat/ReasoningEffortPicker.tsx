import { memo, useEffect, useRef, useState } from "react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { Brain, ChevronDown, HelpCircle } from "lucide-react";
import { useI18n } from "../../components/useI18n";
import { FastModeButton } from "./FastModeButton";
import {
  REASONING_LEVELS,
  type ReasoningEffort,
} from "../../../../shared/reasoning-effort";

interface ReasoningEffortPickerProps {
  value: ReasoningEffort;
  onChange: (value: ReasoningEffort) => void | Promise<void>;
  fastMode: boolean;
  onToggleFastMode: () => Promise<void>;
}

const LAST_STOP = REASONING_LEVELS.length - 1;
const glide = {
  type: "spring",
  stiffness: 510,
  damping: 34,
  mass: 0.72,
  restDelta: 0.0005,
} as const;

function EffortSlider({
  index,
  commit,
}: {
  index: number;
  commit: (index: number) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const trackRef = useRef<HTMLDivElement>(null);
  const travelRef = useRef<HTMLSpanElement>(null);
  const [pointerId, setPointerId] = useState<number | null>(null);
  const dragStop = useRef<number | null>(null);
  const reducedMotion = useReducedMotion();
  const position = useMotionValue(index / LAST_STOP);

  useEffect(() => {
    trackRef.current?.focus({ preventScroll: true });
  }, []);

  // External changes, keyboard nudges and release settle at the exact stop.
  // While held, only the pointer drives the thumb, even across a config save.
  useEffect(() => {
    if (pointerId !== null) return;
    if (reducedMotion) position.jump(index / LAST_STOP);
    else if (position.get() !== index / LAST_STOP || position.isAnimating())
      animate(position, index / LAST_STOP, glide);
  }, [index, pointerId, position, reducedMotion]);

  function point(
    event: React.PointerEvent<HTMLDivElement>,
    drag: boolean,
  ): void {
    const rect = travelRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    const x = (event.clientX - rect.left) / rect.width;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const fraction = Math.max(0, Math.min(1, rtl ? 1 - x : x));
    if (drag || reducedMotion) position.jump(fraction);
    else animate(position, fraction, glide);
    const stop = Math.round(fraction * LAST_STOP);
    // A failed write can roll back the selection mid-drag. Don't retry it
    // until the pointer crosses another stop or the user starts a new drag.
    if (drag && dragStop.current === stop) return;
    dragStop.current = stop;
    commit(stop);
  }

  function release(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.pointerId === pointerId) setPointerId(null);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
        next = index + (rtl ? 1 : -1);
        break;
      case "ArrowRight":
        next = index + (rtl ? -1 : 1);
        break;
      case "ArrowDown":
        next = index - 1;
        break;
      case "ArrowUp":
        next = index + 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = LAST_STOP;
        break;
      default:
        return;
    }
    event.preventDefault();
    commit(next);
  }

  return (
    <div
      ref={trackRef}
      className="chat-effort-track"
      role="slider"
      tabIndex={0}
      aria-label={t("chat.reasoningEffort.title")}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={LAST_STOP}
      aria-valuenow={index}
      aria-valuetext={t(`chat.reasoningEffort.${REASONING_LEVELS[index]}`)}
      data-dragging={pointerId !== null || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || pointerId !== null)
          return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        setPointerId(event.pointerId);
        point(event, false);
      }}
      onPointerMove={(event) => {
        if (event.pointerId === pointerId) point(event, true);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onKeyDown={handleKeyDown}
    >
      <span className="chat-effort-rail" aria-hidden="true">
        <motion.span
          ref={travelRef}
          className="chat-effort-travel"
          style={{ ["--effort-frac" as string]: position }}
        >
          <span className="chat-effort-fill" />
          {REASONING_LEVELS.map((option) => (
            <span key={option} className="chat-effort-dot" />
          ))}
          <span className="chat-effort-thumb" />
        </motion.span>
      </span>
    </div>
  );
}

export const ReasoningEffortPicker = memo(function ReasoningEffortPicker({
  value,
  onChange,
  fastMode,
  onToggleFastMode,
}: ReasoningEffortPickerProps): React.JSX.Element {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const lastChoice = useRef(value);
  const revision = useRef(0);
  const label = t(`chat.reasoningEffort.${value}`);

  useEffect(() => {
    lastChoice.current = value;
  }, [value]);

  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent): void {
      if (!pickerRef.current?.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  async function commit(next: ReasoningEffort): Promise<void> {
    if (next === lastChoice.current) return;
    lastChoice.current = next;
    const current = ++revision.current;
    setSaveError(false);
    try {
      await onChange(next);
    } catch {
      if (current !== revision.current) return;
      lastChoice.current = value;
      setSaveError(true);
    }
  }

  return (
    <div className="chat-reasoning-bar" data-effort={value} ref={pickerRef}>
      <button
        ref={triggerRef}
        className="chat-reasoning-trigger"
        onClick={() => {
          setSaveError(false);
          setIsOpen((open) => !open);
        }}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title={t("chat.reasoningEffort.title")}
        type="button"
      >
        <Brain size={12} />
        <span className="chat-reasoning-name">{label}</span>
        <ChevronDown size={12} />
      </button>
      {isOpen && (
        <div
          className="chat-reasoning-dropdown chat-effort"
          role="dialog"
          aria-label={t("chat.reasoningEffort.title")}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            setIsOpen(false);
            triggerRef.current?.focus({ preventScroll: true });
          }}
        >
          <div className="chat-effort-head">
            <FastModeButton enabled={fastMode} onToggle={onToggleFastMode} />
            <div className="chat-effort-heading">
              <span className="chat-effort-value">{label}</span>
              <span>{t("chat.reasoningEffort.title")}</span>
            </div>
            <span
              className="chat-effort-help"
              tabIndex={0}
              role="img"
              aria-label={t("chat.reasoningEffort.hint")}
              title={t("chat.reasoningEffort.hint")}
            >
              <HelpCircle size={15} />
            </span>
          </div>
          <EffortSlider
            index={REASONING_LEVELS.indexOf(value)}
            commit={(index) =>
              void commit(
                REASONING_LEVELS[Math.min(LAST_STOP, Math.max(0, index))],
              )
            }
          />
          <div className="chat-effort-ends" aria-hidden="true">
            <span>{t("chat.reasoningEffort.faster")}</span>
            <span>{t("chat.reasoningEffort.smarter")}</span>
          </div>
          {saveError && (
            <div className="chat-reasoning-error" role="alert">
              {t("chat.reasoningEffort.saveError")}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
