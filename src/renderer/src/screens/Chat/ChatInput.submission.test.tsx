import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import type { Attachment } from "../../../../shared/attachments";
import { ChatInput, type ChatInputHandle } from "./ChatInput";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: { name?: string }) =>
      options?.name ? `${key} ${options.name}` : key,
  }),
}));
vi.mock("border-beam", () => ({ BorderBeam: () => null }));

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
} {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  return {
    promise: new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    }),
    resolve,
    reject,
  };
}

function fixture(
  onSubmit: React.ComponentProps<typeof ChatInput>["onSubmit"],
  onDrop?: React.DragEventHandler<HTMLDivElement>,
): {
  input: HTMLTextAreaElement;
  ref: React.RefObject<ChatInputHandle | null>;
} {
  const ref = createRef<ChatInputHandle>();
  render(
    <div onDrop={onDrop}>
      <ChatInput
        ref={ref}
        isLoading={false}
        hasSession
        onSubmit={onSubmit}
        onQuickAsk={onSubmit}
        onAbort={vi.fn()}
      />
    </div>,
  );
  return {
    ref,
    input: screen.getByPlaceholderText(
      "chat.typeMessage",
    ) as HTMLTextAreaElement,
  };
}

async function attach(
  ref: React.RefObject<ChatInputHandle | null>,
  name: string,
): Promise<void> {
  await act(async () => {
    await ref.current!.addFiles([
      new File(["file payload"], name, { type: "text/plain" }),
    ]);
  });
}

function reorderHandle(name: string): HTMLElement {
  return screen.getByRole("button", { name: `chat.reorderAttachment ${name}` });
}

function attachmentItem(name: string): Element {
  return reorderHandle(name).closest(".chat-attachment-item")!;
}

function stagedOrder(): (string | null)[] {
  return screen
    .getAllByRole("button", { name: /^Remove / })
    .map((button) => button.getAttribute("aria-label"));
}

// @lat: [[chat-input#Attachment order#Drag feedback follows the active target]]
it("moves the dragged attachment by ID after another chip leaves the list", async () => {
  const submit = vi.fn();
  const { ref } = fixture(submit);
  await attach(ref, "first.txt");
  await attach(ref, "middle.txt");
  await attach(ref, "last.txt");
  const data = new Map<string, string>();
  const dataTransfer = {
    effectAllowed: "none",
    dropEffect: "none",
    get types(): string[] {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
  };

  const source = attachmentItem("last.txt");
  const target = attachmentItem("first.txt");
  fireEvent.dragStart(reorderHandle("last.txt"), { dataTransfer });
  expect(source).toHaveClass("attachment-dragging");
  expect(dataTransfer.types).not.toContain("text/plain");
  fireEvent.dragOver(source, { dataTransfer });
  expect(source).not.toHaveClass("attachment-drag-over");
  fireEvent.dragOver(target, { dataTransfer });
  expect(target).toHaveClass("attachment-drag-over");
  fireEvent.dragLeave(target, { dataTransfer });
  expect(target).not.toHaveClass("attachment-drag-over");
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.click(screen.getByRole("button", { name: "Remove middle.txt" }));

  fireEvent.drop(target, { dataTransfer });

  expect(stagedOrder()).toEqual(["Remove last.txt", "Remove first.txt"]);
  expect(source).not.toHaveClass("attachment-dragging");
  expect(target).not.toHaveClass("attachment-drag-over");
  await act(async () => {
    fireEvent.click(screen.getByTitle("chat.send"));
  });
  expect(submit).toHaveBeenCalledExactlyOnceWith(
    "",
    [
      expect.objectContaining({ name: "last.txt" }),
      expect.objectContaining({ name: "first.txt" }),
    ],
    expect.any(Function),
  );
});

// @lat: [[chat-input#Attachment order#Keyboard reordering preserves accepted snapshots]]
it("reorders a draft without resubmitting a pending message or changing its attachment order", async () => {
  const pending = deferred();
  const submit = vi.fn<(_text: string, _files: Attachment[]) => Promise<void>>(
    () => pending.promise,
  );
  const { input, ref } = fixture(submit);
  await attach(ref, "first.txt");
  await attach(ref, "second.txt");
  fireEvent.change(input, { target: { value: "submitted" } });
  const send = screen.getByTitle("chat.send");
  fireEvent.click(send);
  expect(send).toBeDisabled();

  const handle = reorderHandle("second.txt");
  handle.focus();
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  expect(handle).toHaveFocus();
  expect(stagedOrder()).toEqual(["Remove second.txt", "Remove first.txt"]);
  expect(send).toBeDisabled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][1].map((attachment) => attachment.name)).toEqual([
    "first.txt",
    "second.txt",
  ]);

  await attach(ref, "newer.txt");
  await act(async () => pending.resolve());
  expect(submit).toHaveBeenCalledTimes(1);
  expect(stagedOrder()).toEqual(["Remove newer.txt"]);
});

// @lat: [[chat-input#Attachment order#External file drops retain their route]]
it("lets an operating-system file drop over a chip reach the outer drop handler", async () => {
  const onDrop = vi.fn<React.DragEventHandler<HTMLDivElement>>();
  const { ref } = fixture(vi.fn(), onDrop);
  await attach(ref, "first.txt");
  await attach(ref, "second.txt");
  const newFile = new File(["dropped"], "external.txt", { type: "text/plain" });
  const dataTransfer = { types: ["Files"], files: [newFile] };

  const chip = attachmentItem("second.txt");
  expect(fireEvent.dragOver(chip, { dataTransfer })).toBe(true);
  fireEvent.drop(chip, { dataTransfer });

  expect(onDrop).toHaveBeenCalledTimes(1);
  const [event] = onDrop.mock.calls[0];
  expect(event.defaultPrevented).toBe(false);
  expect(event.dataTransfer.files[0]).toBe(newFile);
  expect(stagedOrder()).toEqual(["Remove first.txt", "Remove second.txt"]);
});

// @lat: [[chat-input#Submission acknowledgement#Refusal preserves text and attachments]]
it.each(["Send", "Quick Ask"])(
  "preserves the exact draft and staged attachment after %s refusal",
  async (kind) => {
    const pending = deferred();
    const submit = vi.fn(() => pending.promise);
    const { input, ref } = fixture(submit);
    fireEvent.change(input, { target: { value: "  original draft  " } });
    await attach(ref, "original.txt");
    fireEvent.click(
      screen.getByTitle(kind === "Send" ? "chat.send" : "chat.quickAskTitle"),
    );
    expect(input).toHaveValue("  original draft  ");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => pending.reject(new Error("authority changed")));
    expect(input).toHaveValue("  original draft  ");
    expect(
      screen.getByRole("button", { name: "Remove original.txt" }),
    ).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent("authority changed");
    expect(screen.getByTitle("chat.send")).not.toBeDisabled();
  },
);

// @lat: [[chat-input#Submission acknowledgement#Accepted snapshots preserve newer drafts]]
it("clears only acknowledged attachments without erasing a newer draft or file", async () => {
  const pending = deferred();
  const { input, ref } = fixture(() => pending.promise);
  fireEvent.change(input, { target: { value: "submitted" } });
  await attach(ref, "submitted.txt");
  fireEvent.click(screen.getByTitle("chat.send"));
  fireEvent.change(input, { target: { value: "newer draft" } });
  await attach(ref, "newer.txt");
  await act(async () => pending.resolve());
  expect(input).toHaveValue("newer draft");
  expect(
    screen.queryByRole("button", { name: "Remove submitted.txt" }),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Remove newer.txt" })).toBeTruthy();
});

it("preserves a retyped identical draft after a delayed acknowledgement", async () => {
  const pending = deferred();
  const { input } = fixture(() => pending.promise);
  fireEvent.change(input, { target: { value: "same text" } });
  fireEvent.click(screen.getByTitle("chat.send"));
  fireEvent.change(input, { target: { value: "edited" } });
  fireEvent.change(input, { target: { value: "same text" } });
  await act(async () => pending.resolve());
  expect(input).toHaveValue("same text");
});

// @lat: [[chat-input#Submission acknowledgement#Visible prompts release the composer]]
it.each(["accepted", "refused", "edited before refusal", "new file only"])(
  "clears a displayed suggestion before the gateway resolves (%s)",
  async (outcome) => {
    const pending = deferred();
    const submit = vi.fn<React.ComponentProps<typeof ChatInput>["onSubmit"]>(
      (_text, _files, onDisplayed) => {
        onDisplayed();
        return pending.promise;
      },
    );
    const { input, ref } = fixture(submit);
    const draft = "  Search the web for today’s top tech news  ";
    act(() => ref.current!.setText(draft));
    await attach(ref, "sent.txt");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("");
    expect(screen.queryByLabelText("Remove sent.txt")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(submit).toHaveBeenCalledTimes(1);
    if (outcome !== "refused") {
      if (outcome !== "new file only")
        fireEvent.change(input, { target: { value: "next draft" } });
      await attach(ref, "next.txt");
    }
    await act(async () => {
      if (outcome === "accepted") pending.resolve();
      else pending.reject(new Error("dispatch refused"));
    });
    if (outcome === "refused") {
      expect(input).toHaveValue(draft);
      expect(stagedOrder()).toEqual(["Remove sent.txt"]);
      expect(screen.getByRole("alert")).toHaveTextContent("dispatch refused");
    } else {
      expect(input).toHaveValue(
        outcome === "new file only" ? "" : "next draft",
      );
      expect(stagedOrder()).toEqual(["Remove next.txt"]);
    }
  },
);

it("keeps a rejected slash palette draft instead of treating the command as accepted", async () => {
  const pending = deferred();
  const { input } = fixture(() => pending.promise);
  fireEvent.change(input, { target: { value: "/help" } });
  fireEvent.click(screen.getByRole("option", { name: /help/i }));
  await act(async () => pending.reject(new Error("command authority changed")));
  expect(input).toHaveValue("/help");
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(
      "command authority changed",
    ),
  );
});

it("does not clear a fresh composer after an imperative reset during pending acceptance", async () => {
  const pending = deferred();
  const { input, ref } = fixture(() => pending.promise);
  fireEvent.change(input, { target: { value: "same text" } });
  fireEvent.click(screen.getByTitle("chat.send"));
  act(() => {
    ref.current!.clear();
  });
  fireEvent.change(input, { target: { value: "same text" } });
  await act(async () => pending.resolve());
  expect(input).toHaveValue("same text");
});

// @lat: [[chat-input#Attachment capacity#Pending imports belong to the original draft]]
it("does not attach a delayed clipboard file to a cleared composer", async () => {
  const { ref } = fixture(vi.fn());
  await act(async () => {
    const importing = ref.current!.addFiles([
      new File(["old payload"], "old.txt", { type: "text/plain" }),
    ]);
    ref.current!.clear();
    await importing;
  });
  expect(screen.queryByRole("button", { name: "Remove old.txt" })).toBeNull();

  await attach(ref, "new.txt");
  expect(stagedOrder()).toEqual(["Remove new.txt"]);
});

it.each(["success", "read failure"])(
  "ignores a delayed attachment %s after switching composer scope",
  async (outcome) => {
    const ref = createRef<ChatInputHandle>();
    const onSubmit = vi.fn();
    const onAbort = vi.fn();
    const composer = (scope: string): React.JSX.Element => (
      <ChatInput
        ref={ref}
        submissionScope={scope}
        isLoading={false}
        hasSession
        onSubmit={onSubmit}
        onQuickAsk={onSubmit}
        onAbort={onAbort}
      />
    );
    const { rerender } = render(composer("chat-a"));
    let failRead: (() => void) | undefined;
    const read = vi.spyOn(FileReader.prototype, "readAsText");
    if (outcome === "read failure") {
      read.mockImplementationOnce(function (this: FileReader) {
        failRead = () => this.dispatchEvent(new ProgressEvent("error"));
      });
    }

    try {
      const importing = ref.current!.addFiles([
        new File(["old payload"], "old.txt", { type: "text/plain" }),
      ]);
      expect(read).toHaveBeenCalledOnce();
      rerender(composer("chat-b"));
      await act(async () => {
        failRead?.();
        await expect(importing).resolves.toEqual([]);
      });
    } finally {
      read.mockRestore();
    }

    expect(screen.queryByRole("button", { name: "Remove old.txt" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    await attach(ref, "new.txt");
    expect(stagedOrder()).toEqual(["Remove new.txt"]);
  },
);
