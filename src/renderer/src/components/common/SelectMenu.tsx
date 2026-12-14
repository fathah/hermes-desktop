import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Check, ChevronDown } from "lucide-react";

export interface SelectMenuOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

interface SelectMenuProps {
  /** Currently selected value; it does not have to appear in `options`. */
  value: string;
  options: readonly SelectMenuOption[];
  onSelect: (value: string) => void;
  optionAction?: {
    icon: ReactNode;
    label: (option: SelectMenuOption) => string;
    onActivate: (value: string) => void;
  };
  triggerRef?: RefObject<HTMLButtonElement | null>;
  /** Shown on the trigger when `value` is deliberately absent from `options`. */
  triggerLabel?: string;
  triggerIcon?: ReactNode;
  label?: string;
  disabled?: boolean;
}

/**
 * Settings dropdown with the same styling as the language picker.
 */
export function SelectMenu({
  value,
  options,
  onSelect,
  optionAction,
  triggerRef: externalTriggerRef,
  triggerLabel,
  triggerIcon,
  label,
  disabled = false,
}: SelectMenuProps): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const internalTriggerRef = useRef<HTMLButtonElement>(null);
  const triggerRef = externalTriggerRef ?? internalTriggerRef;
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const triggerId = `${listId}-trigger`;

  useEffect(() => {
    if (disabled && isOpen) setIsOpen(false);
  }, [disabled, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent): void {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const list = listRef.current;
    const selected = list?.querySelector<HTMLButtonElement>(
      '[data-select-option][aria-selected="true"], [data-select-option][aria-pressed="true"]',
    );
    (
      selected ?? list?.querySelector<HTMLButtonElement>("[data-select-option]")
    )?.focus();
  }, [isOpen]);

  const selected = options.find((option) => option.value === value);
  const shown = triggerLabel ?? selected?.label ?? value;

  function handleListKey(event: KeyboardEvent<HTMLDivElement>): void {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        "[data-select-option]",
      ),
    );
    const current = items.findIndex((item) => item === event.target);
    if (current < 0) return;
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = Math.min(current + 1, items.length - 1);
        break;
      case "ArrowUp":
        next = Math.max(0, current - 1);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  function closeMenu(): void {
    setIsOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div
      className="settings-language-select"
      data-handles-escape={isOpen && !disabled ? "" : undefined}
      ref={ref}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setIsOpen(false);
      }}
      onKeyDown={(event) => {
        if (isOpen && event.key === "Escape") {
          event.stopPropagation();
          closeMenu();
        }
      }}
    >
      <button
        id={triggerId}
        ref={triggerRef}
        type="button"
        className="settings-language-trigger"
        onClick={() => setIsOpen((open) => !open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setIsOpen(true);
          }
        }}
        aria-haspopup={optionAction ? "dialog" : "listbox"}
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-label={label}
        disabled={disabled}
      >
        {triggerIcon}
        <span>{shown}</span>
        <ChevronDown size={14} />
      </button>
      {isOpen && !disabled && (
        <div
          className="settings-language-dropdown"
          id={listId}
          ref={listRef}
          role={optionAction ? "dialog" : "listbox"}
          aria-labelledby={triggerId}
          onKeyDown={handleListKey}
        >
          {options.map((option) => {
            const active = option.value === value;
            const choice = (
              <button
                key={option.value}
                type="button"
                data-select-option
                role={optionAction ? undefined : "option"}
                tabIndex={optionAction ? undefined : -1}
                aria-selected={optionAction ? undefined : active}
                aria-pressed={optionAction ? active : undefined}
                className={`settings-language-option ${active ? "active" : ""}`}
                onClick={() => {
                  onSelect(option.value);
                  closeMenu();
                }}
              >
                {option.icon}
                <span>{option.label}</span>
                {active && <Check size={14} />}
              </button>
            );
            if (!optionAction) return choice;

            const actionLabel = optionAction.label(option);
            return (
              <div key={option.value} className="select-menu-option-row">
                {choice}
                <button
                  type="button"
                  className="select-menu-option-action"
                  aria-label={actionLabel}
                  title={actionLabel}
                  onClick={() => {
                    closeMenu();
                    optionAction.onActivate(option.value);
                  }}
                >
                  {optionAction.icon}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
