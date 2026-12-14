import type {
  ReviewBoard,
  ReviewOutput,
  ReviewPage,
  ReviewRun,
  ReviewTarget,
  ReviewTask,
} from "../shared/review-target";
import type { CronJob, CronRun } from "../shared/cronjobs";
import type { KanbanTaskDetail } from "./kanban";
import { assertReviewTarget } from "./review-target";
import {
  DASHBOARD_CRON_BASE,
  dashboardHistoryReader,
  dashboardRunList,
  type HistoryRead,
  normalizeJob,
  readDashboardRunOutput,
} from "./cronjobs";
import { dashboardTaskDetail, type DashboardTaskDetail } from "./remote-kanban";

const KANBAN = "/api/plugins/kanban";
const BOARD = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const JOB_LIMIT = 20;
const RUN_LIMIT = 10;
const TASK_LIMIT = 200;

// Do not pass arbitrary URLs or server errors to the renderer. One captured
// reader owns all dependent requests, including membership and evidence reads.
async function review<T>(
  target: ReviewTarget,
  operation: (read: HistoryRead) => Promise<T>,
): Promise<T> {
  const connection = structuredClone(assertReviewTarget(target));
  const check = (): void => {
    assertReviewTarget(target);
  };
  const read = dashboardHistoryReader(
    connection,
    target.profile,
    target.connectionId,
    check,
  );
  if (!read) throw new Error("Review needs an available Agent dashboard.");
  try {
    const value = await operation(async (path) => {
      check();
      const data = await read(path);
      if (
        data &&
        typeof data === "object" &&
        "profile" in data &&
        data.profile != null &&
        data.profile !== target.profile
      )
        throw new Error("Incorrect review profile.");
      return data;
    });
    // A later read may have failed because a tunnel or process changed.
    // Never publish its siblings as current under the replacement endpoint.
    read.assertCurrent?.();
    check();
    return value;
  } catch {
    check();
    throw new Error("Review source unavailable. Refresh and try again.");
  }
}

function validId(id: unknown): id is string {
  return typeof id === "string" && ID.test(id);
}

async function reviewJobs(
  read: HistoryRead,
  profile: string,
): Promise<CronJob[]> {
  const response = await read(DASHBOARD_CRON_BASE);
  const rows = Array.isArray(response)
    ? response
    : (response as { jobs?: unknown })?.jobs;
  if (!Array.isArray(rows)) throw new Error("Invalid schedule list.");
  const seen = new Set<string>();
  return rows.map((raw) => {
    if (
      !validId(raw?.id) ||
      seen.has(raw.id) ||
      (raw.profile != null && raw.profile !== profile) ||
      (raw.profile_name != null && raw.profile_name !== profile)
    )
      throw new Error("Invalid job owner.");
    seen.add(raw.id);
    const job = normalizeJob(raw);
    if (!job || typeof job.name !== "string") throw new Error("Invalid job.");
    // The regular Schedules screen defaults missing destinations to Local.
    // Review only presents explicit settings as evidence.
    if (!raw.deliver) job.deliver = [];
    return job;
  });
}

function projectRun(job: CronJob, run: CronRun): ReviewRun | undefined {
  const executionId = run.cron_execution_id;
  if (
    !executionId ||
    (run.source !== "cron" && run.source !== "cron_output") ||
    (run.scheduler_owned && run.ended_at === null)
  )
    return;
  const same =
    job.latest_execution?.id === executionId ? job.latest_execution : undefined;
  const outcome = run.execution_outcome ?? same;
  if (!outcome) return;
  let delivery = outcome.delivery_outcome;
  if ((!delivery || delivery === "queued") && same?.status === outcome.status)
    delivery = same.delivery_outcome ?? delivery;
  return {
    jobId: job.id,
    jobName: job.name,
    runId: run.id,
    executionId,
    startedAt: run.started_at,
    endedAt: run.ended_at,
    status: outcome.status,
    delivery,
  };
}

// @lat: [[scheduled-jobs#Review targets#Bounded run summaries]]
export function listReviewRuns(
  target: ReviewTarget,
): Promise<ReviewPage<ReviewRun>> {
  return review(target, async (read) => {
    const jobs = await reviewJobs(read, target.profile);
    let partial = jobs.length > JOB_LIMIT;
    const items: ReviewRun[] = [];
    let successful = 0;
    // Limit concurrent requests and total work on a slow or unhealthy host.
    // The source can still report the jobs whose history was available.
    const page = jobs.slice(0, JOB_LIMIT);
    for (let index = 0; index < page.length; index += 3) {
      const batch = page.slice(index, index + 3);
      const histories = await Promise.allSettled(
        batch.map((job) =>
          dashboardRunList(job.id, RUN_LIMIT, read, target.profile),
        ),
      );
      for (const [i, result] of histories.entries()) {
        if (result.status === "rejected") {
          partial = true;
          continue;
        }
        successful++;
        const job = batch[i];
        const runs = result.value;
        if (
          runs.length === RUN_LIMIT ||
          (job.latest_execution &&
            !runs.some(
              (row) => row.cron_execution_id === job.latest_execution?.id,
            ))
        )
          partial = true;
        for (const run of runs) {
          const summary = projectRun(job, run);
          if (
            !summary ||
            runs.some((other) => other !== run && other.id === run.id)
          ) {
            partial = true;
            continue;
          }
          items.push(summary);
        }
      }
    }
    if (page.length && !successful) throw new Error("History unavailable.");
    return { items, partial };
  });
}

// @lat: [[scheduled-jobs#Review targets#Execution evidence]]
export function getReviewOutput(
  target: ReviewTarget,
  jobId: string,
  runId: string,
  executionId: string,
): Promise<ReviewOutput> {
  return review(target, async (read) => {
    if (
      !validId(jobId) ||
      !validId(runId) ||
      typeof executionId !== "string" ||
      !executionId.trim()
    )
      throw new Error("Invalid execution identity.");
    // Agent can resolve a missing job across profiles. First prove it still
    // exists in the named profile, then check the exact execution membership.
    const jobs = await reviewJobs(read, target.profile);
    const job = jobs.find((row) => row.id === jobId);
    if (!job) throw new Error("Job unavailable.");
    const runs = await dashboardRunList(jobId, 100, read, target.profile);
    const matches = runs.filter((row) => row.id === runId);
    const run = matches.length === 1 ? projectRun(job, matches[0]) : undefined;
    if (!run || run.executionId !== executionId)
      throw new Error("Execution unavailable.");
    const output = await readDashboardRunOutput(matches[0], read, true);
    const latest = job.latest_execution;
    const same = latest?.id === executionId && latest.status === run.status;
    return {
      output: output.output,
      partial: !!output.partial,
      truncated: !!output.truncated,
      destinations: job.deliver.filter((value) => typeof value === "string"),
      ...(same &&
        run.delivery === "failed" &&
        job.last_delivery_error && {
          deliveryError: job.last_delivery_error,
        }),
      ...(same &&
        run.status === "failed" &&
        typeof job.last_error === "string" && {
          executionError: job.last_error,
        }),
      run,
      ...(latest && latest.id !== executionId && { latest }),
    };
  });
}

export function listReviewBoards(target: ReviewTarget): Promise<ReviewBoard[]> {
  return review(target, async (read) => {
    const data = (await read(KANBAN + "/boards")) as { boards?: unknown };
    if (!Array.isArray(data?.boards)) throw new Error("Invalid boards.");
    return data.boards
      .filter((row) => !row?.archived)
      .map((row) => {
        if (typeof row?.slug !== "string" || !BOARD.test(row.slug))
          throw new Error("Invalid board.");
        return {
          slug: row.slug,
          name: typeof row.name === "string" ? row.name : row.slug,
        };
      });
  });
}

// The CLI list command can recompute task readiness. Use only the dashboard
// GET with an explicit board, bypassing all current-board pointers.
async function boardRead(
  read: HistoryRead,
  board: string,
  path: string,
): Promise<object> {
  if (typeof board !== "string" || !BOARD.test(board))
    throw new Error("Invalid board.");
  const data = await read(
    KANBAN + path + "?board=" + encodeURIComponent(board),
  );
  if (
    !data ||
    typeof data !== "object" ||
    ("board" in data && data.board !== board)
  )
    throw new Error("Invalid board response.");
  return data;
}

// @lat: [[kanban#Read-only review]]
export function listReviewTasks(
  target: ReviewTarget,
  board: string,
): Promise<ReviewPage<ReviewTask>> {
  return review(target, async (read) => {
    const response = await boardRead(read, board, "/board");
    if (!("columns" in response) || !Array.isArray(response.columns))
      throw new Error("Invalid board.");
    const items: ReviewTask[] = [];
    const seen = new Set<string>();
    for (const column of response.columns) {
      if (!Array.isArray(column?.tasks))
        throw new Error("Invalid task column.");
      for (const task of column.tasks) {
        if (
          !validId(task?.id) ||
          seen.has(task.id) ||
          typeof task.status !== "string"
        )
          throw new Error("Invalid task.");
        seen.add(task.id);
        if (task.status !== "blocked" && task.status !== "review") continue;
        if (typeof task.title !== "string") throw new Error("Invalid title.");
        if (items.length === TASK_LIMIT) return { items, partial: true };
        items.push({
          id: task.id,
          title: task.title,
          status: task.status,
          updatedAt: Number.isFinite(task.updated_at) ? task.updated_at : null,
        });
      }
    }
    return { items, partial: false };
  });
}

export function getReviewTask(
  target: ReviewTarget,
  board: string,
  taskId: string,
): Promise<KanbanTaskDetail> {
  return review(target, async (read) => {
    if (!validId(taskId)) throw new Error("Invalid task ID.");
    const data = await boardRead(
      read,
      board,
      "/tasks/" + encodeURIComponent(taskId),
    );
    const detail = dashboardTaskDetail(data as DashboardTaskDetail);
    const validText = (value: unknown): boolean =>
      value == null || typeof value === "string";
    if (
      detail.task.id !== taskId ||
      typeof detail.task.status !== "string" ||
      ![
        detail.task.body,
        detail.task.assignee,
        detail.task.tenant,
        detail.task.result,
        detail.latest_summary,
      ].every(validText) ||
      [detail.comments, detail.events, detail.runs].some(
        (rows) =>
          !Array.isArray(rows) || rows.some((row) => row.task_id !== taskId),
      ) ||
      detail.comments.some(
        (row) => !validText(row.author) || !validText(row.body),
      ) ||
      detail.events.some((row) => typeof row.kind !== "string") ||
      detail.runs.some(
        (row) =>
          ![row.status, row.outcome, row.summary, row.error].every(validText),
      )
    )
      throw new Error("Task changed.");
    return detail;
  });
}
