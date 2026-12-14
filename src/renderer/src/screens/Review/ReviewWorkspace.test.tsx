import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ReviewWorkspace from "./ReviewWorkspace";
import { saveWatches, type RequestSummary } from "./reviewModel";
import { useReviewRequests } from "./useReviewRequests";
import { useReviewSources } from "./useReviewSources";
import { recordReceipt } from "./reviewReceipts";
import type { ChatMessage } from "../Chat/types";
import type { ReviewRun, ReviewTarget } from "../../../../shared/review-target";

const owner = { connectionId: "laptop", profile: "research" };
const vps = { connectionId: "vps", profile: "research" };
const run: ReviewRun = {
  jobId: "daily",
  jobName: "Daily report",
  runId: "job-session",
  executionId: "old",
  startedAt: 100,
  endedAt: 101,
  status: "completed",
  delivery: "failed",
};
const props = {
  ...owner,
  multiple: true,
  inboxAvailable: true,
  openChat: vi.fn(() => true),
  back: vi.fn(),
  chatOwners: [owner],
  requests: [] as RequestSummary[],
};
const createApi = vi.fn(() => ({
  getConnectionRegistry: vi.fn(async () => ({
    connections: [
      { ...owner, name: "Laptop", mode: "local" },
      { ...vps, name: "Server", mode: "ssh" },
    ],
  })),
  getReviewTarget: vi.fn(async (connectionId: string, profile: string) => ({
    connectionId,
    profile,
    revision: connectionId + "-1",
  })),
  listReviewRuns: vi.fn(async (_target: ReviewTarget) => ({
    items: [run],
    partial: false,
  })),
  getReviewOutput: vi.fn(async (_target: ReviewTarget) => ({
    output: "original report",
    partial: false,
    truncated: false,
    destinations: ["inbox"],
    run,
    latest: { id: "new", status: "completed" },
  })),
  listReviewBoards: vi.fn(async () => [{ name: "Engineering", slug: "eng" }]),
  listReviewTasks: vi.fn(async () => ({
    items: [{ id: "t", title: "Package", status: "blocked", updatedAt: 100 }],
    partial: false,
  })),
  getReviewTask: vi.fn(async () => ({
    task: {
      id: "t",
      title: "Package",
      status: "blocked",
      body: "Check build",
    },
    comments: [],
    events: [],
    runs: [
      { id: 3, outcome: "blocked", error: "Build interrupted", ended_at: 1 },
    ],
  })),
  startDashboard: vi.fn(async () => ({ running: true })),
  triggerCronJob: vi.fn(),
  read: vi.fn(),
  stopSshTunnel: vi.fn(async () => true),
}));
function fixture(): ReturnType<typeof createApi> {
  const api = createApi();
  vi.stubGlobal("hermesAPI", api);
  return api;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

// @lat: [[work-review#Exact report and separate delivery]]
it("opens the exact failed delivery next to the list without acknowledging or rerunning any session", async () => {
  const api = fixture();
  api.listReviewRuns.mockResolvedValue({
    partial: false,
    items: [
      { ...run, runId: "recent", executionId: "new", delivery: "delivered" },
      run,
    ],
  });
  render(<ReviewWorkspace {...props} />);
  const report = await screen.findByRole("button", { name: /Daily report/ });
  expect(api.getReviewOutput).not.toHaveBeenCalled();
  fireEvent.click(report);
  const evidence = screen.getByRole("article");
  expect(await within(evidence).findByText("original report")).toBeVisible();
  expect(within(evidence).getByText("Run completed")).toBeVisible();
  expect(within(evidence).getByText("Delivery failed")).toBeVisible();
  expect(within(evidence).getByText(/new · Run completed/)).toBeVisible();
  expect(api.getReviewOutput).toHaveBeenCalledWith(
    { ...owner, revision: "laptop-1" },
    "daily",
    "job-session",
    "old",
  );
  fireEvent.keyDown(evidence, { key: "Escape" });
  expect(screen.queryByText("original report")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Completed 1/ }));
  expect(screen.getByText(/Schedules · Run completed/)).toBeVisible();
  expect(api.triggerCronJob).not.toHaveBeenCalled();
  expect(api.read).not.toHaveBeenCalled();
  expect(api.startDashboard).not.toHaveBeenCalled();
});

// @lat: [[work-review#Evidence cancellation]]
it("ignores a late evidence read when another machine with identical IDs has been selected", async () => {
  const api = fixture();
  saveWatches([vps]);
  let finish!: () => void;
  api.getReviewOutput.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            output: "obsolete",
            partial: false,
            truncated: false,
            destinations: [],
            run,
            latest: { id: "new", status: "completed" },
          });
      }),
  );
  render(<ReviewWorkspace {...props} />);
  fireEvent.click(
    await screen.findByRole("button", {
      name: /Server · research.*Daily report/,
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: /Laptop · research.*Daily report/ }),
  );
  await screen.findByText("original report");
  await act(async () => finish());
  expect(screen.queryByText("obsolete")).toBeNull();
  expect(
    api.getReviewOutput.mock.calls.map(([target]) => target.connectionId),
  ).toEqual(["vps", "laptop"]);
});

// @lat: [[work-review#Independent polling]]
it("backs off just the failed owner, resumes after recovery and stops all timers on exit", async () => {
  vi.useFakeTimers();
  try {
    const api = fixture();
    let offline = true;
    api.listReviewRuns.mockImplementation(async (target) => {
      if (offline && target.connectionId === "vps") throw Error("offline");
      return { items: [run], partial: false };
    });
    const counts = (): number[] =>
      [owner, vps].map(
        (item) =>
          api.listReviewRuns.mock.calls.filter(
            ([target]) => target.connectionId === item.connectionId,
          ).length,
      );
    const advance = async (minutes: number): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(minutes * 60000);
      });
    };
    const view = renderHook((watches) => useReviewSources(watches), {
      initialProps: [owner, vps],
    });
    await advance(1);
    expect(counts()).toEqual([2, 1]);
    await advance(5);
    expect(counts()).toEqual([7, 3]);
    await advance(7);
    expect(counts()).toEqual([14, 3]);
    offline = false;
    await advance(2);
    expect(counts()).toEqual([16, 5]);
    view.rerender([owner]);
    await advance(1);
    expect(counts()).toEqual([17, 5]);
    view.unmount();
    await advance(10);
    expect(counts()).toEqual([17, 5]);
    expect(api.startDashboard).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// @lat: [[work-review#Offline board recovery]]
it("keeps stale tasks inert, connects just one host and fetches fresh task evidence only after selection", async () => {
  const api = fixture();
  saveWatches([{ ...vps, board: "eng" }]);
  render(<ReviewWorkspace {...props} />);
  await screen.findByText("Package");
  api.listReviewTasks.mockRejectedValueOnce(Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("Last known");
  const calls = api.listReviewRuns.mock.calls.length;
  fireEvent.click(screen.getByText("Package"));
  expect(api.getReviewTask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Connect dashboard" }));
  await waitFor(() => expect(screen.queryByText("Last known")).toBeNull());
  expect(api.startDashboard).toHaveBeenCalledWith("research", "vps", "vps-1");
  expect(
    api.listReviewRuns.mock.calls.slice(calls).map(([t]) => t.connectionId),
  ).toEqual(["vps"]);
  expect(await screen.findByText("Build interrupted")).toBeVisible();
  expect(api.getReviewTask).toHaveBeenCalledWith(
    { ...vps, revision: "vps-1" },
    "eng",
    "t",
  );
});

// @lat: [[work-review#Chat evidence lifetime]]
it("retires a request answered by another viewer and rechecks the owner before opening chat", async () => {
  fixture();
  const inspect = vi.fn(
    async (): ReturnType<RequestSummary["inspect"]> => ({
      text: "Remove old records?",
      folder: "/tmp/sample",
    }),
  );
  const request: RequestSummary = {
    ...owner,
    sessionId: "s",
    kind: "approval",
    runId: "r",
    messageId: "m",
    requestId: "a",
    observedAt: 1,
    inspect,
  };
  const view = render(<ReviewWorkspace {...props} requests={[request]} />);
  expect(inspect).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByText("Waiting for approval"));
  expect(await screen.findByText("Remove old records?")).toBeVisible();
  inspect.mockResolvedValueOnce(null);
  fireEvent.click(screen.getByText("Review in chat"));
  await screen.findByText(/could not be verified/);
  expect(props.openChat).not.toHaveBeenCalled();
  view.rerender(<ReviewWorkspace {...props} />);
  expect(screen.queryByText("Waiting for approval")).toBeNull();
  expect(screen.queryByText("Remove old records?")).toBeNull();
});

// @lat: [[work-review#Bound request identities]]
it("reads only current unresolved chat cards and discards a pending inspection after authority revocation", async () => {
  const pending: ChatMessage = {
    kind: "clarify",
    role: "agent",
    question: "Keep?",
    requestId: "q",
    id: "m",
    choices: [],
  };
  const messagesRef = { current: [pending] as ChatMessage[] };
  const report = vi.fn();
  const getAuthority = vi.fn(async () => "initial");
  const view = renderHook(() =>
    useReviewRequests({
      ...owner,
      sessionId: "s",
      folder: null,
      runId: "run",
      authority: "initial",
      getAuthority,
      messages: messagesRef.current,
      messagesRef,
      report,
    }),
  );
  const request: RequestSummary = report.mock.calls[0][1][0];
  expect(JSON.stringify(request)).not.toContain("Keep?");
  expect(await request.inspect()).toMatchObject({ text: "Keep?" });
  getAuthority.mockResolvedValueOnce("rotated");
  expect(await request.inspect()).toBeNull();
  const deferred = request.inspect();
  messagesRef.current = [{ ...pending, resolved: true }];
  view.rerender();
  expect(await deferred).toBeNull();
  expect(report).toHaveBeenLastCalledWith("run", []);
});

// @lat: [[work-review#Opt in and fallback]]
it("ignores multi-host preferences outside the pilot and adds a board only by explicit choice", async () => {
  const api = fixture();
  saveWatches([vps]);
  render(
    <ReviewWorkspace {...props} inboxAvailable={false} multiple={false} />,
  );
  await screen.findByText("Daily report");
  expect(api.listReviewRuns).toHaveBeenCalledTimes(1);
  expect(api.listReviewTasks).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Sources"));
  fireEvent.click(screen.getByText("Choose board"));
  await screen.findByText("Engineering");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "eng" } });
  expect(await screen.findByText("Package")).toBeVisible();
  expect(api.listReviewTasks).toHaveBeenCalledWith(
    { ...owner, revision: "laptop-1" },
    "eng",
  );
  fireEvent.click(screen.getByRole("button", { name: "Schedules" }));
  expect(props.back).toHaveBeenCalledOnce();
});

// @lat: [[work-review#Completed decisions]]
it("labels acknowledged decisions as history without offering another answer", async () => {
  fixture();
  for (const kind of ["approval", "clarify"] as const) {
    recordReceipt({ ...owner, sessionId: "s", requestId: "p", kind });
  }
  render(<ReviewWorkspace {...props} />);
  await screen.findByText("Daily report");
  fireEvent.click(screen.getByRole("button", { name: /Completed 2/ }));
  expect(screen.getByText("Answer to a question")).toBeVisible();
  expect(screen.queryByText("Waiting for approval")).toBeNull();
  fireEvent.click(screen.getByText("Approval decision"));
  expect(screen.getByText(/The Agent acknowledged/)).toBeVisible();
  expect(screen.queryByText("Review in chat")).toBeNull();
});

// @lat: [[work-review#Confirmed disconnect]]
it("requires confirmation to disconnect only the selected SSH owner and preserves other sources", async () => {
  const api = fixture();
  saveWatches([vps]);
  render(<ReviewWorkspace {...props} />);
  await screen.findByRole("button", {
    name: /Server · research.*Daily report/,
  });
  fireEvent.click(screen.getByText("Sources"));
  fireEvent.click(screen.getByText("Disconnect"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(api.stopSshTunnel).not.toHaveBeenCalled();
  const before = api.listReviewRuns.mock.calls.length;
  fireEvent.click(screen.getByText("Disconnect"));
  fireEvent.click(screen.getByText("Disconnect SSH"));
  await waitFor(() =>
    expect(api.listReviewRuns).toHaveBeenCalledTimes(before + 1),
  );
  expect(api.stopSshTunnel).toHaveBeenCalledWith("vps", "vps-1", "research");
  expect(api.listReviewRuns.mock.calls.at(-1)?.[0]?.connectionId).toBe("vps");
});
