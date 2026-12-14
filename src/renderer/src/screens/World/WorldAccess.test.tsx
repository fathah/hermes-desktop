import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import WorldAccess from "./WorldAccess";
import WorldAgents from "./WorldAgents";
import { useWorldAgentSelection } from "./useWorldAgentSelection";

vi.mock("./World", () => ({ default: () => <div>Community map</div> }));
vi.mock("../../components/HermesAccountModal", () => ({
  default: ({ onSignedIn }: { onSignedIn: () => void }) => (
    <button onClick={onSignedIn}>Finish sign-in</button>
  ),
}));
vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("./worldPetFrame", () => ({
  loadWorldPetFrame: async () => ({
    toDataURL: () => "data:image/png;base64,test",
  }),
}));

afterEach(() => {
  // Unmount while effects can still access the mocked preload API.
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function AgentPanel({
  getMapCenter,
  refreshPins,
}: Pick<React.ComponentProps<typeof WorldAgents>, "getMapCenter"> & {
  refreshPins: () => void;
}): React.JSX.Element {
  const { agents, agent, rosterState, reloadAgents, selectAgent, updateAgent } =
    useWorldAgentSelection(true, refreshPins);
  return (
    <>
      {agents?.map(({ id, name }) => (
        <button key={id} onClick={() => selectAgent(id)}>
          {name}
        </button>
      ))}
      <WorldAgents
        key={agent?.id ?? ""}
        agent={agent}
        rosterState={rosterState}
        reloadAgents={reloadAgents}
        updateAgent={updateAgent}
        getMapCenter={getMapCenter}
        close={() => {}}
      />
    </>
  );
}

function setWorldAPI(api: object): void {
  vi.stubGlobal("hermesAPI", {
    onWorldSessionRequired: () => () => {},
    ...api,
  });
}

function click(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

// @lat: [[world-preview#Verification#Access gates the community map]]
it("prompts signed-out users and opens the map immediately after sign-in", async () => {
  const worldAccess = vi
    .fn()
    .mockResolvedValueOnce({ state: "signed-out" })
    .mockResolvedValueOnce({ state: "signed-in" });
  setWorldAPI({ worldAccess });
  render(<WorldAccess visible />);

  await screen.findByRole("button", { name: "navigation.worldAccess.signIn" });
  expect(screen.queryByText("Community map")).toBeNull();
  click("navigation.worldAccess.signIn");
  click("Finish sign-in");
  await screen.findByText("Community map");
  expect(worldAccess).toHaveBeenCalledTimes(2);
});

// @lat: [[world-preview#Verification#Expired sessions return to World sign-in]]
it("rechecks an expired session and lets the user sign in while World stays open", async () => {
  const worldAccess = vi
    .fn()
    .mockResolvedValueOnce({ state: "signed-in" })
    .mockResolvedValueOnce({ state: "signed-out" })
    .mockResolvedValueOnce({ state: "signed-in" });
  const unsubscribe = vi.fn();
  const onWorldSessionRequired = vi.fn((_notify: () => void) => unsubscribe);
  setWorldAPI({ worldAccess, onWorldSessionRequired });
  render(<WorldAccess visible />);
  await screen.findByText("Community map");

  // The map can commit before React runs the subscription effect.
  await waitFor(() => expect(onWorldSessionRequired).toHaveBeenCalledOnce());
  const [[notify]] = onWorldSessionRequired.mock.calls;
  act(() => {
    notify();
    notify();
  });
  await screen.findByRole("button", { name: "navigation.worldAccess.signIn" });
  expect(worldAccess).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Community map")).toBeNull();
  await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());

  click("navigation.worldAccess.signIn");
  click("Finish sign-in");
  await screen.findByText("Community map");
  await waitFor(() => expect(onWorldSessionRequired).toHaveBeenCalledTimes(2));
  expect(worldAccess).toHaveBeenCalledTimes(3);
});

// @lat: [[world-preview#Verification#Agent locations need confirmation]]
it("keeps drafts separate from sharing and removes only the selected agent", async () => {
  const worldShare = vi.fn().mockResolvedValue(undefined);
  const refreshPins = vi.fn();
  const getMapCenter = vi
    .fn<() => [number, number]>()
    .mockReturnValue([77, 13]);
  setWorldAPI({
    worldShare,
    worldOwnAgents: vi.fn().mockResolvedValue([
      { id: "alpha", name: "Alpha", workspace: "Default", shared: false },
      { id: "beta", name: "Beta", workspace: "Research", shared: false },
    ]),
  });
  render(<AgentPanel getMapCenter={getMapCenter} refreshPins={refreshPins} />);

  const beta = await screen.findByRole("button", { name: "Beta" });
  click("navigation.worldAgents.mapCenter");
  expect(worldShare).not.toHaveBeenCalled();
  expect(getMapCenter).not.toHaveBeenCalled();

  fireEvent.click(beta);
  expect(
    screen.getByRole("button", { name: "navigation.worldAgents.share" }),
  ).toBeDisabled();
  click("navigation.worldAgents.mapCenter");
  getMapCenter.mockReturnValue([103.852, 1.285]);
  click("navigation.worldAgents.share");
  await screen.findByText("navigation.worldAgents.shared");
  expect(worldShare).toHaveBeenLastCalledWith("beta", [103.85, 1.29]);

  click("navigation.worldAgents.remove");
  await screen.findByText("navigation.worldAgents.removed");
  expect(worldShare).toHaveBeenLastCalledWith("beta", null);
  expect(refreshPins).toHaveBeenCalledTimes(2);
});

// @lat: [[world-preview#Verification#My agents saves the selected pet]]
it("shows the selected agent’s pet and refreshes pins only after a successful update", async () => {
  const refreshPins = vi.fn();
  const worldSetPet = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(undefined);
  const worldShare = vi.fn();
  const libraryPet = {
    id: "petdex:stargazer",
    name: "Stargazer",
    creator: "Test Artist",
    spritesheetUrl: "https://assets.petdex.dev/pets/stargazer/sprite.webp",
  };
  const worldPetLibrary = vi
    .fn()
    .mockResolvedValue({ pets: [libraryPet], hasMore: false });
  setWorldAPI({
    worldSetPet,
    worldShare,
    worldPetLibrary,
    worldOwnAgents: vi.fn().mockResolvedValue([
      {
        id: "alpha",
        name: "Alpha",
        workspace: "Default",
        shared: true,
        petId: "fox",
      },
      { id: "beta", name: "Beta", workspace: "Research", shared: false },
    ]),
  });
  render(
    <AgentPanel getMapCenter={() => [77, 13]} refreshPins={refreshPins} />,
  );

  await screen.findByText("agents.world.pets.fox");
  click("Beta");
  expect(screen.getByText("agents.world.pets.hermes")).toBeVisible();

  fireEvent.click(
    screen.getByRole("button", { name: "agents.world.browsePets" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "agents.world.pets.owl" }),
  );
  await waitFor(() =>
    expect(
      screen.getByText("navigation.worldAgents.petError"),
    ).toBeInTheDocument(),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText("agents.world.pets.hermes")).toBeVisible();
  expect(refreshPins).not.toHaveBeenCalled();

  fireEvent.click(
    screen.getByRole("button", { name: "agents.world.browsePets" }),
  );
  const library = await screen.findByRole("dialog", {
    name: "agents.world.library",
  });
  const search = within(library).getByRole("searchbox");
  fireEvent.change(search, { target: { value: "star" } });
  const card = await within(library).findByRole("button", {
    name: "Stargazer Test Artist",
  });
  await waitFor(() =>
    expect(card.querySelector("img")).toHaveAttribute(
      "src",
      "data:image/png;base64,test",
    ),
  );
  expect(worldSetPet).toHaveBeenCalledTimes(1);
  fireEvent.click(card);
  expect(card).toHaveAttribute("aria-pressed", "true");
  expect(
    within(library).getByRole("link", { name: "agents.world.viewOnPetdex" }),
  ).toHaveAttribute("href", "https://petdex.dev/pets/stargazer");
  fireEvent.click(
    within(library).getByRole("button", { name: "agents.world.usePet" }),
  );
  await waitFor(() =>
    expect(document.querySelector(".world-pet-current")).toHaveTextContent(
      "Stargazer",
    ),
  );
  expect(worldPetLibrary).toHaveBeenCalledWith({ query: "star", page: 1 });
  expect(worldSetPet).toHaveBeenNthCalledWith(1, "beta", "owl");
  expect(worldSetPet).toHaveBeenNthCalledWith(2, "beta", "petdex:stargazer");
  expect(refreshPins).toHaveBeenCalledOnce();
  expect(worldShare).not.toHaveBeenCalled();
});
