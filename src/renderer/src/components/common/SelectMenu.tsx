import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface SelectMenuOption {
  value: string;
  label: string;
}

interface SelectMenuProps {
  /** Currently selected value; it does not have to appear in `options`. */
  value: string;
  options: readonly SelectMenuOption[];
  onSelect: (value: string) => void;
  /** Shown on the trigger when `value` is deliberately absent from `options`. */
  triggerLabel?: string;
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
  triggerLabel,
  label,
  disabled = false,
}: SelectMenuProps): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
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
      '[aria-selected="true"]',
    );
    (
      selected ?? list?.querySelector<HTMLButtonElement>('[role="option"]')
    )?.focus();
  }, [isOpen]);

  const selected = options.find((option) => option.value === value);
  const shown = triggerLabel ?? selected?.label ?? value;

  function handleListKey(event: KeyboardEvent<HTMLDivElement>): void {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="option"]',
      ),
    );
    const current = items.findIndex((item) => item === event.target);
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

  return (
    <div
      className="settings-language-select"
      ref={ref}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setIsOpen(false);
      }}
      onKeyDown={(event) => {
        if (isOpen && event.key === "Escape") {
          event.stopPropagation();
          setIsOpen(false);
          triggerRef.current?.focus();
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
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-label={label}
        disabled={disabled}
      >
        <span>{shown}</span>
        <ChevronDown size={14} />
      </button>
      {isOpen && !disabled && (
        <div
          className="settings-language-dropdown"
          id={listId}
          ref={listRef}
          role="listbox"
          aria-labelledby={triggerId}
          onKeyDown={handleListKey}
        >
          {options.map((option) => {
            const active = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={active}
                className={`settings-language-option ${active ? "active" : ""}`}
                onClick={() => {
                  onSelect(option.value);
                  setIsOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span>{option.label}</span>
                {active && <Check size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
