import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { Check, ImagePlus, Loader2, Plus, Trash2, X } from 'lucide-react';
import {
  absolutizeUrl,
  deleteSkill,
  updateSkill,
  updateSkillImages,
  updateSkillStatus,
} from '../lib/api';
import type { Skill, SkillDetail } from '../types';
import { cn } from '../lib/utils';

const SKILL_OUTPUTS = ['Slides', 'Web', 'Image', 'Video', 'Prompt'];
const SKILL_CATEGORIES = [
  'Design & Media',
  'Content & Publishing',
  'Marketing & Growth',
  'Business Ops',
  'Data & Analytics',
  'Knowledge Management',
  'Developer Tools',
];
const ASPECT_RATIOS = ['1:1', '4:3', '16:9', '9:16', '21:9'];

const TAG_MAX = 8;
const TAG_LEN = 24;

// Same per-section row caps as the skillhub publish editor.
const ROW_LIMITS = {
  feature: 6,
  bullet: 8,
  example: 4,
  howto: 5,
  give: 6,
  get: 6,
  usecase: 6,
  changelog: 10,
  usagerule: 6,
  faq: 8,
} as const;

let rowSeq = 0;
function nextRowId(): string {
  rowSeq += 1;
  return `r${rowSeq}`;
}

interface SectionRow {
  id: string;
  title: string;
  body: string;
  image: string;
}
interface TextRow {
  id: string;
  text: string;
}
interface ExampleRow {
  id: string;
  prompt: string;
  image: string;
  format: string;
  runtime: string;
  calls: string;
}
interface ChangelogRow {
  id: string;
  version: string;
  date: string;
  title: string;
  changes: string;
}
interface FaqRow {
  id: string;
  q: string;
  a: string;
}

interface Draft {
  name: string;
  description: string;
  output: string;
  category: string;
  tags: string[];
  galleryCaption: string;
  headline: string;
  subheadline: string;
  features: SectionRow[];
  bullets: TextRow[];
  examples: ExampleRow[];
  exampleRun: { ask: string; note: string; image: string };
  howTo: SectionRow[];
  give: TextRow[];
  get: TextRow[];
  specs: {
    outputType: string;
    resolution: string;
    runtime: string;
    ratios: string[];
    worksIn: string;
  };
  extraSpecs: { label: string; value: string }[];
  useCases: SectionRow[];
  changelog: ChangelogRow[];
  usageRules: SectionRow[];
  faq: FaqRow[];
  author?: SkillDetail['author'];
}

function sectionRows(rows: { title?: string; body?: string; image?: string }[] | undefined): SectionRow[] {
  return (rows ?? []).map((row) => ({
    id: nextRowId(),
    title: row.title ?? '',
    body: row.body ?? '',
    image: row.image ?? '',
  }));
}

function textRows(values: string[] | undefined): TextRow[] {
  return (values ?? []).map((text) => ({ id: nextRowId(), text }));
}

function parseExampleMeta(meta?: string): { runtime: string; calls: string } {
  const runtime = /~(\d+)s/.exec(meta ?? '')?.[1] ?? '25';
  const calls = /(\d+)\s+calls?/.exec(meta ?? '')?.[1] ?? '1';
  return { runtime, calls };
}

function specsFromDetail(list: { label: string; value: string }[] | undefined): {
  specs: Draft['specs'];
  extraSpecs: { label: string; value: string }[];
} {
  const specs: Draft['specs'] = {
    outputType: '',
    resolution: '',
    runtime: '',
    ratios: [],
    worksIn: '',
  };
  const extraSpecs: { label: string; value: string }[] = [];
  for (const item of list ?? []) {
    switch (item.label) {
      case 'Output type':
        specs.outputType = item.value;
        break;
      case 'Resolution':
        specs.resolution = item.value;
        break;
      case 'Typical runtime':
        specs.runtime = item.value;
        break;
      case 'Aspect ratios':
        specs.ratios = item.value
          .split('·')
          .map((part) => part.trim())
          .filter(Boolean);
        break;
      case 'Works in':
        specs.worksIn = item.value;
        break;
      default:
        extraSpecs.push({ label: item.label, value: item.value });
    }
  }
  return { specs, extraSpecs };
}

function draftFromSkill(skill: Skill): Draft {
  const detail = skill.detail ?? {};
  const outputCandidate = skill.output || detail.output || '';
  const categoryCandidate = skill.category || '';
  const { specs, extraSpecs } = specsFromDetail(detail.specs);
  return {
    name: skill.name,
    description: skill.description ?? '',
    output: SKILL_OUTPUTS.includes(outputCandidate) ? outputCandidate : 'Image',
    category: SKILL_CATEGORIES.includes(categoryCandidate) ? categoryCandidate : 'Design & Media',
    tags: (detail.tags ?? []).slice(0, TAG_MAX),
    galleryCaption: detail.galleryCaption ?? '',
    headline: detail.headline ?? '',
    subheadline: detail.subheadline ?? '',
    features: sectionRows(detail.features),
    bullets: textRows(detail.whatCanCreate?.bullets),
    examples: (detail.examples ?? []).map((row) => ({
      id: nextRowId(),
      prompt: row.prompt ?? '',
      image: row.image ?? '',
      format: row.format ?? '',
      ...parseExampleMeta(row.meta),
    })),
    exampleRun: {
      ask: detail.exampleRun?.ask ?? '',
      note: detail.exampleRun?.note ?? '',
      image: detail.exampleRun?.image ?? '',
    },
    howTo: sectionRows(detail.howTo),
    give: textRows(detail.inputsOutputs?.give),
    get: textRows(detail.inputsOutputs?.get),
    specs,
    extraSpecs,
    useCases: sectionRows(detail.useCases),
    changelog: (detail.changelog ?? []).map((row) => ({
      id: nextRowId(),
      version: row.version ?? '',
      date: row.date ?? '',
      title: row.title ?? '',
      changes: (row.items ?? []).join('\n'),
    })),
    usageRules: sectionRows(detail.usageRules),
    faq: (detail.faq ?? []).map((row) => ({
      id: nextRowId(),
      q: row.q ?? '',
      a: row.a ?? '',
    })),
    author: detail.author,
  };
}

/** Mirrors skillhub's readDetailSubmission() so both editors produce the same shape. */
function buildDetail(draft: Draft): SkillDetail {
  const detail: SkillDetail = {};

  const headline = draft.headline.trim();
  if (headline) detail.headline = headline;
  const subheadline = draft.subheadline.trim();
  if (subheadline) detail.subheadline = subheadline;
  if (draft.tags.length) detail.tags = draft.tags;
  const galleryCaption = draft.galleryCaption.trim();
  if (galleryCaption) detail.galleryCaption = galleryCaption;

  const features = draft.features
    .map((row) => ({ title: row.title.trim(), body: row.body.trim() }))
    .filter((row) => row.title || row.body);
  if (features.length) detail.features = features;

  const bullets = draft.bullets.map((row) => row.text.trim()).filter(Boolean);
  if (bullets.length) detail.whatCanCreate = { bullets };

  const examples = draft.examples
    .map((row) => {
      const runtime = Number.parseInt(row.runtime, 10);
      const calls = Number.parseInt(row.calls, 10);
      const metaParts: string[] = [];
      if (Number.isFinite(runtime) && runtime > 0) metaParts.push(`~${runtime}s`);
      if (Number.isFinite(calls) && calls > 0) {
        metaParts.push(`${calls} ${calls === 1 ? 'call' : 'calls'}`);
      }
      return {
        prompt: row.prompt.trim(),
        ...(row.image.trim() ? { image: row.image.trim() } : {}),
        ...(row.format.trim() ? { format: row.format.trim() } : {}),
        ...(metaParts.length ? { meta: metaParts.join(' · ') } : {}),
      };
    })
    .filter((row) => row.prompt);
  if (examples.length) detail.examples = examples;

  const ask = draft.exampleRun.ask.trim();
  if (ask) {
    detail.exampleRun = {
      ask,
      ...(draft.exampleRun.note.trim() ? { note: draft.exampleRun.note.trim() } : {}),
      ...(draft.exampleRun.image.trim() ? { image: draft.exampleRun.image.trim() } : {}),
    };
  }

  const howTo = draft.howTo
    .map((row) => ({
      title: row.title.trim(),
      body: row.body.trim(),
      ...(row.image.trim() ? { image: row.image.trim() } : {}),
    }))
    .filter((row) => row.title || row.body);
  if (howTo.length) detail.howTo = howTo;

  const give = draft.give.map((row) => row.text.trim()).filter(Boolean);
  const getList = draft.get.map((row) => row.text.trim()).filter(Boolean);
  if (give.length || getList.length) {
    detail.inputsOutputs = { give, get: getList };
  }

  const specs: { label: string; value: string }[] = [];
  const specOutput = draft.specs.outputType.trim().slice(0, 40);
  if (specOutput) specs.push({ label: 'Output type', value: specOutput });
  const resolution = draft.specs.resolution.trim().slice(0, 40);
  if (resolution) specs.push({ label: 'Resolution', value: resolution });
  const typicalRuntime = draft.specs.runtime.trim().slice(0, 40);
  if (typicalRuntime) specs.push({ label: 'Typical runtime', value: typicalRuntime });
  if (draft.specs.ratios.length) {
    specs.push({ label: 'Aspect ratios', value: draft.specs.ratios.join(' · ') });
  }
  const worksIn = draft.specs.worksIn.trim().slice(0, 120);
  if (worksIn) specs.push({ label: 'Works in', value: worksIn });
  for (const extra of draft.extraSpecs) {
    if (extra.label.trim() && extra.value.trim()) {
      specs.push({ label: extra.label.trim(), value: extra.value.trim() });
    }
  }
  if (specs.length) detail.specs = specs.slice(0, 6);

  const useCases = draft.useCases
    .map((row) => ({
      title: row.title.trim(),
      body: row.body.trim(),
      ...(row.image.trim() ? { image: row.image.trim() } : {}),
    }))
    .filter((row) => row.title || row.body);
  if (useCases.length) detail.useCases = useCases;

  const changelog = draft.changelog
    .map((row) => {
      const version = row.version.trim().replace(/^v/i, '');
      const date = row.date.trim();
      const title = row.title.trim();
      const items = row.changes
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 5)
        .map((line) => line.slice(0, 140));
      return { version, ...(date ? { date } : {}), title, items };
    })
    .filter((row) => row.version && row.title);
  if (changelog.length) detail.changelog = changelog;

  const usageRules = draft.usageRules
    .map((row) => ({ title: row.title.trim(), body: row.body.trim() }))
    .filter((row) => row.title || row.body);
  if (usageRules.length) detail.usageRules = usageRules;

  const faq = draft.faq
    .map((row) => ({ q: row.q.trim(), a: row.a.trim() }))
    .filter((row) => row.q && row.a);
  if (faq.length) detail.faq = faq;

  if (draft.author && (draft.author.name || draft.author.bio || draft.author.links?.length)) {
    detail.author = draft.author;
  }

  return detail;
}

function errorDetail(err: unknown): string | null {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : null;
}

const INPUT =
  'min-h-9 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-base focus:border-ink sm:text-sm';
const TEXTAREA =
  'w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-1.5 text-base leading-relaxed focus:border-ink sm:text-sm';
const LABEL = 'text-meta font-bold uppercase tracking-[0.12em] text-muted-2';

function Field({
  label,
  max,
  value,
  hint,
  required,
  className,
  children,
}: {
  label: string;
  max?: number;
  value?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className="mb-1 flex items-baseline justify-between gap-2">
        <span className={LABEL}>
          {label}
          {required && <span className="ml-0.5 text-danger">*</span>}
        </span>
        {max != null && (
          <span className="flex-none font-mono text-micro text-muted-2">
            {(value ?? '').length} / {max}
          </span>
        )}
      </span>
      {children}
      {hint && <span className="mt-1 block text-meta leading-snug text-muted-2">{hint}</span>}
    </label>
  );
}

function RowCard({
  name,
  index,
  onRemove,
  children,
}: {
  name: string;
  index: number;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-line bg-paper/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-micro font-bold uppercase tracking-[0.12em] text-muted-2">
          {name} {index + 1}
        </span>
        <button
          type="button"
          onClick={onRemove}
          className="min-h-7 rounded-md px-2 text-meta font-bold text-muted-2 transition-colors hover:bg-danger/5 hover:text-danger"
        >
          Remove
        </button>
      </div>
      {children}
    </div>
  );
}

function AddRowButton({
  label,
  count,
  limit,
  onClick,
}: {
  label: string;
  count: number;
  limit: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={count >= limit}
      className="flex min-h-8 flex-none items-center gap-1 rounded-full border border-line bg-surface px-3 text-meta font-bold text-ink transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Plus className="h-3 w-3" aria-hidden />
      {label} · {count}/{limit}
    </button>
  );
}

function GroupHead({
  title,
  count,
  limit,
  addLabel,
  onAdd,
}: {
  title: string;
  count: number;
  limit: number;
  addLabel: string;
  onAdd: () => void;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-bold text-ink">{title}</span>
      <AddRowButton label={addLabel} count={count} limit={limit} onClick={onAdd} />
    </div>
  );
}

function EditorSection({
  step,
  title,
  hint,
  children,
}: {
  step: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-start gap-3">
        <span className="mt-0.5 flex h-6 min-w-8 flex-none items-center justify-center rounded-full border border-line px-1.5 font-mono text-micro font-bold text-muted-2">
          {step}
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-bold tracking-tight text-ink">{title}</h3>
          <p className="mt-0.5 text-meta leading-relaxed text-muted-2">{hint}</p>
        </div>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function ImageSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
}) {
  const list = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} className={INPUT}>
      <option value="">No image</option>
      {list.map((src) => {
        const idx = options.indexOf(src);
        const tail = src.split('/').pop() || src;
        const label =
          idx >= 0 ? `Preview ${idx + 1} — ${tail.length > 28 ? `${tail.slice(0, 25)}…` : tail}` : `Current — ${tail}`;
        return (
          <option key={src} value={src}>
            {label}
          </option>
        );
      })}
    </select>
  );
}

function TagEditor({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  const [input, setInput] = useState('');

  const add = (raw: string) => {
    let tag = raw.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');
    if (!tag) return;
    tag = tag.slice(0, TAG_LEN);
    if (tags.length >= TAG_MAX || tags.includes(tag)) return;
    onChange([...tags, tag]);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 focus-within:border-ink">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full bg-line-soft px-2 py-0.5 text-meta font-bold text-ink"
          >
            #{tag}
            <button
              type="button"
              onClick={() => onChange(tags.filter((item) => item !== tag))}
              aria-label={`Remove tag ${tag}`}
              className="flex h-4 w-4 items-center justify-center rounded-full text-muted-2 transition-colors hover:bg-ink/10 hover:text-ink"
            >
              <X className="h-2.5 w-2.5" aria-hidden />
            </button>
          </span>
        ))}
        {tags.length < TAG_MAX && (
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                add(input);
                setInput('');
              } else if (event.key === 'Backspace' && !input && tags.length) {
                onChange(tags.slice(0, -1));
              }
            }}
            onBlur={() => {
              if (input.trim()) {
                add(input);
                setInput('');
              }
            }}
            maxLength={TAG_LEN}
            placeholder="Add a tag and press Enter"
            aria-label="Add a tag"
            className="min-w-[120px] flex-1 bg-transparent px-1 py-1 text-base outline-none placeholder:text-muted-2 sm:text-sm"
          />
        )}
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-2">
        <span className="text-meta leading-snug text-muted-2">
          Up to {TAG_MAX} tags, {TAG_LEN} characters each. Shown on the Skill detail page.
        </span>
        <span className="flex-none font-mono text-micro text-muted-2">
          {tags.length} / {TAG_MAX}
        </span>
      </div>
    </div>
  );
}

export default function SkillEditorDialog({
  skill,
  badge,
  onClose,
  onChanged,
}: {
  skill: Skill;
  badge: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftFromSkill(skill));
  const [previews, setPreviews] = useState<string[]>(() =>
    (skill.previews?.length ? skill.previews : skill.preview ? [skill.preview] : []).filter((url) =>
      /^https?:\/\//i.test(url),
    ),
  );
  const [active, setActive] = useState(skill.isActive ?? true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const source = (
      skill.previews?.length ? skill.previews : skill.preview ? [skill.preview] : []
    ).filter((url) => /^https?:\/\//i.test(url));
    setPreviews(source);
  }, [skill.previews, skill.preview]);

  // Modal behavior: lock the page scroller underneath, move focus into the
  // panel, close on Escape, and restore focus and scroll on unmount.
  useEffect(() => {
    const trigger = document.activeElement;
    const panel = panelRef.current;
    let scroller: HTMLElement | null = panel?.parentElement ?? null;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    const previousOverflow = scroller?.style.overflow ?? '';
    if (scroller) scroller.style.overflow = 'hidden';
    panel?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (scroller) scroller.style.overflow = previousOverflow;
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
    // Mount/unmount only: closing is handled by the parent unmounting the dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = (update: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...update }));

  const addSectionRow = (key: 'features' | 'howTo' | 'useCases' | 'usageRules') => {
    const limitKey =
      key === 'features' ? 'feature' : key === 'howTo' ? 'howto' : key === 'useCases' ? 'usecase' : 'usagerule';
    if (draft[key].length >= ROW_LIMITS[limitKey]) return;
    patch({
      [key]: [...draft[key], { id: nextRowId(), title: '', body: '', image: '' }],
    } as Partial<Draft>);
  };

  const addTextRow = (key: 'bullets' | 'give' | 'get') => {
    const limitKey = key === 'bullets' ? 'bullet' : key;
    if (draft[key].length >= ROW_LIMITS[limitKey]) return;
    patch({ [key]: [...draft[key], { id: nextRowId(), text: '' }] } as Partial<Draft>);
  };

  const addExampleRow = () => {
    if (draft.examples.length >= ROW_LIMITS.example) return;
    patch({
      examples: [
        ...draft.examples,
        { id: nextRowId(), prompt: '', image: '', format: '', runtime: '25', calls: '1' },
      ],
    });
  };

  const addChangelogRow = () => {
    if (draft.changelog.length >= ROW_LIMITS.changelog) return;
    patch({
      changelog: [
        ...draft.changelog,
        {
          id: nextRowId(),
          version: '',
          date: new Date().toISOString().slice(0, 10),
          title: '',
          changes: '',
        },
      ],
    });
  };

  const addFaqRow = () => {
    if (draft.faq.length >= ROW_LIMITS.faq) return;
    patch({ faq: [...draft.faq, { id: nextRowId(), q: '', a: '' }] });
  };

  const updateSectionRow = (
    key: 'features' | 'howTo' | 'useCases' | 'usageRules',
    id: string,
    update: Partial<SectionRow>,
  ) => {
    patch({
      [key]: draft[key].map((row) => (row.id === id ? { ...row, ...update } : row)),
    } as Partial<Draft>);
  };

  const updateTextRow = (key: 'bullets' | 'give' | 'get', id: string, text: string) => {
    patch({
      [key]: draft[key].map((row) => (row.id === id ? { ...row, text } : row)),
    } as Partial<Draft>);
  };

  const updateExampleRow = (id: string, update: Partial<ExampleRow>) => {
    patch({
      examples: draft.examples.map((row) => (row.id === id ? { ...row, ...update } : row)),
    });
  };

  const updateChangelogRow = (id: string, update: Partial<ChangelogRow>) => {
    patch({
      changelog: draft.changelog.map((row) => (row.id === id ? { ...row, ...update } : row)),
    });
  };

  const updateFaqRow = (id: string, update: Partial<FaqRow>) => {
    patch({ faq: draft.faq.map((row) => (row.id === id ? { ...row, ...update } : row)) });
  };

  const save = async () => {
    const nextName = draft.name.trim();
    if (!nextName) {
      toast.error('Skill name cannot be empty');
      return;
    }
    for (const row of draft.changelog) {
      const hasHeader = row.version.trim() || row.title.trim();
      const hasChanges = row.changes.split(/\r?\n/).some((line) => line.trim());
      if (hasHeader && !hasChanges) {
        toast.error('Each release needs a version, a title and at least one change line');
        return;
      }
    }
    setSaving(true);
    try {
      await updateSkill(skill.id, {
        name: nextName,
        description: draft.description.trim(),
        output: draft.output,
        category: draft.category,
        detail: buildDetail(draft),
      });
      toast.success('Skill updated');
      onChanged();
      onClose();
    } catch (err) {
      toast.error(errorDetail(err) ?? 'Could not save the skill');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async () => {
    setToggling(true);
    try {
      await updateSkillStatus(skill.id, !active);
      setActive((value) => !value);
      toast.success(active ? 'Skill disabled' : 'Skill enabled');
      onChanged();
    } catch {
      toast.error('Could not change the skill status');
    } finally {
      setToggling(false);
    }
  };

  const uploadImages = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const res = await updateSkillImages(skill.id, files);
      const urls = (res.preview_images ?? [])
        .map((url) => absolutizeUrl(url))
        .filter((url) => /^https?:\/\//i.test(url));
      setPreviews(urls);
      toast.success('Preview images updated');
      onChanged();
    } catch {
      toast.error('Could not upload the preview images');
    } finally {
      setUploading(false);
    }
  };

  const removeSkill = async () => {
    setDeleting(true);
    try {
      await deleteSkill(skill.id);
      toast.success('Skill deleted');
      onChanged();
      onClose();
    } catch {
      toast.error('Could not delete the skill');
    } finally {
      setDeleting(false);
    }
  };

  const toggleRatio = (ratio: string) => {
    const ratios = draft.specs.ratios.includes(ratio)
      ? draft.specs.ratios.filter((item) => item !== ratio)
      : [...draft.specs.ratios, ratio];
    patch({ specs: { ...draft.specs, ratios } });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 bg-ink/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${skill.name}`}
        className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-surface shadow-panel outline-none"
      >
        <div className="flex items-center gap-2 border-b border-line-soft px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold tracking-tight">{skill.name}</div>
            <div className="truncate font-mono text-micro text-muted-2">{skill.id}</div>
          </div>
          <span className="flex-none rounded-full bg-yellow/60 px-2 py-0.5 text-micro font-bold uppercase tracking-wide text-ink">
            {badge}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 flex-none items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-paper hover:text-ink"
            title="Close"
            aria-label="Close editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          {/* 01 Basic info */}
          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="mb-3">
              <h3 className="text-sm font-bold tracking-tight text-ink">Basic info</h3>
              <p className="mt-0.5 text-meta leading-relaxed text-muted-2">
                The catalogue card: name, one-line description, output type, category and tags.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" max={60} value={draft.name} required>
                <input
                  value={draft.name}
                  onChange={(event) => patch({ name: event.target.value })}
                  maxLength={60}
                  className={INPUT}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Output type">
                  <select
                    value={draft.output}
                    onChange={(event) => patch({ output: event.target.value })}
                    className={INPUT}
                  >
                    {SKILL_OUTPUTS.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Category">
                  <select
                    value={draft.category}
                    onChange={(event) => patch({ category: event.target.value })}
                    className={INPUT}
                  >
                    {SKILL_CATEGORIES.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field
                label="One-line description"
                max={160}
                value={draft.description}
                hint="Used for the card summary and the page meta description."
                className="sm:col-span-2"
              >
                <input
                  value={draft.description}
                  onChange={(event) => patch({ description: event.target.value })}
                  maxLength={160}
                  className={INPUT}
                />
              </Field>
              <div className="sm:col-span-2">
                <div className="mb-1 text-meta font-bold uppercase tracking-[0.12em] text-muted-2">
                  Tags
                </div>
                <TagEditor tags={draft.tags} onChange={(tags) => patch({ tags })} />
              </div>
            </div>
          </section>

          {/* 02 Previews */}
          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="mb-3">
              <h3 className="text-sm font-bold tracking-tight text-ink">Preview images &amp; cover</h3>
              <p className="mt-0.5 text-meta leading-relaxed text-muted-2">
                The first image is the catalogue cover. Examples, use cases and the example run
                pick from these previews. Selecting images replaces the current set.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {previews.map((src) => (
                <img
                  key={src}
                  src={src}
                  alt=""
                  className="h-16 w-24 rounded-lg border border-line object-cover"
                />
              ))}
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                disabled={uploading}
                className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-muted-2 transition-colors hover:border-ink hover:text-ink disabled:opacity-60"
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                <span className="text-micro font-bold">{uploading ? 'Uploading' : 'Replace'}</span>
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  void uploadImages(files);
                }}
              />
            </div>
            <div className="mt-3">
              <Field
                label="Gallery caption"
                max={120}
                value={draft.galleryCaption}
                hint="Shown under the large Sample plate image."
              >
                <input
                  value={draft.galleryCaption}
                  onChange={(event) => patch({ galleryCaption: event.target.value })}
                  maxLength={120}
                  className={INPUT}
                />
              </Field>
            </div>
          </section>

          <div className="flex items-baseline gap-2 pt-1">
            <h2 className="text-base font-bold tracking-tight text-ink">Detail page content</h2>
            <span className="font-mono text-micro text-muted-2">5.1 – 5.9 · optional</span>
          </div>

          {/* 5.1 Hero */}
          <EditorSection
            step="5.1"
            title="Hero"
            hint="Detail page → Hero header: the line directly under the title and the supporting sentence."
          >
            <Field label="Headline" max={120} value={draft.headline}>
              <input
                value={draft.headline}
                onChange={(event) => patch({ headline: event.target.value })}
                maxLength={120}
                placeholder="One-line promise"
                className={INPUT}
              />
            </Field>
            <Field label="Subheadline" max={240} value={draft.subheadline}>
              <input
                value={draft.subheadline}
                onChange={(event) => patch({ subheadline: event.target.value })}
                maxLength={240}
                placeholder="Who it is for and what it does"
                className={INPUT}
              />
            </Field>
          </EditorSection>

          {/* 5.2 Overview */}
          <EditorSection
            step="5.2"
            title="Overview"
            hint="Detail page → Overview: a 2×2 feature grid plus a “What you can create” checklist."
          >
            <div>
              <GroupHead
                title="Features (3–4 recommended, max 6)"
                count={draft.features.length}
                limit={ROW_LIMITS.feature}
                addLabel="Add feature"
                onAdd={() => addSectionRow('features')}
              />
              <div className="space-y-2">
                {draft.features.map((row, index) => (
                  <RowCard
                    key={row.id}
                    name="Feature"
                    index={index}
                    onRemove={() =>
                      patch({ features: draft.features.filter((item) => item.id !== row.id) })
                    }
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Field label="Title" max={40} value={row.title}>
                        <input
                          value={row.title}
                          onChange={(event) =>
                            updateSectionRow('features', row.id, { title: event.target.value })
                          }
                          maxLength={40}
                          placeholder="Short feature name"
                          className={INPUT}
                        />
                      </Field>
                      <Field label="Description" max={160} value={row.body}>
                        <input
                          value={row.body}
                          onChange={(event) =>
                            updateSectionRow('features', row.id, { body: event.target.value })
                          }
                          maxLength={160}
                          placeholder="One sentence about what it does"
                          className={INPUT}
                        />
                      </Field>
                    </div>
                  </RowCard>
                ))}
              </div>
            </div>
            <div>
              <GroupHead
                title="What you can create (3–5 recommended, max 8)"
                count={draft.bullets.length}
                limit={ROW_LIMITS.bullet}
                addLabel="Add bullet"
                onAdd={() => addTextRow('bullets')}
              />
              <div className="space-y-2">
                {draft.bullets.map((row, index) => (
                  <RowCard
                    key={row.id}
                    name="Bullet"
                    index={index}
                    onRemove={() =>
                      patch({ bullets: draft.bullets.filter((item) => item.id !== row.id) })
                    }
                  >
                    <Field label="Outcome" max={120} value={row.text}>
                      <input
                        value={row.text}
                        onChange={(event) => updateTextRow('bullets', row.id, event.target.value)}
                        maxLength={120}
                        placeholder="Title — description"
                        className={INPUT}
                      />
                    </Field>
                  </RowCard>
                ))}
              </div>
            </div>
          </EditorSection>

          {/* 5.3 Examples */}
          <EditorSection
            step="5.3"
            title="Examples"
            hint="Detail page → Examples: up to 4 prompt cards in a 2×2 grid. They also become starter chips in the Try composer."
          >
            <div>
              <GroupHead
                title="Example prompts (max 4)"
                count={draft.examples.length}
                limit={ROW_LIMITS.example}
                addLabel="Add example"
                onAdd={addExampleRow}
              />
              <div className="space-y-2">
                {draft.examples.map((row, index) => (
                  <RowCard
                    key={row.id}
                    name="Example"
                    index={index}
                    onRemove={() =>
                      patch({ examples: draft.examples.filter((item) => item.id !== row.id) })
                    }
                  >
                    <div className="space-y-2">
                      <Field
                        label="Prompt"
                        max={200}
                        value={row.prompt}
                        required
                        hint="Also becomes a starter chip in the Try composer."
                      >
                        <textarea
                          value={row.prompt}
                          onChange={(event) =>
                            updateExampleRow(row.id, { prompt: event.target.value })
                          }
                          rows={2}
                          maxLength={200}
                          placeholder="The one-line request a user would type"
                          className={TEXTAREA}
                        />
                      </Field>
                      <div className="grid gap-2 sm:grid-cols-4">
                        <Field label="Output image">
                          <ImageSelect
                            value={row.image}
                            onChange={(image) => updateExampleRow(row.id, { image })}
                            options={previews}
                          />
                        </Field>
                        <Field label="Format label" max={24} value={row.format}>
                          <input
                            value={row.format}
                            onChange={(event) =>
                              updateExampleRow(row.id, { format: event.target.value })
                            }
                            maxLength={24}
                            placeholder="Timeline · 16:9"
                            className={INPUT}
                          />
                        </Field>
                        <Field label="Runtime (s)">
                          <input
                            type="number"
                            min={1}
                            max={600}
                            step={1}
                            value={row.runtime}
                            onChange={(event) =>
                              updateExampleRow(row.id, { runtime: event.target.value })
                            }
                            className={INPUT}
                          />
                        </Field>
                        <Field label="Calls">
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={row.calls}
                            onChange={(event) =>
                              updateExampleRow(row.id, { calls: event.target.value })
                            }
                            className={INPUT}
                          />
                        </Field>
                      </div>
                    </div>
                  </RowCard>
                ))}
              </div>
            </div>
          </EditorSection>

          {/* 5.4 How it works */}
          <EditorSection
            step="5.4"
            title="How it works"
            hint="Detail page → How it works: numbered step cards, followed by the “You ask → You get” example run."
          >
            <div>
              <GroupHead
                title="Steps (3 recommended, max 5)"
                count={draft.howTo.length}
                limit={ROW_LIMITS.howto}
                addLabel="Add step"
                onAdd={() => addSectionRow('howTo')}
              />
              <div className="space-y-2">
                {draft.howTo.map((row, index) => (
                  <RowCard
                    key={row.id}
                    name="Step"
                    index={index}
                    onRemove={() =>
                      patch({ howTo: draft.howTo.filter((item) => item.id !== row.id) })
                    }
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Field label="Step title" max={60} value={row.title}>
                        <input
                          value={row.title}
                          onChange={(event) =>
                            updateSectionRow('howTo', row.id, { title: event.target.value })
                          }
                          maxLength={60}
                          placeholder="e.g. Paste your source"
                          className={INPUT}
                        />
                      </Field>
                      <Field label="Step image">
                        <ImageSelect
                          value={row.image}
                          onChange={(image) => updateSectionRow('howTo', row.id, { image })}
                          options={previews}
                        />
                      </Field>
                      <Field
                        label="Description"
                        max={200}
                        value={row.body}
                        className="sm:col-span-2"
                      >
                        <textarea
                          value={row.body}
                          onChange={(event) =>
                            updateSectionRow('howTo', row.id, { body: event.target.value })
                          }
                          rows={2}
                          maxLength={200}
                          placeholder="What happens in this step"
                          className={TEXTAREA}
                        />
                      </Field>
                    </div>
                  </RowCard>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs font-bold text-ink">Example run</div>
              <div className="space-y-3 rounded-xl border border-line bg-paper/60 p-3">
                <Field label="You ask — prompt" max={200} value={draft.exampleRun.ask}>
                  <textarea
                    value={draft.exampleRun.ask}
                    onChange={(event) =>
                      patch({ exampleRun: { ...draft.exampleRun, ask: event.target.value } })
                    }
                    rows={2}
                    maxLength={200}
                    placeholder="The one-line request you would show in the example"
                    className={TEXTAREA}
                  />
                </Field>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label="You get — image">
                    <ImageSelect
                      value={draft.exampleRun.image}
                      onChange={(image) =>
                        patch({ exampleRun: { ...draft.exampleRun, image } })
                      }
                      options={previews}
                    />
                  </Field>
                  <Field label="Note" max={240} value={draft.exampleRun.note}>
                    <textarea
                      value={draft.exampleRun.note}
                      onChange={(event) =>
                        patch({ exampleRun: { ...draft.exampleRun, note: event.target.value } })
                      }
                      rows={2}
                      maxLength={240}
                      placeholder="What the Skill did to get there"
                      className={TEXTAREA}
                    />
                  </Field>
                </div>
              </div>
            </div>
          </EditorSection>

          {/* 5.5 Inputs & outputs */}
          <EditorSection
            step="5.5"
            title="Inputs & outputs"
            hint="Detail page → Inputs & outputs: the “What you give / What you get” panels and the specification table."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <GroupHead
                  title="What you give (max 6)"
                  count={draft.give.length}
                  limit={ROW_LIMITS.give}
                  addLabel="Add item"
                  onAdd={() => addTextRow('give')}
                />
                <div className="space-y-2">
                  {draft.give.map((row, index) => (
                    <RowCard
                      key={row.id}
                      name="Give"
                      index={index}
                      onRemove={() =>
                        patch({ give: draft.give.filter((item) => item.id !== row.id) })
                      }
                    >
                      <Field label="Item" max={100} value={row.text}>
                        <input
                          value={row.text}
                          onChange={(event) => updateTextRow('give', row.id, event.target.value)}
                          maxLength={100}
                          placeholder="Title — short description"
                          className={INPUT}
                        />
                      </Field>
                    </RowCard>
                  ))}
                </div>
              </div>
              <div>
                <GroupHead
                  title="What you get (max 6)"
                  count={draft.get.length}
                  limit={ROW_LIMITS.get}
                  addLabel="Add item"
                  onAdd={() => addTextRow('get')}
                />
                <div className="space-y-2">
                  {draft.get.map((row, index) => (
                    <RowCard
                      key={row.id}
                      name="Get"
                      index={index}
                      onRemove={() => patch({ get: draft.get.filter((item) => item.id !== row.id) })}
                    >
                      <Field label="Item" max={100} value={row.text}>
                        <input
                          value={row.text}
                          onChange={(event) => updateTextRow('get', row.id, event.target.value)}
                          maxLength={100}
                          placeholder="Title — short description"
                          className={INPUT}
                        />
                      </Field>
                    </RowCard>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs font-bold text-ink">Specs</div>
              <div className="grid gap-3 rounded-xl border border-line bg-paper/60 p-3 sm:grid-cols-3">
                <Field label="Output type" max={40} value={draft.specs.outputType}>
                  <input
                    value={draft.specs.outputType}
                    onChange={(event) =>
                      patch({ specs: { ...draft.specs, outputType: event.target.value } })
                    }
                    maxLength={40}
                    placeholder="e.g. Image (PNG)"
                    className={INPUT}
                  />
                </Field>
                <Field label="Resolution" max={40} value={draft.specs.resolution}>
                  <input
                    value={draft.specs.resolution}
                    onChange={(event) =>
                      patch({ specs: { ...draft.specs, resolution: event.target.value } })
                    }
                    maxLength={40}
                    placeholder="e.g. Up to 2048 px"
                    className={INPUT}
                  />
                </Field>
                <Field label="Typical runtime" max={40} value={draft.specs.runtime}>
                  <input
                    value={draft.specs.runtime}
                    onChange={(event) =>
                      patch({ specs: { ...draft.specs, runtime: event.target.value } })
                    }
                    maxLength={40}
                    placeholder="e.g. 15–40 seconds"
                    className={INPUT}
                  />
                </Field>
                <div className="sm:col-span-2">
                  <div className="mb-1 text-meta font-bold uppercase tracking-[0.12em] text-muted-2">
                    Aspect ratios
                  </div>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Aspect ratios">
                    {ASPECT_RATIOS.map((ratio) => {
                      const checked = draft.specs.ratios.includes(ratio);
                      return (
                        <button
                          key={ratio}
                          type="button"
                          aria-pressed={checked}
                          onClick={() => toggleRatio(ratio)}
                          className={cn(
                            'min-h-8 rounded-full border px-3 text-xs font-bold transition-colors',
                            checked
                              ? 'border-ink bg-ink text-surface'
                              : 'border-line bg-surface text-muted transition-colors hover:border-ink hover:text-ink',
                          )}
                        >
                          {ratio}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <Field label="Works in" max={120} value={draft.specs.worksIn}>
                  <input
                    value={draft.specs.worksIn}
                    onChange={(event) =>
                      patch({ specs: { ...draft.specs, worksIn: event.target.value } })
                    }
                    maxLength={120}
                    placeholder="Claude Code · Codex · Cursor"
                    className={INPUT}
                  />
                </Field>
              </div>
            </div>
          </EditorSection>

          {/* 5.6 Use cases */}
          <EditorSection
            step="5.6"
            title="Use cases"
            hint="Detail page → Use cases: cards with an optional image picked from your previews."
          >
            <GroupHead
              title="Scenarios (2–3 recommended, max 6)"
              count={draft.useCases.length}
              limit={ROW_LIMITS.usecase}
              addLabel="Add use case"
              onAdd={() => addSectionRow('useCases')}
            />
            <div className="space-y-2">
              {draft.useCases.map((row, index) => (
                <RowCard
                  key={row.id}
                  name="Use case"
                  index={index}
                  onRemove={() =>
                    patch({ useCases: draft.useCases.filter((item) => item.id !== row.id) })
                  }
                >
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Title" max={40} value={row.title}>
                      <input
                        value={row.title}
                        onChange={(event) =>
                          updateSectionRow('useCases', row.id, { title: event.target.value })
                        }
                        maxLength={40}
                        placeholder="e.g. Content marketing"
                        className={INPUT}
                      />
                    </Field>
                    <Field label="Image">
                      <ImageSelect
                        value={row.image}
                        onChange={(image) => updateSectionRow('useCases', row.id, { image })}
                        options={previews}
                      />
                    </Field>
                    <Field
                      label="Description"
                      max={140}
                      value={row.body}
                      className="sm:col-span-2"
                    >
                      <textarea
                        value={row.body}
                        onChange={(event) =>
                          updateSectionRow('useCases', row.id, { body: event.target.value })
                        }
                        rows={2}
                        maxLength={140}
                        placeholder="What this scenario looks like"
                        className={TEXTAREA}
                      />
                    </Field>
                  </div>
                </RowCard>
              ))}
            </div>
          </EditorSection>

          {/* 5.7 Version history */}
          <EditorSection
            step="5.7"
            title="Version history"
            hint="Detail page → Version history: the release timeline. Newest release first; new rows pre-fill today's date."
          >
            <GroupHead
              title="Releases (max 10)"
              count={draft.changelog.length}
              limit={ROW_LIMITS.changelog}
              addLabel="Add release"
              onAdd={addChangelogRow}
            />
            <div className="space-y-2">
              {draft.changelog.map((row, index) => (
                <RowCard
                  key={row.id}
                  name="Release"
                  index={index}
                  onRemove={() =>
                    patch({ changelog: draft.changelog.filter((item) => item.id !== row.id) })
                  }
                >
                  <div className="space-y-2">
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Field label="Version" required>
                        <input
                          value={row.version}
                          onChange={(event) =>
                            updateChangelogRow(row.id, { version: event.target.value })
                          }
                          placeholder="v2.3.0"
                          className={INPUT}
                        />
                      </Field>
                      <Field label="Date">
                        <input
                          type="date"
                          value={row.date}
                          onChange={(event) =>
                            updateChangelogRow(row.id, { date: event.target.value })
                          }
                          className={INPUT}
                        />
                      </Field>
                      <Field label="Release title" max={60} value={row.title} required>
                        <input
                          value={row.title}
                          onChange={(event) =>
                            updateChangelogRow(row.id, { title: event.target.value })
                          }
                          maxLength={60}
                          placeholder="What is new in this version"
                          className={INPUT}
                        />
                      </Field>
                    </div>
                    <Field
                      label="Changes"
                      required
                      hint="One change per line — 1 to 5 lines, up to 140 characters each."
                    >
                      <textarea
                        value={row.changes}
                        onChange={(event) =>
                          updateChangelogRow(row.id, { changes: event.target.value })
                        }
                        rows={3}
                        placeholder="One change per line (1–5 lines, 140 chars each)"
                        className={TEXTAREA}
                      />
                    </Field>
                  </div>
                </RowCard>
              ))}
            </div>
          </EditorSection>

          {/* 5.8 Usage notes */}
          <EditorSection
            step="5.8"
            title="Usage & commercial notes"
            hint="Detail page → Usage: rights, accuracy and commercial-use terms shown as cards."
          >
            <GroupHead
              title="Notes (2–3 recommended, max 6)"
              count={draft.usageRules.length}
              limit={ROW_LIMITS.usagerule}
              addLabel="Add note"
              onAdd={() => addSectionRow('usageRules')}
            />
            <div className="space-y-2">
              {draft.usageRules.map((row, index) => (
                <RowCard
                  key={row.id}
                  name="Note"
                  index={index}
                  onRemove={() =>
                    patch({ usageRules: draft.usageRules.filter((item) => item.id !== row.id) })
                  }
                >
                  <div className="space-y-2">
                    <Field label="Title" max={40} value={row.title}>
                      <input
                        value={row.title}
                        onChange={(event) =>
                          updateSectionRow('usageRules', row.id, { title: event.target.value })
                        }
                        maxLength={40}
                        placeholder="e.g. Output rights"
                        className={INPUT}
                      />
                    </Field>
                    <Field label="Note" max={200} value={row.body}>
                      <textarea
                        value={row.body}
                        onChange={(event) =>
                          updateSectionRow('usageRules', row.id, { body: event.target.value })
                        }
                        rows={2}
                        maxLength={200}
                        placeholder="The rule in plain words"
                        className={TEXTAREA}
                      />
                    </Field>
                  </div>
                </RowCard>
              ))}
            </div>
          </EditorSection>

          {/* 5.9 FAQ */}
          <EditorSection
            step="5.9"
            title="FAQ"
            hint="Detail page → FAQ: collapsible questions, also written into FAQ structured data for search engines."
          >
            <GroupHead
              title="Questions (4–5 recommended, max 8)"
              count={draft.faq.length}
              limit={ROW_LIMITS.faq}
              addLabel="Add question"
              onAdd={addFaqRow}
            />
            <div className="space-y-2">
              {draft.faq.map((row, index) => (
                <RowCard
                  key={row.id}
                  name="Question"
                  index={index}
                  onRemove={() => patch({ faq: draft.faq.filter((item) => item.id !== row.id) })}
                >
                  <div className="space-y-2">
                    <Field label="Question" max={120} value={row.q} required>
                      <input
                        value={row.q}
                        onChange={(event) => updateFaqRow(row.id, { q: event.target.value })}
                        maxLength={120}
                        placeholder="e.g. Does it need an API key?"
                        className={INPUT}
                      />
                    </Field>
                    <Field label="Answer" max={400} value={row.a} required>
                      <textarea
                        value={row.a}
                        onChange={(event) => updateFaqRow(row.id, { a: event.target.value })}
                        rows={2}
                        maxLength={400}
                        placeholder="A short, direct answer"
                        className={TEXTAREA}
                      />
                    </Field>
                  </div>
                </RowCard>
              ))}
            </div>
          </EditorSection>

          {/* Status */}
          <div className="flex items-center justify-between rounded-xl border border-line px-4 py-3">
            <div className="min-w-0">
              <div className="text-xs font-bold">{active ? 'Enabled' : 'Disabled'}</div>
              <div className="text-meta text-muted-2">
                {active
                  ? 'Visible in the market and selectable in chat.'
                  : 'Hidden from everyone except you.'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void toggleActive()}
              disabled={toggling}
              className={cn(
                'flex min-h-9 flex-none items-center gap-1 rounded-full px-3 py-1 text-xs font-bold transition-colors disabled:opacity-60',
                active ? 'bg-line-soft text-ink' : 'bg-ink text-surface',
              )}
            >
              {toggling ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : active ? null : (
                <Check className="h-3 w-3" />
              )}
              {active ? 'Disable' : 'Enable'}
            </button>
          </div>
        </div>

        <div className="space-y-2 border-t border-line-soft bg-surface px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-ink py-2.5 text-sm font-bold text-surface transition-transform hover:-translate-y-0.5 disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save changes
          </button>
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-bold text-danger transition-colors hover:bg-danger/5"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete skill
            </button>
          ) : (
            <div className="rounded-xl border border-danger/30 bg-danger/5 p-3">
              <p className="text-xs font-semibold text-ink">
                Delete “{skill.name}”? It disappears for every user and cannot be recovered.
              </p>
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-9 rounded-full px-3 py-1 text-xs font-bold text-muted transition-colors hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void removeSkill()}
                  disabled={deleting}
                  className="flex min-h-9 items-center gap-1.5 rounded-full bg-danger px-3 py-1 text-xs font-bold text-surface disabled:opacity-60"
                >
                  {deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
