import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Coins, Snowflake, Tag, Wallet } from 'lucide-react';
import PageShell from '../components/PageShell';
import { CreditFeedbackButton } from '../components/CreditFeedbackButton';
import { useAuth } from '../auth/AuthContext';
import {
  absolutizeUrl,
  getBalance,
  getBillingHistory,
  getCreatorAccount,
  getCreatorEarnings,
  getSkillInvocation,
  listSkillInvocations,
} from '../lib/api';
import type {
  BalanceInfo,
  CreatorAccount,
  CreatorLedgerEntry,
  PointTransaction,
  SkillBilling,
  SkillInvocationDetail,
} from '../types';

interface SpendRow {
  key: string;
  runs: number;
  credits: number;
  refunded: number;
  freeRuns: number;
  failed: number;
}

interface CategoryRow {
  key: string;
  label: string;
  credits: number;
  count: number;
}

type LedgerType = 'skill' | 'llm' | 'image' | 'video' | 'other' | 'credits';

interface LedgerRow {
  key: string;
  type: LedgerType;
  tag: string;
  title: string;
  meta: string;
  credits: number;
  direction: 'debit' | 'credit';
  neutral?: boolean;
  failed: boolean;
  error: string | null;
  time: string | null;
  invocationId?: number;
  run?: SkillBilling;
  txn?: PointTransaction;
}

const emptySpendRow = (key: string): SpendRow => ({
  key,
  runs: 0,
  credits: 0,
  refunded: 0,
  freeRuns: 0,
  failed: 0,
});

const SPEND_PREVIEW_ROWS = 6;
const LEDGER_PREVIEW = 15;
const TXN_PAGE_SIZE = 100;
const INV_PAGE_SIZE = 20;

async function fetchInvocationDetails(
  runs: SkillBilling[],
  onDetail: (detail: SkillInvocationDetail) => void,
): Promise<void> {
  // Pull each run's split so the spend breakdown and row drill-down can
  // reuse one fetch. Three workers keep the burst off the API.
  const queue = [...runs];
  const worker = async () => {
    for (;;) {
      const run = queue.shift();
      if (!run) return;
      try {
        onDetail(await getSkillInvocation(run.invocation_id));
      } catch {
        // A missing detail only drops that run from the breakdown.
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

const LEDGER_TYPES: { key: LedgerType; label: string }[] = [
  { key: 'skill', label: 'Skill fees' },
  { key: 'llm', label: 'LLM tokens' },
  { key: 'image', label: 'Image generation' },
  { key: 'video', label: 'Video generation' },
  { key: 'other', label: 'Other compute' },
  { key: 'credits', label: 'Credits & refunds' },
];

const DEFAULT_LEDGER_FILTERS: Record<LedgerType, boolean> = {
  skill: true,
  llm: true,
  image: true,
  video: true,
  other: true,
  credits: true,
};

const DRAWING_BIZ_TYPES = new Set([
  'text_to_image',
  'image_to_image',
  'ecommerce_batch',
  'multi_ref_batch',
]);
const VIDEO_BIZ_TYPES = new Set(['video_generation', 'video_watermark_removal']);
const IMAGE_TASK_LABELS: Record<string, string> = {
  background_removal: 'Background removal',
  image_upscale: 'Image upscale',
  image_layer: 'Image layers',
};

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;
const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;

const statusText = (status: string): string => {
  if (status === 'failed') return 'failed · hold released';
  if (status === 'reserved') return 'holding credits';
  if (status === 'refunded') return 'refunded';
  return status;
};

const ledgerTagClass = (row: LedgerRow): string => {
  if (row.type === 'llm') return 'bg-orange/15 text-orange-ink';
  if (row.type === 'skill') return 'bg-ink text-surface';
  if (row.type === 'credits') {
    return row.direction === 'credit'
      ? 'bg-success-soft text-success'
      : 'bg-line-soft text-muted-2';
  }
  return 'bg-line-soft text-muted-2';
};

function LedgerAmount({ row }: { row: LedgerRow }) {
  if (row.failed) {
    return <span className="text-sm font-bold text-muted-2">failed</span>;
  }
  if (row.neutral) {
    return (
      <span className="font-mono text-xs font-semibold text-muted-2" title="Unfrozen hold — returns your own reserved credits, not new credits">
        {row.credits.toLocaleString('en-US')} unfrozen
      </span>
    );
  }
  if (row.direction === 'credit') {
    return (
      <span className="font-mono text-sm font-bold text-success">
        +{row.credits.toLocaleString('en-US')}
      </span>
    );
  }
  return (
    <span
      className={`font-mono text-sm font-bold ${
        row.credits === 0 ? 'text-muted-2' : 'text-ink'
      }`}
    >
      {row.credits === 0 ? '0' : `-${row.credits.toLocaleString('en-US')}`}
    </span>
  );
}

const earningSourceLabel = (source: string): string => {
  if (source === 'compute') return 'Compute share';
  if (source === 'skill_fee') return 'Skill fee share';
  if (source === 'payout') return 'Payout';
  return 'Adjustment';
};

const earningStatusLabel = (status: string): string => {
  if (status === 'pending') return 'Locked';
  if (status === 'available') return 'Available';
  if (status === 'reversed') return 'Reversed';
  if (status === 'paid') return 'Paid';
  return status;
};

function TransactionDetails({ details }: { details?: Record<string, unknown> | null }) {
  if (!details || typeof details !== 'object') return null;
  if (typeof details.invocation_id !== 'number') return null;
  const num = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const str = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value : undefined;
  const failed = str(details.status) === 'failed';
  const refunded = num(details.refunded_credits);
  const parts: string[] = [];
  if (str(details.model)) parts.push(`Model ${str(details.model)}`);
  parts.push(`Skill fee ${num(details.skill_fee_credits).toLocaleString('en-US')}`);
  parts.push(
    `Tokens ${num(details.token_credits).toLocaleString('en-US')} (in ${num(details.input_tokens).toLocaleString('en-US')} / out ${num(details.output_tokens).toLocaleString('en-US')})`,
  );
  parts.push(
    `Assets ${num(details.asset_credits).toLocaleString('en-US')} (${num(details.asset_item_count)})`,
  );
  if (refunded > 0) parts.push(`Refunded ${refunded.toLocaleString('en-US')}`);
  return (
    <div className="mt-1 space-y-0.5 text-xs text-muted-2">
      <div className="flex flex-wrap gap-x-2 gap-y-0.5">
        <span className="font-medium text-ink-2">Run #{details.invocation_id}</span>
        {parts.map((part) => (
          <span key={part}>{part}</span>
        ))}
        {failed ? (
          <span className="font-semibold text-danger">
            failed{str(details.error_code) ? ` (${str(details.error_code)})` : ''} · net charge 0
          </span>
        ) : null}
      </div>
      {str(details.request_id) ? <div>Request {str(details.request_id)}</div> : null}
    </div>
  );
}

function TaskDetails({ txn }: { txn: PointTransaction }) {
  const details = txn.details;
  if (!details || typeof details !== 'object') {
    return (
      <div className="space-y-0.5 text-muted-2">
        {txn.description ? <div>{txn.description}</div> : null}
        <div>
          Task {txn.biz_type}
          {txn.biz_id ? ` #${txn.biz_id}` : ''} · balance after{' '}
          {txn.total_points_after.toLocaleString('en-US')}
        </div>
      </div>
    );
  }
  const facts: string[] = [];
  const provider = asString(details.provider);
  if (provider) facts.push(provider);
  const resolution = asString(details.resolution) || asString(details.target_resolution);
  if (resolution) facts.push(resolution);
  const ratio = asString(details.aspect_ratio) || asString(details.ratio);
  if (ratio) facts.push(ratio);
  const width = asNumber(details.width);
  const height = asNumber(details.height);
  if (width && height) facts.push(`${width}×${height}`);
  const duration = asNumber(details.duration) ?? asNumber(details.video_duration);
  if (duration) facts.push(`${duration}s`);
  const numImages = asNumber(details.num_images);
  if (numImages && numImages > 1) facts.push(`${numImages} images`);
  const outputFormat = asString(details.output_format);
  if (outputFormat) facts.push(outputFormat);
  const numLayers = asNumber(details.num_layers);
  if (numLayers) facts.push(`${numLayers} layers`);
  const status = asString(details.status);
  const error = asString(details.error_msg);
  const prompt = asString(details.prompt);
  const negative = asString(details.negative_prompt);
  const sourceVideo = asString(details.source_video_url) || asString(details.source_video_path);
  const videoUrl = asString(details.video_url) || asString(details.result_video_url);
  const resultUrl = asString(details.result_url) || asString(details.source_image_path);
  const rawImages = details.result_image_urls;
  const images = Array.isArray(rawImages)
    ? rawImages.filter((url): url is string => typeof url === 'string' && url.length > 0)
    : [];
  return (
    <div className="space-y-1.5 text-muted-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {facts.map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
        {status ? (
          <span className={status === 'failed' ? 'font-semibold text-danger' : ''}>
            status {status}
          </span>
        ) : null}
        {error ? <span className="font-semibold text-danger">{error}</span> : null}
        <span>Balance after {txn.total_points_after.toLocaleString('en-US')}</span>
      </div>
      {prompt ? <p className="whitespace-pre-wrap break-words text-ink-2">{prompt}</p> : null}
      {negative ? <p className="break-words">Negative: {negative}</p> : null}
      {sourceVideo ? (
        <p className="truncate">
          Source:{' '}
          <a
            href={absolutizeUrl(sourceVideo)}
            target="_blank"
            rel="noreferrer"
            className="underline hover:text-ink"
          >
            {sourceVideo}
          </a>
        </p>
      ) : null}
      {images.length > 0 ? (
        <div className="flex flex-wrap gap-2 pt-1">
          {images.slice(0, 4).map((url) => (
            <a key={url} href={absolutizeUrl(url)} target="_blank" rel="noreferrer">
              <img
                src={absolutizeUrl(url)}
                alt=""
                loading="lazy"
                className="h-16 w-16 rounded-lg border border-line object-cover"
              />
            </a>
          ))}
        </div>
      ) : null}
      {videoUrl ? (
        <a
          href={absolutizeUrl(videoUrl)}
          target="_blank"
          rel="noreferrer"
          className="inline-block font-semibold text-orange-ink underline"
        >
          Open video
        </a>
      ) : null}
      {resultUrl ? (
        <a
          href={absolutizeUrl(resultUrl)}
          target="_blank"
          rel="noreferrer"
          className="inline-block font-semibold text-orange-ink underline"
        >
          Open result
        </a>
      ) : null}
      <div>
        Task {txn.biz_type}
        {txn.biz_id ? ` #${txn.biz_id}` : ''}
      </div>
    </div>
  );
}

function SpendTable({ title, rows, empty }: { title: string; rows: SpendRow[]; empty: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
      <div className="text-xs font-bold uppercase tracking-[0.12em] text-muted-2">{title}</div>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{empty}</p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-line-soft">
            {rows.slice(0, SPEND_PREVIEW_ROWS).map((row) => (
              <li key={row.key} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                <span className="min-w-0 truncate text-ink-2">{row.key}</span>
                <span className="flex-none text-right text-xs text-muted-2">
                  {row.credits.toLocaleString('en-US')} cr
                  {row.freeRuns > 0 ? ` · ${row.freeRuns} free` : ''}
                  {row.failed > 0 ? ` · ${row.failed} failed` : ''}
                </span>
              </li>
            ))}
          </ul>
          {rows.length > SPEND_PREVIEW_ROWS && (
            <div className="mt-1 text-right text-micro font-semibold uppercase tracking-[0.08em] text-muted-2">
              +{rows.length - SPEND_PREVIEW_ROWS} more
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function BalancePage({ onBack, onOpenNav }: { onBack: () => void; onOpenNav: () => void }) {
  const { user, isLoading: authLoading, openLogin } = useAuth();
  const userId = user?.id ?? null;
  const [balance, setBalance] = useState<BalanceInfo | null>(null);
  const [balanceStatus, setBalanceStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadTick, setReloadTick] = useState(0);
  const [transactions, setTransactions] = useState<PointTransaction[]>([]);
  const [txnTotal, setTxnTotal] = useState(0);
  const [txnOffset, setTxnOffset] = useState(0);
  const [txnLoading, setTxnLoading] = useState(false);
  const [invocations, setInvocations] = useState<SkillBilling[]>([]);
  const [invTotal, setInvTotal] = useState(0);
  const [invOffset, setInvOffset] = useState(0);
  const [invLoading, setInvLoading] = useState(false);
  const [details, setDetails] = useState<Record<number, SkillInvocationDetail>>({});
  const [openRowKey, setOpenRowKey] = useState<string | null>(null);
  const [creator, setCreator] = useState<CreatorAccount | null>(null);
  const [earnings, setEarnings] = useState<CreatorLedgerEntry[]>([]);
  const [showAllLedger, setShowAllLedger] = useState(false);
  const [ledgerFilters, setLedgerFilters] =
    useState<Record<LedgerType, boolean>>(DEFAULT_LEDGER_FILTERS);

  useEffect(() => {
    if (!userId) {
      setBalance(null);
      setBalanceStatus('loading');
      setTransactions([]);
      setTxnTotal(0);
      setTxnOffset(0);
      setTxnLoading(false);
      setInvocations([]);
      setInvTotal(0);
      setInvOffset(0);
      setInvLoading(false);
      setDetails({});
      setCreator(null);
      setEarnings([]);
      return;
    }
    let cancelled = false;
    setBalance(null);
    setBalanceStatus('loading');
    setTransactions([]);
    setTxnTotal(0);
    setTxnOffset(0);
    setTxnLoading(false);
    setInvocations([]);
    setInvTotal(0);
    setInvOffset(0);
    setInvLoading(false);
    setDetails({});
    setCreator(null);
    setEarnings([]);
    getBalance()
      .then((res) => {
        if (cancelled) return;
        setBalance(res);
        setBalanceStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setBalanceStatus('error');
      });
    getBillingHistory({ limit: TXN_PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (cancelled) return;
        setTransactions(res.transactions);
        setTxnTotal(res.total);
        setTxnOffset(res.transactions.length);
      })
      .catch(() => {});
    getCreatorAccount().then(setCreator).catch(() => {});
    getCreatorEarnings().then(setEarnings).catch(() => {});
    listSkillInvocations(INV_PAGE_SIZE, 0)
      .then((res) => {
        if (cancelled) return;
        setInvocations(res.invocations);
        setInvTotal(res.total);
        setInvOffset(res.invocations.length);
        void fetchInvocationDetails(res.invocations, (detail) => {
          if (cancelled) return;
          setDetails((prev) => ({ ...prev, [detail.invocation_id]: detail }));
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, reloadTick]);

  const mergeDetail = (detail: SkillInvocationDetail) => {
    setDetails((prev) => ({ ...prev, [detail.invocation_id]: detail }));
  };

  const loadMoreTransactions = async () => {
    if (txnLoading || txnOffset >= txnTotal) return;
    setTxnLoading(true);
    try {
      const res = await getBillingHistory({ limit: TXN_PAGE_SIZE, offset: txnOffset });
      setTransactions((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        return [...prev, ...res.transactions.filter((t) => !seen.has(t.id))];
      });
      setTxnTotal(res.total);
      setTxnOffset((prev) =>
        res.transactions.length === 0 ? res.total : prev + res.transactions.length,
      );
    } catch {
      // Keep what is already loaded; the button stays for a retry.
    } finally {
      setTxnLoading(false);
    }
  };

  const loadMoreInvocations = async () => {
    if (invLoading || invOffset >= invTotal) return;
    setInvLoading(true);
    try {
      const res = await listSkillInvocations(INV_PAGE_SIZE, invOffset);
      setInvocations((prev) => {
        const seen = new Set(prev.map((run) => run.invocation_id));
        return [...prev, ...res.invocations.filter((run) => !seen.has(run.invocation_id))];
      });
      setInvTotal(res.total);
      setInvOffset((prev) =>
        res.invocations.length === 0 ? res.total : prev + res.invocations.length,
      );
      await fetchInvocationDetails(res.invocations, mergeDetail);
    } catch {
      // Keep what is already loaded; the button stays for a retry.
    } finally {
      setInvLoading(false);
    }
  };

  const loadMoreLedger = async () => {
    await Promise.all([
      txnOffset < txnTotal ? loadMoreTransactions() : Promise.resolve(),
      invOffset < invTotal ? loadMoreInvocations() : Promise.resolve(),
    ]);
  };

  const hasMoreHistory = txnOffset < txnTotal || invOffset < invTotal;

  const spend = useMemo(() => {
    const skills = new Map<string, SpendRow>();
    const assets = new Map<string, SpendRow>();
    const llmModels = new Map<string, SpendRow>();
    const imageModels = new Map<string, SpendRow>();
    const videoModels = new Map<string, SpendRow>();
    const otherModels = new Map<string, SpendRow>();
    const categories = new Map<string, CategoryRow>();
    const seen = new Set<string>();
    const bumpCategory = (key: string, label: string): CategoryRow => {
      let row = categories.get(key);
      if (!row) {
        row = { key, label, credits: 0, count: 0 };
        categories.set(key, row);
      }
      return row;
    };
    const bump = (map: Map<string, SpendRow>, key: string): SpendRow => {
      let row = map.get(key);
      if (!row) {
        row = emptySpendRow(key);
        map.set(key, row);
      }
      return row;
    };
    for (const run of invocations) {
      const detail = details[run.invocation_id];
      if (!detail) continue;
      for (const line of detail.skills) {
        const key = line.skill_id;
        const marker = `${run.invocation_id}:${key}`;
        if (!seen.has(marker)) {
          seen.add(marker);
          bump(skills, key).runs += 1;
        }
        const row = bump(skills, key);
        row.credits += line.skill_fee_credits;
        row.refunded += line.refunded_credits;
        if (line.free_quota_applied) row.freeRuns += 1;
      }
      for (const asset of detail.assets) {
        const row = bump(assets, asset.asset_type || 'unknown');
        row.runs += 1;
        row.credits += asset.credits;
        if (asset.status === 'failed') row.failed += 1;
        // Split asset spend into image vs video generation; the rest
        // (bg removal / layer / upscale / angles) is grouped as other compute.
        const catKey =
          asset.asset_type === 'image' || asset.asset_type === 'video' ? asset.asset_type : 'other';
        const catLabel =
          catKey === 'image'
            ? 'Image generation'
            : catKey === 'video'
              ? 'Video generation'
              : 'Other compute';
        const cat = bumpCategory(catKey, catLabel);
        cat.credits += asset.credits;
        cat.count += asset.quantity > 0 ? asset.quantity : 1;
        const modelLabel = [asset.provider, asset.model].filter(Boolean).join(' · ') || 'Unknown';
        const modelMap =
          catKey === 'image' ? imageModels : catKey === 'video' ? videoModels : otherModels;
        const modelRow = bump(modelMap, modelLabel);
        modelRow.credits += asset.credits;
        modelRow.runs += 1;
      }
      if (detail.token_credits > 0) {
        const row = bump(llmModels, detail.model || 'Unknown');
        row.credits += detail.token_credits;
        row.runs += 1;
        const llm = bumpCategory('llm', 'LLM calls (tokens)');
        llm.credits += detail.token_credits;
        llm.count += 1;
      }
    }
    const sorted = (map: Map<string, SpendRow>) =>
      [...map.values()].sort((a, b) => b.credits - a.credits);
    const categoryOrder = ['image', 'video', 'llm', 'other'];
    const categoryRows = categoryOrder
      .map((key) => categories.get(key))
      .filter((row): row is CategoryRow => Boolean(row));
    return {
      skills: sorted(skills),
      assets: sorted(assets),
      llmModels: sorted(llmModels),
      imageModels: sorted(imageModels),
      videoModels: sorted(videoModels),
      otherModels: sorted(otherModels),
      categories: categoryRows,
    };
  }, [invocations, details]);

  const ledger = useMemo((): LedgerRow[] => {
    const rows: LedgerRow[] = [];

    const parseInvocationId = (t: PointTransaction): number | null => {
      const txnDetails = t.details ?? {};
      const fromDetails = asNumber(txnDetails.invocation_id);
      if (fromDetails !== undefined) return fromDetails;
      if (t.biz_id && /^\d+$/.test(t.biz_id)) return Number(t.biz_id);
      return null;
    };

    // Skill consume transactions carry the run time before per-run details load
    // (the list endpoint omits created_at), so use them to place rows by call time.
    const skillTxnTime = new Map<number, string>();
    for (const t of transactions) {
      if (t.biz_type !== 'skill_invoke' || t.type !== 'consume') continue;
      const invId = parseInvocationId(t);
      if (invId !== null && t.created_at && !skillTxnTime.has(invId)) {
        skillTxnTime.set(invId, t.created_at);
      }
    }

    const listedRunIds = new Set<number>(invocations.map((run) => run.invocation_id));

    for (const run of invocations) {
      const detail = details[run.invocation_id];
      const runTime =
        skillTxnTime.get(run.invocation_id) || detail?.settled_at || detail?.created_at || null;
      const failed = run.status === 'failed';
      const skillCredits = failed ? 0 : Math.max(0, run.skill_fee_credits - run.refunded_credits);
      const title =
        run.skill_count > 1
          ? `${run.skill_count} Skills`
          : run.skill_id || detail?.skills?.[0]?.skill_id || 'Skill run';
      const statusLabel = failed
        ? `${statusText(run.status)}${detail?.error_code ? ` (${detail.error_code})` : ''}`
        : statusText(run.status);
      const metaParts = [
        statusLabel,
        `skill fee ${skillCredits.toLocaleString('en-US')}`,
      ];
      if (run.refunded_credits > 0) {
        metaParts.push(`refunded ${run.refunded_credits.toLocaleString('en-US')}`);
      }
      metaParts.push(`run #${run.invocation_id}`);
      rows.push({
        key: `skill:${run.invocation_id}`,
        type: 'skill',
        tag: 'Skill',
        title,
        meta: metaParts.join(' · '),
        credits: skillCredits,
        direction: 'debit',
        failed,
        error: detail?.error_code ?? null,
        time: runTime,
        invocationId: run.invocation_id,
        run,
      });

      if (!detail) continue;

      const detailTime = detail.settled_at || detail.created_at || runTime;

      if (detail.token_credits > 0) {
        const llmMetaParts = [
          `in ${detail.input_tokens.toLocaleString('en-US')} / out ${detail.output_tokens.toLocaleString('en-US')} tokens`,
          `run #${detail.invocation_id}`,
        ];
        if (detail.error_code) llmMetaParts.push(`failed (${detail.error_code})`);
        rows.push({
          key: `llm:${detail.invocation_id}`,
          type: 'llm',
          tag: 'LLM',
          title: detail.model || 'Unknown model',
          meta: llmMetaParts.join(' · '),
          credits: detail.token_credits,
          direction: 'debit',
          failed: Boolean(detail.error_code),
          error: detail.error_code,
          time: detailTime,
          invocationId: detail.invocation_id,
        });
      }

      for (const asset of detail.assets) {
        const assetType: LedgerType =
          asset.asset_type === 'image'
            ? 'image'
            : asset.asset_type === 'video'
              ? 'video'
              : 'other';
        const assetFailed = asset.status === 'failed';
        const assetMetaParts = [
          asset.quantity > 1
            ? `${asset.unit_credits} cr × ${asset.quantity}`
            : `${asset.unit_credits} cr each`,
          `run #${detail.invocation_id}`,
        ];
        if (assetFailed) {
          assetMetaParts.push(`failed${asset.error_code ? ` (${asset.error_code})` : ''}`);
        }
        rows.push({
          key: `asset:${asset.id}`,
          type: assetType,
          tag: asset.asset_type || 'asset',
          title:
            [asset.provider, asset.model].filter(Boolean).join(' · ') ||
            asset.asset_type ||
            'Unknown model',
          meta: assetMetaParts.join(' · '),
          credits: assetFailed ? 0 : asset.credits,
          direction: 'debit',
          failed: assetFailed,
          error: asset.error_code,
          time: asset.completed_at || asset.created_at || detailTime,
          invocationId: detail.invocation_id,
        });
      }
    }

    for (const t of transactions) {
      const txnDetails: Record<string, unknown> =
        t.details && typeof t.details === 'object' ? t.details : {};
      const bizType = t.biz_type || '';

      if (t.type === 'consume' && bizType === 'skill_invoke') {
        const invId = parseInvocationId(t);
        if (invId !== null && listedRunIds.has(invId)) continue;
        const failed = asString(txnDetails.status) === 'failed';
        const error = asString(txnDetails.error_code) ?? null;
        const skillCount = asNumber(txnDetails.skill_count) ?? 1;
        const skillId = asString(txnDetails.skill_id);
        const title = skillId
          ? skillCount > 1
            ? `${skillCount} Skills`
            : skillId
          : invId !== null
            ? `Run #${invId}`
            : 'Skill run';
        const metaParts: string[] = [];
        const model = asString(txnDetails.model);
        if (model) metaParts.push(model);
        if (failed) metaParts.push(`failed${error ? ` (${error})` : ''} · net charge 0`);
        const requestId = asString(txnDetails.request_id);
        if (requestId) metaParts.push(`request ${requestId}`);
        rows.push({
          key: `txn:${t.id}`,
          type: 'skill',
          tag: 'Skill',
          title,
          meta: metaParts.join(' · ') || t.description || 'Skill run',
          credits: failed ? 0 : Math.abs(t.points),
          direction: 'debit',
          failed,
          error,
          time: t.created_at,
          txn: t,
        });
        continue;
      }

      if (
        t.type === 'consume' &&
        (DRAWING_BIZ_TYPES.has(bizType) ||
          VIDEO_BIZ_TYPES.has(bizType) ||
          bizType in IMAGE_TASK_LABELS)
      ) {
        const failed = asString(txnDetails.status) === 'failed';
        const error = asString(txnDetails.error_msg) ?? null;
        let rowType: LedgerType;
        let tag: string;
        let title: string;
        const metaParts: string[] = [];
        if (DRAWING_BIZ_TYPES.has(bizType)) {
          rowType = 'image';
          tag = 'Image';
          title = asString(txnDetails.model) || 'Image generation';
          const provider = asString(txnDetails.provider);
          if (provider) metaParts.push(provider);
          const resolution = asString(txnDetails.resolution);
          if (resolution) metaParts.push(resolution);
          const ratio = asString(txnDetails.aspect_ratio);
          if (ratio) metaParts.push(ratio);
          const count = asNumber(txnDetails.num_images);
          if (count && count > 1) metaParts.push(`${count} images`);
        } else if (bizType === 'video_watermark_removal') {
          rowType = 'video';
          tag = 'Video';
          title = 'Video watermark removal';
          const videoDuration = asNumber(txnDetails.video_duration);
          if (videoDuration) metaParts.push(`${videoDuration}s`);
        } else if (bizType === 'video_generation') {
          rowType = 'video';
          tag = 'Video';
          title = asString(txnDetails.model) || 'Video generation';
          const provider = asString(txnDetails.provider);
          if (provider) metaParts.push(provider);
          const resolution = asString(txnDetails.resolution);
          if (resolution) metaParts.push(resolution);
          const ratio = asString(txnDetails.ratio);
          if (ratio) metaParts.push(ratio);
          const videoDuration = asNumber(txnDetails.duration);
          if (videoDuration) metaParts.push(`${videoDuration}s`);
        } else {
          rowType = 'other';
          tag = 'Other';
          title = IMAGE_TASK_LABELS[bizType] || bizType;
          const target = asString(txnDetails.target_resolution);
          if (target) metaParts.push(target);
          const outputFormat = asString(txnDetails.output_format);
          if (outputFormat) metaParts.push(outputFormat);
          const layers = asNumber(txnDetails.num_layers);
          if (layers) metaParts.push(`${layers} layers`);
        }
        if (failed) metaParts.push(`failed${error ? ` (${error})` : ''}`);
        rows.push({
          key: `txn:${t.id}`,
          type: rowType,
          tag,
          title,
          meta: metaParts.join(' · '),
          credits: Math.abs(t.points),
          direction: 'debit',
          failed,
          error,
          time: t.created_at,
          txn: t,
        });
        continue;
      }

      if (t.type === 'release') {
        rows.push({
          key: `txn:${t.id}`,
          type: 'credits',
          tag: 'Hold released',
          title: t.description || 'Reserved credits returned to your available balance',
          meta: `Unfreeze of your own hold, not new credits · balance ${t.total_points_after.toLocaleString('en-US')}`,
          credits: Math.abs(t.points),
          direction: 'debit',
          neutral: true,
          failed: false,
          error: null,
          time: t.created_at,
          txn: t,
        });
        continue;
      }

      const isCredit = t.type === 'grant';
      const isDebit = t.type === 'consume' || t.type === 'expire';
      const direction: 'debit' | 'credit' = isCredit
        ? 'credit'
        : isDebit
          ? 'debit'
          : t.points >= 0
            ? 'credit'
            : 'debit';
      const metaParts = [t.type_name || t.type];
      if (t.biz_type) metaParts.push(t.biz_type);
      metaParts.push(`balance ${t.total_points_after.toLocaleString('en-US')}`);
      rows.push({
        key: `txn:${t.id}`,
        type: 'credits',
        tag: t.type_name || t.type,
        title:
          t.description ||
          (t.type === 'expire'
            ? 'Credits expired and cleared from balance'
            : t.type_name || t.type),
        meta: metaParts.join(' · '),
        credits: Math.abs(t.points),
        direction,
        failed: false,
        error: null,
        time: t.created_at,
        txn: t,
      });
    }

    rows.sort((a, b) => {
      const at = a.time ? new Date(a.time).getTime() : 0;
      const bt = b.time ? new Date(b.time).getTime() : 0;
      if (bt !== at) return bt - at;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    return rows;
  }, [invocations, details, transactions]);

  const ledgerTypeCounts = useMemo(() => {
    const counts: Record<LedgerType, number> = {
      skill: 0,
      llm: 0,
      image: 0,
      video: 0,
      other: 0,
      credits: 0,
    };
    for (const row of ledger) counts[row.type] += 1;
    return counts;
  }, [ledger]);

  const filteredLedger = useMemo(
    () => ledger.filter((row) => ledgerFilters[row.type]),
    [ledger, ledgerFilters],
  );

  const filteredTotals = useMemo(() => {
    let charged = 0;
    let credited = 0;
    for (const row of filteredLedger) {
      if (row.failed || row.neutral) continue;
      if (row.direction === 'debit') charged += row.credits;
      else credited += row.credits;
    }
    return { charged, credited };
  }, [filteredLedger]);

  const visibleLedger = showAllLedger
    ? filteredLedger
    : filteredLedger.slice(0, LEDGER_PREVIEW);

  const hasSpend =
    spend.skills.length +
      spend.assets.length +
      spend.llmModels.length +
      spend.imageModels.length +
      spend.videoModels.length +
      spend.otherModels.length >
    0;

  const toggleLedgerType = (type: LedgerType) => {
    setLedgerFilters((prev) => ({ ...prev, [type]: !prev[type] }));
  };

  const renderRowDetail = (row: LedgerRow) => {
    if (row.run) {
      const detail = details[row.run.invocation_id];
      if (!detail) return <div className="text-muted-2">Loading line items…</div>;
      return (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-2">
            <span>Model {detail.model || '—'}</span>
            <span>
              Tokens {detail.token_credits} (in {detail.input_tokens.toLocaleString('en-US')} / out{' '}
              {detail.output_tokens.toLocaleString('en-US')})
            </span>
            <span>Assets {detail.asset_credits}</span>
            {detail.request_id ? <span>Request {detail.request_id}</span> : null}
            {detail.error_code ? (
              <span className="font-semibold text-danger">Error {detail.error_code}</span>
            ) : null}
          </div>
          {detail.skills.length > 0 && (
            <ul className="mt-2 space-y-1 border-t border-line-soft pt-2">
              {detail.skills.map((line) => (
                <li key={line.skill_id} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink-2">{line.skill_id}</span>
                  <span className="text-muted-2">
                    {line.free_quota_applied
                      ? 'free quota'
                      : `${line.skill_fee_credits} credits`}
                    {line.refunded_credits > 0 ? ` · ${line.refunded_credits} refunded` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {detail.assets.length > 0 && (
            <ul className="mt-2 space-y-1 border-t border-line-soft pt-2">
              {detail.assets.map((asset) => (
                <li
                  key={asset.id}
                  className={`flex items-center justify-between gap-2 ${
                    asset.status === 'failed' ? 'text-muted-2' : ''
                  }`}
                >
                  <span>
                    {asset.asset_type} ·{' '}
                    {[asset.provider, asset.model].filter(Boolean).join(' · ') || 'task'}
                  </span>
                  <span
                    className={
                      asset.status === 'failed' ? '' : 'font-medium text-ink-2'
                    }
                  >
                    {asset.status === 'failed'
                      ? `failed${asset.error_code ? ` (${asset.error_code})` : ''}`
                      : asset.quantity > 1
                        ? `${asset.unit_credits} cr × ${asset.quantity} = ${asset.credits}`
                        : `${asset.credits} credits`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      );
    }
    if (row.type === 'skill' && row.txn) {
      if (row.txn.details && typeof row.txn.details.invocation_id === 'number') {
        return <TransactionDetails details={row.txn.details} />;
      }
      return <div className="text-muted-2">No line items recorded for this run.</div>;
    }
    if (row.txn) {
      return <TaskDetails txn={row.txn} />;
    }
    return null;
  };

  // Every signed-in user gets a creator account row from the backend, so only
  // show the section when there is actual activity to avoid a 0/0/0/0 panel.
  const creatorHasActivity =
    !!creator &&
    (creator.available_credits > 0 ||
      creator.pending_credits > 0 ||
      creator.frozen_credits > 0 ||
      creator.total_earned_credits > 0 ||
      earnings.length > 0);

  const creditValue = (value: number | undefined): string => {
    if (balanceStatus === 'loading') return 'Loading…';
    if (balanceStatus === 'error' || value === undefined) return '—';
    return value.toLocaleString('en-US');
  };

  return (
    <PageShell title="Balance & usage" onBack={onBack} onOpenNav={onOpenNav}>
        {authLoading ? (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-muted shadow-card">
            Loading your account…
          </div>
        ) : !user ? (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
            <p className="text-base text-muted">Sign in to see your balance and subscription.</p>
            <button
              type="button"
              onClick={openLogin}
              className="mt-4 min-h-10 rounded-full bg-ink px-5 py-2 text-sm font-semibold text-surface"
            >
              Sign in
            </button>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-bold tracking-[-0.03em]">Credits</h1>
            <p className="mt-1 text-sm text-muted">
              Credits are spent on image, video and Skill runs. You can top up anytime from the pricing page.
            </p>

            {balanceStatus === 'error' && (
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-5 shadow-card">
                <div>
                  <p className="text-sm font-semibold text-ink">We couldn&apos;t load your credits.</p>
                  <p className="mt-1 text-sm text-muted">
                    Your balance is safe — check your connection and try again.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReloadTick((n) => n + 1)}
                  className="min-h-10 rounded-full bg-ink px-5 py-2 text-sm font-semibold text-surface"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-card">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                  <Coins className="h-4 w-4" />
                  Available
                </div>
                <div className="mt-2 text-3xl font-bold tracking-[-0.03em]">
                  {creditValue(balanceStatus === 'ready' ? balance?.available_points : undefined)}
                </div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-card">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                  <Snowflake className="h-4 w-4" />
                  Frozen
                </div>
                <div className="mt-2 text-3xl font-bold tracking-[-0.03em]">
                  {creditValue(balanceStatus === 'ready' ? balance?.frozen_points : undefined)}
                </div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-card">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                  Total
                </div>
                <div className="mt-2 text-3xl font-bold tracking-[-0.03em]">
                  {creditValue(balanceStatus === 'ready' ? balance?.total_points : undefined)}
                </div>
              </div>
            </div>

            {balance?.points_expires_at && (
              <p className="mt-4 text-sm text-muted-2">
                {balance.points_expired ? 'Credits expired on' : 'Credits expire on'}{' '}
                {new Date(balance.points_expires_at).toLocaleDateString('en-US')}
              </p>
            )}

            {creator && creatorHasActivity && (
              <>
                <h2 className="mt-10 text-xl font-bold tracking-[-0.02em]">Creator earnings</h2>
                <p className="mt-1 text-sm text-muted">
                  Skill fee share (70%) and compute share (30%). Locked earnings release
                  automatically after the hold period.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                      <Coins className="h-4 w-4" />
                      Available
                    </div>
                    <div className="mt-1.5 text-2xl font-bold tracking-[-0.03em]">
                      {creator.available_credits.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                      <Snowflake className="h-4 w-4" />
                      Locked
                    </div>
                    <div className="mt-1.5 text-2xl font-bold tracking-[-0.03em]">
                      {creator.pending_credits.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                      <Wallet className="h-4 w-4" />
                      In payout
                    </div>
                    <div className="mt-1.5 text-2xl font-bold tracking-[-0.03em]">
                      {creator.frozen_credits.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                      <Tag className="h-4 w-4" />
                      Total earned
                    </div>
                    <div className="mt-1.5 text-2xl font-bold tracking-[-0.03em]">
                      {creator.total_earned_credits.toLocaleString('en-US')}
                    </div>
                  </div>
                </div>

                {earnings.length > 0 ? (
                  <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                    <div className="flex items-center justify-between border-b border-line-soft px-4 py-2.5">
                      <span className="text-xs font-bold uppercase tracking-[0.1em] text-muted-2">
                        Recent earnings
                      </span>
                      <span className="text-xs text-muted-2">Latest {earnings.length}</span>
                    </div>
                    <ul className="divide-y divide-line-soft">
                      {earnings.map((row) => (
                        <li
                          key={row.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold">{row.skill_id ?? '—'}</div>
                            <div className="text-xs text-muted-2">
                              {earningSourceLabel(row.source)} · {earningStatusLabel(row.status)}
                              {row.status === 'pending' && row.available_at
                                ? ` · unlocks ${new Date(row.available_at).toLocaleDateString('en-US')}`
                                : ''}
                            </div>
                          </div>
                          <div
                            className={`flex-none font-mono text-sm font-semibold ${
                              row.credits < 0 ? 'text-danger' : 'text-success'
                            }`}
                          >
                            {row.credits > 0
                              ? `+${row.credits.toLocaleString('en-US')}`
                              : row.credits.toLocaleString('en-US')}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-muted">
                    No creator earnings yet. Publish a paid Skill to start earning.
                  </p>
                )}
              </>
            )}

            {hasSpend && (
              <>
                <h2 className="mt-10 text-xl font-bold tracking-[-0.02em]">Spend breakdown</h2>
                <p className="mt-1 text-sm text-muted">
                  Last {invocations.length}
                  {invTotal > invocations.length ? ` of ${invTotal}` : ''} runs, split by category
                  (image generation, video generation, LLM tokens, other compute), then by Skill
                  fee, asset type and model.
                </p>
                {invOffset < invTotal && (
                  <button
                    type="button"
                    onClick={() => void loadMoreInvocations()}
                    disabled={invLoading}
                    className="mt-3 min-h-9 rounded-full border border-line px-4 text-xs font-semibold text-ink-2 transition-colors hover:border-ink/30 disabled:opacity-50"
                  >
                    {invLoading
                      ? 'Loading…'
                      : `Load older runs (${invocations.length} of ${invTotal})`}
                  </button>
                )}
                {spend.categories.length > 0 && (
                  <div className="mt-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
                    <div className="text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                      By category
                    </div>
                    <ul className="mt-2 divide-y divide-line-soft">
                      {spend.categories.map((row) => (
                        <li key={row.key} className="flex items-center justify-between gap-3 py-2 text-sm">
                          <span className="font-medium text-ink-2">{row.label}</span>
                          <span className="flex-none text-right text-xs text-muted-2">
                            {row.credits.toLocaleString('en-US')} cr ·{' '}
                            {row.key === 'llm'
                              ? plural(row.count, 'call', 'calls')
                              : plural(row.count, 'task', 'tasks')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <SpendTable title="By Skill" rows={spend.skills} empty="No Skill fees yet." />
                  <SpendTable title="By asset type" rows={spend.assets} empty="No asset charges yet." />
                </div>
                <h3 className="mt-6 text-sm font-bold uppercase tracking-[0.1em] text-muted-2">
                  By model
                </h3>
                <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  <SpendTable title="LLM models" rows={spend.llmModels} empty="No LLM usage yet." />
                  <SpendTable title="Image models" rows={spend.imageModels} empty="No image models yet." />
                  <SpendTable title="Video models" rows={spend.videoModels} empty="No video models yet." />
                  {spend.otherModels.length > 0 && (
                    <SpendTable
                      title="Other compute models"
                      rows={spend.otherModels}
                      empty="No other compute yet."
                    />
                  )}
                </div>
              </>
            )}

            <h2 className="mt-10 text-xl font-bold tracking-[-0.02em]">Billing ledger</h2>
            <p className="mt-1 text-sm text-muted">
              Every Skill run, model call, image or video generation and credit movement in one
              timeline, newest first. Tick the billing types you want to see.
            </p>

            <div
              className="mt-3 flex flex-wrap gap-2"
              role="group"
              aria-label="Filter billing types"
            >
              {LEDGER_TYPES.map((item) => {
                const active = ledgerFilters[item.key];
                return (
                  <label
                    key={item.key}
                    className={`inline-flex cursor-pointer select-none items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-ink/20 bg-surface text-ink shadow-card'
                        : 'border-line bg-transparent text-muted-2 hover:text-ink'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-ink"
                      checked={active}
                      onChange={() => toggleLedgerType(item.key)}
                    />
                    {item.label}
                    <span className="font-normal text-muted-2">{ledgerTypeCounts[item.key]}</span>
                  </label>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-soft bg-paper px-3.5 py-2.5">
              <span className="text-xs text-muted-2">
                Notice an unexpected charge or missing credits? Send a report straight to our billing team.
              </span>
              <CreditFeedbackButton
                defaultCategory="credit_missing"
                label="Report a credit issue"
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink-2 transition-colors hover:border-ink hover:text-ink"
              />
            </div>

            {ledger.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No billing activity yet.</p>
            ) : (
              <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-2.5">
                  <span className="text-xs font-bold uppercase tracking-[0.1em] text-muted-2">
                    Ledger
                  </span>
                  <span className="text-xs text-muted-2">
                    {filteredLedger.length} of {ledger.length} entries
                    {filteredTotals.charged > 0
                      ? ` · ${filteredTotals.charged.toLocaleString('en-US')} cr charged`
                      : ''}
                    {filteredTotals.credited > 0
                      ? ` · ${filteredTotals.credited.toLocaleString('en-US')} cr credited`
                      : ''}
                  </span>
                </div>
                {filteredLedger.length === 0 ? (
                  <div className="px-4 py-6 text-center text-sm text-muted">
                    No entries match the selected billing types.{' '}
                    <button
                      type="button"
                      onClick={() => setLedgerFilters(DEFAULT_LEDGER_FILTERS)}
                      className="font-semibold text-ink underline"
                    >
                      Show all
                    </button>
                  </div>
                ) : (
                  <>
                    <ul className="divide-y divide-line-soft">
                      {visibleLedger.map((row) => {
                        const expandable = Boolean(row.run || (row.txn && row.type !== 'credits'));
                        const expanded = expandable && openRowKey === row.key;
                        const rowBody = (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`flex-none rounded-full px-2 py-0.5 text-micro font-bold uppercase tracking-[0.08em] ${ledgerTagClass(row)}`}
                                >
                                  {row.tag}
                                </span>
                                <span className="min-w-0 truncate text-sm font-semibold text-ink-2">
                                  {row.title}
                                </span>
                                {row.run?.free_quota_applied && (
                                  <span className="rounded-full bg-orange/15 px-2 py-0.5 text-micro font-bold uppercase tracking-[0.08em] text-orange-ink">
                                    Free quota
                                  </span>
                                )}
                                {row.run?.partial_success && (
                                  <span className="rounded-full bg-yellow/25 px-2 py-0.5 text-micro font-bold uppercase tracking-[0.08em] text-ink">
                                    Partial
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-xs text-muted-2">
                                {row.meta}
                                {row.time
                                  ? ` · ${new Date(row.time).toLocaleString('en-US')}`
                                  : ''}
                              </div>
                            </div>
                            <div className="flex flex-none items-center gap-2 text-right">
                              <LedgerAmount row={row} />
                              {expandable && (
                                <ChevronDown
                                  className={`h-4 w-4 text-muted-2 transition-transform ${
                                    expanded ? 'rotate-180' : ''
                                  }`}
                                />
                              )}
                            </div>
                          </div>
                        );
                        return (
                          <li key={row.key}>
                            {expandable ? (
                              <button
                                type="button"
                                aria-expanded={expanded}
                                aria-controls={`ledger-detail-${row.key}`}
                                onClick={() => setOpenRowKey(expanded ? null : row.key)}
                                className="w-full px-4 py-3 text-left transition-colors hover:bg-paper"
                              >
                                {rowBody}
                              </button>
                            ) : (
                              <div className="px-4 py-3">{rowBody}</div>
                            )}
                            {expanded && (
                              <div
                                id={`ledger-detail-${row.key}`}
                                className="border-t border-line-soft bg-paper/60 px-4 py-3 text-xs"
                              >
                                {renderRowDetail(row)}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {filteredLedger.length > LEDGER_PREVIEW && (
                      <button
                        type="button"
                        onClick={() => setShowAllLedger((value) => !value)}
                        className="w-full border-t border-line-soft px-4 py-2 text-xs font-semibold text-muted-2 transition-colors hover:text-ink"
                      >
                        {showAllLedger ? 'Show less' : `Show all ${filteredLedger.length}`}
                      </button>
                    )}
                  </>
                )}
                {hasMoreHistory && (
                  <button
                    type="button"
                    onClick={() => void loadMoreLedger()}
                    disabled={txnLoading || invLoading}
                    className="w-full border-t border-line-soft px-4 py-2 text-xs font-semibold text-muted-2 transition-colors hover:text-ink disabled:opacity-50"
                  >
                    {txnLoading || invLoading ? 'Loading…' : 'Load older history'}
                  </button>
                )}
              </div>
            )}
          </>
        )}
    </PageShell>
  );
}
