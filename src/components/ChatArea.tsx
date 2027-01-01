import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, ArrowUp, Brain, Check, ChevronDown, Coins, Copy, FileText, Globe, Loader2, Menu, Paperclip, RotateCw, Search, Share2, Sparkles, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Attachment, MediaBlock, Message as ChatMessage, ModelOption, Skill, SkillBilling, SkillPricingItem, SkillPricingPreview, ThinkingDepth } from '../types';
import { Message } from './Message';
import { extractApiError, previewSkillPricing, uploadFile } from '../lib/api';
import type { ShareStatus } from '../lib/api';
import { modelSupportsVision, pickVisionModel } from '../data/skills';
import { cn, uid } from '../lib/utils';

interface FailedUpload {
  id: string;
  file: File;
  name: string;
  error: string;
}

const MAX_VIDEO_ATTACHMENTS = 3;

interface ChatAreaProps {
  title: string;
  messages: ChatMessage[];
  streaming: boolean;
  loadingHistory: boolean;
  onStop: () => void;
  draft: string;
  onDraftChange: (text: string) => void;
  /** Returns false when the send is rejected, so the composer keeps the draft. */
  onSend: (text: string, attachments: Attachment[]) => boolean;
  onConfirmSelect: (option: string) => void;
  onPreview: (asset: MediaBlock) => void;
  authenticated: boolean;
  onRequestLogin: () => void;
  skills: Skill[];
  selectedSkills: string[];
  onToggleSkill: (id: string) => void;
  /** Live quote for the selected Skills; null when signed out or nothing is selected. */
  pricingPreview: SkillPricingPreview | null;
  models: ModelOption[];
  model: string;
  onModelChange: (id: string) => void;
  /** null means "use the model's default thinking budget". */
  thinkingDepth: ThinkingDepth | null;
  onThinkingDepthChange: (depth: ThinkingDepth | null) => void;
  /** Settlement of the most recent model call; null before the first run. */
  lastBilling: SkillBilling | null;
  /** Bumped whenever the conversation changes (new chat / switch / delete). */
  composerKey: number;
  onOpenNav: () => void;
  /** Public share state of the active conversation; shared=false when nothing is shared. */
  shareInfo: ShareStatus;
  onShareClick: () => void | Promise<void>;
  onCopyLink: () => void | Promise<void>;
  onDisableShare: () => void | Promise<void>;
  onToggleIndexing: (indexable: boolean) => void | Promise<void>;
}

const THINKING_OPTIONS: { value: ThinkingDepth | null; label: string; hint: string }[] = [
  { value: null, label: 'Default', hint: "The model's own default budget" },
  { value: 'low', label: 'Low', hint: 'Fastest, least reasoning' },
  { value: 'medium', label: 'Medium', hint: 'Balanced' },
  { value: 'high', label: 'High', hint: 'Most thorough, slowest' },
];

/** Compact chip showing the token credits the last model call was billed. */
function LastCallCredits({ billing }: { billing: SkillBilling }) {
  const total = billing.charged_credits ?? billing.total_credits;
  const label = `Last model call: ${billing.token_credits.toLocaleString('en-US')} token credits · ${total.toLocaleString('en-US')} total (Skill fees ${billing.skill_fee_credits.toLocaleString('en-US')}, assets ${billing.asset_credits.toLocaleString('en-US')})`;
  return (
    <span
      className="flex h-10 flex-none items-center gap-1 rounded-xl px-1.5 text-xs font-semibold tabular-nums text-muted-2"
      aria-label={label}
      title={label}
    >
      <Coins className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
      <span>{billing.token_credits.toLocaleString('en-US')}</span>
      <span className="hidden font-medium min-[420px]:inline">credits</span>
    </span>
  );
}

const SUGGESTIONS = [
  'Generate a 9-grid e-commerce detail page visual plan',
  'Organize my notes into a Word document',
  'Write a Xiaohongshu-style promo post',
];

/** What adding this Skill costs the per-run hold: fee plus token/asset estimate. */
const skillQuoteTotal = (quote?: SkillPricingItem): number =>
  quote
    ? Math.max(0, quote.skill_fee_credits) +
      quote.estimated_token_credits +
      quote.estimated_asset_credits
    : 0;

type SlashItem =
  | {
      kind: 'skill';
      id: string;
      name: string;
      description: string;
      emoji: string;
      active: boolean;
      /** Quote for this Skill in the current selection; absent until loaded. */
      quote?: SkillPricingItem;
      /** Adding this Skill would push the run over the per-run credit cap. */
      disabled?: boolean;
    }
  | { kind: 'attachment'; id: string; name: string; url: string; mediaType: 'image' | 'video' | 'file' };

/* Brand marks for the model providers, keyed by the id prefix before ":". */
function GeminiMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="model-icon-gemini" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#4387fd" />
          <stop offset="1" stopColor="#9b72cb" />
        </linearGradient>
      </defs>
      <path
        fill="url(#model-icon-gemini)"
        d="M12 0c.9 6.6 4.8 10.8 12 12-7.2 1.2-11.1 5.4-12 12-.9-6.6-4.8-10.8-12-12C7.2 10.8 11.1 6.6 12 0z"
      />
    </svg>
  );
}

function OpenAiMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="#0a0a0a" strokeWidth="1.7" aria-hidden="true">
      <ellipse cx="12" cy="12" rx="9.2" ry="3.7" />
      <ellipse cx="12" cy="12" rx="9.2" ry="3.7" transform="rotate(60 12 12)" />
      <ellipse cx="12" cy="12" rx="9.2" ry="3.7" transform="rotate(120 12 12)" />
    </svg>
  );
}

function ClaudeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="#d97757" aria-hidden="true">
      <rect x="10.1" y="2.5" width="3.8" height="19" rx="1.9" />
      <rect x="10.1" y="2.5" width="3.8" height="19" rx="1.9" transform="rotate(60 12 12)" />
      <rect x="10.1" y="2.5" width="3.8" height="19" rx="1.9" transform="rotate(120 12 12)" />
    </svg>
  );
}

function DeepSeekMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4d6bfe"
        d="M15.1 11.4c1.3-2.5 3.5-5.1 6-6.6.5-.3 1.1.1.9.7l-1.7 5.4c2 .1 2.3.6 1.9 1.1-1.6 1.6-3.9 2.6-6.3 2.8Z"
      />
      <path
        fill="#4d6bfe"
        d="M3 14.2c0-4.4 3.8-8 8.6-8 2.3 0 4.4.9 6 2.4.8.7 1.2 1.6 1 2.7-.2 1.1-.9 2-1.9 2.6-1.4.9-3.1 1.3-4.8 1.3H7.2C4.9 15.2 3 13.7 3 11.7Z"
      />
      <path
        fill="#4d6bfe"
        d="M9.6 15.1c.3 1.7 1.1 3 2.3 3.9.2.2.4-.1.3-.3-.4-1.1-.5-2.4-.2-3.6Z"
      />
      <circle cx="6.8" cy="11.4" r=".95" fill="#fff" />
      <path
        d="M3.6 13.2c1.5 1 3.3 1.5 5.2 1.5"
        fill="none"
        stroke="#fff"
        strokeWidth=".8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ModelIcon({ modelId, className }: { modelId: string; className?: string }) {
  const provider = modelId.split(':')[0];
  if (provider === 'gemini') return <GeminiMark className={className} />;
  if (provider === 'openai') return <OpenAiMark className={className} />;
  if (provider === 'anthropic') return <ClaudeMark className={className} />;
  if (provider === 'deepseek') return <DeepSeekMark className={className} />;
  return <Sparkles className={className} />;
}

function ShareSwitch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        'relative h-6 w-11 flex-none rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        checked ? 'bg-ink' : 'bg-line-soft',
      )}
    >
      <span
        className={cn(
          'absolute left-0 top-0.5 h-5 w-5 rounded-full bg-surface shadow-card transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

export default function ChatArea({
  title,
  messages,
  streaming,
  loadingHistory,
  onStop,
  draft,
  onDraftChange,
  onSend,
  onConfirmSelect,
  onPreview,
  authenticated,
  onRequestLogin,
  skills,
  selectedSkills,
  onToggleSkill,
  pricingPreview,
  models,
  model,
  onModelChange,
  thinkingDepth,
  onThinkingDepthChange,
  lastBilling,
  composerKey,
  onOpenNav,
  shareInfo,
  onShareClick,
  onCopyLink,
  onDisableShare,
  onToggleIndexing,
}: ChatAreaProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLDivElement>(null);
  const thinkingRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  /** Caret position captured when the @ menu opens, used when inserting a chip. */
  const savedRangeRef = useRef<Range | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [failedUploads, setFailedUploads] = useState<FailedUpload[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const uploading = uploadingCount > 0;
  const [dragActive, setDragActive] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const shareRef = useRef<HTMLDivElement>(null);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [slashIndex, setSlashIndex] = useState(0);
  const [mentionMode, setMentionMode] = useState<'select' | 'mention'>('mention');
  const slashRef = useRef<HTMLDivElement>(null);
  // Per-Skill quotes for the picker, fetched once per (model, Skills) pair when
  // the menu actually opens. Unquoted Skills simply render without a price.
  const [skillQuotes, setSkillQuotes] = useState<Record<string, SkillPricingItem>>({});
  const [quoteMaxPerRun, setQuoteMaxPerRun] = useState(0);
  const quoteCacheRef = useRef<{
    key: string;
    quotes: Record<string, SkillPricingItem>;
    maxPerRun: number;
  } | null>(null);
  const [skillHint, setSkillHint] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const wasStreamingRef = useRef(streaming);

  // Attachments belong to the conversation they were dropped into. Switching to
  // another conversation (or starting a new one) must not carry them over, and an
  // upload that finishes after the switch must not land in the new conversation.
  const composerKeyRef = useRef(composerKey);
  useEffect(() => {
    if (composerKeyRef.current === composerKey) return;
    composerKeyRef.current = composerKey;
    setAttachments([]);
    setFailedUploads([]);
    setUploadingCount(0);
    setDragActive(false);
    dragDepth.current = 0;
  }, [composerKey]);

  // Follow the stream only while the reader is parked at the bottom. Scrolling
  // up to reread output should not be yanked back down by the next chunk.
  const [atBottom, setAtBottom] = useState(true);
  const atBottomRef = useRef(true);
  const firstMessageIdRef = useRef<string | null>(null);

  const jumpToBottom = (smooth = false) => {
    const el = listRef.current;
    if (!el) return;
    atBottomRef.current = true;
    setAtBottom(true);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  const handleListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    atBottomRef.current = near;
    setAtBottom(near);
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    // The empty state is taller than the message area on short viewports;
    // scrolling it to the bottom would open the conversation below its own
    // heading. Park it at the top instead.
    if (messages.length === 0) {
      el.scrollTop = 0;
      return;
    }
    const firstId = messages[0]?.id ?? null;
    const conversationChanged = firstId !== firstMessageIdRef.current;
    firstMessageIdRef.current = firstId;
    if (conversationChanged || atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Announce completion once; per-token live updates would flood the region.
  useEffect(() => {
    if (wasStreamingRef.current === streaming) return;
    wasStreamingRef.current = streaming;
    if (streaming) {
      setAnnouncement('');
      return;
    }
    const last = messages[messages.length - 1];
    if (last?.role !== 'assistant') return;
    const failed =
      last.content.startsWith('Error:') ||
      last.billing?.status === 'failed' ||
      /no credits were charged|not enough credits/i.test(last.content);
    setAnnouncement(failed ? 'Response failed.' : 'Response complete.');
  }, [streaming, messages]);

  useEffect(() => {
    if (selectedSkills.length > 0) setSkillHint(false);
  }, [selectedSkills]);

  // Keep the uncontrolled contentEditable in sync with the draft state.
  // The marketing-site jump-in and the auto-send path set `draft` from outside
  // the editor, so the DOM can still hold the old text after the state is
  // cleared — which made the placeholder render on top of leftover text.
  // Syncing whenever they differ (including clearing) fixes that.
  useEffect(() => {
    const el = editorRef.current;
    if (!el || el.innerText === draft) return;
    el.innerText = draft;
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [draft]);

  useEffect(() => {
    if (!modelOpen) return;
    const onDown = (e: MouseEvent) => {
      if (modelRef.current && !modelRef.current.contains(e.target as Node)) setModelOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModelOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [modelOpen]);

  useEffect(() => {
    if (!thinkingOpen) return;
    const onDown = (e: MouseEvent) => {
      if (thinkingRef.current && !thinkingRef.current.contains(e.target as Node)) setThinkingOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setThinkingOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [thinkingOpen]);

  useEffect(() => {
    if (!shareOpen) return;
    const onDown = (e: MouseEvent) => {
      if (shareRef.current && !shareRef.current.contains(e.target as Node)) setShareOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShareOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [shareOpen]);

  useEffect(() => {
    if (!slashOpen) return;
    const onDown = (e: MouseEvent) => {
      if (slashRef.current && !slashRef.current.contains(e.target as Node)) {
        // Close the menu without rewriting the draft: this used to truncate
        // everything after the last "@", so clicking outside after pasting a
        // long text dropped half of it.
        setSlashOpen(false);
        setSlashQuery('');
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [slashOpen]);

  useEffect(() => {
    if (!slashOpen) return;
    const el = slashRef.current?.querySelector(`[data-item-index="${slashIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [slashIndex, slashOpen]);

  // Quote every Skill so the picker can show fees, remaining free runs and
  // which options would blow the per-run cap. Cached per model + Skill list.
  const quoteKey = useMemo(
    () => `${model}::${skills.map((s) => s.id).join(',')}`,
    [model, skills],
  );

  useEffect(() => {
    if (!slashOpen || !authenticated || skills.length === 0) return;
    const cached = quoteCacheRef.current;
    if (cached?.key === quoteKey) {
      setSkillQuotes(cached.quotes);
      setQuoteMaxPerRun(cached.maxPerRun);
      return;
    }
    // Drop the previous model's quotes so the menu never prices a stale run.
    setSkillQuotes({});
    setQuoteMaxPerRun(0);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      // The batch endpoint takes at most 10 ids, so quote the catalogue in chunks.
      const ids = skills.map((s) => s.id);
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 10) chunks.push(ids.slice(i, i + 10));
      Promise.all(chunks.map((chunk) => previewSkillPricing(chunk, model || undefined)))
        .then((previews) => {
          if (cancelled) return;
          const map: Record<string, SkillPricingItem> = {};
          let maxPerRun = 0;
          for (const preview of previews) {
            if (!preview) continue;
            for (const item of preview.skills) map[item.skill_id] = item;
            maxPerRun = Math.max(maxPerRun, preview.max_points_per_run);
          }
          quoteCacheRef.current = { key: quoteKey, quotes: map, maxPerRun };
          setSkillQuotes(map);
          setQuoteMaxPerRun(maxPerRun);
        })
        .catch(() => {
          /* Quotes are an enhancement; leave the picker unlabelled on failure. */
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [slashOpen, authenticated, quoteKey, skills, model]);

  const modelLabel = model ? models.find((m) => m.id === model)?.label ?? model : 'Model';
  // Only hide the control when the catalogue explicitly says a model can't think;
  // an older backend that omits the flag still accepts thinking_depth.
  const thinkingSupported = models.find((m) => m.id === model)?.supportsThinking !== false;
  const thinkingLabel = THINKING_OPTIONS.find((o) => o.value === thinkingDepth)?.label ?? 'Default';

  // Switching to a model without thinking support must not leave the depth menu open.
  useEffect(() => {
    if (!thinkingSupported) setThinkingOpen(false);
  }, [thinkingSupported]);

  // Free runs still available after this quote (sums the Skills it covers).
  const freeRunsLeft =
    pricingPreview?.skills.reduce(
      (sum, s) => sum + (s.free_quota_applied ? s.free_quota_remaining : 0),
      0,
    ) ?? 0;

  const filteredItems = useMemo<SlashItem[]>(() => {
    const q = slashQuery.trim().toLowerCase();
    const selectedTotal = selectedSkills.reduce(
      (sum, id) => sum + skillQuoteTotal(skillQuotes[id]),
      0,
    );
    const skillItems: SlashItem[] = skills
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
      .map((s) => {
        const active = selectedSkills.includes(s.id);
        const quote = skillQuotes[s.id];
        const projected = Math.max(1, selectedTotal + skillQuoteTotal(quote));
        return {
          kind: 'skill' as const,
          id: s.id,
          name: s.name,
          description: s.description,
          emoji: s.emoji ?? '⚙️',
          active,
          quote,
          disabled: !active && quote !== undefined && quoteMaxPerRun > 0 && projected > quoteMaxPerRun,
        };
      });
    // The "+ Skill" picker only lists skills; typing "@" also lists the files
    // the reader has attached, so a sentence can point at a specific one.
    if (mentionMode === 'select') return skillItems;
    const attachmentItems: SlashItem[] = attachments
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .map((a) => ({ kind: 'attachment' as const, id: a.id, name: a.name, url: a.url, mediaType: a.type }));
    return [...attachmentItems, ...skillItems];
  }, [skills, selectedSkills, attachments, slashQuery, mentionMode, skillQuotes, quoteMaxPerRun]);

  // Insert an inline @chip for a skill or an attachment at the caret, replacing
  // the "@query" the reader typed. The chip's text is what `el.innerText`
  // carries, so it ends up in the message the agent reads.
  const insertChip = (label: string, thumbUrl?: string) => {
    const el = editorRef.current;
    if (!el) return;

    // Clicking a menu button blurs the editor and resets the selection, so
    // prefer the caret position captured when "@" was typed; use the live
    // selection only when it actually sits in a text node containing "@".
    const sel = window.getSelection();
    let range: Range | null = null;
    if (sel && sel.rangeCount > 0) {
      const live = sel.getRangeAt(0);
      if (live.startContainer instanceof Text) {
        const liveBefore = live.startContainer.textContent || '';
        if (liveBefore.lastIndexOf('@', live.startOffset - 1) >= 0) range = live;
      }
    }
    const saved = savedRangeRef.current;
    if (!range && saved && saved.startContainer instanceof Text) {
      range = saved.cloneRange();
      // `saved` is the position at the moment "@" was typed; include the query
      // text typed since then in the deletion range.
      const savedNode = range.startContainer as Text;
      const queryLength = slashQuery.length;
      if (queryLength > 0) {
        range.setEnd(savedNode, Math.min(savedNode.length, range.startOffset + queryLength));
      }
    }
    if (!range) return;

    const node = range.startContainer as Text;
    const before = node.textContent || '';
    const offset = range.startOffset;
    const atIdx = before.lastIndexOf('@', offset - 1);
    if (atIdx < 0) return;
    // Only delete a short query ("@" plus a filename or Skill-name fragment).
    // A longer span means the selection has drifted; skip the insert rather
    // than delete body text.
    if (offset - atIdx > 96) return;

    range.setStart(node, atIdx);
    range.setEnd(node, offset);
    range.deleteContents();

    const chip = document.createElement('span');
    chip.contentEditable = 'false';
    chip.className = 'mention-chip';
    if (thumbUrl) {
      const img = document.createElement('img');
      img.src = thumbUrl;
      img.alt = '';
      chip.appendChild(img);
    }
    chip.appendChild(document.createTextNode(`@${label}`));
    const space = document.createTextNode(' ');
    range.insertNode(space);
    range.insertNode(chip);
    range.setStartAfter(space);
    range.collapse(true);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    savedRangeRef.current = null;

    onDraftChange(el.innerText || '');
  };

  const chooseItem = (item?: SlashItem) => {
    if (item) {
      if (item.kind === 'skill') {
        if (item.disabled) {
          toast.error(
            `Adding this Skill would exceed the ${quoteMaxPerRun.toLocaleString('en-US')} credits per-run limit. Remove another Skill first.`,
          );
          return;
        }
        if (mentionMode === 'mention') {
          // Mentioning a skill inserts it inline and also selects it so it joins the run.
          insertChip(item.name);
          if (!selectedSkills.includes(item.id)) onToggleSkill(item.id);
        } else {
          onToggleSkill(item.id);
        }
      } else {
        // Referencing an attachment inserts a thumbnail + @filename; the file is
        // already in the send list, and the message carries its upload_id/url.
        insertChip(item.name, item.mediaType === 'image' ? item.url : undefined);
      }
    }
    setSlashOpen(false);
    setSlashQuery('');
  };

  const handleEditorInput = () => {
    const el = editorRef.current;
    if (!el) return;
    const text = el.innerText;
    onDraftChange(text);
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const before = (node.textContent || '').slice(0, range.startOffset);
      const atIdx = before.lastIndexOf('@');
      if (atIdx >= 0) {
        savedRangeRef.current = range.cloneRange();
        setSlashQuery(before.slice(atIdx + 1));
        setSlashIndex(0);
        setSlashOpen(true);
      } else if (slashOpen) {
        setSlashOpen(false);
        setSlashQuery('');
      }
    }
  };

  const send = () => {
    const text = (editorRef.current?.innerText ?? draft).trim();
    if ((!text && attachments.length === 0) || streaming || uploading) return;
    if (!authenticated) {
      onRequestLogin();
      return;
    }
    // Clear only after the parent accepts; a rejected send keeps the draft.
    if (!onSend(text, attachments)) {
      setSkillHint(true);
      return;
    }
    setSkillHint(false);
    atBottomRef.current = true;
    setAtBottom(true);
    setAttachments([]);
    setFailedUploads([]);
    if (editorRef.current) editorRef.current.innerText = '';
    onDraftChange('');
  };

  const openSkillPicker = () => {
    setMentionMode('select');
    setSlashOpen(true);
    setSlashQuery('');
    setSlashIndex(0);
  };

  // Prefill instead of sending: with no skill, a direct send was a dead end.
  const useSuggestion = (text: string) => {
    if (!authenticated) {
      onRequestLogin();
      return;
    }
    if (!draft.trim()) onDraftChange(text);
    editorRef.current?.focus();
    if (selectedSkills.length === 0) openSkillPicker();
  };

  const handleFiles = async (files: FileList | File[] | null) => {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;
    const keyAtUploadStart = composerKeyRef.current;
    let videoCount = attachments.filter((a) => a.type === 'video').length;
    let switchedForVision = false;
    setUploadingCount((count) => count + 1);
    try {
      for (const file of list) {
        if (composerKeyRef.current !== keyAtUploadStart) return;
        if (file.type.startsWith('video/') && videoCount >= MAX_VIDEO_ATTACHMENTS) {
          toast(`You can attach up to ${MAX_VIDEO_ATTACHMENTS} videos per message`);
          continue;
        }
        try {
          const uploaded = await uploadFile(file);
          // The user switched conversations while this file was uploading: drop it
          // instead of attaching it to the conversation they are now looking at.
          if (composerKeyRef.current !== keyAtUploadStart) return;
          setAttachments((prev) => [
            ...prev,
            {
              id: uid(),
              uploadId: uploaded.uploadId,
              url: uploaded.url,
              name: uploaded.filename,
              type: file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'file',
            },
          ]);
          if (file.type.startsWith('video/')) videoCount += 1;
          if (
            file.type.startsWith('image/') &&
            !switchedForVision &&
            !modelSupportsVision(models, model)
          ) {
            const vision = pickVisionModel(models);
            if (vision) {
              switchedForVision = true;
              onModelChange(vision.id);
              const currentLabel = models.find((m) => m.id === model)?.label ?? model;
              toast(`${currentLabel} can't read images — switched to ${vision.label}`);
            }
          }
        } catch (e) {
          if (composerKeyRef.current !== keyAtUploadStart) return;
          const message = extractApiError(e).message || 'Upload failed';
          setFailedUploads((prev) => [
            ...prev,
            { id: uid(), file, name: file.name || 'Pasted image', error: message },
          ]);
          toast(message);
        }
      }
    } finally {
      if (composerKeyRef.current === keyAtUploadStart) {
        setUploadingCount((count) => Math.max(0, count - 1));
      }
    }
  };

  const retryUpload = (item: FailedUpload) => {
    setFailedUploads((prev) => prev.filter((f) => f.id !== item.id));
    void handleFiles([item.file]);
  };

  const dismissFailedUpload = (id: string) => {
    setFailedUploads((prev) => prev.filter((f) => f.id !== id));
  };

  const handleEditorPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const data = e.clipboardData;
    if (!data) return;
    const files: File[] = [];
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      // Pasted images go through the same upload path as the paperclip; letting
      // the browser insert them inline produced oversized previews inside the
      // editor that overlapped the placeholder text.
      e.preventDefault();
      void handleFiles(files);
      return;
    }
    const text = data.getData('text/plain');
    if (text) {
      e.preventDefault();
      document.execCommand('insertText', false, text);
      handleEditorInput();
      return;
    }
    const html = data.getData('text/html');
    if (html && /<img/i.test(html)) e.preventDefault();
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  // Drag-and-drop: dropping files anywhere on the chat uploads them through the
  // same path as the paperclip button. A depth counter keeps the overlay from
  // flickering as the pointer crosses child elements.
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

  const onDragEnter = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  };

  const onDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  };

  const onDrop = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
  };

  const shareUrl = shareInfo.shareToken ? `${window.location.origin}/share/${shareInfo.shareToken}` : '';

  const runShareAction = async (action: () => void | Promise<void>) => {
    setShareBusy(true);
    try {
      await action();
    } finally {
      setShareBusy(false);
    }
  };

  const composerDescription =
    [
      authenticated ? 'composer-hint' : 'composer-auth-hint',
      streaming ? 'composer-busy-status' : '',
      skillHint ? 'composer-skill-hint' : '',
    ]
      .filter(Boolean)
      .join(' ') || undefined;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (slashOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        chooseItem();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((i) => Math.min(i + 1, filteredItems.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const item = filteredItems[slashIndex];
        if (item) chooseItem(item);
        return;
      }
    }
    if (e.key === '@') {
      setMentionMode('mention');
      setSlashOpen(true);
      setSlashQuery('');
      setSlashIndex(0);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      if (streaming) return;
      e.preventDefault();
      send();
    }
  };

  return (
    <main
      className="relative flex h-full min-w-0 flex-1 flex-col"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {dragActive && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-surface/80 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-orange-ink bg-surface px-6 py-4 text-sm font-semibold text-orange-ink shadow-panel">
            Drop files to attach
          </div>
        </div>
      )}
      {/* Header */}
      <header className="relative z-40 border-b border-line bg-surface px-3 py-2.5 sm:px-6 sm:py-3">
        <div className="flex w-full items-center gap-1.5 sm:gap-3">
          <button type="button" onClick={onOpenNav} aria-label="Open menu" className="icon-btn lg:hidden">
            <Menu className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold tracking-tight">{title || 'New chat'}</div>
          </div>
          <div className="relative flex-none" ref={shareRef}>
            <button
              type="button"
              onClick={() => setShareOpen((v) => !v)}
              disabled={streaming}
              aria-label="Share conversation"
              aria-haspopup="dialog"
              aria-expanded={shareOpen}
              title="Share conversation"
              className="icon-btn"
            >
              <Share2 className="h-4 w-4" />
            </button>
            {shareOpen && (
              <div
                role="dialog"
                aria-label="Share conversation"
                className="absolute right-0 top-full z-50 mt-1 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-surface p-4 shadow-panel"
              >
                <div className="flex items-center gap-2.5">
                  <Globe className="h-5 w-5 flex-none text-muted" />
                  <span className="flex-1 text-sm font-semibold text-ink">Share to web</span>
                  <ShareSwitch
                    checked={shareInfo.shared}
                    disabled={shareBusy}
                    label="Share to web"
                    onChange={() => {
                      void runShareAction(shareInfo.shared ? onDisableShare : onShareClick);
                    }}
                  />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-2">
                  Anyone with the link can view this chat
                </p>
                <div className="mt-4 flex items-center gap-2.5">
                  <Search className="h-5 w-5 flex-none text-muted" />
                  <span className="flex-1 text-sm font-semibold text-ink">Search engine indexing</span>
                  <ShareSwitch
                    checked={shareInfo.shared && shareInfo.indexable}
                    disabled={!shareInfo.shared || shareBusy}
                    label="Search engine indexing"
                    onChange={() => {
                      void runShareAction(() => onToggleIndexing(!shareInfo.indexable));
                    }}
                  />
                </div>
                {shareInfo.shared && shareInfo.shareToken && (
                  <div className="mt-4 flex items-center gap-2 rounded-lg bg-line-soft/60 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-muted">{shareUrl}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void runShareAction(onCopyLink);
                      }}
                      disabled={shareBusy}
                      className="flex flex-none items-center gap-1 text-xs font-semibold text-ink-2 transition-colors hover:text-ink disabled:opacity-40"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Messages */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={listRef}
          onScroll={handleListScroll}
          role="log"
          aria-label="Conversation"
          aria-live={loadingHistory ? 'off' : 'polite'}
          aria-relevant="additions"
          aria-busy={streaming}
          className="h-full overflow-y-auto px-4 py-6 sm:px-6 sm:py-8"
        >
          {loadingHistory ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-muted-2" />
            </div>
          ) : messages.length === 0 ? (
            <div className="mx-auto flex max-w-3xl flex-col items-center pt-8 text-center sm:pt-[10vh]">
              <h1 className="empty-title text-balance text-2xl font-bold leading-[1.15] tracking-[-0.03em] sm:text-display">
                One conversation, all your Skills
              </h1>
              <p className="empty-copy mt-3 max-w-lg text-base leading-relaxed text-muted">
                Pick one or more skills and a model in the composer, then describe the result you want.
              </p>
              <div className="mt-8 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s, i) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => useSuggestion(s)}
                    style={{ animationDelay: `${0.18 + i * 0.05}s` }}
                    className="empty-chip min-h-10 rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium text-muted shadow-card transition-colors hover:border-orange-ink hover:text-ink"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 sm:gap-6">
              {messages.map((m) => (
                <Message
                  key={m.id}
                  message={m}
                  onConfirmSelect={onConfirmSelect}
                  onPreview={onPreview}
                  disabled={streaming}
                />
              ))}
            </div>
          )}
        </div>
        {!atBottom && (
          <button
            type="button"
            onClick={() => jumpToBottom(true)}
            className="absolute bottom-3 left-1/2 z-10 flex min-h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink shadow-panel"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            {streaming ? 'Jump to latest' : 'Jump to bottom'}
          </button>
        )}
      </div>

      <div className="sr-only" role="status">
        {announcement}
      </div>

      {/* Composer */}
      <div className="relative z-30 border-t border-line bg-surface px-3 py-3 sm:px-6 sm:py-4">
        {(attachments.length > 0 || failedUploads.length > 0 || uploading) && (
          <div className="mx-auto mb-2 flex w-full max-w-3xl flex-wrap gap-2">
            {attachments.map((a) => (
              <div
                key={a.id}
                className="flex items-center gap-2 rounded-xl border border-line bg-surface py-1 pl-1 pr-1.5 shadow-card"
              >
                {a.type === 'image' ? (
                  <img src={a.url} alt="" className="h-9 w-9 rounded-lg object-cover" />
                ) : a.type === 'video' ? (
                  <video
                    src={a.url}
                    muted
                    playsInline
                    preload="metadata"
                    className="h-9 w-9 rounded-lg bg-ink object-cover"
                  />
                ) : (
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-line-soft text-muted-2">
                    <FileText className="h-4 w-4" />
                  </span>
                )}
                <span className="max-w-[160px] truncate text-xs font-medium text-ink-2">{a.name}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(a.id)}
                  className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-line-soft hover:text-ink"
                  aria-label="Remove attachment"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {failedUploads.map((item) => (
              <div
                key={item.id}
                title={item.error}
                className="flex items-center gap-2 rounded-xl border border-danger/40 bg-danger/5 py-1 pl-2 pr-1.5 shadow-card"
              >
                <AlertCircle className="h-4 w-4 flex-none text-danger" />
                <span className="max-w-[160px] truncate text-xs font-medium text-ink-2">{item.name}</span>
                <span className="flex-none text-xs font-semibold text-danger">Upload failed</span>
                <button
                  type="button"
                  onClick={() => retryUpload(item)}
                  className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-line-soft hover:text-ink"
                  aria-label={`Retry uploading ${item.name}`}
                  title="Retry upload"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => dismissFailedUpload(item.id)}
                  className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-line-soft hover:text-ink"
                  aria-label={`Remove failed upload ${item.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {uploading && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium text-muted-2 shadow-card"
              >
                <Loader2 className="h-4 w-4 animate-spin text-orange-ink" />
                Uploading…
              </div>
            )}
          </div>
        )}

        <div className="mx-auto w-full max-w-3xl">
          {/* Selected skills */}
          {selectedSkills.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {selectedSkills.map((id) => {
                const skill = skills.find((s) => s.id === id);
                if (!skill) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onToggleSkill(id)}
                    title={skill.description}
                    aria-label={`Remove ${skill.name}`}
                    className="flex min-h-8 items-center gap-1.5 rounded-full border border-orange bg-orange px-2.5 py-1 text-xs font-semibold text-ink transition-opacity hover:opacity-80"
                  >
                    <span className="text-sm leading-none">{skill.emoji}</span>
                    {skill.name}
                    <X className="h-3 w-3 opacity-70" />
                  </button>
                );
              })}
            </div>
          )}

          {pricingPreview && (
            <p
              className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-2"
              title={pricingPreview.skills
                .map((s) => {
                  const price =
                    s.pricing_mode === 'free'
                      ? 'free'
                      : s.free_quota_applied
                        ? `free quota (${s.free_quota_remaining} left${s.free_quota_period ? `, ${s.free_quota_period}` : ''})`
                        : `${s.skill_fee_credits} credits`;
                  return `${s.skill_id}: ${price}`;
                })
                .join('\n')}
            >
              <Sparkles className="h-3.5 w-3.5 flex-none text-orange-ink" />
              <span className="font-semibold text-ink-2">
                {pricingPreview.free_quota_applied || pricingPreview.skill_fee_credits === 0
                  ? 'Skill fee covered by your free quota'
                  : `Estimated ${pricingPreview.skill_fee_credits.toLocaleString('en-US')} credits in Skill fees`}
              </span>
              <span>· holds up to {pricingPreview.hold_credits.toLocaleString('en-US')} until it finishes</span>
              <span>· {pricingPreview.budget_remaining.toLocaleString('en-US')} credit budget left</span>
              {freeRunsLeft > 0 && (
                <span>
                  · {freeRunsLeft.toLocaleString('en-US')} free {freeRunsLeft === 1 ? 'run' : 'runs'} left
                </span>
              )}
            </p>
          )}

          {/* Input shell */}
          <div className="relative flex flex-col gap-1.5 rounded-2xl border border-line bg-surface p-2 shadow-card transition-colors focus-within:border-orange-deep">
            <div className="relative min-w-0">
              {!draft.trim() && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 truncate px-2 py-1.5 text-base leading-relaxed text-muted-2"
                >
                  {authenticated ? 'Describe the result you want…' : 'Sign in to send messages'}
                </div>
              )}
              <div
                ref={editorRef}
                role="textbox"
                aria-multiline="true"
                aria-label="Message"
                aria-describedby={composerDescription}
                aria-controls={slashOpen ? 'composer-skill-menu' : undefined}
                aria-activedescendant={
                  slashOpen && filteredItems.length > 0 ? `slash-item-${slashIndex}` : undefined
                }
                contentEditable
                suppressContentEditableWarning
                onInput={handleEditorInput}
                onPaste={handleEditorPaste}
                onKeyDown={handleKeyDown}
                className="composer-editor max-h-56 min-h-14 overflow-y-auto whitespace-pre-wrap break-words px-2 py-1.5 text-base leading-relaxed outline-none sm:min-h-16 sm:max-h-72"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="flex h-10 w-10 flex-none items-center justify-center rounded-xl text-muted-2 transition-colors hover:bg-line-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="Add attachment"
                title="Add attachment"
              >
                <Paperclip className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={openSkillPicker}
                title="Select a skill"
                aria-haspopup="menu"
                aria-expanded={slashOpen}
                className={cn(
                  'flex h-10 flex-none items-center gap-1 rounded-xl px-2.5 text-sm font-semibold transition-colors hover:bg-line-soft hover:text-ink',
                  skillHint ? 'bg-orange/15 text-orange-ink' : 'text-muted-2',
                )}
              >
                <Sparkles className="h-4 w-4" />
                Skill
              </button>
              {skillHint ? (
                <span
                  id="composer-skill-hint"
                  role="alert"
                  title="Select a skill to send."
                  className="min-w-0 flex-1 truncate text-right text-xs font-semibold text-danger"
                >
                  Select a skill to send.
                </span>
              ) : (
                <div className="min-w-0 flex-1" />
              )}
              <div className="relative min-w-0" ref={modelRef}>
                <button
                  type="button"
                  onClick={() => {
                    setThinkingOpen(false);
                    setModelOpen((v) => !v);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={modelOpen}
                  aria-label={modelLabel}
                  title={modelLabel}
                  className="flex h-10 min-w-0 max-w-full items-center gap-1.5 rounded-xl px-2.5 text-sm font-semibold text-muted-2 transition-colors hover:bg-line-soft hover:text-ink"
                >
                  <ModelIcon modelId={model} className="h-4 w-4 flex-none" />
                  <span className="hidden truncate min-[360px]:block">{modelLabel}</span>
                  <ChevronDown className={cn('h-3.5 w-3.5 flex-none transition-transform', modelOpen && 'rotate-180')} />
                </button>
                {modelOpen && (
                  <div
                    role="menu"
                    aria-label="Models"
                    className="absolute bottom-full right-0 z-30 mb-1 w-52 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-panel"
                  >
                    {models.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={model === m.id}
                        onClick={() => {
                          onModelChange(m.id);
                          setModelOpen(false);
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold transition-colors',
                          model === m.id ? 'bg-line-soft text-ink' : 'text-ink-2 hover:bg-paper',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <ModelIcon modelId={m.id} className="h-4 w-4 flex-none" />
                          {m.label}
                        </span>
                        {model === m.id && <Check className="h-3.5 w-3.5 flex-none text-orange-ink" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {lastBilling && <LastCallCredits billing={lastBilling} />}
              {thinkingSupported && (
                <div className="relative flex-none" ref={thinkingRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setModelOpen(false);
                      setThinkingOpen((v) => !v);
                    }}
                    aria-haspopup="menu"
                    aria-expanded={thinkingOpen}
                    aria-label={`Thinking depth: ${thinkingLabel}`}
                    title={`Thinking depth: ${thinkingLabel}`}
                    className={cn(
                      'flex h-10 items-center gap-1 rounded-xl px-2 text-sm font-semibold transition-colors hover:bg-line-soft hover:text-ink',
                      thinkingDepth ? 'text-ink-2' : 'text-muted-2',
                    )}
                  >
                    <Brain className="h-4 w-4 flex-none" />
                    <span className="hidden truncate min-[420px]:block">{thinkingLabel}</span>
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 flex-none transition-transform',
                        thinkingOpen && 'rotate-180',
                      )}
                    />
                  </button>
                  {thinkingOpen && (
                    <div
                      role="menu"
                      aria-label="Thinking depth"
                      className="absolute bottom-full right-0 z-30 mb-1 w-44 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-panel"
                    >
                      {THINKING_OPTIONS.map((opt) => {
                        const checked = thinkingDepth === opt.value;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            role="menuitemradio"
                            aria-checked={checked}
                            title={opt.hint}
                            onClick={() => {
                              onThinkingDepthChange(opt.value);
                              setThinkingOpen(false);
                            }}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold transition-colors',
                              checked ? 'bg-line-soft text-ink' : 'text-ink-2 hover:bg-paper',
                            )}
                          >
                            <span className="min-w-0 truncate">{opt.label}</span>
                            {checked && <Check className="h-3.5 w-3.5 flex-none text-orange-ink" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={streaming ? onStop : send}
                disabled={streaming ? false : (!draft.trim() && attachments.length === 0) || uploading}
                aria-label={streaming ? 'Stop generating' : 'Send'}
                title={streaming ? 'Stop generating' : 'Send'}
                className={cn(
                  'flex h-10 w-10 flex-none items-center justify-center rounded-full bg-orange text-ink shadow-[0_1px_2px_rgba(10,10,10,.3),0_8px_18px_-8px_rgba(10,10,10,.5)] transition-[transform,background-color] duration-200',
                  streaming
                    ? 'hover:scale-105 hover:bg-orange-deep'
                    : 'hover:scale-105 hover:bg-orange-deep disabled:scale-100 disabled:bg-line-soft disabled:text-muted-2 disabled:shadow-none',
                )}
              >
                {streaming ? <Square className="h-3.5 w-3.5 fill-current" /> : <ArrowUp className="h-4 w-4" />}
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {/* @ mention menu: skills (and, when typed "@", the attached files) */}
            {slashOpen && (
              <div
                ref={slashRef}
                id="composer-skill-menu"
                role="menu"
                aria-label={mentionMode === 'select' ? 'Skills' : 'Skills and files'}
                className="absolute bottom-full left-0 right-0 z-30 mb-1 max-h-64 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-panel sm:right-auto sm:w-96"
              >
                {filteredItems.length === 0 ? (
                  <p className="px-2.5 py-2 text-sm text-muted-2">Nothing matches.</p>
                ) : (
                  filteredItems.map((item, i) => {
                    const highlighted = i === slashIndex;

                    if (item.kind === 'attachment') {
                      return (
                        <button
                          key={`att-${item.id}`}
                          type="button"
                          id={`slash-item-${i}`}
                          role="menuitem"
                          data-item-index={i}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => chooseItem(item)}
                          onMouseEnter={() => setSlashIndex(i)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                            highlighted ? 'bg-line-soft' : 'hover:bg-paper',
                          )}
                        >
                          {item.mediaType === 'image' ? (
                            <img src={item.url} alt="" className="h-7 w-7 flex-none rounded-md object-cover" />
                          ) : (
                            <FileText className="h-4 w-4 flex-none text-muted-2" />
                          )}
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-2">{item.name}</span>
                          <span className="flex-none rounded-full bg-line-soft px-1.5 py-0.5 text-micro font-bold uppercase tracking-wide text-muted-2">
                            File
                          </span>
                        </button>
                      );
                    }

                    return (
                      <button
                        key={`skill-${item.id}`}
                        type="button"
                        id={`slash-item-${i}`}
                        role={mentionMode === 'select' ? 'menuitemcheckbox' : 'menuitem'}
                        aria-checked={mentionMode === 'select' ? item.active : undefined}
                        aria-disabled={item.disabled || undefined}
                        disabled={item.disabled}
                        data-item-index={i}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => chooseItem(item)}
                        onMouseEnter={() => setSlashIndex(i)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                          highlighted ? 'bg-line-soft' : item.active ? 'bg-paper' : 'hover:bg-paper',
                          item.disabled && 'cursor-not-allowed opacity-60',
                        )}
                      >
                        <span className="text-base leading-none">{item.emoji}</span>
                        <span className="min-w-0 flex-1">
                          <span className={cn('block truncate text-sm font-semibold', item.active ? 'text-ink' : 'text-ink-2')}>
                            {item.name}
                          </span>
                          <span className="block truncate text-xs text-muted-2">{item.description}</span>
                        </span>
                        {item.disabled ? (
                          <span className="flex-none text-micro font-bold uppercase tracking-[0.08em] text-danger">
                            Over {quoteMaxPerRun.toLocaleString('en-US')}/run
                          </span>
                        ) : item.quote ? (
                          <span className="flex-none text-right text-micro leading-tight text-muted-2">
                            {item.quote.pricing_mode === 'free' ? (
                              <span className="font-semibold text-success">Free</span>
                            ) : item.quote.free_quota_applied ? (
                              <span className="font-semibold text-success">
                                Free
                                {item.quote.free_quota_remaining > 0
                                  ? ` · ${item.quote.free_quota_remaining} left`
                                  : ''}
                              </span>
                            ) : (
                              <span className="font-semibold text-ink-2">
                                {item.quote.skill_fee_credits.toLocaleString('en-US')} cr
                              </span>
                            )}
                            {item.quote.estimated_token_credits + item.quote.estimated_asset_credits > 0 && (
                              <span className="block">
                                +~
                                {(
                                  item.quote.estimated_token_credits +
                                  item.quote.estimated_asset_credits
                                ).toLocaleString('en-US')}{' '}
                                run
                              </span>
                            )}
                          </span>
                        ) : null}
                        {item.active && <Check className="h-3.5 w-3.5 flex-none text-orange-ink" />}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
          {streaming ? (
            <p className="mt-1.5 px-1 text-xs text-muted-2">
              You can draft your next message and adjust Skill, model or thinking depth now — changes apply to the next turn. Use the Stop button to end this response.
            </p>
          ) : !skillHint && authenticated ? (
            <p id="composer-hint" className="mt-1.5 hidden px-1 text-xs text-muted-2 sm:block">
              Enter to send · @ to mention a skill or file
            </p>
          ) : null}
          <span id="composer-auth-hint" className="sr-only">
            {authenticated ? '' : 'Sign in to send messages.'}
          </span>
          <span id="composer-busy-status" role="status" className="sr-only">
            {streaming
              ? 'Generating a response. You can type and adjust controls for your next message, or press Stop generating to end the current response.'
              : ''}
          </span>
        </div>
      </div>
    </main>
  );
}
