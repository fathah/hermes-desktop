import { afterEach, expect, it, vi } from "vitest";
import {
  loadWatches,
  refreshSource,
  rowsForReview,
  saveWatches,
  type Watch,
} from "./reviewModel";
import type { ReviewTarget, ReviewRun } from "../../../../shared/review-target";
import { readReceipts, recordReceipt } from "./reviewReceipts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const owner = { connectionId: "local", profile: "research", board: "team" };
const other = { ...owner, connectionId: "vps" };

function exampleRun(name: string): ReviewRun {
  return {
    jobId: "1",
    jobName: name,
    runId: "1",
    executionId: "1",
    status: "completed",
    delivery: "failed",
    startedAt: 1,
    endedAt: 2,
  };
}

// @lat: [[work-review#Duplicate identifiers and authority changes]]
it("keeps identical machine-local IDs isolated over 100 interleaved refresh, failure, restart and endpoint changes", async () => {
  let epoch = 0;
  let drop = false;
  const api = {
    getReviewTarget: async (connectionId: string, profile: string) => ({
      connectionId,
      profile,
      revision: connectionId === "local" ? String(epoch) : "remote",
    }),
    listReviewRuns: async ({ connectionId }: ReviewTarget) => {
      if (drop && connectionId === "local") throw Error("offline");
      return { items: [exampleRun(connectionId)], partial: false };
    },
    listReviewTasks: async ({ connectionId }: ReviewTarget, board: string) => {
      expect(board).toBe("team");
      if (drop && connectionId === "local") throw Error("offline");
      return {
        items: [
          { id: "1", title: connectionId, status: "blocked", updatedAt: 1 },
        ],
        partial: false,
      };
    },
    startDashboard: vi.fn(),
    triggerCronJob: vi.fn(),
    respondApproval: vi.fn(),
  };
  vi.stubGlobal("hermesAPI", api);
  for (let trial = 0; trial < 100; trial++) {
    const [a, b] = await Promise.all([
      refreshSource(owner),
      refreshSource(other),
    ]);
    const rows = rowsForReview(trial % 2 ? [a, b] : [b, a], []);
    expect(new Set(rows.map((row) => row.key)).size).toBe(4);
    for (const row of rows) {
      expect(row.completed).toBe(false);
      expect(
        row.kind === "run"
          ? row.run.jobName
          : row.kind === "task"
            ? row.task.title
            : "",
      ).toBe(row.owner.connectionId);
    }
    drop = true;
    const offline = await refreshSource(owner, a);
    expect(offline.tasks?.items[0]?.title).toBe("local");
    expect(rowsForReview([offline], []).every((row) => row.stale)).toBe(true);
    const late = refreshSource(owner, a);
    await Promise.resolve();
    epoch++;
    await expect(late).rejects.toThrow("Changed review owner");
    expect((await refreshSource(owner, a)).tasks?.items).toEqual([]);
    const restart = await refreshSource(other);
    expect(restart.runs?.items[0].jobName).toBe("vps");
    drop = false;
    expect((await refreshSource(owner, offline)).runs?.stale).toBe(false);
  }
  expect(api.startDashboard).not.toHaveBeenCalled();
  expect(api.triggerCronJob).not.toHaveBeenCalled();
  expect(api.respondApproval).not.toHaveBeenCalled();
});

// @lat: [[work-review#Device preferences and receipts]]
it("persists only watch choices and bounded explicit receipts without messages or connection authority", () => {
  const record = {
    ...owner,
    revision: "secret",
    output: "report",
    command: "private",
  };
  saveWatches([record as Watch]);
  expect(loadWatches()).toEqual([owner]);
  const receipt = {
    ...record,
    sessionId: "s",
    requestId: "p",
    kind: "approval" as const,
  };
  recordReceipt(receipt);
  recordReceipt(receipt);
  recordReceipt({ ...receipt, connectionId: "vps" });
  expect(readReceipts()).toHaveLength(2);
  expect(JSON.stringify(localStorage)).not.toMatch(/secret|report|private/);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("quota");
  });
  try {
    expect(saveWatches([])).toBe(false);
    expect(() => recordReceipt(receipt)).not.toThrow();
  } finally {
    vi.restoreAllMocks();
  }
});
