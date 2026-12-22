import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import WorldConnections from "./WorldConnections";
import navigation from "../../../../shared/i18n/locales/en/navigation";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    locale: "en",
    t: (key: string, options?: { count?: number; name?: string }) => {
      const translation = key
        .split(".")
        .slice(2)
        .reduce<unknown>(
          (value, segment) =>
            value && typeof value === "object"
              ? Reflect.get(value, segment)
              : undefined,
          navigation.worldConnections,
        );
      return typeof translation === "string"
        ? translation.replace("{{name}}", options?.name ?? "")
        : key;
    },
  }),
}));

const owned = [
  { id: "first-id", name: "First", workspace: "Default", shared: true },
  { id: "second-id", name: "Second", workspace: "Research", shared: false },
];
const peer = { id: "peer-id", name: "Atlas", color: "#f35d41" };

afterEach(() => vi.unstubAllGlobals());

const roster = {
  rosterState: "ready",
  reloadAgents: () => {},
  close: () => {},
} as const;

// @lat: [[world-preview#Verification#Connection requests use the selected agent]]
it("sends from the selected cloud agent and keeps pending requests out of the count", async () => {
  const updateWorldConnection = vi.fn().mockResolvedValue("updated");
  const worldConnections = vi.fn().mockResolvedValue({
    peers: [
      { ...peer, relationship: "none", connectionCount: 4, mutualCount: 2 },
    ],
    connectionCount: 0,
    hasMore: false,
  });
  vi.stubGlobal("hermesAPI", {
    worldConnections,
    updateWorldConnection,
  });
  const { rerender } = render(
    <WorldConnections {...roster} agent={owned[0]} nearby={[peer]} />,
  );

  await screen.findByText("4");
  expect(
    screen.getByText("Mutual with yours").nextElementSibling,
  ).toHaveTextContent("2");
  rerender(<WorldConnections {...roster} agent={owned[1]} nearby={[peer]} />);
  expect(screen.queryByRole("button", { name: "Connect First" })).toBeNull();
  const connect = await screen.findByRole("button", { name: "Connect Second" });
  worldConnections.mockResolvedValue({
    peers: [
      { ...peer, relationship: "outgoing", connectionCount: 4, mutualCount: 2 },
    ],
    connectionCount: 0,
    hasMore: false,
  });
  fireEvent.click(connect);

  await screen.findByText("Request sent");
  expect(screen.getByText("4")).toBeInTheDocument();
  expect(worldConnections).toHaveBeenLastCalledWith({
    agentId: "second-id",
    peerIds: ["peer-id"],
  });
  expect(updateWorldConnection).toHaveBeenCalledOnce();
  expect(updateWorldConnection).toHaveBeenCalledWith(
    "second-id",
    "peer-id",
    "request",
  );
});

// @lat: [[world-preview#Verification#Accepted connections update the network]]
it("shows a received request and refreshes the accepted network on approval", async () => {
  let accepted = false;
  const updateWorldConnection = vi.fn().mockImplementation(async () => {
    accepted = true;
    return "updated";
  });
  const worldConnections = vi
    .fn()
    .mockImplementation(async ({ relationship }) => {
      const group = accepted ? "connected" : "incoming";
      return {
        peers: relationship === group ? [{ ...peer, relationship: group }] : [],
        connectionCount: Number(accepted),
        counts: {
          connected: Number(accepted),
          incoming: Number(!accepted),
          outgoing: 0,
        },
        hasMore: false,
      };
    });
  vi.stubGlobal("hermesAPI", {
    worldConnections,
    updateWorldConnection,
  });
  render(<WorldConnections {...roster} agent={owned[0]} />);

  const connected = await screen.findByRole("tab", { name: "Connected 0" });
  expect(connected).toHaveAttribute("aria-selected", "true");
  await waitFor(() =>
    expect(screen.getByText("First has no connections yet")).toBeVisible(),
  );
  fireEvent.keyDown(connected, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Received 1" })).toHaveFocus();
  const accept = await screen.findByRole("button", { name: "Accept · Atlas" });
  fireEvent.click(accept);

  await screen.findByRole("tab", { name: "Received 0" });
  expect(screen.getByText("No requests waiting")).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "Connected 1" }));
  expect(
    await screen.findByRole("button", { name: "Remove · Atlas" }),
  ).toBeEnabled();
  expect(worldConnections).toHaveBeenLastCalledWith({
    agentId: "first-id",
    page: 1,
    relationship: "connected",
  });
  expect(updateWorldConnection).toHaveBeenCalledWith(
    "first-id",
    "peer-id",
    "accept",
  );
});

// @lat: [[world-preview#Verification#Legacy inbox pages preserve other counts]]
it("does not replace the Received count with zero when an older server pages Sent", async () => {
  const worldConnections = vi
    .fn()
    .mockImplementation(async ({ relationship }) => ({
      peers:
        relationship === "incoming"
          ? [{ ...peer, relationship: "incoming" }]
          : [],
      connectionCount: 3,
      hasMore: false,
    }));
  vi.stubGlobal("hermesAPI", { worldConnections });
  render(<WorldConnections {...roster} agent={owned[0]} />);

  await screen.findByText("First has no connections yet");
  fireEvent.click(screen.getByRole("tab", { name: /^Received/ }));
  await screen.findByRole("tab", { name: "Received 1" });

  fireEvent.click(screen.getByRole("tab", { name: /^Sent/ }));
  await screen.findByRole("tab", { name: "Sent 0" });
  expect(screen.getByRole("tab", { name: "Received 1" })).toBeInTheDocument();
});

it("clears an outdated Received total when refresh makes the legacy group paginated", async () => {
  let paginated = false;
  const worldConnections = vi
    .fn()
    .mockImplementation(async ({ relationship }) => ({
      peers:
        relationship === "incoming"
          ? [{ ...peer, relationship: "incoming" }]
          : [],
      connectionCount: 3,
      hasMore: relationship === "incoming" && paginated,
    }));
  vi.stubGlobal("hermesAPI", { worldConnections });
  render(<WorldConnections {...roster} agent={owned[0]} />);

  await screen.findByRole("tab", { name: "Connected 3" });
  fireEvent.click(screen.getByRole("tab", { name: /^Sent/ }));
  await screen.findByRole("tab", { name: "Sent 0" });
  fireEvent.click(screen.getByRole("tab", { name: /^Received/ }));
  await screen.findByRole("tab", { name: "Received 1" });

  paginated = true;
  fireEvent.click(screen.getByRole("button", { name: "Refresh connections" }));
  await screen.findByRole("tab", { name: "Received" });
  expect(screen.getByRole("tab", { name: "Sent 0" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Connected 3" })).toBeVisible();
});
