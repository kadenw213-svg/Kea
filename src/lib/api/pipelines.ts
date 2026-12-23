// Pipelines: their steps’ helpers in the main process, approvals on the phone and the post queue.

// ---------- Approvals on the phone (electron/core/tools/outbox/approvals/index.cjs) and the post queue (electron/core/tools/builtin/social/index.cjs) ----------
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: string; notUser?: boolean };
export interface ApprovalRequest {
  id: string;
  kind: string;
  title: string;
  message: string;
  rows: { key: string; title: string; fields: { label: string; value: string }[]; files?: string[] }[];
  urgent: boolean;
  reply: { label: string } | null;
  source: Record<string, any> | null;
  createdAt: number;
  expiresAt: number;
  onTimeout: 'reject' | 'stop' | 'wait';
  status: 'waiting' | 'approved' | 'rejected' | 'timeout' | 'cancelled';
  decided: null | { by: 'pc' | 'phone' | 'timeout' | 'cancel'; decision: string; at: number; reply?: string; answer?: any; device?: string };
}
export interface ApprovalPhones {
  trusted: { id: string; name: string; trustedAt: number }[];
  /** Phones that sent their key and wait to be trusted on this PC (their code). */
  waiting: { id: string; name: string }[];
  ready: boolean;
  why?: string;
}
export interface ApprovalsApi {
  open(input: Record<string, any>): Promise<ApiResult<{ id: string; phone: { ready: boolean; why?: string } }>>;
  decide(id: string, d: { decision: 'approve' | 'reject'; reply?: string; answer?: any }): Promise<ApiResult<{ ok: boolean; why?: string; request: ApprovalRequest | null }>>;
  cancel(id: string): Promise<ApiResult<any>>;
  get(id: string): Promise<ApiResult<ApprovalRequest | null>>;
  list(): Promise<ApiResult<ApprovalRequest[]>>;
  phones(): Promise<ApiResult<ApprovalPhones>>;
  trustPhone(code: string): Promise<ApiResult<any>>;
  forgetPhone(code: string): Promise<ApiResult<any>>;
  onDecided(cb: (r: ApprovalRequest) => void): () => void;
  onChanged(cb: () => void): () => void;
}
export type SocialStatus = 'waiting' | 'approved' | 'posting' | 'posted' | 'failed' | 'rejected';
export interface SocialQueueItem {
  id: string;
  kind: 'post' | 'reply';
  platform: string;
  account: string;
  format: string;
  caption: string;
  title?: string;
  media: string[];
  mediaUrls?: string[];
  scheduledAt: string;
  madeBy: { kind: string; name: string };
  status: SocialStatus;
  createdAt: string;
  device: string;
  approval?: { by: string; at: string } | null;
  result?: { id?: string; url?: string; at?: string; error?: string } | null;
  replyTo?: { postId: string; commentId: string; text: string; author?: string } | null;
  /** Main process: whether the approval's seal holds (a file edit makes it false). */
  approvedOk?: boolean;
  /** Main process: what blocks posting now, in plain words. */
  problem?: string;
}
export interface SocialPlatformInfo {
  id: string;
  name: string;
  formats: { id: string; label: string }[];
  connected: { name: string; signInAgain?: boolean }[];
  status: 'connected' | 'missing' | 'problem';
  limits: string[];
  needs: string;
  setup: string;
  stats: boolean;
  comments: boolean;
}
export interface SocialAutoGrant {
  id: string;
  pipeline: string;
  platform: string;
  account: string;
  perDay: number;
  at: string;
}
export interface SocialApi {
  platforms(): Promise<ApiResult<SocialPlatformInfo[]>>;
  folders(): Promise<ApiResult<string[]>>;
  list(folder?: string): Promise<ApiResult<{ folder: string; items: SocialQueueItem[] }[]>>;
  add(folder: string, item: Record<string, any>): Promise<ApiResult<SocialQueueItem>>;
  approve(folder: string, id: string): Promise<ApiResult<SocialQueueItem>>;
  approveDay(folder: string, day: string): Promise<ApiResult<SocialQueueItem[]>>;
  reject(folder: string, id: string): Promise<ApiResult<SocialQueueItem>>;
  editCaption(folder: string, id: string, caption: string): Promise<ApiResult<SocialQueueItem>>;
  reschedule(folder: string, id: string, at: string): Promise<ApiResult<SocialQueueItem>>;
  retry(folder: string, id: string): Promise<ApiResult<SocialQueueItem>>;
  /** Posting without asking (Kea 0.167): a real click only; stopping needs none. */
  allowAuto?(folder: string, id: string, perDay: number): Promise<ApiResult<SocialAutoGrant>>;
  stopAuto?(id: string): Promise<ApiResult<boolean>>;
  autoList?(): Promise<ApiResult<SocialAutoGrant[]>>;
  stats(folder: string): Promise<ApiResult<any>>;
  pollNow(folder?: string): Promise<ApiResult<any>>;
  onChanged(cb: (p: { folder: string }) => void): () => void;
}

/** This module’s part of window.api. */
export interface PipelinesPart {
  /** A pipeline's teleprompter opened (true) or closed (false): the camera is allowed only in between (older Kea: missing). */
  teleprompterCamera?(on: boolean): Promise<boolean>;
  /** A new scratch folder for a pipeline test run (in the system's temp folder). */
  testRunFolder?(): Promise<string>;
  /**
   * Pipelines' web steps (electron/core/connect/web.cjs): op "http" | "fetch" | "agent-start" | "agent-open" | "agent-click"
   * | "agent-end" | "sign-in" | "stop" | "check-sites". Failures come back as { error } in plain words. Optional: an older
   * preload has none.
   */
  pipelinesWeb?(op: string, args?: Record<string, any>): Promise<any>;
  /** Pipelines' sending steps (electron/core/connect/outbound.cjs): op "email" | "post"; answers { ok, value } or { ok: false, error }. */
  pipelinesOutbound?(op: 'email' | 'post' | 'reply', args: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string; code?: string }>;
  /** Pipelines' Generate steps (electron/pipelines/generate/): op "submit" | "wait" | "stop" | "jobs" | "providers". */
  pipelinesGen?(op: string, args?: Record<string, any>): Promise<any>;
  /** Business steps (electron/core/tools/builtin/biz.cjs): Google Sheets rows, Drive upload, calendar items, named folders. { ok, value | error }. */
  pipelinesBiz?(op: string, args?: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string }>;
  /** Pipelines' "On this PC" models (electron/core/engine/local.cjs): op "catalog" | "state" | "ensure" | "pause" | "remove" | "speak" | "llm". */
  pipelinesLocal?(op: string, args?: Record<string, any>): Promise<any>;
  /** A local model's download progress, while "ensure" runs. */
  onPipelinesLocalState?(cb: (s: { key: string; installed: boolean; size: number; have: number; download: { status: string; received: number; total: number; error?: string } | null }) => void): () => void;
  approvals?: ApprovalsApi;
  social?: SocialApi;
}
