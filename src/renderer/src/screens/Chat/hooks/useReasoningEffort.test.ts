import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useReasoningEffort } from "./useReasoningEffort";

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
afterEach(cleanup);

it("does not roll back a newer choice when an older save fails", async () => {
  const older = deferred();
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      getConfig: vi.fn().mockResolvedValue("auto"),
      setConfig: vi
        .fn()
        .mockImplementationOnce(() => older.promise)
        .mockResolvedValue(undefined),
    },
  });
  const { result } = renderHook(() => useReasoningEffort("work"));
  await act(async () => {});
  let failed!: Promise<unknown>;
  act(() => {
    failed = result.current.setReasoningEffort("low").catch((e: unknown) => e);
  });
  await act(async () => {
    await result.current.setReasoningEffort("high");
  });
  await act(async () => {
    older.reject(new Error("old save failed"));
    await failed;
  });
  expect(result.current.reasoningEffort).toBe("high");
});

it("does not roll back the new profile when an old-profile save fails", async () => {
  const older = deferred();
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      getConfig: vi.fn((_key: string, profile: string) =>
        Promise.resolve(profile === "old" ? "low" : "high"),
      ),
      setConfig: vi.fn(() => older.promise),
    },
  });
  const { result, rerender } = renderHook(
    ({ profile }) => useReasoningEffort(profile),
    { initialProps: { profile: "old" } },
  );
  await act(async () => {});
  let failed!: Promise<unknown>;
  act(() => {
    failed = result.current
      .setReasoningEffort("medium")
      .catch((e: unknown) => e);
  });
  rerender({ profile: "new" });
  await act(async () => {});
  await act(async () => {
    older.reject(new Error("old profile failed"));
    await failed;
  });
  expect(result.current.reasoningEffort).toBe("high");
});

it("rolls back the current failed save and exposes its error", async () => {
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      getConfig: vi.fn().mockResolvedValue("low"),
      setConfig: vi.fn().mockRejectedValue(new Error("save failed")),
    },
  });
  const { result } = renderHook(() => useReasoningEffort("work"));
  await act(async () => {});
  await act(async () => {
    await expect(result.current.setReasoningEffort("high")).rejects.toThrow(
      "save failed",
    );
  });
  expect(result.current.reasoningEffort).toBe("low");
});

// @lat: [[model-selection#Reasoning selection rollback ownership#Initial read after a failed optimistic save]]
it.each(["before", "after"])(
  "restores the saved effort when the initial read returns %s an early save fails",
  async (timing) => {
    const read = deferred<string>();
    const save = deferred();
    const getConfig = vi.fn(() => read.promise);
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: { getConfig, setConfig: vi.fn(() => save.promise) },
    });
    const { result } = renderHook(() => useReasoningEffort("work"));
    let failure!: Promise<unknown>;
    act(() => {
      failure = result.current
        .setReasoningEffort("high")
        .catch((error: unknown) => error);
    });

    if (timing === "before") {
      await act(async () => read.resolve("low"));
      expect(result.current.reasoningEffort).toBe("high");
    }
    const error = new Error("save failed");
    await act(async () => {
      save.reject(error);
      expect(await failure).toBe(error);
    });
    if (timing === "after") {
      await act(async () => read.resolve("low"));
    }

    expect(result.current.reasoningEffort).toBe("low");
    expect(getConfig).toHaveBeenCalledTimes(1);
  },
);

// @lat: [[model-selection#Reasoning selection rollback ownership#Overlapping optimistic saves]]
it.each([
  ["before", "earlier"],
  ["before", "later"],
  ["after", "earlier"],
  ["after", "later"],
] as const)(
  "restores the saved effort when the initial read settles %s both failures and the %s save fails first",
  async (readTiming, firstFailure) => {
    const read = deferred<string>();
    const earlier = deferred();
    const later = deferred();
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: {
        getConfig: vi.fn(() => read.promise),
        setConfig: vi
          .fn()
          .mockImplementationOnce(() => earlier.promise)
          .mockImplementationOnce(() => later.promise),
      },
    });
    const { result } = renderHook(() => useReasoningEffort("work"));
    let earlierFailure!: Promise<unknown>;
    let laterFailure!: Promise<unknown>;
    act(() => {
      earlierFailure = result.current
        .setReasoningEffort("medium")
        .catch((error: unknown) => error);
      laterFailure = result.current
        .setReasoningEffort("high")
        .catch((error: unknown) => error);
    });

    if (readTiming === "before") {
      await act(async () => read.resolve("low"));
      expect(result.current.reasoningEffort).toBe("high");
    }
    const failures = [
      { save: earlier, failure: earlierFailure },
      { save: later, failure: laterFailure },
    ];
    if (firstFailure === "later") failures.reverse();
    const fallback = readTiming === "before" ? "low" : "auto";
    for (const { save, failure } of failures) {
      const error = new Error("save failed");
      await act(async () => {
        save.reject(error);
        expect(await failure).toBe(error);
      });
      const latestStillPending = save === earlier && firstFailure === "earlier";
      expect(result.current.reasoningEffort).toBe(
        latestStillPending ? "high" : fallback,
      );
    }
    if (readTiming === "after") {
      await act(async () => read.resolve("low"));
    }
    expect(result.current.reasoningEffort).toBe("low");
  },
);

// @lat: [[model-selection#Reasoning selection rollback ownership#Acknowledged saves]]
it.each(["before", "after"])(
  "uses the earlier acknowledged save when it resolves %s the latest failure",
  async (timing) => {
    const read = deferred<string>();
    const earlier = deferred();
    const later = deferred();
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: {
        getConfig: vi.fn(() => read.promise),
        setConfig: vi
          .fn()
          .mockImplementationOnce(() => earlier.promise)
          .mockImplementationOnce(() => later.promise),
      },
    });
    const { result } = renderHook(() => useReasoningEffort("work"));
    let earlierSave!: Promise<void>;
    let laterFailure!: Promise<unknown>;
    act(() => {
      earlierSave = result.current.setReasoningEffort("medium");
      laterFailure = result.current
        .setReasoningEffort("high")
        .catch((error: unknown) => error);
    });

    const resolveEarlier = async (): Promise<void> => {
      await act(async () => {
        earlier.resolve();
        await earlierSave;
      });
    };
    if (timing === "before") {
      await resolveEarlier();
      expect(result.current.reasoningEffort).toBe("high");
    }
    const error = new Error("latest save failed");
    await act(async () => {
      later.reject(error);
      expect(await laterFailure).toBe(error);
    });
    if (timing === "after") {
      expect(result.current.reasoningEffort).toBe("auto");
      await resolveEarlier();
    }
    await act(async () => read.resolve("low"));
    expect(result.current.reasoningEffort).toBe("medium");
  },
);

// @lat: [[model-selection#Reasoning selection rollback ownership#Latest acknowledged choice]]
it("keeps the newest acknowledged effort after an older save and the initial read resolve", async () => {
  const read = deferred<string>();
  const earlier = deferred();
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      getConfig: vi.fn(() => read.promise),
      setConfig: vi
        .fn()
        .mockImplementationOnce(() => earlier.promise)
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(new Error("save failed")),
    },
  });
  const { result } = renderHook(() => useReasoningEffort("work"));
  let earlierSave!: Promise<void>;
  act(() => {
    earlierSave = result.current.setReasoningEffort("medium");
  });
  await act(async () => {
    await result.current.setReasoningEffort("high");
  });
  await act(async () => {
    earlier.resolve();
    read.resolve("low");
    await earlierSave;
  });
  expect(result.current.reasoningEffort).toBe("high");
  await act(async () => {
    await expect(result.current.setReasoningEffort("xhigh")).rejects.toThrow(
      "save failed",
    );
  });
  expect(result.current.reasoningEffort).toBe("high");
});

it("does not carry an explicit reasoning selection into another conversation", async () => {
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      getConfig: vi.fn().mockResolvedValue("low"),
      setConfig: vi.fn().mockResolvedValue(undefined),
    },
  });

  const { result, rerender } = renderHook(
    ({ owner }) => useReasoningEffort("work", owner),
    { initialProps: { owner: "chat-a" } },
  );

  await act(async () => {});

  await act(async () => {
    await result.current.setReasoningEffort("high");
  });

  expect(result.current.selectedReasoningEffort).toBe("high");

  rerender({ owner: "chat-b" });

  await act(async () => {});

  expect(result.current.selectedReasoningEffort).toBeUndefined();
});

it.each(["auto", "low", "none"] as const)(
  "does not persist conversation %s as a global reasoning preference",
  async (effort) => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: {
        getConfig: vi.fn().mockResolvedValue("high"),
        setConfig,
      },
    });

    const { result } = renderHook(() =>
      useReasoningEffort("work", "chat-a", "session"),
    );

    await act(async () => {});
    await act(async () => {
      await result.current.setReasoningEffort(effort);
    });

    expect(result.current.selectedReasoningEffort).toBe(effort);
    expect(result.current.reasoningEffort).toBe("high");
    expect(setConfig).not.toHaveBeenCalled();
  },
);

it("isolates explicit reasoning choices by model route", async () => {
  const setConfig = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      getConfig: vi.fn().mockResolvedValue("high"),
      setConfig,
    },
  });

  const qwen = JSON.stringify(["custom", "Qwen4", "http://127.0.0.1:8080/v1"]);
  const glimmer = JSON.stringify(["custom", "Glimmer1.5", "http://127.0.0.1:8080/v1"]);

  const { result, rerender } = renderHook(
    ({ route }) => useReasoningEffort("work", "chat-a", "session", route),
    { initialProps: { route: qwen } },
  );

  await act(async () => {});
  expect(result.current.selectedReasoningEffort).toBeUndefined();

  await act(async () => {
    await result.current.setReasoningEffort("high");
  });
  expect(result.current.selectedReasoningEffort).toBe("high");

  rerender({ route: glimmer });
  expect(result.current.selectedReasoningEffort).toBeUndefined();

  await act(async () => {
    await result.current.setReasoningEffort("medium");
  });

  rerender({ route: qwen });
  expect(result.current.selectedReasoningEffort).toBe("high");

  rerender({ route: glimmer });
  expect(result.current.selectedReasoningEffort).toBe("medium");
  expect(setConfig).not.toHaveBeenCalled();
});
