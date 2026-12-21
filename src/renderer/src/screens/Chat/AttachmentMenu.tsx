import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderTree,
  Paperclip,
  Plus,
  X,
} from "lucide-react";
import { useI18n } from "../../components/useI18n";

export interface FolderControls {
  contextFolder: string | null;
  worktreeVisible: boolean;
  onPickFolder: () => void;
  onClearFolder: () => void;
  onToggleWorktree: () => void;
  onSelectRecentFolder: (path: string) => void;
}

interface AttachmentMenuProps {
  folder?: FolderControls;
  filesDisabled: boolean;
  onAttach: () => void;
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function RecentFolders({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (path: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [folders, setFolders] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void window.hermesAPI
      .listRecentSessionContextFolders(20)
      .then((list) => {
        if (!cancelled && Array.isArray(list)) setFolders(list);
      })
      .catch(() => {
        // The folder chooser is still available if recent paths cannot load.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="chat-ctxfolder-dropdown-list">
      {folders.length === 0 && (
        <div className="chat-ctxfolder-dropdown-empty">
          {t("common.noRecentFolders")}
        </div>
      )}
      {folders.map((path) => (
        <button
          key={path}
          type="button"
          role="menuitemradio"
          aria-checked={path === selected}
          tabIndex={-1}
          title={path}
          onClick={() => onSelect(path)}
        >
          <span className="chat-ctxfolder-name">{folderName(path)}</span>
          {path === selected && <Check size={14} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

export function AttachmentMenu({
  filesDisabled,
  onAttach,
  folder,
}: AttachmentMenuProps): React.JSX.Element {
  const { t } = useI18n();
  const [view, setView] = useState<"actions" | "folders" | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!view) return;
    menuRef.current
      ?.querySelector<HTMLButtonElement>("button:enabled")
      ?.focus();
    function dismiss(event: MouseEvent): void {
      if (!containerRef.current?.contains(event.target as Node)) setView(null);
    }
    document.addEventListener("mousedown", dismiss);
    return () => document.removeEventListener("mousedown", dismiss);
  }, [view]);

  function close(): void {
    setView(null);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function navigate(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Tab") {
      // Let native tab order continue from the button that opened the menu.
      close();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
    );
    const current = items.indexOf(event.target as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = (current + 1) % items.length;
        break;
      case "ArrowUp":
        next = (current + items.length - 1) % items.length;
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
      className="chat-attach-menu"
      ref={containerRef}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setView(null);
      }}
    >
      <button
        type="button"
        className="chat-attach-btn"
        title={t("common.add")}
        aria-label={t("common.add")}
        aria-haspopup="menu"
        aria-expanded={view !== null}
        disabled={filesDisabled && !folder}
        onClick={(event) => {
          triggerRef.current = event.currentTarget;
          setView(view ? null : "actions");
        }}
      >
        <Plus size={19} aria-hidden="true" />
      </button>
      {view && (
        <div
          className="chat-attach-dropdown"
          ref={menuRef}
          role="menu"
          aria-label={view === "folders" ? t("chat.folder") : t("common.add")}
          onKeyDown={navigate}
        >
          {view === "folders" && folder ? (
            <>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="chat-attach-back"
                aria-label={t("common.back")}
                onClick={() => setView("actions")}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                {t("chat.recentFolders")}
              </button>
              <RecentFolders
                selected={folder.contextFolder}
                onSelect={(path) => {
                  close();
                  folder.onSelectRecentFolder(path);
                }}
              />
              <div className="chat-ctxfolder-dropdown-divider" />
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  close();
                  folder.onPickFolder();
                }}
              >
                <FolderOpen size={16} aria-hidden="true" />
                {t("common.openFolder")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={filesDisabled}
                onClick={() => {
                  close();
                  onAttach();
                }}
              >
                <Paperclip size={16} aria-hidden="true" />
                {t("chat.attach")}
              </button>
              {folder && (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => setView("folders")}
                >
                  <Folder size={16} aria-hidden="true" />
                  {t("chat.folder")}
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>
      )}
      {folder?.contextFolder && (
        <div className="chat-ctxfolder-group">
          <button
            className="chat-meta-chip chat-meta-chip--active"
            onClick={(event) => {
              triggerRef.current = event.currentTarget;
              setView(view === "folders" ? null : "folders");
            }}
            aria-haspopup="menu"
            aria-expanded={view === "folders"}
            title={t("chat.contextFolderActive", {
              path: folder.contextFolder,
            })}
            type="button"
          >
            <FolderOpen size={13} />
            <span className="chat-ctxfolder-name">
              {folderName(folder.contextFolder)}
            </span>
          </button>
          <button
            className="chat-meta-chip-icon"
            onClick={() => {
              close();
              folder.onClearFolder();
            }}
            title={t("chat.removeContextFolder")}
            type="button"
          >
            <X size={11} />
          </button>
          <button
            className={`chat-meta-chip-icon${folder.worktreeVisible ? " chat-meta-chip-icon--active" : ""}`}
            onClick={() => {
              setView(null);
              folder.onToggleWorktree();
            }}
            title={
              folder.worktreeVisible
                ? t("chat.hideWorktree")
                : t("chat.showWorktree")
            }
            type="button"
          >
            <FolderTree size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
