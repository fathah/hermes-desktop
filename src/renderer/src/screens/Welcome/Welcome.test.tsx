import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import Welcome from "./Welcome";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({ t: (key: string): string => key }),
}));

// @lat: [[onboarding#Welcome#Remote connection feedback]]
it("keeps Remote failures private and allows a successful retry from Welcome", async () => {
  const connectRemoteGateway = vi
    .fn<typeof window.hermesAPI.connectRemoteGateway>()
    .mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'connect-remote-gateway': TypeError: fetch failed (private-detail)",
      ),
    )
    .mockResolvedValueOnce({
      connected: false,
      authMode: null,
      reason: "unreachable",
    })
    .mockResolvedValueOnce({
      connected: false,
      authMode: "token",
      reason: "connection",
    })
    .mockResolvedValueOnce({
      connected: false,
      authMode: "oauth",
      reason: "cancelled",
    })
    .mockResolvedValueOnce({ connected: true, authMode: "token" });
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: { connectRemoteGateway },
  });
  const onRecheck = vi.fn();
  render(
    <Welcome
      error={null}
      connectionMode="local"
      onStart={vi.fn()}
      onRecheck={onRecheck}
      onSwitchToLocal={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "welcome.connectRemote" }),
  );
  const field = screen.getByRole("textbox");
  const connect = screen.getByRole("button", { name: "welcome.connect" });
  fireEvent.change(field, { target: { value: "http://127.0.0.1:8567" } });
  for (const message of [
    "settings.remoteErrorFailed",
    "welcome.remoteUnreachable",
    "settings.remoteErrorConnection",
    "settings.remoteOAuthCancelled",
  ]) {
    fireEvent.click(connect);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(
      /connect-remote-gateway|TypeError|private-detail/,
    );
    expect(connect).toBeEnabled();
    expect(onRecheck).not.toHaveBeenCalled();
  }
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(onRecheck).toHaveBeenCalledOnce());
  expect(connectRemoteGateway).toHaveBeenCalledTimes(5);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

// @lat: [[external-memory-providers-tests#Welcome setup before optional integration]]
it("keeps setup and connection actions before the optional download and routes their panels", () => {
  const onStart = vi.fn();
  const openExternal = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: { openExternal },
  });
  render(
    <Welcome
      error={null}
      connectionMode="local"
      onStart={onStart}
      onRecheck={vi.fn()}
      onSwitchToLocal={vi.fn()}
    />,
  );
  const actionNames = Array.from(
    document.querySelectorAll(".onboard-body button"),
  ).map((button) => button.textContent);
  expect(actionNames).toEqual([
    "welcome.getStarted",
    "settings.connectSsh",
    "welcome.connectRemote",
    "welcome.graphnosisDownload",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "welcome.getStarted" }));
  expect(onStart).toHaveBeenCalledOnce();
  fireEvent.click(
    screen.getByRole("button", { name: "welcome.graphnosisDownload" }),
  );
  expect(openExternal).toHaveBeenCalledWith("https://graphnosis.com/download");
  fireEvent.click(screen.getByRole("button", { name: "settings.connectSsh" }));
  expect(
    screen.getByRole("heading", { name: "settings.sshTitle" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "common.back" }));
  fireEvent.click(
    screen.getByRole("button", { name: "welcome.connectRemote" }),
  );
  expect(
    screen.getByRole("heading", { name: "welcome.connectRemoteTitle" }),
  ).toBeTruthy();
});
