import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatRoutingQuota } from "../../../../shared/chat-routing";
import PrivacyPane from "./PrivacyPane";

const settings = vi.hoisted(() => ({
  analyticsEnabled: true,
  setAnalyticsEnabled: vi.fn(),
}));
vi.mock("./SettingsDataContext", () => ({ useSettings: () => settings }));

const read = vi.fn();
const write = vi.fn();
const quota = vi.fn();
const routing = (): HTMLElement =>
  screen.getByRole("switch", { name: "Hermes One Decision Model" });

beforeEach(() => {
  read.mockReset().mockResolvedValue({ accountId: "one", enabled: false });
  write.mockReset().mockImplementation(async (enabled: boolean) => enabled);
  quota.mockReset().mockResolvedValue(null);
  vi.stubGlobal("hermesAPI", {
    getChatRoutingConsent: read,
    setChatRoutingConsent: write,
    getChatRoutingQuota: quota,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// @lat: [[chat-routing#Privacy controls]]
it("discloses the sample and direct fallback before account-bound opt-in and opt-out", async () => {
  render(<PrivacyPane />);
  await waitFor(() => expect(routing()).toBeEnabled());
  expect(read).toHaveBeenCalledOnce();
  expect(routing()).not.toBeChecked();
  expect(routing()).toHaveAccessibleDescription(
    /Picks tools and skills locally.*512 characters to the cloud/,
  );
  expect(screen.queryByText(/first and last 256/)).not.toBeVisible();
  expect(screen.getByText(/without sharing chats or files/)).toBeVisible();
  expect(document.body).not.toHaveTextContent(/Jev|TypeSafe/i);
  const info = screen.getByRole("button", { name: "What goes to the cloud?" });
  expect(info).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(info);
  expect(info).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText(/first and last 256/)).toBeVisible();
  expect(routing()).toHaveAccessibleDescription(
    /10 tool and skill names.*first and last 256.*across devices.*full message.*times out/,
  );
  fireEvent.click(info);
  expect(info).toHaveAttribute("aria-expanded", "false");
  expect(routing()).not.toHaveAccessibleDescription(/first and last 256/);
  expect(write).not.toHaveBeenCalled();

  fireEvent.click(routing());
  await waitFor(() => expect(routing()).toBeChecked());
  expect(write).toHaveBeenCalledWith(true, "one");
  fireEvent.click(routing());
  await waitFor(() => expect(routing()).not.toBeChecked());
  expect(write).toHaveBeenLastCalledWith(false, "one");
  expect(
    screen.getByRole("switch", { name: "Send anonymous usage analytics" }),
  ).toBeChecked();
  expect(settings.setAnalyticsEnabled).not.toHaveBeenCalled();
});

// @lat: [[chat-routing#Account changes]]
it("disables sharing on sign-out and ignores a late save from the previous account", async () => {
  let complete!: (value: boolean) => void;
  write.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      complete = resolve;
    }),
  );
  render(<PrivacyPane />);
  await waitFor(() => expect(routing()).toBeEnabled());
  fireEvent.click(routing());
  expect(routing()).toBeDisabled();
  expect(routing()).not.toBeChecked();

  read.mockResolvedValueOnce(null);
  fireEvent.focus(window);
  await screen.findByText(/Sign in to Hermes One under Providers/);
  expect(routing()).toBeDisabled();
  fireEvent.click(routing());
  expect(write).toHaveBeenCalledTimes(1);

  read.mockResolvedValueOnce({ accountId: "two", enabled: false });
  fireEvent.focus(window);
  await waitFor(() => expect(routing()).toBeEnabled());
  await act(async () => complete(true));
  expect(routing()).not.toBeChecked();
  fireEvent.click(routing());
  await waitFor(() => expect(routing()).toBeChecked());
  expect(write).toHaveBeenLastCalledWith(true, "two");
});

// @lat: [[chat-routing#Consent recovery]]
it("offers retry on a failed read and reloads the real state after a failed opt-out", async () => {
  read
    .mockRejectedValueOnce(new Error("private error"))
    .mockResolvedValue({ accountId: "one", enabled: true });
  write.mockRejectedValueOnce(new Error("private error"));
  render(<PrivacyPane />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(routing()).toBeChecked());

  fireEvent.click(routing());
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save");
  expect(read).toHaveBeenCalledTimes(3);
  expect(routing()).toBeChecked();
  expect(routing()).toBeEnabled();
  fireEvent.click(routing());
  await waitFor(() => expect(routing()).not.toBeChecked());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

// @lat: [[chat-routing#Daily allowance display]]
it("shows a cached allowance during a slow refresh and updates at the local reset time", async () => {
  vi.useFakeTimers();
  const resetAt = Date.now() + 60_000;
  const time = new Date(resetAt).toLocaleTimeString("en", {
    hour: "numeric",
    minute: "2-digit",
  });
  const current = { remaining: 7, limit: 23, resetAt };
  read.mockResolvedValue({ accountId: "one", enabled: true, quota: current });
  let refresh!: (value: ChatRoutingQuota) => void;
  quota
    .mockReturnValueOnce(
      new Promise<ChatRoutingQuota>((resolve) => {
        refresh = resolve;
      }),
    )
    .mockResolvedValueOnce({
      remaining: 23,
      limit: 23,
      resetAt: resetAt + 86_400_000,
    });
  await act(async () => {
    render(<PrivacyPane />);
  });
  expect(quota).toHaveBeenCalledWith("one");
  expect(routing()).toHaveAccessibleDescription(/7 of 23 cloud requests left/);
  expect(screen.getByRole("status")).toHaveTextContent(
    time.replace(/\s/g, " "),
  );
  await act(async () => {
    fireEvent.click(routing());
  });
  expect(routing()).not.toBeChecked();
  await act(async () => refresh({ ...current, remaining: 0 }));
  expect(screen.getByRole("status")).toHaveTextContent(
    "0 of 23 cloud requests left",
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Chat continues as usual",
  );
  expect(screen.getByRole("status")).toHaveTextContent("Daily limit reached");
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(screen.getByRole("status")).toHaveTextContent(
    "23 of 23 cloud requests left",
  );
  expect(routing()).not.toBeChecked();
  expect(write).toHaveBeenCalledOnce();
});

// @lat: [[chat-routing#Allowance recovery]]
it("leaves consent usable without quota data or when the limit is zero", async () => {
  quota
    .mockRejectedValueOnce(new Error("private error"))
    .mockResolvedValueOnce({
      remaining: 0,
      limit: 0,
      resetAt: Date.now() + 60_000,
    });
  render(<PrivacyPane />);
  await screen.findByText("Daily allowance unavailable.");
  expect(routing()).toBeEnabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.focus(window);
  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent("0 of 0 cloud requests left");
  expect(status).toHaveTextContent("Chat continues as usual");
  expect(status).not.toHaveTextContent("Daily limit reached");
  fireEvent.click(routing());
  await waitFor(() => expect(routing()).toBeChecked());
});

// @lat: [[chat-routing#Allowance isolation]]
it("clears the old allowance on sign-out and ignores stale quota after switching accounts", async () => {
  let refresh!: (value: ChatRoutingQuota) => void;
  const first = { remaining: 9, limit: 11, resetAt: Date.now() + 60_000 };
  read
    .mockResolvedValueOnce({ accountId: "one", enabled: true, quota: first })
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ accountId: "two", enabled: false });
  quota
    .mockReturnValueOnce(
      new Promise<ChatRoutingQuota>((resolve) => {
        refresh = resolve;
      }),
    )
    .mockResolvedValueOnce({ ...first, remaining: 6 });
  render(<PrivacyPane />);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "9 of 11 cloud requests left",
  );
  fireEvent.focus(window);
  await screen.findByText(/Sign in to Hermes One under Providers/);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(quota).toHaveBeenCalledOnce();
  fireEvent.focus(window);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "6 of 11 cloud requests left",
  );
  expect(quota).toHaveBeenLastCalledWith("two");
  await act(async () => refresh(first));
  expect(screen.getByRole("status")).toHaveTextContent(
    "6 of 11 cloud requests left",
  );
});

// @lat: [[chat-routing#Provider availability]]
it("distinguishes a missing provider from exhausted requests without blocking consent", async () => {
  const server = { providerAvailable: false, resetAt: Date.now() + 60_000 };
  quota
    .mockResolvedValueOnce({ ...server, remaining: 10, limit: 10 })
    .mockResolvedValueOnce({ ...server, remaining: 0, limit: 0 });
  render(<PrivacyPane />);
  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent("10 of 10 cloud requests left");
  expect(status).toHaveTextContent(
    "Cloud routing is unavailable. Chat continues as usual.",
  );
  fireEvent.click(routing());
  await waitFor(() => expect(routing()).toBeChecked());
  fireEvent.focus(window);
  await screen.findByText(/0 of 0 cloud requests left/);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Cloud routing is unavailable",
  );
  expect(screen.getByRole("status")).not.toHaveTextContent(
    "Daily limit reached",
  );
});

// @lat: [[chat-routing#Desktop restart]]
it("explains how to reload missing desktop support instead of offering Retry", async () => {
  vi.stubGlobal("hermesAPI", {
    setChatRoutingConsent: write,
    getChatRoutingQuota: quota,
  });
  render(<PrivacyPane />);
  await screen.findByText(/Quit and reopen Hermes One/);
  expect(
    screen.queryByRole("button", { name: "Retry" }),
  ).not.toBeInTheDocument();
  expect(routing()).toBeDisabled();
  expect(quota).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});
