import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("../../components/common/BrandLogo", () => ({ default: () => null }));
vi.mock("../../components/HermesAccountModal", () => ({ default: () => null }));
vi.mock("../../components/RegistryBrowserModal", () => ({
  default: () => null,
}));
vi.mock("../../components/AuxiliaryTasksSection", () => ({
  default: () => null,
}));
vi.mock("../../components/ProviderKeysSection", () => ({
  default: ({
    onChange,
  }: {
    onChange: (key: string, value: string) => void;
  }) => (
    <button onClick={() => onChange("OPENAI_API_KEY", "desktop-draft")}>
      Type local draft
    </button>
  ),
}));
import Providers from "./Providers";
const callbacks = new Set<() => void>();
beforeEach(() => {
  callbacks.clear();
  vi.useFakeTimers();
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      getAccount: vi.fn().mockResolvedValue(null),
      getOAuthProviderStatuses: vi
        .fn()
        .mockResolvedValue({ "openai-codex": false }),
      oauthLogin: vi.fn().mockResolvedValue({ success: true }),
      onOAuthLoginProgress: vi.fn(() => () => {}),
      cancelOAuthLogin: vi.fn().mockResolvedValue(true),
      listModels: vi.fn().mockResolvedValue([]),
      listCustomProviders: vi.fn().mockResolvedValue([]),
      setModelConfig: vi.fn(),
      getConnectionConfig: vi.fn().mockResolvedValue({ mode: "local" }),
      addCredentialPoolEntry: vi.fn(),
      setCredentialPool: vi.fn(),
      getEnv: vi.fn().mockResolvedValue({}),
      getModelConfig: vi
        .fn()
        .mockResolvedValue({ provider: "auto", model: "", baseUrl: "" }),
      getCredentialPool: vi.fn().mockResolvedValue({}),
      setEnv: vi.fn().mockResolvedValue(true),
      discoverProviderModels: vi.fn().mockResolvedValue({
        models: [],
        status: "unsupported",
        cached: false,
      }),
      onConnectionConfigChanged: vi.fn((callback: () => void) => {
        callbacks.add(callback);
        return () => {
          callbacks.delete(callback);
        };
      }),
    },
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

const codex = "ChatGPT (Codex Plan)";
const signIn = { name: `providers.oauth.signIn — ${codex}` };
const reconnect = { name: `providers.oauth.reconnect — ${codex}` };

// @lat: [[provider-setup#Provider setup#OAuth plan cards]]
it("updates the Codex card on successful login and offers the same plan in the picker without changing the model", async () => {
  const statuses = vi.mocked(window.hermesAPI.getOAuthProviderStatuses);
  render(<Providers profile="work" />);
  await act(async () => {});
  expect(statuses).toHaveBeenCalledExactlyOnceWith("work");
  statuses.mockResolvedValue({ "openai-codex": true });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", signIn));
  });
  expect(window.hermesAPI.oauthLogin).toHaveBeenCalledExactlyOnceWith(
    "openai-codex",
    "work",
  );
  expect(screen.getByText(/providers.oauth.successHint/)).toBeInTheDocument();
  expect(statuses).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("common.close"));
  expect(screen.getByText("providers.oauth.signedIn")).toBeInTheDocument();
  expect(screen.getByRole("button", reconnect)).toBeInTheDocument();
  expect(screen.queryByRole("button", signIn)).toBeNull();
  expect(
    screen.getByRole("button", {
      name: "providers.oauth.signIn — xAI Grok (OAuth)",
    }),
  ).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByText("providers.model.select"));
  });
  expect(statuses).toHaveBeenNthCalledWith(3, "work");
  expect(screen.getByRole("button", { name: codex })).toBeInTheDocument();
  expect(window.hermesAPI.setModelConfig).not.toHaveBeenCalled();
});

// @lat: [[provider-setup#Provider setup#OAuth plan cards#Plan refresh and target changes]]
it("ignores delayed status responses after revisiting Providers, changing profile or switching connections", async () => {
  const statuses = vi.mocked(window.hermesAPI.getOAuthProviderStatuses);
  let resolveOld!: (value: Record<string, boolean>) => void;
  statuses.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveOld = resolve;
    }),
  );
  const view = render(<Providers profile="work" visible />);
  expect(screen.queryByRole("button", signIn)).toBeNull();
  view.rerender(<Providers profile="work" visible={false} />);
  statuses.mockResolvedValueOnce({ "openai-codex": true });
  view.rerender(<Providers profile="work" visible />);
  await act(async () => {});
  expect(screen.getByRole("button", reconnect)).toBeInTheDocument();
  await act(async () => resolveOld({ "openai-codex": false }));
  expect(screen.queryByRole("button", signIn)).toBeNull();
  view.rerender(<Providers profile="personal" visible />);
  await act(async () => {});
  expect(statuses).toHaveBeenLastCalledWith("personal");
  expect(screen.getByRole("button", signIn)).toBeInTheDocument();
  statuses.mockResolvedValueOnce({ "openai-codex": true });
  await act(async () => {
    for (const callback of Array.from(callbacks)) callback();
  });
  expect(screen.getByRole("button", reconnect)).toBeInTheDocument();
});

// @lat: [[provider-setup#Provider setup#OAuth plan cards#Plan status recovery]]
it("offers a status retry after a failed read and keeps confirmed credentials on denied reconnection", async () => {
  vi.mocked(window.hermesAPI.getOAuthProviderStatuses)
    .mockRejectedValueOnce(new Error("unreachable"))
    .mockResolvedValue({ "openai-codex": true });
  render(<Providers profile="work" />);
  await act(async () => {});
  expect(screen.getByRole("alert")).toHaveTextContent(
    "providers.oauth.statusUnavailable",
  );
  expect(screen.queryByRole("button", signIn)).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByText("common.retry"));
  });
  vi.mocked(window.hermesAPI.oauthLogin).mockResolvedValueOnce({
    success: false,
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", reconnect));
  });
  expect(screen.getByText(/providers.oauth.failed/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("common.close"));
  expect(screen.getByRole("button", reconnect)).toBeInTheDocument();
  expect(window.hermesAPI.getOAuthProviderStatuses).toHaveBeenCalledTimes(2);
});

// @lat: [[provider-setup#Provider setup#OAuth plan cards#SSH plan credentials]]
it("shows SSH plan status without offering a local login for the host", async () => {
  vi.mocked(window.hermesAPI.getConnectionConfig).mockResolvedValue({
    mode: "ssh",
  } as Awaited<ReturnType<typeof window.hermesAPI.getConnectionConfig>>);
  vi.mocked(window.hermesAPI.getOAuthProviderStatuses).mockResolvedValue({
    "openai-codex": true,
  });
  render(<Providers profile="work" />);
  await act(async () => {});
  expect(screen.getByText("providers.oauth.sshHint")).toBeInTheDocument();
  expect(screen.getByText("providers.oauth.signedIn")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /providers.oauth/ })).toBeNull();
  expect(window.hermesAPI.oauthLogin).not.toHaveBeenCalled();
});

// @lat: [[remote-providers#Remote Providers#Local drafts do not flush into Remote]]
it("cancels a local draft on connection change instead of flushing it into the new Remote target", async () => {
  const view = render(<Providers profile="work" />);
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent.click(screen.getByText("Type local draft"));
  await act(async () => {
    for (const callback of Array.from(callbacks)) callback();
  });
  view.unmount();
  await act(async () => {
    vi.advanceTimersByTime(1000);
  });
  expect(window.hermesAPI.setEnv).not.toHaveBeenCalled();
});

it("still flushes a local pending draft when merely navigating away within its target", async () => {
  const view = render(<Providers profile="work" />);
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent.click(screen.getByText("Type local draft"));
  await act(async () => {
    await Promise.resolve();
  });
  view.unmount();
  expect(window.hermesAPI.setEnv).toHaveBeenCalledExactlyOnceWith(
    "OPENAI_API_KEY",
    "desktop-draft",
    "work",
  );
});

// @lat: [[remote-providers#Remote Providers#SSH pool capability boundary]]
it("disables unsupported SSH pool actions and explains the server-only operation", async () => {
  vi.mocked(window.hermesAPI.getConnectionConfig).mockResolvedValue({
    mode: "ssh",
  } as Awaited<ReturnType<typeof window.hermesAPI.getConnectionConfig>>);
  render(<Providers profile="work" />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole("note").textContent).toContain(
    "unavailable over SSH",
  );
  const add = screen.getByRole("button", {
    name: "settings.add",
  }) as HTMLButtonElement;
  expect(add.closest("fieldset")!.disabled).toBe(true);
  fireEvent.click(add);
  expect(window.hermesAPI.addCredentialPoolEntry).not.toHaveBeenCalled();
  expect(window.hermesAPI.setCredentialPool).not.toHaveBeenCalled();
});

// @lat: [[remote-providers#Remote Providers#Credential pool failures stay visible]]
it("keeps a rejected Local pool addition visible without clearing the typed key", async () => {
  vi.mocked(window.hermesAPI.addCredentialPoolEntry).mockRejectedValue(
    new Error("pool save refused"),
  );
  const view = render(<Providers profile="work" />);
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent.change(view.container.querySelector(".settings-pool-add select")!, {
    target: { value: "openai" },
  });
  const key = view.container.querySelector(
    ".settings-pool-add input[type=password]",
  )!;
  fireEvent.change(key, { target: { value: "local-pool-key" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "settings.add" }));
  });
  expect(screen.getByRole("alert").textContent).toBe("pool save refused");
  expect((key as HTMLInputElement).value).toBe("local-pool-key");
  expect(window.hermesAPI.addCredentialPoolEntry).toHaveBeenCalledWith(
    "openai",
    "local-pool-key",
    "",
    "work",
  );
});
