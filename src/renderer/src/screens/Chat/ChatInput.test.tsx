import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HTMLAttributes, PropsWithChildren } from "react";
import type { AppLocale } from "../../../../shared/i18n";

const { locale } = vi.hoisted(() => ({
  locale: { current: "en" as AppLocale },
}));
vi.mock("border-beam", () => ({
  BorderBeam: ({
    children,
    className,
    size,
    colorVariant,
    strength,
    theme,
    ...htmlProps
  }: PropsWithChildren<{
    className?: string;
    size?: string;
    colorVariant?: string;
    strength?: number;
    theme?: string;
  }> &
    HTMLAttributes<HTMLDivElement>) => (
    <div
      {...htmlProps}
      className={className}
      data-testid="chat-input-beam"
      data-size={size}
      data-color-variant={colorVariant}
      data-strength={strength}
      data-theme={theme}
    >
      {children}
    </div>
  ),
}));

// ChatInput pulls translations through useI18n (which requires the i18next
// provider). Stub it so the component can render in isolation; the keys are
// irrelevant to keyboard behavior.
vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: locale.current,
    setLocale: vi.fn(),
  }),
}));

import { ChatInput } from "./ChatInput";
import { ReasoningEffortPicker } from "./ReasoningEffortPicker";

afterEach(() => {
  cleanup();
  locale.current = "en";
});

function renderInput(
  slashCommands?: React.ComponentProps<typeof ChatInput>["slashCommands"],
): {
  onSubmit: ReturnType<typeof vi.fn>;
  textarea: HTMLTextAreaElement;
  rerender: () => void;
} {
  const onSubmit = vi.fn();
  const input = (): React.JSX.Element => (
    <ChatInput
      isLoading={false}
      hasSession={true}
      onSubmit={onSubmit}
      onQuickAsk={vi.fn()}
      onAbort={vi.fn()}
      slashCommands={slashCommands}
    />
  );
  const { rerender } = render(input());
  const textarea = screen.getByPlaceholderText(
    "chat.typeMessage",
  ) as HTMLTextAreaElement;
  return { onSubmit, textarea, rerender: () => rerender(input()) };
}

// @lat: [[chat-input#Prompt direction]]
it("uses automatic direction and submits the original mixed-direction prompt", async () => {
  const { onSubmit, textarea } = renderInput();
  const prompt = "مرحبا Hermes (123)\nEnglish starts here — שלום";

  fireEvent.change(textarea, { target: { value: prompt } });

  expect(textarea).toHaveAttribute("dir", "auto");
  expect(textarea).toHaveValue(prompt);

  await act(async () => {
    fireEvent.keyDown(textarea, { key: "Enter" });
  });
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
    prompt,
    [],
    expect.any(Function),
  );
});

describe("ChatInput — border beam", () => {
  // @lat: [[chat-input#Animated composer border#Uses the requested beam preset]]
  it("renders the requested border beam without clipping composer overlays", () => {
    const { textarea } = renderInput();
    const beam = screen.getByTestId("chat-input-beam");
    const shell = beam.parentElement;

    expect(beam.dataset.size).toBe("pulse-inner");
    expect(beam.dataset.colorVariant).toBe("mono");
    expect(beam.dataset.strength).toBe("0.7");
    expect(beam.dataset.theme).toBe("dark");
    expect(beam).toHaveAttribute("aria-hidden", "true");
    expect(beam.contains(textarea)).toBe(false);
    expect(shell).toHaveClass("chat-input-shell");
    expect(shell).toContainElement(textarea);
    expect(shell?.querySelector(".chat-input-toolbar")).not.toBeNull();
  });
});

// @lat: [[chat-performance#Textarea auto-resize avoids per-keystroke reflow#Composer growth cap]]
it("grows the composer past its former limit and caps tall drafts at 200px", () => {
  const { textarea } = renderInput();
  let contentHeight = 160;
  Object.defineProperty(textarea, "scrollHeight", {
    get: () => contentHeight,
  });

  fireEvent.change(textarea, { target: { value: "A multiline draft" } });
  expect(textarea.style.height).toBe("160px");

  contentHeight = 280;
  fireEvent.change(textarea, { target: { value: "A taller multiline draft" } });
  expect(textarea.style.height).toBe("200px");

  contentHeight = 48;
  fireEvent.change(textarea, { target: { value: "A shorter draft" } });
  expect(textarea.style.height).toBe("48px");
});

describe("ChatInput — CJK IME Enter handling", () => {
  // Repro: typing Korean (or any CJK IME), the final syllable stays in
  // composition. macOS Chromium can deliver the finalizing Enter as a plain
  // keydown (isComposing=false, keyCode=13) before compositionend commits the
  // last syllable, so submitting on that keydown sends a truncated message.
  it("does not submit while an IME composition is still active", () => {
    const { onSubmit, textarea } = renderInput();

    fireEvent.compositionStart(textarea);
    // State only holds what was committed so far — last syllable not yet in.
    fireEvent.change(textarea, { target: { value: "안녕하세" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Must not fire — otherwise the truncated "안녕하세" goes out.
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits the full text after composition ends", () => {
    const { onSubmit, textarea } = renderInput();

    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "안녕하세" } });
    fireEvent.keyDown(textarea, { key: "Enter" }); // swallowed: still composing

    // compositionend commits the last syllable; React flushes the full value.
    fireEvent.compositionEnd(textarea, { target: { value: "안녕하세요" } });
    fireEvent.change(textarea, { target: { value: "안녕하세요" } });
    fireEvent.keyDown(textarea, { key: "Enter" }); // now a real submit

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      "안녕하세요",
      [],
      expect.any(Function),
    );
  });
});

describe("ChatInput — slash command palette", () => {
  // @lat: [[chat-performance#Slash command palette uses fixed-row virtualization#Localized command search]]
  it("finds settings by localized description, English description, and command name", () => {
    const { textarea, rerender } = renderInput([
      {
        name: "/settings",
        description: "Open Desktop settings",
        category: "info",
      },
    ]);

    fireEvent.change(textarea, { target: { value: "/налады" } });
    expect(screen.queryByRole("option")).toBeNull();

    locale.current = "be";
    rerender();
    expect(screen.getByText("Адкрыць налады праграмы")).toBeInTheDocument();

    for (const query of ["/desktop", "/sett"]) {
      fireEvent.change(textarea, { target: { value: query } });
      expect(screen.getByRole("option")).toHaveTextContent("settings");
    }
  });

  it("opens on slash and filters commands while typing", () => {
    const { textarea } = renderInput();

    fireEvent.change(textarea, { target: { value: "/" } });
    expect(
      screen.getByRole("dialog", { name: "chat.commandsTitle" }),
    ).toBeTruthy();
    expect(screen.getByText("agents")).toBeTruthy();

    fireEvent.change(textarea, { target: { value: "/lea" } });
    expect(screen.getByText("learn")).toBeTruthy();
    expect(screen.queryByText("agents")).toBeNull();
  });

  it("closes with Escape from anywhere in the modal while keeping the draft", () => {
    const { textarea } = renderInput();

    fireEvent.change(textarea, { target: { value: "/lea" } });
    const option = screen.getByRole("option", { name: /learn/i });
    option.focus();
    fireEvent.keyDown(option, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(textarea.value).toBe("/lea");
    expect(document.activeElement).toBe(textarea);
  });

  it("virtualizes large command catalogs", () => {
    const commands = Array.from({ length: 1_000 }, (_, index) => ({
      name: `/command-${index}`,
      description: `Command ${index}`,
      category: "agent" as const,
    }));
    const { textarea } = renderInput(commands);

    fireEvent.change(textarea, { target: { value: "/" } });

    expect(screen.getByText("1000 commands")).toBeTruthy();
    expect(screen.getAllByRole("option").length).toBeLessThan(30);
    expect(screen.getByText("command-0")).toBeTruthy();
    expect(screen.queryByText("command-999")).toBeNull();

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(screen.getByText("command-999")).toBeTruthy();
    expect(screen.queryByText("command-0")).toBeNull();
  });
});

// @lat: [[chat-performance#In-session search#Focus during streaming]]
it("keeps typing in Find when the agent finishes streaming", () => {
  const view = (loading: boolean): React.JSX.Element => (
    <>
      <div className="chat-search-bar">
        <input aria-label="Find" />
      </div>
      <ChatInput
        isLoading={loading}
        hasSession={true}
        onSubmit={vi.fn()}
        onQuickAsk={vi.fn()}
        onAbort={vi.fn()}
      />
    </>
  );
  const { rerender } = render(view(true));
  const find = screen.getByLabelText("Find");
  find.focus();
  rerender(view(false));
  expect(find).toHaveFocus();
});

// @lat: [[reasoning-effort#Composer focus during a reply]]
it.each(["slider", "img", "button"] as const)(
  "keeps focus on the composer %s when a reply finishes",
  (role) => {
    const view = (loading: boolean): React.JSX.Element => (
      <ChatInput
        isLoading={loading}
        hasSession
        onSubmit={vi.fn()}
        onQuickAsk={vi.fn()}
        onAbort={vi.fn()}
        contextUsage={{ used: 12000, window: 128000 }}
        toolbarExtras={
          <ReasoningEffortPicker
            value="medium"
            onChange={vi.fn()}
            fastMode={false}
            onToggleFastMode={vi.fn()}
          />
        }
      />
    );
    const { rerender } = render(view(true));
    if (role !== "img")
      fireEvent.click(screen.getByTitle("chat.reasoningEffort.title"));
    const control = screen.getByRole(role, {
      name: role === "button" ? "chat.fastMode" : undefined,
    });
    control.focus();
    rerender(view(false));
    expect(control).toHaveFocus();
  },
);

// @lat: [[chat-performance#Slash command palette uses fixed-row virtualization#Selection survives catalog shrinkage]]
it("keeps a valid highlighted command when the open catalogue shrinks", async () => {
  const setup = vi.fn();
  const alpha = {
    name: "/alpha",
    description: "Alpha",
    category: "chat",
  } as const;
  const beta = {
    name: "/beta",
    description: "Beta",
    category: "chat",
  } as const;
  const onSubmit = vi.fn();
  const input = (commands: [typeof alpha, typeof beta?]): React.JSX.Element => (
    <ChatInput
      isLoading={false}
      hasSession
      slashCommands={commands.filter((command) => command !== undefined)}
      onSubmit={onSubmit}
      onQuickAsk={setup}
      onAbort={setup}
    />
  );

  const { rerender } = render(input([alpha, beta]));
  const textarea = screen.getByPlaceholderText("chat.typeMessage");
  fireEvent.change(textarea, { target: { value: "/" } });
  fireEvent.keyDown(textarea, { key: "ArrowDown" });
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent(
    /^beta/,
  );

  rerender(input([alpha]));
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent(
    /^alpha/,
  );
  await act(async () => fireEvent.keyDown(textarea, { key: "Enter" }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
    "/alpha",
    [],
    expect.any(Function),
  );
});
