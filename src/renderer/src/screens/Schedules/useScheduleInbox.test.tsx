import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ProfileEditorTarget } from "../../../../shared/profile-editor-target";
import { useScheduleInbox } from "./useScheduleInbox";

const { request, connect, close } = vi.hoisted(() => ({
  request: vi.fn(),
  connect: vi.fn(),
  close: vi.fn(),
}));
vi.mock("../Chat/dashboardGatewayClient", () => ({
  DashboardGatewayClient: class {
    connected = true;
    connect = connect;
    close = close;
    request = request;
  },
}));

const target: ProfileEditorTarget = {
  connectionId: "office",
  profile: "default",
  scopeToken: "target",
  mode: "ssh",
};
const isCurrent = (): boolean => true;
const item = {
  session_id: "run-session",
  job_id: "job-1",
  job_name: "Morning summary",
  delivered_at: 1_700_000_000,
  preview: "The report is complete.",
  unread: true,
  running: false,
};
const page = { items: [item], unread_count: 1 };

function deferred(): {
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
} {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  request.mockReset();
  connect.mockReset().mockResolvedValue(undefined);
  close.mockClear();
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      startDashboard: vi.fn().mockResolvedValue({
        running: true,
        connection: { baseUrl: "http://localhost", mode: "local" },
      }),
      freshDashboardWsUrl: vi.fn().mockResolvedValue("ws://localhost/ticket"),
    },
  });
});

// @lat: [[scheduled-jobs#Inbox delivery#Profile-owned results]]
it("scopes all requests to the selected SSH profile and ignores a delayed previous-profile list", async () => {
  const first = deferred();
  request.mockImplementation((_method, params: { profile: string }) =>
    params.profile === "Marina"
      ? first.promise
      : Promise.resolve({ items: [], unread_count: 0 }),
  );
  const { result, rerender } = renderHook(
    ({ profile }) => useScheduleInbox("office", profile, target, isCurrent),
    { initialProps: { profile: "Marina" } },
  );
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("inbox.list", {
      profile: "Marina",
      limit: 200,
    }),
  );
  expect(connect).toHaveBeenCalledWith("ws://localhost/ticket");
  expect(window.hermesAPI.freshDashboardWsUrl).toHaveBeenCalledWith(
    "Marina",
    "office",
    true,
  );
  expect(window.hermesAPI.startDashboard).not.toHaveBeenCalled();
  rerender({ profile: "Research" });
  await waitFor(() => expect(result.current.available).toBe(true));
  await act(async () => {
    first.resolve(page);
  });
  expect(result.current.items).toEqual([]);
  expect(close).toHaveBeenCalled();
});

// @lat: [[scheduled-jobs#Inbox delivery#Shared read watermark]]
it("keeps the server-confirmed read through an older in-flight list", async () => {
  const previous = deferred();
  request
    .mockResolvedValueOnce(page)
    .mockImplementationOnce(() => previous.promise)
    .mockResolvedValueOnce({ session_id: item.session_id, unread: false })
    .mockResolvedValue({
      items: [{ ...item, unread: false }],
      unread_count: 0,
    });
  const { result } = renderHook(() =>
    useScheduleInbox("office", "Marina", target, isCurrent),
  );
  await waitFor(() => expect(result.current.unread_count).toBe(1));
  act(() => result.current.actions?.refresh());
  await act(async () => {
    await result.current.actions?.read(item);
  });
  expect(request).toHaveBeenCalledWith("inbox.read", {
    profile: "Marina",
    session_id: item.session_id,
    read: true,
  });
  expect(result.current.unread_count).toBe(0);
  await act(async () => {
    previous.resolve(page);
  });
  expect(result.current.items[0].unread).toBe(false);
});

// @lat: [[scheduled-jobs#Inbox delivery#Unsupported gateway]]
it("does not expose the Inbox on a standalone gateway with no Inbox RPC", async () => {
  request.mockRejectedValue(
    Object.assign(new Error("Method not found"), { code: -32601 }),
  );
  const { result } = renderHook(() =>
    useScheduleInbox("office", "default", target, isCurrent),
  );
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(result.current.available).toBe(false);
  expect(result.current.error).toBe(false);
});
