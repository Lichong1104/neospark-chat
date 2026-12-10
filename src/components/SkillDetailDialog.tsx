import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Link2, Loader2, Star, Trash2, X } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import {
  deleteSkillReview,
  listSkillReviews,
  reviewErrorCode,
  saveSkillReview,
} from '../lib/api';
import type { Skill, SkillReviewItem, SkillReviewsSummary } from '../types';
import { cn } from '../lib/utils';

const MARKETING_BASE = 'https://useneospark.com';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function shareUrlFor(skillId: string): string {
  return `${MARKETING_BASE}/skills/${encodeURIComponent(skillId)}/`;
}

function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className="flex items-center gap-0.5" role="img" aria-label={`Rated ${value} out of 5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <Star
          key={i}
          aria-hidden
          className={cn(
            'h-3.5 w-3.5',
            i < Math.round(value) ? 'fill-yellow text-ink-2' : 'text-line',
            className,
          )}
        />
      ))}
    </span>
  );
}

function ReviewRow({
  review,
  onDelete,
  deleting,
}: {
  review: SkillReviewItem;
  onDelete: (() => void) | null;
  deleting: boolean;
}) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  return (
    <li className="flex gap-3 py-3.5">
      <div className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-line-soft text-meta font-bold text-muted-2">
        {review.user_name.slice(0, 1).toUpperCase()}
      </div>
      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-bold text-ink">{review.user_name}</span>
          {review.is_mine && (
            <span className="rounded-full bg-yellow/60 px-1.5 py-0.5 text-meta font-bold uppercase tracking-wide text-ink">
              You
            </span>
          )}
          {/* The meta line steps aside while the delete prompt is open so the
              two buttons fit on a phone without colliding with the date. */}
          {!confirming && (
            <span className="ml-auto flex flex-none items-center gap-2 text-meta text-muted-2">
              {review.rating != null && <Stars value={review.rating} />}
              {review.created_at && (
                <time dateTime={review.created_at} className="tabular-nums">
                  {new Date(review.created_at).toLocaleDateString()}
                </time>
              )}
            </span>
          )}
        </div>
        {review.comment && (
          <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-muted">
            {review.comment}
          </p>
        )}
        {review.is_hidden && (
          <p className="mt-2 rounded-lg bg-danger/5 px-2.5 py-2 text-meta font-semibold text-danger">
            Hidden by a moderator
            {review.hidden_reason ? `: ${review.hidden_reason}` : '.'} It isn't counted in the public
            rating.
          </p>
        )}
      </div>
      {onDelete &&
        (confirming ? (
          <div className="flex flex-none items-start gap-1">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="h-9 rounded-md px-2 text-meta font-bold text-muted-2 transition-colors hover:bg-line-soft hover:text-ink"
            >
              Keep
            </button>
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting}
              className="flex h-9 items-center gap-1 rounded-md bg-danger/10 px-2.5 text-meta font-bold text-danger transition-colors hover:bg-danger/15 disabled:opacity-60"
            >
              {deleting && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
              Delete
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={deleting}
            title="Delete your review"
            aria-label="Delete your review"
            className="flex h-9 w-9 flex-none items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-danger/5 hover:text-danger disabled:opacity-60"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        ))}
    </li>
  );
}

export default function SkillDetailDialog({
  skill,
  onClose,
  onChanged,
}: {
  skill: Skill;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { openLogin, loginModalOpen, user } = useAuth();
  const [summary, setSummary] = useState<SkillReviewsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sort, setSort] = useState<'newest' | 'rating'>('newest');
  const [loadingMore, setLoadingMore] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<Element | null>(null);
  const loadedOnce = useRef(false);
  const onCloseRef = useRef(onClose);
  // The login dialog renders above this one; while it's open the Tab/Escape
  // trap here must stand down so it can't steal focus back into the covered panel.
  const loginOpenRef = useRef(loginModalOpen);
  const descriptionRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    loginOpenRef.current = loginModalOpen;
  });

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Modal behavior lives here in one place: lock the page scroller underneath,
  // move focus into the panel, trap Tab inside it, and hand focus back to the
  // card that opened it on close.
  useEffect(() => {
    triggerRef.current = document.activeElement;
    const dialog = dialogRef.current;
    let scroller: HTMLElement | null = dialog?.parentElement ?? null;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    const previousOverflow = scroller?.style.overflow ?? '';
    if (scroller) scroller.style.overflow = 'hidden';
    dialog?.focus({ preventScroll: true });

    // Hide everything else in the page subtree from assistive tech and make it
    // unfocusable. Stop at #root so the login dialog rendered beside the page
    // stays reachable.
    const inerted: HTMLElement[] = [];
    let node: HTMLElement | null = dialog;
    while (node) {
      const parent = node.parentElement;
      if (!parent || parent === document.body || parent.id === 'root') break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node || !(sibling instanceof HTMLElement)) continue;
        if (!sibling.hasAttribute('inert')) {
          sibling.setAttribute('inert', '');
          inerted.push(sibling);
        }
      }
      node = parent;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (loginOpenRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      for (const el of inerted) el.removeAttribute('inert');
      if (scroller) scroller.style.overflow = previousOverflow;
      const trigger = triggerRef.current;
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);

  // Returning from the login dialog: hand focus back to the panel (the sign-in
  // link that opened it may have been replaced by the review form).
  const prevLoginOpen = useRef(loginModalOpen);
  useEffect(() => {
    if (prevLoginOpen.current && !loginModalOpen) dialogRef.current?.focus({ preventScroll: true });
    prevLoginOpen.current = loginModalOpen;
  }, [loginModalOpen]);

  const load = useCallback(
    async (nextSort: 'newest' | 'rating', syncForm = false) => {
      setLoading(true);
      setLoadError(false);
      try {
        const data = await listSkillReviews(skill.id, { sort: nextSort, limit: 10 });
        setSummary(data);
        if (syncForm) {
          setRating(data.my_review?.rating ?? 0);
          setComment(data.my_review?.comment ?? '');
        }
      } catch {
        setLoadError(true);
      } finally {
        setLoading(false);
        loadedOnce.current = true;
      }
    },
    [skill.id],
  );

  useEffect(() => {
    // Only the first fetch adopts the saved review; switching sort afterwards
    // keeps whatever draft the user has typed.
    void load(sort, !loadedOnce.current);
  }, [load, sort]);

  // Signing in changes can_review, so re-read the summary for the new identity.
  const userRef = useRef(user);
  useEffect(() => {
    if (user === userRef.current) return;
    userRef.current = user;
    if (user) void load(sort, true);
  }, [user, load, sort]);

  const loadMore = async () => {
    if (!summary || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await listSkillReviews(skill.id, {
        sort,
        offset: summary.comments.length,
        limit: 10,
      });
      setSummary({
        ...next,
        comments: [...summary.comments, ...next.comments],
        offset: 0,
      });
    } catch {
      toast.error('Could not load more reviews');
    } finally {
      setLoadingMore(false);
    }
  };

  const share = async () => {
    const url = shareUrlFor(skill.id);
    if (navigator.share) {
      try {
        await navigator.share({ title: skill.name, text: skill.description, url });
        return;
      } catch {
        // user dismissed the share sheet — fall through to copy
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  const submit = async () => {
    if (!summary?.can_review) return;
    if (rating === 0 && !comment.trim()) {
      toast.error('Add a rating or a comment first');
      return;
    }
    setSaving(true);
    try {
      await saveSkillReview(skill.id, { rating: rating || null, comment: comment.trim() || null });
      toast.success(summary.my_review ? 'Review updated' : 'Thanks for the review');
      await load(sort, true);
      onChanged();
    } catch (err) {
      const code = reviewErrorCode(err);
      if (code === 'usage_required') {
        toast.error('Use this Skill in chat first, then review it');
      } else if (code === 'owner_cannot_review') {
        toast.error("You can't review your own Skill");
      } else {
        toast.error('Could not save your review');
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!summary?.my_review) return;
    setDeleting(true);
    try {
      await deleteSkillReview(skill.id, summary.my_review.id);
      toast.success('Review deleted');
      await load(sort, true);
      onChanged();
    } catch {
      toast.error('Could not delete your review');
    } finally {
      setDeleting(false);
    }
  };

  const description = skill.description ?? '';

  // Show "Show more" only when the clamped copy actually overflows — length in
  // characters lies at wide measures where four lines hold more than the clamp.
  useEffect(() => {
    const el = descriptionRef.current;
    if (!el || expanded) return;
    let disposed = false;
    const measure = () => {
      if (!disposed) setCanExpand(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    window.addEventListener('resize', measure);
    void document.fonts?.ready.then(measure);
    return () => {
      disposed = true;
      window.removeEventListener('resize', measure);
    };
  }, [description, expanded]);

  const avg = summary?.rating_avg;
  const ratingCount = summary?.rating_count ?? skill.ratingCount ?? 0;
  const reviewTotal = summary?.comment_count ?? summary?.total ?? ratingCount;
  const installs = skill.installs ?? 0;
  const installsLabel =
    installs === 0 ? 'No installs yet' : installs === 1 ? '1 install' : `${installs.toLocaleString('en-US')} installs`;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-3 sm:p-4">
      <div
        aria-hidden
        className="animate-scrim-in absolute inset-0 bg-ink/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="skill-detail-title"
        tabIndex={-1}
        className="animate-panel-in relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-surface shadow-panel"
      >
        <header className="flex items-start gap-3 border-b border-line-soft px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="skill-detail-title" className="truncate text-lg font-bold tracking-tight text-ink">
              {skill.name}
            </h2>
            <p className="truncate font-mono text-meta leading-5 text-muted-2">{skill.id}</p>
          </div>
          <button
            type="button"
            onClick={() => void share()}
            className="flex min-h-9 flex-none items-center gap-1.5 rounded-full border border-line px-3 text-xs font-bold text-ink transition-colors hover:border-ink"
            title="Share this Skill"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden />
            Share
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 flex-none items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-paper hover:text-ink"
            title="Close"
            aria-label="Close skill details"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <section className="flex flex-col gap-4 px-5 py-5 sm:flex-row">
            <div className="relative aspect-[16/9] w-full flex-none overflow-hidden rounded-xl border border-line bg-paper sm:aspect-auto sm:h-36 sm:w-48">
              {skill.preview ? (
                <img
                  src={skill.preview}
                  alt={`${skill.name} preview`}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="grid h-full w-full place-items-center text-5xl" aria-hidden>
                  {skill.emoji ?? '⚙️'}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p
                ref={descriptionRef}
                className={cn(
                  'max-w-[62ch] text-sm leading-relaxed text-muted',
                  !expanded && 'line-clamp-4',
                )}
              >
                {description || 'No description yet.'}
              </p>
              {canExpand && (
                <button
                  type="button"
                  onClick={() => setExpanded((value) => !value)}
                  className="mt-1 text-meta font-bold text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
                >
                  {expanded ? 'Show less' : 'Show more'}
                </button>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-muted-2">
                <span className="flex items-center gap-1">
                  <Star
                    className={cn('h-3.5 w-3.5', avg ? 'fill-yellow text-ink-2' : 'text-line')}
                    aria-hidden
                  />
                  {avg != null ? (
                    <>
                      {avg.toFixed(1)}
                      {ratingCount > 0 && <span className="font-normal">({ratingCount} ratings)</span>}
                    </>
                  ) : (
                    <span className="font-normal">No ratings yet</span>
                  )}
                </span>
                <span className="text-line" aria-hidden>
                  ·
                </span>
                <span className="font-normal">{installsLabel}</span>
              </div>
            </div>
          </section>

          <section className="border-t border-line-soft px-5 py-5" aria-labelledby="reviews-title">
            <div className="flex items-end justify-between gap-3 border-b border-line-soft">
              <h3
                id="reviews-title"
                className="flex items-baseline gap-2 pb-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2"
              >
                Reviews
                {reviewTotal > 0 && (
                  <span className="rounded-full bg-line-soft px-2 py-0.5 text-meta font-bold normal-case tracking-normal text-muted-2">
                    {reviewTotal}
                  </span>
                )}
              </h3>
              <div className="flex items-center gap-4" role="group" aria-label="Sort reviews">
                {(['newest', 'rating'] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSort(key)}
                    aria-pressed={sort === key}
                    className={cn(
                      'min-h-8 border-b-2 pb-2 pt-1 text-xs font-bold transition-colors',
                      sort === key
                        ? 'border-ink text-ink'
                        : 'border-transparent text-muted-2 hover:text-ink',
                    )}
                  >
                    {key === 'newest' ? 'Newest' : 'Highest rated'}
                  </button>
                ))}
              </div>
            </div>

            <div aria-busy={loading}>
              {loading && !summary ? (
                <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-10 text-muted-2">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  <span className="text-xs font-semibold">Loading reviews…</span>
                </div>
              ) : loadError ? (
                <div role="alert" className="py-8 text-center">
                  <p className="text-xs leading-relaxed text-muted-2">
                    Could not load reviews right now. Check your connection and try again.
                  </p>
                  <button
                    type="button"
                    onClick={() => void load(sort)}
                    className="mt-2 text-meta font-bold text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
                  >
                    Try again
                  </button>
                </div>
              ) : summary && summary.comments.length === 0 ? (
                <div className="flex flex-col items-center px-4 py-10 text-center">
                  <span
                    aria-hidden
                    className="grid h-11 w-11 place-items-center rounded-full border border-line text-muted-2"
                  >
                    <Star className="h-5 w-5" />
                  </span>
                  <p className="mt-3 text-sm font-bold text-ink">No reviews yet</p>
                  <p className="mt-1 max-w-[36ch] text-xs leading-relaxed text-muted-2">
                    Used this Skill? Be the first to rate it — it shows up right away.
                  </p>
                </div>
              ) : (
                <ul
                  className={cn(
                    'divide-y divide-line-soft transition-opacity',
                    loading && 'opacity-50',
                  )}
                >
                  {summary?.comments.map((review) => (
                    <ReviewRow key={review.id} review={review} onDelete={null} deleting={false} />
                  ))}
                </ul>
              )}

              {summary && summary.comments.length < summary.total && (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-line py-2 text-xs font-bold text-ink transition-colors hover:border-ink disabled:opacity-60"
                >
                  {loadingMore && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                  Load more reviews
                </button>
              )}
            </div>
          </section>

          {summary && summary.my_review && (
            <section className="border-t border-line-soft px-5 py-5" aria-labelledby="my-review-title">
              <h3
                id="my-review-title"
                className="text-xs font-bold uppercase tracking-[0.12em] text-muted-2"
              >
                Your review
              </h3>
              <ul className="divide-y divide-line-soft">
                <ReviewRow
                  review={summary.my_review}
                  onDelete={() => void remove()}
                  deleting={deleting}
                />
              </ul>
            </section>
          )}

          <section className="border-t border-line-soft px-5 py-5" aria-labelledby="review-form-title">
            <h3
              id="review-form-title"
              className="text-xs font-bold uppercase tracking-[0.12em] text-muted-2"
            >
              {summary?.my_review ? 'Update your review' : 'Write a review'}
            </h3>

            {!summary ? (
              <div className="mt-3 h-10 animate-pulse rounded-xl bg-paper" aria-hidden />
            ) : !summary.can_review ? (
              <div className="mt-3 rounded-xl bg-paper px-4 py-3 text-xs leading-relaxed text-muted">
                {summary.block_reason === 'login_required' ? (
                  <>
                    <button
                      type="button"
                      onClick={openLogin}
                      className="font-bold text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
                    >
                      Sign in
                    </button>{' '}
                    to rate this Skill — reviews are tied to your account.
                  </>
                ) : summary.block_reason === 'owner' ? (
                  "You can't review your own Skill."
                ) : (
                  "Only users who've actually used this Skill can review it. Try it in a chat first, then come back."
                )}
              </div>
            ) : (
              <>
                <div className="mt-3 flex items-center gap-1" role="group" aria-label="Your rating">
                  {Array.from({ length: 5 }, (_, i) => {
                    const value = i + 1;
                    return (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setRating(rating === value ? 0 : value)}
                        aria-label={`${value} star${value > 1 ? 's' : ''}`}
                        aria-pressed={rating === value}
                        className="p-1 transition-transform hover:scale-110"
                      >
                        <Star
                          aria-hidden
                          className={cn(
                            'h-5 w-5',
                            value <= rating ? 'fill-yellow text-ink-2' : 'text-line',
                          )}
                        />
                      </button>
                    );
                  })}
                  {rating > 0 && (
                    <button
                      type="button"
                      onClick={() => setRating(0)}
                      className="ml-1 text-meta font-semibold text-muted-2 underline decoration-line underline-offset-4 hover:text-ink hover:decoration-ink"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  id="review-comment"
                  aria-labelledby="review-form-title"
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="What did you make with it? What worked, what didn't?"
                  className="mt-3 w-full resize-none rounded-xl border border-line bg-paper px-3.5 py-3 text-base leading-relaxed text-ink placeholder:text-muted-2 focus:border-ink focus:bg-surface sm:text-sm"
                />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-meta leading-snug text-muted-2">
                    Published right away; a moderator can hide it.
                  </span>
                  <button
                    type="button"
                    onClick={() => void submit()}
                    disabled={saving}
                    className="flex min-h-10 items-center gap-1.5 rounded-full bg-ink px-5 text-xs font-bold text-surface transition-colors hover:bg-ink-2 disabled:opacity-60"
                  >
                    {saving && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                    {summary.my_review ? 'Update review' : 'Post review'}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
