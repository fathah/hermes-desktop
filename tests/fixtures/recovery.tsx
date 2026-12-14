// A disposable rehearsal. No Agent, account or Electron IPC is used.
import { createRoot } from "react-dom/client";
import { useRef, useState } from "react";
import { I18nProvider } from "../../src/renderer/src/components/I18nProvider";
import ReviewWorkspace from "../../src/renderer/src/screens/Review/ReviewWorkspace";
import {
  saveWatches,
  type RequestSummary,
} from "../../src/renderer/src/screens/Review/reviewModel";
import type { ReviewRun, ReviewTarget } from "../../src/shared/review-target";
import "../../src/renderer/src/assets/main.css";

const laptop = { connectionId: "fixture-laptop", profile: "research" };
const vps = { connectionId: "fixture-vps", profile: "research" };
const build = {
  connectionId: "fixture-build",
  profile: "release",
  board: "Desktop",
};
const minutesAgo = (minutes: number): number =>
  Math.floor(Date.now() / 1000) - 60 * minutes;
const request: RequestSummary = {
  ...laptop,
  runId: "local-run",
  sessionId: "Data cleanup",
  messageId: "checkpoint",
  requestId: "approve",
  kind: "approval",
  observedAt: minutesAgo(6) * 1000,
  inspect: async () => ({
    text: "Archive the completed rows in the December dataset?",
    folder: "~/Projects/research",
    command: "archive-completed --month 2026-12",
  }),
};
const report: ReviewRun = {
  jobId: "daily",
  jobName: "Daily report",
  runId: "report-session",
  executionId: "report-0840",
  status: "completed",
  delivery: "failed",
  startedAt: minutesAgo(15),
  endedAt: minutesAgo(13),
};
const events: string[] = [];
let buildOnline = true;
if (window.hermesAPI)
  throw Error("Open this rehearsal in a disposable browser only.");
saveWatches([vps, build]);
const api = {
  getConnectionRegistry: async () => ({
    connections: [
      { ...laptop, name: "Laptop", mode: "local" },
      { ...vps, name: "VPS", mode: "remote" },
      { ...build, name: "Build host", mode: "ssh" },
    ],
  }),
  getReviewTarget: async (connectionId: string, profile: string) => ({
    connectionId,
    profile,
    revision: "fixture-" + connectionId,
  }),
  listReviewRuns: async (target: ReviewTarget) => {
    if (target.connectionId === build.connectionId && !buildOnline)
      throw Error("Offline");
    return {
      items:
        target.connectionId === vps.connectionId
          ? [
              report,
              {
                ...report,
                runId: "second",
                executionId: "report-0850",
                delivery: "delivered",
                endedAt: minutesAgo(3),
              },
            ]
          : [],
      partial: false,
    };
  },
  listReviewBoards: async () => [{ slug: build.board, name: "Desktop" }],
  listReviewTasks: async () => {
    if (!buildOnline) throw Error("Offline");
    return {
      items: [
        {
          id: "package",
          status: "blocked",
          title: "Packaging",
          updatedAt: minutesAgo(19),
        },
      ],
      partial: false,
    };
  },
  getReviewOutput: async (
    target: ReviewTarget,
    job: string,
    session: string,
    execution: string,
  ) => {
    if (target.connectionId !== vps.connectionId || job !== "daily")
      throw Error("Incorrect owner");
    events.push("output:" + session + ":" + execution);
    if (session === "second")
      return { output: "Newer run", destinations: ["Team inbox"] };
    return {
      run: report,
      latest: { id: "report-0850", status: "completed" },
      destinations: ["Team inbox"],
      output:
        "Research digest  /  14 December\n\n18 sources checked · 4 findings\n\nThe overnight comparison is complete. Three changes passed verification. One needs a second look before release.",
    };
  },
  getReviewTask: async (target: ReviewTarget) => {
    if (target.connectionId !== build.connectionId || !buildOnline)
      throw Error("Offline");
    events.push("task:package");
    return {
      task: {
        status: "blocked",
        title: "Packaging",
        id: "package",
        body: "The macOS bundle needs a signing identity before distribution.",
      },
      runs: [
        {
          id: 4,
          ended_at: minutesAgo(1),
          status: "blocked",
          summary: "Build succeeded. Signing is waiting for configuration.",
        },
      ],
      comments: [],
      events: [],
    };
  },
  startDashboard: async (_profile: string, id: string) => {
    events.push("connect:" + id);
    if (id === build.connectionId) buildOnline = true;
    return { running: buildOnline };
  },
  stopSshTunnel: async (id: string) => {
    events.push("stop:" + id);
    if (id === build.connectionId) buildOnline = false;
    return true;
  },
};

Object.assign(window, {
  hermesAPI: api,
  reviewEvents: events,
  dropBuild: () => {
    buildOnline = false;
  },
});
function Rehearsal(): React.JSX.Element {
  const [resolved, setResolved] = useState(false);
  const handoff = useRef<HTMLDialogElement>(null);
  return (
    <I18nProvider>
      <header
        style={{
          padding: "12px 28px",
          display: "flex",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--border-bright)",
          fontSize: 13,
          color: "var(--text-secondary)",
        }}
      >
        <strong>Hermes One</strong>
        <span>Recovery rehearsal · Sample data</span>
      </header>
      <ReviewWorkspace
        {...laptop}
        multiple
        inboxAvailable
        requests={resolved ? [] : [request]}
        chatOwners={[laptop, vps]}
        openChat={() => {
          events.push("open:" + request.runId);
          handoff.current?.showModal();
          return true;
        }}
        back={() => location.reload()}
      />
      <dialog
        ref={handoff}
        style={{
          margin: "auto",
          padding: 26,
          width: "min(92vw, 410px)",
          border: "1px solid var(--border-bright)",
          background: "var(--bg-secondary)",
          color: "var(--text-primary)",
          borderRadius: 16,
        }}
      >
        <strong>Sample chat · Data cleanup</strong>
        <p style={{ marginBlock: 16, fontSize: 14 }}>
          Another viewer answered this request. No further action is needed.
        </p>
        <button
          className="btn btn-primary"
          onClick={() => {
            setResolved(true);
            handoff.current?.close();
          }}
        >
          Return to review
        </button>
      </dialog>
    </I18nProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Rehearsal />);
