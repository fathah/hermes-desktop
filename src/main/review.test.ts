import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConnectionConfig } from "./config";

const state = vi.hoisted(() => ({
  connections: new Map<string, ConnectionConfig>(),
  remote: vi.fn(),
  reader: vi.fn(),
  probe: vi.fn(),
  key: "original",
}));
vi.mock("./config", () => ({
  getConnectionConfig: (id: string) => {
    const value = state.connections.get(id);
    if (!value) throw new Error("Missing explicit connection");
    return value;
  },
}));
vi.mock("./installer", () => ({}));
vi.mock("./utils", () => ({}));
vi.mock("./hermes", () => ({}));
vi.mock("./ssh-remote", () => ({}));
vi.mock("./ssh-identity", () => ({ sshMachineKey: () => state.key }));
vi.mock("./dashboard", () => ({ existingDashboardReader: state.reader }));
vi.mock("./remote-api", () => ({ remoteDashboardRequestJson: state.remote }));
vi.mock("./remote-oauth", () => ({ probeRemoteAuthMode: state.probe }));

import {
  beginProviderAuthChange,
  finishProviderAuthChange,
} from "./provider-request-target";
import { getReviewTarget } from "./review-target";
import {
  getReviewOutput,
  getReviewTask,
  listReviewBoards,
  listReviewRuns,
  listReviewTasks,
} from "./review";

function owner(
  id: string,
  mode: ConnectionConfig["mode"] = "remote",
): ConnectionConfig {
  return {
    mode,
    apiKey: "private-" + id,
    remoteAuthMode: "token",
    remoteUrl: "https://" + id + ".test",
    ssh: { host: id, keyPath: "/fixture" },
  } as ConnectionConfig;
}

const job = {
  id: "report",
  name: "Daily",
  prompt: "private prompt",
  deliver: ["private channel"],
  last_delivery_error: "private failure",
  latest_execution: {
    id: "e1",
    status: "completed",
    delivery_outcome: "failed",
  },
};
const run = {
  id: "session1",
  source: "cron",
  cron_job_id: job.id,
  cron_execution_id: "e1",
  started_at: 100,
  ended_at: 200,
  preview: "private preview",
  execution_outcome: { status: "completed", delivery_outcome: "queued" },
};

function fixture(conn: ConnectionConfig, path: string): unknown {
  const url = new URL(path, conn.remoteUrl);
  const profile = url.searchParams.get("profile");
  const who = url.hostname + "/" + profile;
  const board = url.searchParams.get("board");
  const task = {
    id: "task1",
    title: who + "/" + board,
    status: "blocked",
    body: "private body",
    updated_at: 200,
  };
  switch (url.pathname) {
    case "/api/cron/jobs":
      return [{ ...job, profile, name: who }];
    case "/api/cron/jobs/report/runs":
      return { runs: [{ ...run, profile }] };
    case "/api/sessions/session1/messages":
      return {
        messages: [
          { role: "user", display_kind: "hidden", content: "private prompt" },
          { role: "assistant", content: who },
        ],
      };
    case "/api/plugins/kanban/boards":
      return {
        boards: [{ slug: "ops", name: "Operations", db_path: "private" }],
      };
    case "/api/plugins/kanban/board":
      return {
        columns: [
          {
            tasks: [
              task,
              { ...task, id: "task2", status: "review" },
              { ...task, id: "task3", status: "done" },
            ],
          },
        ],
      };
    case "/api/plugins/kanban/tasks/task1":
      return {
        task: { ...task, latest_summary: who },
        links: { parents: ["parent"] },
      };
    default:
      throw new Error("Unexpected path " + path);
  }
}

beforeEach(() => {
  state.connections.clear();
  for (const id of ["a", "b"]) state.connections.set(id, owner(id));
  state.remote.mockReset().mockImplementation(fixture);
  state.reader.mockReset();
  state.probe.mockReset();
  state.key = "original";
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("No network")));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

// @lat: [[scheduled-jobs#Test specifications#Duplicate review identities]]
it("routes 100 competing reads with the same job, run and execution IDs by explicit host and profile", async () => {
  for (let n = 0; n < 100; n++) {
    const ids = n % 2 ? ["b", "a"] : ["a", "b"];
    const profile = n % 3 ? "research" : "default";
    const responses = await Promise.all(
      ids.map(async (id) => {
        const target = getReviewTarget(id, profile);
        const page = await listReviewRuns(target);
        expect(JSON.stringify({ target, page })).not.toContain("private");
        const [row] = page.items;
        expect(page.partial).toBe(false);
        expect(row).toMatchObject({
          status: "completed",
          delivery: "failed",
          jobName: id + ".test/" + profile,
        });
        const output = await getReviewOutput(
          target,
          row.jobId,
          row.runId,
          row.executionId,
        );
        expect(output.deliveryError).toBe("private failure");
        return output.output;
      }),
    );
    expect(responses).toEqual(
      ids.map((id) => "[assistant]\n" + id + ".test/" + profile),
    );
  }
  expect(
    state.remote.mock.calls.every(
      ([conn, path, options]) =>
        conn.apiKey === "private-" + new URL(conn.remoteUrl).hostname[0] &&
        path.includes("profile=") &&
        !options,
    ),
  ).toBe(true);
});

// @lat: [[scheduled-jobs#Test specifications#Newer review attempts]]
it("opens only the identified attempt after a newer run and keeps errors on their owner", async () => {
  const target = getReviewTarget("a", "research");
  const page = await listReviewRuns(target);
  const row = page.items[0];
  expect(state.remote).toHaveBeenCalledTimes(2);
  const latest = { id: "e2", status: "failed", delivery_outcome: "failed" };
  state.remote
    .mockResolvedValueOnce([
      { ...job, latest_execution: latest, last_error: "new error" },
    ])
    .mockResolvedValueOnce({
      runs: [
        {
          ...run,
          id: "session2",
          cron_execution_id: "e2",
          execution_outcome: latest,
        },
        { ...run, execution_outcome: job.latest_execution },
      ],
    });
  const evidence = await getReviewOutput(
    target,
    row.jobId,
    row.runId,
    row.executionId,
  );
  expect(evidence).toMatchObject({
    latest,
    run: { ...row, jobName: "Daily" },
    output: "[assistant]\na.test/research",
    destinations: job.deliver,
  });
  expect(evidence).not.toHaveProperty("deliveryError");
  expect(evidence).not.toHaveProperty("executionError");
  expect(state.remote.mock.calls.at(-1)?.[1]).toBe(
    "/api/sessions/session1/messages?order=oldest&limit=500&profile=research",
  );
});

// @lat: [[scheduled-jobs#Test specifications#Rejected review evidence]]
it("rejects missing, duplicate, wrong-profile and recycled executions before reading any output", async () => {
  const target = getReviewTarget("a", "research");
  for (const runs of [
    [],
    [run, run],
    [{ ...run, profile: "other" }],
    [{ ...run, cron_job_id: "another" }],
    [{ ...run, cron_execution_id: "new" }],
    [{ ...run, source: "chat" }],
  ]) {
    state.remote.mockResolvedValueOnce([job]).mockResolvedValueOnce({ runs });
    await expect(
      getReviewOutput(target, job.id, run.id, "e1"),
    ).rejects.toThrow();
  }
  state.remote.mockResolvedValueOnce([]);
  await expect(getReviewOutput(target, job.id, run.id, "e1")).rejects.toThrow();
  expect(
    state.remote.mock.calls.some(([, path]) => path.includes("/messages")),
  ).toBe(false);
});

// @lat: [[scheduled-jobs#Test specifications#Redirected report evidence]]
it("rejects a session page resolved by the Agent to a different run", async () => {
  const target = getReviewTarget("a", "default");
  state.remote
    .mockResolvedValueOnce([job])
    .mockResolvedValueOnce({ runs: [run] })
    .mockResolvedValueOnce({
      session_id: "session2",
      messages: [{ content: "wrong" }],
    });
  await expect(getReviewOutput(target, job.id, run.id, "e1")).rejects.toThrow();
});

// @lat: [[scheduled-jobs#Test specifications#Review target revocation]]
it("revokes private configuration edits, auth changes, stale targets and unknown owners", async () => {
  expect(() => getReviewTarget("", "default")).toThrow();
  expect(() => getReviewTarget("a", "all")).toThrow();
  expect(() => getReviewTarget("missing", "default")).toThrow();
  const original = owner("a");
  state.connections.set("a", { ...original, remoteAuthMode: "auto" });
  const target = getReviewTarget("a", "research");
  await expect(
    listReviewRuns({ ...target, profile: "other" }),
  ).rejects.toThrow();
  await expect(
    listReviewRuns({ ...target, connectionId: "b" }),
  ).rejects.toThrow();
  state.probe.mockResolvedValue({ authMode: "token" });
  const pending = listReviewRuns(target);
  state.connections.set("a", { ...original, apiKey: "rotated" });
  await expect(pending).rejects.toThrow("changed");
  expect(state.remote).not.toHaveBeenCalled();
  const current = getReviewTarget("a", "research");
  const delayed = listReviewRuns(current);
  beginProviderAuthChange(original.remoteUrl);
  finishProviderAuthChange(original.remoteUrl);
  await expect(delayed).rejects.toThrow("changed");
  const again = getReviewTarget("a", "research");
  const old = listReviewRuns(again);
  state.connections.set("a", owner("renamed"));
  await expect(old).rejects.toThrow("changed");
});

// @lat: [[scheduled-jobs#Test specifications#Review coverage]]
it("marks unavailable jobs and unidentified legacy rows partial and caps history work", async () => {
  const target = getReviewTarget("b", "default");
  state.remote
    .mockResolvedValueOnce([job, { id: "broken" }, { id: "legacy" }])
    .mockResolvedValueOnce({ runs: [run] })
    .mockRejectedValueOnce(new Error("paused"))
    .mockResolvedValueOnce({ runs: [{ ...run, cron_execution_id: null }] });
  const mixed = await listReviewRuns(target);
  expect(mixed.partial).toBe(true);
  expect(mixed.items).toHaveLength(1);
  state.remote
    .mockReset()
    .mockResolvedValueOnce(
      Array.from({ length: 50 }, (_, n) => ({ id: "j" + n })),
    )
    .mockResolvedValue({ runs: [] });
  expect(await listReviewRuns(target)).toEqual({ items: [], partial: true });
  expect(state.remote).toHaveBeenCalledTimes(21);
  state.remote
    .mockResolvedValueOnce([job])
    .mockRejectedValueOnce(new Error("private server detail"));
  await expect(listReviewRuns(target)).rejects.toThrow(
    "Review source unavailable",
  );
});

// @lat: [[scheduled-jobs#Test specifications#Passive review endpoints]]
it.each(["local", "ssh"] as const)(
  "only uses the already admitted %s dashboard and its profile",
  async (mode) => {
    state.connections.set("c", owner("c", mode));
    const target = getReviewTarget("c", "ops");
    await expect(listReviewRuns(target)).rejects.toThrow("dashboard");
    state.reader.mockImplementation(
      (conn: ConnectionConfig) => (path: string) => fixture(conn, path),
    );
    expect((await listReviewRuns(target)).items[0].jobName).toBe("c.test/ops");
    expect((await listReviewTasks(target, "ops")).items[0].title).toBe(
      "c.test/ops/ops",
    );
    expect(state.reader).toHaveBeenLastCalledWith(
      state.connections.get("c"),
      "ops",
      "c",
    );
    if (mode === "ssh") {
      state.key = "rotated";
      await expect(listReviewRuns(target)).rejects.toThrow("changed");
    }
    expect(state.remote).not.toHaveBeenCalled();
  },
);

// @lat: [[scheduled-jobs#Test specifications#Dashboard replacement during review]]
it("rejects a partially successful batch after a different tunnel took over", async () => {
  state.connections.set("c", owner("c", "ssh"));
  const target = getReviewTarget("c", "research");
  const assertCurrent = vi.fn(() => {
    throw new Error("Tunnel replaced");
  });
  const read = vi
    .fn()
    .mockResolvedValueOnce([job, { id: "another" }])
    .mockResolvedValueOnce({ runs: [run] })
    .mockRejectedValueOnce(new Error("Disconnected"));
  state.reader.mockReturnValue(Object.assign(read, { assertCurrent }));
  await expect(listReviewRuns(target)).rejects.toThrow(
    "Review source unavailable",
  );
  expect(assertCurrent).toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(3);
});

// @lat: [[kanban#Read-only review#Explicit board ownership]]
it("isolates repeated task IDs by board, connection and profile and opens body only on demand", async () => {
  const target = getReviewTarget("a", "work");
  expect(await listReviewBoards(target)).toEqual([
    { slug: "ops", name: "Operations" },
  ]);
  const page = await listReviewTasks(target, "ops");
  expect(page).toEqual({
    partial: false,
    items: [
      {
        id: "task1",
        title: "a.test/work/ops",
        status: "blocked",
        updatedAt: 200,
      },
      {
        id: "task2",
        title: "a.test/work/ops",
        status: "review",
        updatedAt: 200,
      },
    ],
  });
  const second = await listReviewTasks(getReviewTarget("b", "work"), "ops");
  expect(second.items[0].title).toBe("b.test/work/ops");
  expect((await listReviewTasks(target, "other")).items[0].title).toBe(
    "a.test/work/other",
  );
  expect(
    state.remote.mock.calls.some(([, path]) => path.includes("/tasks/")),
  ).toBe(false);
  expect(await getReviewTask(target, "ops", "task1")).toMatchObject({
    task: { title: "a.test/work/ops", body: "private body" },
    latest_summary: "a.test/work",
    parents: ["parent"],
  });
  expect(state.remote.mock.calls.at(-1)?.[1]).toBe(
    "/api/plugins/kanban/tasks/task1?board=ops&profile=work",
  );
});

// @lat: [[kanban#Read-only review#Revoked task detail]]
it("rejects ambiguous boards, invalid IDs, mismatched detail and late credential changes", async () => {
  const target = getReviewTarget("b", "research");
  await expect(listReviewTasks(target, "")).rejects.toThrow();
  await expect(getReviewTask(target, "ops", "../task")).rejects.toThrow();
  expect(state.remote).not.toHaveBeenCalled();
  state.remote.mockResolvedValueOnce({ board: "other", columns: [] });
  await expect(listReviewTasks(target, "ops")).rejects.toThrow();
  state.remote.mockResolvedValueOnce({
    task: { id: "other", status: "blocked" },
  });
  await expect(getReviewTask(target, "ops", "task1")).rejects.toThrow();
  state.remote.mockResolvedValueOnce({
    task: { id: "task1", status: "blocked", body: { invalid: true } },
  });
  await expect(getReviewTask(target, "ops", "task1")).rejects.toThrow();
  state.remote.mockResolvedValueOnce({
    task: { id: "task1", status: "blocked" },
    runs: [{ id: 1, task_id: "other" }],
  });
  await expect(getReviewTask(target, "ops", "task1")).rejects.toThrow();
  const detail = getReviewTask(target, "ops", "task1");
  state.connections.set("b", { ...owner("b"), apiKey: "rotated" });
  await expect(detail).rejects.toThrow("changed");
});
