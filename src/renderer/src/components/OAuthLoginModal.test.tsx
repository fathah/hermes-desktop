import { StrictMode } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OAuthLoginModal from "./OAuthLoginModal";

vi.mock("./useI18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
afterEach(() => vi.unstubAllGlobals());

function mockLogin(): {
  oauthLogin: ReturnType<typeof vi.fn>;
  cancelOAuthLogin: ReturnType<typeof vi.fn>;
  finish: () => void;
} {
  let resolve!: (result: { success: boolean }) => void;
  const pending = new Promise<{ success: boolean }>((done) => {
    resolve = done;
  });
  const oauthLogin = vi.fn(() => pending);
  const cancelOAuthLogin = vi.fn().mockResolvedValue(true);
  vi.stubGlobal("hermesAPI", {
    oauthLogin,
    cancelOAuthLogin,
    onOAuthLoginProgress: () => () => {},
  });
  return {
    oauthLogin,
    cancelOAuthLogin,
    finish: () => resolve({ success: true }),
  };
}

// @lat: [[provider-setup#OAuth plan cards#Cancelled sign-in ignores late results]]
it("does not refresh provider status after a cancelled modal receives a late success", async () => {
  const { oauthLogin, cancelOAuthLogin, finish } = mockLogin();
  const onSignedIn = vi.fn();
  const onClose = vi.fn();
  render(
    <OAuthLoginModal
      provider="openai-codex"
      providerLabel="Codex"
      onSignedIn={onSignedIn}
      onClose={onClose}
    />,
  );
  expect(oauthLogin).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
  expect(cancelOAuthLogin).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
  await act(async () => finish());
  expect(onSignedIn).not.toHaveBeenCalled();
});

it("does not refresh provider status when login succeeds after the modal unmounts", async () => {
  const { cancelOAuthLogin, finish } = mockLogin();
  const onSignedIn = vi.fn();
  const { unmount } = render(
    <OAuthLoginModal
      provider="openai-codex"
      providerLabel="Codex"
      onSignedIn={onSignedIn}
      onClose={vi.fn()}
    />,
  );

  unmount();
  expect(cancelOAuthLogin).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(onSignedIn).not.toHaveBeenCalled();
});

it("reports an active OAuth success once under StrictMode", async () => {
  const { oauthLogin, finish } = mockLogin();
  const onSignedIn = vi.fn();
  render(
    <StrictMode>
      <OAuthLoginModal
        provider="openai-codex"
        providerLabel="Codex"
        onSignedIn={onSignedIn}
        onClose={vi.fn()}
      />
    </StrictMode>,
  );
  await act(async () => finish());
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledOnce());
  expect(oauthLogin).toHaveBeenCalledOnce();
});
