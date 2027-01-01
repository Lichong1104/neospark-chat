import axios, { AxiosHeaders } from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import type { ApiKeyListData, Attachment, BalanceInfo, BillingState, ConfirmPrompt, CreatedApiKey, CreatorAccount, CreatorLedgerEntry, MediaBlock, ModelOption, PlanStep, PointTransaction, Session, Skill, SkillBilling, SkillDetail, SkillInvocationDetail, SkillPricingPreview, SkillReviewsSummary, SkillSubmissionItem, ThinkingDepth, UserInfo } from '../types';
import { emojiFor } from '../data/skills';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  'https://api.useneospark.com/api/v1';
const API_ORIGIN = API_BASE.replace(/\/api\/v1\/?$/, '');

const TOKEN_KEY = 'neospark_access_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}
export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

// 身份变化（退出/换号）时中止属于旧账号的在途 SSE 流，避免旧数据写入新账号界面。
let sessionEpochController = new AbortController();
export function invalidateSessionRequests(): void {
  sessionEpochController.abort();
  sessionEpochController = new AbortController();
}

function withSessionEpochSignal(signal: AbortSignal | undefined): AbortSignal {
  const epochSignal = sessionEpochController.signal;
  if (!signal) return epochSignal;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || epochSignal.aborted) {
    abort();
    return controller.signal;
  }
  signal.addEventListener('abort', abort, { once: true });
  epochSignal.addEventListener('abort', abort, { once: true });
  return controller.signal;
}

const http = axios.create({
  baseURL: API_BASE,
  // The session cookie (neospark_session) lives on the API origin and is sent
  // cross-origin only with credentials enabled. This is what carries login
  // state across astro-site → chat and across browser sessions.
  withCredentials: true,
});

http.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Unwrap the axios envelope so callers get the payload directly.
http.interceptors.response.use(
  (res) => res.data,
  async (err) => {
    // The token in localStorage outlives the backend session it was minted for.
    // When the backend sees a Bearer header it validates that instead of the
    // session cookie, so a revoked/expired token 401s every call — including the
    // fresh cookie set by the Google OAuth round trip, which makes the app bounce
    // straight back to "please log in". Drop the dead token and replay once with
    // cookies only.
    const config = err?.config as (InternalAxiosRequestConfig & { __retriedWithoutToken?: boolean }) | undefined;
    const status = err?.response?.status as number | undefined;
    if (status === 401 && config && !config.__retriedWithoutToken && config.headers?.Authorization) {
      clearToken();
      const headers = AxiosHeaders.from(config.headers);
      headers.delete('Authorization');
      const retryConfig = {
        ...config,
        headers,
        __retriedWithoutToken: true,
      } as InternalAxiosRequestConfig & { __retriedWithoutToken?: boolean };
      return http.request(retryConfig);
    }
    return Promise.reject(err);
  },
);

/* --------------------------------------------------------------- auth -- */

export async function sendEmailCode(email: string, turnstileToken?: string | null): Promise<void> {
  await http.post('/auth/email/send-code', { email, turnstile_token: turnstileToken ?? null });
}

export async function emailLogin(
  email: string,
  code: string,
  turnstileToken?: string | null,
): Promise<void> {
  // 先清掉旧账号的本地 Bearer，防止登录与铸 token 请求被后端按旧 Bearer 身份处理。
  clearToken();
  await http.post('/auth/email/login', {
    email,
    code,
    referral_code: null,
    turnstile_token: turnstileToken ?? null,
  });
  clearToken();
  await mintAccessToken();
}

async function fetchMe(): Promise<UserInfo> {
  const res = (await http.get('/auth/me')) as { data?: UserInfo };
  if (!res?.data) throw new Error('Unexpected /auth/me response');
  return res.data;
}

export async function getMe(): Promise<UserInfo> {
  return fetchMe();
}

/**
 * Cookie-only /auth/me (no Authorization header). The bearer token in
 * localStorage can outlive an account switch made in another subdomain tab,
 * and the backend prefers bearer over the shared session cookie — so cookie
 * identity is the source of truth when checking for cross-tab account changes.
 * Returns null when there is no cookie session (401/403); throws on network errors.
 */
export async function getMeFromCookie(): Promise<UserInfo | null> {
  const res = await fetch(`${API_BASE}/auth/me`, { credentials: 'include' });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  const payload = (await res.json()) as unknown;
  const info =
    payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data?: UserInfo }).data
      : (payload as UserInfo);
  return info ?? null;
}

/** Update the signed-in user's display name / avatar / bio. */
export async function updateProfile(body: {
  name?: string | null;
  avatar_url?: string | null;
  bio?: string | null;
}): Promise<UserInfo | null> {
  const res = (await http.patch('/auth/me', body)) as { data?: UserInfo };
  return res?.data ?? null;
}

/** Disconnect a linked social account; returns the updated user. */
export async function disconnectSocial(provider: string): Promise<UserInfo | null> {
  const res = (await http.delete(`/auth/social/${provider}`)) as { data?: UserInfo };
  return res?.data ?? null;
}

/** Browser navigation URL that starts the OAuth connect flow for a provider. */
export function socialConnectUrl(provider: string): string {
  const next = `${window.location.origin}/user`;
  const params = new URLSearchParams({ next });
  return `${API_BASE}/auth/social/${provider}/connect?${params.toString()}`;
}

/** Upload an image to storage and return its absolute URL (used for avatars). */
export async function uploadAvatar(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  form.append('file_type', 'image');
  const res = (await http.post('/storage/upload', form)) as unknown as { data?: { url?: string } };
  return absolutizeUrl(res?.data?.url ?? '');
}

export async function mintAccessToken(): Promise<string | null> {
  try {
    const res = (await http.post('/auth/access-token')) as { access_token?: string };
    if (res?.access_token) setToken(res.access_token);
    return res?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  try {
    // 不带本地 Bearer 调退出：后端按 Cookie session 撤销，避免误撤其他会话。
    await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
  } catch {
    // even if the backend is unreachable, clear local state
  }
  clearToken();
  invalidateSessionRequests();
}

export function googleLoginUrl(next = '/'): string {
  const target = /^https?:\/\//.test(next) ? next : `${window.location.origin}${next}`;
  const params = new URLSearchParams({ next: target });
  return `${API_BASE}/auth/google/login?${params.toString()}`;
}

/* ------------------------------------------------------------ catalogue -- */

interface BackendSkill {
  id: string;
  name: string;
  description?: string;
  is_active?: boolean;
  owner_id?: number | null;
  execution_mode?: string;
  preview?: string | null;
  previews?: string[] | null;
  output?: string;
  category?: string;
  detail?: SkillDetail | null;
  rating_avg?: number | null;
  rating_count?: number;
  comment_count?: number;
  installs?: number;
}

function toSkill(s: BackendSkill): Skill {
  return {
    id: s.id,
    name: s.name,
    description: s.description ?? '',
    emoji: emojiFor(s.id),
    ownerId: s.owner_id ?? null,
    isActive: s.is_active ?? true,
    executionMode: s.execution_mode,
    preview: s.preview ?? s.previews?.[0] ?? null,
    previews: s.previews ?? (s.preview ? [s.preview] : []),
    output: s.output,
    category: s.category,
    detail: s.detail ?? null,
    ratingAvg: s.rating_avg ?? null,
    ratingCount: s.rating_count ?? 0,
    commentCount: s.comment_count ?? 0,
    installs: s.installs ?? 0,
  };
}

export async function listSkills(): Promise<Skill[]> {
  const res = (await http.get('/agents/skills')) as unknown;
  const arr = Array.isArray(res) ? (res as BackendSkill[]) : (res as { data?: BackendSkill[] })?.data;
  return (arr ?? []).map(toSkill);
}

/** The signed-in user's own Skill submissions, newest first (backend caps at 50). */
export async function listMySkillSubmissions(): Promise<SkillSubmissionItem[]> {
  const res = (await http.get('/skills/submissions/mine')) as { items?: SkillSubmissionItem[] };
  return res?.items ?? [];
}

/* ------------------------------------------------------- skill pricing -- */

/** Quote the selected Skills: fee, free quota and the hold a run would place. */
export async function previewSkillPricing(
  skillIds: string[],
  model?: string,
): Promise<SkillPricingPreview | null> {
  if (skillIds.length === 0) return null;
  const res = (await http.post('/agents/skills/pricing/batch', {
    skill_ids: skillIds,
    model: model || null,
  })) as unknown as SkillPricingPreview;
  return res ?? null;
}

/** My settled invocations, newest first. */
export async function listSkillInvocations(
  limit = 20,
  offset = 0,
): Promise<{ invocations: SkillBilling[]; total: number }> {
  const res = (await http.get('/agents/skills/invocations', {
    params: { limit, offset },
  })) as unknown as { invocations?: SkillBilling[]; total?: number };
  return { invocations: res?.invocations ?? [], total: res?.total ?? 0 };
}

export type CreditFeedbackCategory = 'charge_dispute' | 'credit_missing' | 'other';

export async function submitCreditFeedback(payload: {
  category: CreditFeedbackCategory;
  description: string;
  invocation_id?: number | null;
  context_note?: string | null;
}): Promise<{ id: number; status: string }> {
  return (await http.post('/billing/credit-feedback', payload)) as unknown as {
    id: number;
    status: string;
  };
}

/** One run's full split: per-Skill fees and internal image/video asset entries. */
export async function getSkillInvocation(
  invocationId: number,
): Promise<SkillInvocationDetail> {
  const res = (await http.get(
    `/agents/skills/invocations/${invocationId}`,
  )) as unknown as SkillInvocationDetail;
  return res;
}

/* ------------------------------------------------------- skill reviews -- */

export async function listSkillReviews(
  skillId: string,
  params: { sort?: 'newest' | 'rating'; offset?: number; limit?: number } = {},
): Promise<SkillReviewsSummary> {
  const res = (await http.get(`/agents/skills/${encodeURIComponent(skillId)}/reviews`, {
    params: { sort: params.sort ?? 'newest', offset: params.offset ?? 0, limit: params.limit ?? 10 },
  })) as { data?: SkillReviewsSummary };
  if (!res?.data) throw new Error('Unexpected /skills/{id}/reviews response');
  return res.data;
}

/** Create or update your review. Backend requires a real prior use of the Skill. */
export async function saveSkillReview(
  skillId: string,
  body: { rating?: number | null; comment?: string | null },
): Promise<void> {
  await http.put(`/agents/skills/${encodeURIComponent(skillId)}/reviews`, body);
}

export async function deleteSkillReview(skillId: string, reviewId: number): Promise<void> {
  await http.delete(`/agents/skills/${encodeURIComponent(skillId)}/reviews/${reviewId}`);
}

/** Human-readable code for a review-gating 403 (`usage_required` / `owner_cannot_review`). */
export function reviewErrorCode(err: unknown): string | null {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : null;
}

/* ---------------------------------------------------------- skill admin -- */

/**
 * Download a Skill's client package: by default a native Claude Code / Codex
 * skill (SKILL.md + installers) that calls this Skill's MCP tool, with a key
 * scoped to this one Skill. `format: 'mcp'` returns the legacy pure-MCP config
 * bundle. The backend rotates the key on every download, so this is a live
 * request each time — never a cached link.
 */
export async function downloadSkillBundle(
  skillId: string,
  format: 'skill' | 'mcp' = 'skill',
): Promise<Blob> {
  return (await http.get(`/agents/skills/${encodeURIComponent(skillId)}/mcp-bundle`, {
    params: { format },
    responseType: 'blob',
  })) as unknown as Blob;
}

/** Rename / re-describe a skill, or update its output, category and detail page. Owner or admin only. */
export async function updateSkill(
  skillId: string,
  body: {
    name?: string;
    description?: string;
    output?: string;
    category?: string;
    detail?: SkillDetail | null;
  },
): Promise<void> {
  await http.patch(`/agents/skills/${encodeURIComponent(skillId)}`, body);
}

/** Enable / disable a skill. Owner or admin only. */
export async function updateSkillStatus(skillId: string, isActive: boolean): Promise<void> {
  await http.patch(`/agents/skills/${encodeURIComponent(skillId)}/status`, { is_active: isActive });
}

/** Replace the preview images (the first one is the cover). Owner or admin only. */
export async function updateSkillImages(
  skillId: string,
  files: File[],
): Promise<{ preview_image: string; preview_images: string[] }> {
  const form = new FormData();
  for (const file of files) form.append('preview_image', file, file.name);
  return (await http.patch(`/agents/skills/${encodeURIComponent(skillId)}/images`, form)) as {
    preview_image: string;
    preview_images: string[];
  };
}

/** Delete a skill. Owner or admin only. */
export async function deleteSkill(skillId: string): Promise<void> {
  await http.delete(`/agents/skills/${encodeURIComponent(skillId)}`);
}

/* -------------------------------------------------------------- api keys -- */

export async function listApiKeys(includeInactive = false): Promise<ApiKeyListData> {
  const res = (await http.get('/api-keys', { params: { include_inactive: includeInactive } })) as {
    data?: ApiKeyListData;
  };
  return res?.data ?? { items: [], total: 0, active_count: 0, expired_count: 0 };
}

export async function createApiKey(
  name: string,
  expiresDays: number | null,
): Promise<CreatedApiKey | null> {
  const res = (await http.post('/api-keys', { name, expires_days: expiresDays })) as {
    data?: { key?: CreatedApiKey };
  };
  return res?.data?.key ?? null;
}

export async function updateApiKey(
  keyId: number,
  body: { name?: string; is_active?: boolean },
): Promise<void> {
  await http.put(`/api-keys/${keyId}`, body);
}

export async function deleteApiKey(keyId: number): Promise<void> {
  await http.delete(`/api-keys/${keyId}`);
}

export async function listModels(): Promise<ModelOption[]> {
  const res = (await http.get('/agents/models')) as unknown as { data?: ModelOption[] };
  return res?.data ?? [];
}

/* ------------------------------------------------------------- billing -- */

export async function getBillingState(): Promise<BillingState> {
  const res = (await http.get('/billing/state')) as unknown as BillingState;
  return res ?? { user: null, subscription: null };
}

export async function getBalance(): Promise<BalanceInfo> {
  return (await http.get('/balance/balance')) as unknown as BalanceInfo;
}

/* ------------------------------------------------------------- creator -- */

export async function getCreatorAccount(): Promise<CreatorAccount | null> {
  const res = (await http.get('/creator/account')) as unknown as { data?: CreatorAccount };
  return res?.data ?? null;
}

export async function getCreatorEarnings(limit = 8): Promise<CreatorLedgerEntry[]> {
  const res = (await http.get('/creator/earnings', { params: { limit } })) as unknown as {
    data?: { earnings?: CreatorLedgerEntry[] };
  };
  return res?.data?.earnings ?? [];
}

export async function createCheckout(plan: string, interval: string): Promise<string> {
  const res = (await http.post('/billing/checkout', { plan, interval })) as unknown as { url?: string };
  if (!res?.url) throw new Error('No checkout URL returned');
  return res.url;
}

export async function getBillingPortal(): Promise<string> {
  const res = (await http.post('/billing/portal')) as unknown as { url?: string };
  if (!res?.url) throw new Error('No portal URL returned');
  return res.url;
}

export async function getBillingHistory(
  options: { limit?: number; offset?: number; type?: string } = {},
): Promise<{ transactions: PointTransaction[]; total: number }> {
  const { limit = 50, offset = 0, type } = options;
  const params: Record<string, unknown> = { limit, offset };
  if (type) params.type = type;
  const res = (await http.get('/drawing/billing/history', { params })) as unknown as {
    data?: { transactions?: PointTransaction[]; total?: number };
  };
  return {
    transactions: res?.data?.transactions ?? [],
    total: res?.data?.total ?? 0,
  };
}

export interface CancelSubscriptionResult {
  subscriptionId: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  refundAmount?: number | null;
  refundReason?: string | null;
  refundId?: string | null;
}

export async function cancelSubscription(immediately: boolean): Promise<CancelSubscriptionResult> {
  return (await http.post('/billing/cancel-subscription', { immediately })) as unknown as CancelSubscriptionResult;
}

/* ------------------------------------------------------------- history -- */

interface BackendSession {
  session_id: string;
  title?: string;
  skill_ids?: string[];
  model?: string | null;
  thinking_depth?: ThinkingDepth | null;
  updated_at?: string;
  pinned?: boolean;
}

interface BackendBlock {
  type?: string;
  url?: string;
  filename?: string;
  mime?: string;
  source?: string;
}

interface BackendMessage {
  message_id: string;
  role: string;
  content: string;
  created_at?: string;
  metadata?: { blocks?: BackendBlock[]; billing?: SkillBilling | null } | null;
}

export async function listSessions(): Promise<Session[]> {
  const res = (await http.get('/agents/sessions')) as unknown as { sessions?: BackendSession[] };
  return (res?.sessions ?? []).map((s) => ({
    id: s.session_id,
    title: s.title || 'New chat',
    skillIds: s.skill_ids ?? [],
    model: s.model ?? null,
    thinkingDepth: s.thinking_depth ?? null,
    pinned: Boolean(s.pinned),
    updatedAt: s.updated_at ? new Date(s.updated_at).getTime() : Date.now(),
  }));
}

function mapBackendMessage(m: BackendMessage): import('../types').Message {
  const media = (m.metadata?.blocks ?? []).flatMap((block) => {
    if (!block.url) return [];
    if (block.type !== 'image' && block.type !== 'video' && block.type !== 'file') return [];
    return [
      {
        type: block.type,
        url: absolutizeUrl(block.url),
        filename: block.filename || undefined,
        mime: block.mime || undefined,
        source: block.source || undefined,
      } as MediaBlock,
    ];
  });
  return {
    id: m.message_id,
    role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
    content: absolutizeMarkdownLinks(m.content || ''),
    ...(media.length > 0 ? { media } : {}),
    ...(m.metadata?.billing ? { billing: m.metadata.billing } : {}),
    createdAt: m.created_at ? new Date(m.created_at).getTime() : Date.now(),
  };
}

export async function getSessionMessages(sessionId: string): Promise<import('../types').Message[]> {
  const res = (await http.get(`/agents/sessions/${sessionId}/messages`)) as unknown as {
    messages?: BackendMessage[];
  };
  return (res?.messages ?? []).map(mapBackendMessage);
}

export async function deleteSession(sessionId: string): Promise<void> {
  await http.delete(`/agents/sessions/${encodeURIComponent(sessionId)}`);
}

export async function pinSession(sessionId: string, pinned: boolean): Promise<void> {
  await http.patch(`/agents/sessions/${encodeURIComponent(sessionId)}/pin`, { pinned });
}

export async function renameSession(sessionId: string, title: string): Promise<void> {
  await http.patch(`/agents/sessions/${encodeURIComponent(sessionId)}/title`, { title });
}

/* --------------------------------------------------------------- share -- */

export interface ShareStatus {
  shared: boolean;
  shareToken?: string;
  sharedAt?: string;
  /** Whether search engines may index the shared page. */
  indexable: boolean;
}

interface BackendShareStatus {
  shared?: boolean;
  share_token?: string | null;
  shared_at?: string | null;
  indexable?: boolean;
}

function mapShareStatus(res: BackendShareStatus): ShareStatus {
  return {
    shared: Boolean(res?.shared),
    indexable: Boolean(res?.indexable),
    ...(res?.share_token ? { shareToken: res.share_token } : {}),
    ...(res?.shared_at ? { sharedAt: res.shared_at } : {}),
  };
}

/** Enable public sharing for a session. Idempotent: returns the existing token if already shared. */
export async function shareSession(sessionId: string): Promise<ShareStatus> {
  const res = (await http.post(`/agents/sessions/${encodeURIComponent(sessionId)}/share`)) as BackendShareStatus;
  return mapShareStatus(res);
}

export async function unshareSession(sessionId: string): Promise<void> {
  await http.delete(`/agents/sessions/${encodeURIComponent(sessionId)}/share`);
}

export async function getShareStatus(sessionId: string): Promise<ShareStatus> {
  const res = (await http.get(`/agents/sessions/${encodeURIComponent(sessionId)}/share`)) as BackendShareStatus;
  return mapShareStatus(res);
}

/** Toggle search-engine indexing for a shared conversation. Owner only. */
export async function setShareIndexing(sessionId: string, indexable: boolean): Promise<ShareStatus> {
  const res = (await http.patch(`/agents/sessions/${encodeURIComponent(sessionId)}/share`, {
    indexable,
  })) as BackendShareStatus;
  return mapShareStatus(res);
}

export interface SharedView {
  title: string;
  model: string | null;
  skillIds: string[];
  indexable: boolean;
  messages: import('../types').Message[];
  total: number;
}

/** Public read-only view of a shared conversation. No auth required. */
export async function getSharedView(token: string): Promise<SharedView> {
  const res = (await http.get(`/agents/share/${encodeURIComponent(token)}`)) as unknown as {
    title?: string;
    model?: string | null;
    skill_ids?: string[];
    indexable?: boolean;
    messages?: BackendMessage[];
    total?: number;
  };
  return {
    title: res?.title || 'Shared chat',
    model: res?.model ?? null,
    skillIds: res?.skill_ids ?? [],
    indexable: Boolean(res?.indexable),
    messages: (res?.messages ?? []).map(mapBackendMessage),
    total: res?.total ?? 0,
  };
}

export interface ForkedSharedSession {
  sessionId: string;
  title: string;
  skillIds: string[];
  model: string | null;
}

/** Copy a shared conversation into the signed-in user's account. */
export async function forkSharedSession(token: string): Promise<ForkedSharedSession> {
  const res = (await http.post(`/agents/shared/${encodeURIComponent(token)}/fork`)) as {
    session_id: string;
    title?: string | null;
    skill_ids?: string[];
    model?: string | null;
  };
  return {
    sessionId: res.session_id,
    title: res.title || 'Shared chat',
    skillIds: res.skill_ids ?? [],
    model: res.model ?? null,
  };
}

/* -------------------------------------------------------------- upload -- */

export interface UploadedFile {
  uploadId: string;
  url: string;
  filename: string;
}

function detectFileType(file: File): string {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'other';
}

interface UploadEnvelope {
  data?: {
    upload_id?: string;
    url?: string;
    filename?: string;
    original_name?: string;
    session_id?: string;
    total_chunks?: number;
  };
}

// Match the platform app: files over 5MB go through the chunked upload endpoints
// (S3 multipart in production), so large videos stay under the reverse proxy's
// per-request body limit.
const CHUNK_SIZE = 5 * 1024 * 1024;
const CHUNK_UPLOAD_THRESHOLD = 5 * 1024 * 1024;
const MAX_CHUNK_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toUploadedFile(res: UploadEnvelope, fallbackName: string): UploadedFile {
  return {
    uploadId: res?.data?.upload_id ?? '',
    // The API returns a relative /uploads/... path; absolutize it so the composer
    // thumbnail (and the reference sent to the backend) points at the API origin
    // rather than the chat app's own origin.
    url: absolutizeUrl(res?.data?.url ?? ''),
    // Stored filenames are ASCII-safe; show the original name in the composer.
    filename: res?.data?.original_name ?? res?.data?.filename ?? fallbackName,
  };
}

async function uploadSingleFile(file: File, fileType: string): Promise<UploadedFile> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('file_type', fileType);
  const res = (await http.post('/storage/upload', formData)) as unknown as UploadEnvelope;
  return toUploadedFile(res, file.name);
}

async function uploadChunkedFile(file: File, fileType: string): Promise<UploadedFile> {
  const initRes = (await http.post('/storage/upload/chunk/init', {
    filename: file.name,
    content_type: file.type || 'application/octet-stream',
    file_type: fileType,
    total_size: file.size,
    chunk_size: CHUNK_SIZE,
  })) as unknown as UploadEnvelope;
  const sessionId = initRes?.data?.session_id;
  if (!sessionId) throw new Error('Failed to initialize upload');
  const totalChunks = initRes?.data?.total_chunks || Math.ceil(file.size / CHUNK_SIZE);

  try {
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const blob = file.slice(start, Math.min(file.size, start + CHUNK_SIZE));
      await uploadChunkWithRetry(sessionId, i + 1, blob);
    }
    const completeRes = (await http.post(
      `/storage/upload/chunk/${sessionId}/complete`,
    )) as unknown as UploadEnvelope;
    return toUploadedFile(completeRes, file.name);
  } catch (err) {
    // Best-effort cleanup of the unfinished server-side session.
    http.delete(`/storage/upload/chunk/${sessionId}`).catch(() => {});
    throw err;
  }
}

async function uploadChunkWithRetry(
  sessionId: string,
  chunkNumber: number,
  blob: Blob,
): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt++) {
    const formData = new FormData();
    formData.append('chunk_number', String(chunkNumber));
    formData.append('chunk', blob, `chunk_${chunkNumber}`);
    try {
      await http.post(`/storage/upload/chunk/${sessionId}`, formData);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_CHUNK_RETRIES - 1) await sleep(1000 * (attempt + 1));
    }
  }
  throw lastErr;
}

export async function uploadFile(file: File): Promise<UploadedFile> {
  const fileType = detectFileType(file);
  if (file.size <= CHUNK_UPLOAD_THRESHOLD) {
    return uploadSingleFile(file, fileType);
  }
  return uploadChunkedFile(file, fileType);
}

/* ---------------------------------------------------------- URL helpers -- */

export function absolutizeUrl(url: string): string {
  if (!url) return url;
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) return url;
  return url.startsWith('/') ? `${API_ORIGIN}${url}` : `${API_ORIGIN}/${url}`;
}

/** Rewrite relative markdown links/images in stored history to absolute URLs. */
export function absolutizeMarkdownLinks(text: string): string {
  if (!text) return text;
  return text.replace(/\]\((\/[^)\s]+)\)/g, (_m, path: string) => `](${absolutizeUrl(path)})`);
}

/* ---------------------------------------------------------- SSE chat -- */

export class ApiError extends Error {
  code?: string;
  status?: number;
  billing?: SkillBilling;

  constructor(message: string, opts: { code?: string; status?: number; billing?: SkillBilling } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = opts.code;
    this.status = opts.status;
    this.billing = opts.billing;
  }
}

function describeErrorPayload(payload: unknown): { message?: string; code?: string; billing?: SkillBilling } {
  if (typeof payload === 'string') return payload.trim() ? { message: payload } : {};
  if (Array.isArray(payload)) {
    const parts = payload.map((item) => describeErrorPayload(item).message).filter(Boolean);
    return parts.length ? { message: parts.join('; ') } : {};
  }
  if (!payload || typeof payload !== 'object') return {};
  const obj = payload as Record<string, unknown>;
  const nested = obj.detail !== undefined ? describeErrorPayload(obj.detail) : {};
  const errorNested = obj.error !== undefined && typeof obj.error === 'object' ? describeErrorPayload(obj.error) : {};
  const pick = (...values: unknown[]): string | undefined => {
    for (const v of values) if (typeof v === 'string' && v.trim()) return v;
    return undefined;
  };
  return {
    message:
      pick(nested.message, errorNested.message, obj.message, obj.msg, obj.error) ??
      undefined,
    code:
      pick(nested.code, errorNested.code, obj.code, obj.error_code) ??
      undefined,
    billing:
      nested.billing ??
      errorNested.billing ??
      (obj.billing && typeof obj.billing === 'object' ? (obj.billing as SkillBilling) : undefined),
  };
}

/** Normalize any thrown value (ApiError, axios error, plain Error) into a readable message. */
export function extractApiError(err: unknown): {
  message: string;
  code?: string;
  status?: number;
  billing?: SkillBilling;
} {
  if (err instanceof ApiError) {
    return { message: err.message || 'Request failed', code: err.code, status: err.status, billing: err.billing };
  }
  if (err && typeof err === 'object') {
    const e = err as { response?: { status?: number; data?: unknown }; message?: string };
    if (e.response) {
      const desc = describeErrorPayload(e.response.data);
      const message = desc.message ?? (e.response.status ? `Request failed (${e.response.status})` : 'Request failed');
      return { message, code: desc.code, status: e.response.status, billing: desc.billing };
    }
    if (typeof e.message === 'string' && e.message.trim()) return { message: e.message };
  }
  return { message: typeof err === 'string' && err.trim() ? err : 'Request failed' };
}

export interface ChatStreamErrorInfo {
  code?: string;
  billing?: SkillBilling;
}

export interface ChatStreamHandlers {
  onText: (text: string) => void;
  onMedia: (block: MediaBlock) => void;
  onConfirm?: (prompt: ConfirmPrompt) => void;
  onPlan?: (steps: PlanStep[]) => void;
  onStepDone?: (info: { completed: number; total: number }) => void;
  onDone: (payload: { content?: string; session_id?: string; billing?: SkillBilling }) => void;
  onError: (message: string, info?: ChatStreamErrorInfo) => void;
}

function parseSseEvent(
  raw: string,
  handlers: ChatStreamHandlers,
  onSession: (sessionId: string) => void,
) {
  let eventName: string | null = null;
  const dataLines: string[] = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) return;

  const dataStr = dataLines.join('\n');
  if (dataStr === '[DONE]') return;

  let data: unknown;
  try {
    data = JSON.parse(dataStr);
  } catch {
    return;
  }
  if (typeof data !== 'object' || data === null) return;

  // Named events: confirm (option cards), plan + step_done (task progress).
  if (eventName === 'confirm') {
    const c = data as Record<string, unknown>;
    handlers.onConfirm?.({
      question: String(c.question ?? ''),
      options: Array.isArray(c.options) ? c.options.map(String) : [],
    });
    return;
  }
  if (eventName === 'plan') {
    const p = data as Record<string, unknown>;
    handlers.onPlan?.(Array.isArray(p.steps) ? (p.steps as PlanStep[]) : []);
    return;
  }
  if (eventName === 'step_done') {
    const p = data as Record<string, unknown>;
    handlers.onStepDone?.({ completed: Number(p.completed ?? 0), total: Number(p.total ?? 0) });
    return;
  }
  if (eventName) return;

  const obj = data as Record<string, unknown>;
  if (obj.error) {
    const desc = describeErrorPayload(obj);
    handlers.onError(desc.message ?? 'Request failed', {
      code: desc.code,
      billing: desc.billing,
    });
    return;
  }
  if (obj.type === 'text') {
    const rawText = obj.text ?? obj.content ?? '';
    const text =
      typeof rawText === 'string' ? rawText : (describeErrorPayload(rawText).message ?? '');
    if (text) handlers.onText(text);
    return;
  }
  if (obj.type === 'image' || obj.type === 'video' || obj.type === 'file') {
    handlers.onMedia({
      type: obj.type,
      url: absolutizeUrl(String(obj.url ?? '')),
      filename: obj.filename ? String(obj.filename) : undefined,
      mime: obj.mime ? String(obj.mime) : undefined,
      source: obj.source ? String(obj.source) : undefined,
    });
    return;
  }
  // Final payload: { content, done, session_id, blocks, files, usage, billing }.
  if (obj.session_id) onSession(String(obj.session_id));
  handlers.onDone({
    content: typeof obj.content === 'string' && obj.content ? obj.content : undefined,
    session_id: obj.session_id ? String(obj.session_id) : undefined,
    billing:
      obj.billing && typeof obj.billing === 'object' ? (obj.billing as SkillBilling) : undefined,
  });
}

/**
 * Stream a Skill chat turn over SSE. Returns the resolved session_id (from the
 * `x-session-id` header or the final payload) so a new conversation can be
 * continued on the next turn.
 */
export async function chatStream(
  params: {
    skillIds: string[];
    message: string;
    sessionId?: string | null;
    model?: string;
    thinkingDepth?: ThinkingDepth | null;
    attachments?: Attachment[];
  },
  handlers: ChatStreamHandlers,
  signal?: AbortSignal,
): Promise<string | null> {
  const { skillIds, message, sessionId, model, thinkingDepth, attachments } = params;
  const isMulti = skillIds.length > 1;
  const path = isMulti ? '/agents/chat/multi/stream' : '/agents/chat/stream';
  const body: Record<string, unknown> = isMulti
    ? { skill_ids: skillIds, message }
    : { skill_id: skillIds[0], message };
  if (sessionId) body.session_id = sessionId;
  if (model) body.model_override = model;
  // Images and videos go as structured attachments so the backend can resolve
  // them (images become real vision input, videos become reference URLs).
  const mediaAttachments = (attachments ?? [])
    .filter((a) => (a.type === 'image' || a.type === 'video') && a.uploadId)
    .map((a) => ({ upload_id: a.uploadId, name: a.name }));
  if (mediaAttachments.length) body.attachments = mediaAttachments;
  // Omitted entirely means "use the model default", which is not the same as
  // the backend's low/medium/high values — send it only when the user picked one.
  if (thinkingDepth) body.thinking_depth = thinkingDepth;

  // 扣费/会话接口统一以共享 Cookie session 为身份来源，不附 localStorage 旧 Bearer。
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    signal: withSessionEpochSignal(signal),
  });

  if (!res.ok) {
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      // non-JSON body — fall through to the generic status message
    }
    const desc = describeErrorPayload(payload);
    throw new ApiError(desc.message ?? `Request failed (${res.status})`, {
      code: desc.code,
      status: res.status,
      billing: desc.billing,
    });
  }

  let finalSessionId = res.headers.get('x-session-id');

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const onSession = (sid: string) => {
    finalSessionId = sid;
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) parseSseEvent(part, handlers, onSession);
  }
  if (buffer.trim()) parseSseEvent(buffer, handlers, onSession);

  return finalSessionId;
}

export { API_BASE, API_ORIGIN };
