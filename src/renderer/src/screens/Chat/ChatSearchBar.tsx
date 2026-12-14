import type { ChatMatch } from "./chatSearch";
import { memo, useEffect, useRef } from "react";
import { isImeComposing } from "./keyboard";
import { Search, X, ChevronUp, ChevronDown } from "lucide-react";
import { useI18n } from "../../components/useI18n";

interface ChatSearchBarProps {
  inputRef: React.RefObject<HTMLInputElement | null>;
  match?: ChatMatch;
  query: string;
  onQueryChange: (query: string) => void;
  onClose: () => void;
  matchIndex: number;
  totalMatches: number;
  onPrev: () => void;
  onNext: () => void;
}

export const ChatSearchBar = memo(function ChatSearchBar({
  inputRef,
  match,
  query,
  onQueryChange,
  onClose,
  matchIndex,
  totalMatches,
  onPrev,
  onNext,
}: ChatSearchBarProps): React.JSX.Element {
  const { t } = useI18n();
  const composing = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [inputRef]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (composing.current || isImeComposing(e)) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      onClose();
    }
    if (
      e.key === "Enter" &&
      e.target === inputRef.current &&
      totalMatches > 0
    ) {
      e.preventDefault();
      if (e.shiftKey) onPrev();
      else onNext();
    }
  }

  return (
    <div className="chat-search-bar" role="search" onKeyDown={handleKeyDown}>
      <Search size={14} className="chat-search-icon" />
      <input
        ref={inputRef}
        aria-label={t("chat.searchPlaceholder")}
        dir="auto"
        type="search"
        className="chat-search-input"
        placeholder={t("chat.searchPlaceholder")}
        value={query}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onChange={(e) => onQueryChange(e.target.value)}
      />
      {match && (
        <span className="chat-search-excerpt" dir="auto">
          {match.text.slice(Math.max(0, match.offset - 24), match.offset)}
          <mark>
            {match.text.slice(match.offset, match.offset + query.length)}
          </mark>
          {match.text.slice(
            match.offset + query.length,
            match.offset + query.length + 24,
          )}
        </span>
      )}
      {query && (
        <span className="chat-search-count" role="status">
          {totalMatches > 0
            ? `${matchIndex + 1}/${totalMatches}`
            : t("chat.searchNoMatch")}
        </span>
      )}
      <button
        type="button"
        className="chat-search-nav"
        onClick={onPrev}
        disabled={totalMatches === 0}
        title={t("chat.searchPrev")}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        className="chat-search-nav"
        onClick={onNext}
        disabled={totalMatches === 0}
        title={t("chat.searchNext")}
      >
        <ChevronDown size={14} />
      </button>
      <button
        type="button"
        className="chat-search-close"
        onClick={onClose}
        title={t("chat.searchClose")}
      >
        <X size={14} />
      </button>
    </div>
  );
});
