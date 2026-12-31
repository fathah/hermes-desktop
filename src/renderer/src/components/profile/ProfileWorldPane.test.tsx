import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProfileEditorTarget } from "../../../../shared/profile-editor-target";
import type {
  WorldProfileSettings,
  WorldSettingsUpdate,
} from "../../../../shared/world";
import ProfileWorldPane from "./ProfileWorldPane";

vi.mock("../useI18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("../HermesAccountModal", () => ({
  default: ({ onSignedIn }: { onSignedIn: () => void }) => (
    <button onClick={onSignedIn}>Finish sign-in</button>
  ),
}));
vi.mock("../../screens/World/worldLocation", () => ({
  readWorldLocation: async () => ({ center: [103.852, 1.286] }),
}));

afterEach(() => vi.unstubAllGlobals());

// @lat: [[world-preview#Verification#World settings are per cloud agent]]
it("requires sign-in and saves location independently of visibility for the selected profile", async () => {
  const target: ProfileEditorTarget = {
    mode: "local",
    connectionId: "local",
    profile: "scout",
    scopeToken: "scout-scope",
  };
  let signedIn = false;
  let settings: Extract<WorldProfileSettings, { state: "ready" }>["settings"] =
    {
      visible: false,
      location: null,
    };
  const worldProfileSettings = vi.fn(
    async (_target: ProfileEditorTarget, update?: WorldSettingsUpdate) => {
      if (!signedIn) return { state: "signed-out" };
      if (update?.action === "location")
        settings = { ...settings, location: [103.85, 1.29] };
      if (update?.action === "visibility")
        settings = { ...settings, visible: update.visible };
      return { state: "ready", settings };
    },
  );
  vi.stubGlobal("hermesAPI", { worldProfileSettings });
  render(<ProfileWorldPane target={target} onManageAccount={() => {}} />);

  fireEvent.click(
    await screen.findByRole("button", {
      name: "navigation.worldAccess.signIn",
    }),
  );
  expect(screen.queryByRole("switch")).toBeNull();
  signedIn = true;
  fireEvent.click(screen.getByRole("button", { name: "Finish sign-in" }));
  const toggle = await screen.findByRole("switch", {
    name: "agents.world.visibility",
  });
  expect(toggle).toBeDisabled();

  fireEvent.click(
    screen.getByRole("button", { name: "navigation.worldAgents.device" }),
  );
  await screen.findByText("1.29, 103.85");
  expect(worldProfileSettings).toHaveBeenLastCalledWith(target, {
    action: "location",
    location: [103.852, 1.286],
  });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
  expect(worldProfileSettings).toHaveBeenLastCalledWith(target, {
    action: "visibility",
    visible: true,
  });

  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
  expect(screen.getByText("1.29, 103.85")).toBeVisible();
  expect(worldProfileSettings).toHaveBeenLastCalledWith(target, {
    action: "visibility",
    visible: false,
  });
});

// @lat: [[world-preview#Verification#World pet selection]]
it("defaults to Hermes and saves a pet for the linked agent before setting a location", async () => {
  const target: ProfileEditorTarget = {
    mode: "local",
    connectionId: "local",
    profile: "scout",
    scopeToken: "scout-scope",
  };
  const worldProfileSettings = vi
    .fn()
    .mockResolvedValueOnce({
      state: "ready",
      settings: { visible: false, location: null },
    })
    .mockResolvedValueOnce({
      state: "ready",
      settings: { visible: false, location: null, petId: "owl" },
    });
  vi.stubGlobal("hermesAPI", { worldProfileSettings });
  const refresh = vi.fn();
  window.addEventListener("world:presence-updated", refresh, { once: true });
  try {
    render(<ProfileWorldPane target={target} onManageAccount={() => {}} />);
    const browse = await screen.findByRole("button", {
      name: "agents.world.browsePets",
    });
    expect(screen.getByText("agents.world.pets.hermes")).toBeVisible();
    fireEvent.click(browse);
    const hermes = await screen.findByRole("button", {
      name: "agents.world.pets.hermes",
    });
    expect(hermes).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(
      screen.getByRole("button", { name: "agents.world.pets.owl" }),
    );
    await waitFor(() =>
      expect(document.querySelector(".world-pet-current")).toHaveTextContent(
        "agents.world.pets.owl",
      ),
    );
    expect(worldProfileSettings).toHaveBeenLastCalledWith(target, {
      action: "pet",
      petId: "owl",
    });
    expect(refresh).toHaveBeenCalledOnce();
    expect(await screen.findByRole("switch")).toBeDisabled();
    expect(screen.getByText("agents.world.noLocation")).toBeVisible();
  } finally {
    window.removeEventListener("world:presence-updated", refresh);
  }
});

// @lat: [[world-preview#Verification#World sync surfaces its result]]
it("shows progress and the selected profile’s warning when sync leaves it unlinked", async () => {
  const target: ProfileEditorTarget = {
    mode: "local",
    connectionId: "local",
    profile: "scout",
    scopeToken: "scout-scope",
  };
  const worldProfileSettings = vi.fn().mockResolvedValue({ state: "unlinked" });
  const warning = "This existing link belongs to a different account.";
  let finish!: (
    result: import("../../../../shared/agent-sync").AgentSyncResult,
  ) => void;
  const syncAgents = vi.fn().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal("hermesAPI", { worldProfileSettings, syncAgents });
  render(<ProfileWorldPane target={target} onManageAccount={() => {}} />);

  fireEvent.click(
    await screen.findByRole("button", { name: "agents.syncNow" }),
  );
  expect(screen.getByRole("button", { name: "agents.syncing" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "agents.world.syncProgress",
  );
  expect(syncAgents).toHaveBeenCalledExactlyOnceWith(target);
  finish({
    status: "ok",
    finishedAt: 1,
    outcomes: [{ profile: "scout", action: "skipped", warnings: [warning] }],
  });

  expect(await screen.findByRole("alert")).toHaveTextContent(warning);
  expect(screen.getByRole("button", { name: "agents.syncNow" })).toBeEnabled();
  expect(screen.queryByRole("switch")).toBeNull();
});

// @lat: [[world-preview#Verification#World shows the account mismatch]]
it("offers account management instead of sync when the profile belongs to another scope", async () => {
  const target: ProfileEditorTarget = {
    mode: "local",
    connectionId: "local",
    profile: "scout",
    scopeToken: "scout-scope",
  };
  const worldProfileSettings = vi
    .fn()
    .mockResolvedValue({ state: "account-mismatch" });
  const syncAgents = vi.fn();
  const onManageAccount = vi.fn();
  vi.stubGlobal("hermesAPI", { worldProfileSettings, syncAgents });
  render(
    <ProfileWorldPane target={target} onManageAccount={onManageAccount} />,
  );

  const manage = await screen.findByRole("button", {
    name: "agents.world.manageAccount",
  });
  expect(
    screen.getByRole("heading", { name: "agents.world.accountMismatchTitle" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "agents.syncNow" })).toBeNull();
  fireEvent.click(manage);
  expect(onManageAccount).toHaveBeenCalledOnce();
  expect(syncAgents).not.toHaveBeenCalled();
});
