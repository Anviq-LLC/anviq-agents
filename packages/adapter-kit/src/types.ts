import type { ToolQuestion, ToolQuestionAnswer } from "@anviq/contracts";
import type { BackgroundJob, BackgroundJobHandlers } from "./background-jobs.js";

export interface AdapterContext {
  operationId: string;
  traceId: string;
  spaceId: string;
  userId: string;
  botId?: string;
  runId?: string;
  /** Opaque fence for releasing a graphical screen without tearing down its replacement. */
  screenLeaseId?: string;
  /** Retain a completed run's screen for reuse by this bot. */
  keepScreenWarm?: boolean;
  /** When releasing a screen after cancel, also stop orphaned browser work on that screen. */
  cancelRunWork?: boolean;
  /** Close the browser when the run's desktop route ends. */
  browserEgressActive?: boolean;
  signal: AbortSignal;
  /** Asks the person who owns the run a tool server's question and waits for the answer. Absent
   * when the run has nobody to ask; the question is then declined. */
  askPerson?: ToolAsk;
  /** Reads a file from the bot's computer for a tool's file input. Absent outside a run. */
  readComputerFile?: (path: string) => Promise<ComputerFile>;
  /** Organization identity for a managed connector authorization. */
  organizationId?: string;
  /** Connected external accounts available to this run, including their owning connector. */
  connectedConnections?: ConnectedConnector[];
}

export interface ComputerFile {
  name: string;
  mimeType: string;
  content: Uint8Array;
}

export type ToolAsk = (question: ToolQuestion, signal: AbortSignal) => Promise<ToolQuestionAnswer>;

export interface ConnectedConnector {
  id: string;
  connectorId: string;
  externalId: string;
  displayName: string;
  providerRef?: string;
  organizationId?: string;
}

export interface AdapterDescriptor<TCapabilities> {
  id: string;
  contractVersion: string;
  adapterVersion: string;
  capabilities: TCapabilities;
}

/** An open database transaction a job can be written in, so the job exists only if it commits. */
export interface JobTransaction {
  $executeRawUnsafe(query: string, ...values: unknown[]): PromiseLike<unknown>;
}

export interface JobPublisher {
  enqueue(job: BackgroundJob): Promise<void>;
  /** Adds the job, or replaces the one with its key, as part of the caller's transaction. */
  enqueueIn(tx: JobTransaction, job: BackgroundJob): Promise<void>;
  /** `enqueueIn` for many jobs in one statement; a key given twice keeps its last job. */
  enqueueManyIn(tx: JobTransaction, jobs: readonly BackgroundJob[]): Promise<void>;
  /** Removes the keyed job as part of the caller's transaction. */
  cancelIn(tx: JobTransaction, key: string): Promise<void>;
  cancel(key: string): Promise<void>;
  close(): Promise<void>;
}

/** A named queue's jobs ahead of one, as `JobQueueOrder.pendingUntil` reads them. */
export interface QueuedAhead {
  /** When the last of them is due; null when there are none. */
  until: Date | null;
  /** Whether the job keyed `exceptKey` is recorded at all; false without a key. */
  own: boolean;
}

/**
 * Order between the jobs of a named queue beyond running them one at a time, for work that must
 * not overtake jobs already queued. A job whose payload has `follower: true` is due late only so
 * it runs after the jobs ahead of it in its queue.
 */
export interface JobQueueOrder {
  /**
   * When the last unfinished job of a named queue is due; null when the queue has none. With
   * `exceptKey`, only the jobs queued ahead of that job count, all of them while it is not queued,
   * and the answer also says whether it is.
   */
  pendingUntil(queueName: string, exceptKey?: string): Promise<QueuedAhead>;
  /**
   * In the caller's transaction, serializes queue-order mutations for `queueName` until commit.
   * Acquire before writing or cancelling jobs that precede `releaseFollowersIn`, so concurrent
   * settlement and follower hand-off cannot miss each other's uncommitted rows or deadlock on them.
   */
  lockQueueIn(tx: JobTransaction, queueName: string): Promise<void>;
  /**
   * In the caller's transaction, makes the followers at the head of a named queue due now, a
   * millisecond apart in their order, up to the first job that is not one or is running. The job
   * keyed `exceptKey`, the one settling, is left out. Takes the same reentrant queue-order lock as
   * `lockQueueIn`, so a transaction that only releases followers still serializes with locked
   * mutations on `queueName`.
   */
  releaseFollowersIn(tx: JobTransaction, queueName: string, exceptKey?: string): Promise<void>;
}

export interface JobWorkerHost {
  start(handlers: BackgroundJobHandlers): Promise<void>;
  stop(): Promise<void>;
  /**
   * When one of the host's job runners stopped taking jobs, while it has not come back. Unset
   * while every runner takes jobs; a host with no runner that can stop leaves it out.
   */
  jobsDownSince?(): number | undefined;
}
