import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { extractApiError, submitCreditFeedback, type CreditFeedbackCategory } from '../lib/api';

const CATEGORY_OPTIONS: { value: CreditFeedbackCategory; label: string }[] = [
  { value: 'charge_dispute', label: 'Unexpected charge for a run' },
  { value: 'credit_missing', label: 'Credits missing or cleared unexpectedly' },
  { value: 'other', label: 'Other credit / billing question' },
];

export function CreditFeedbackButton({
  invocationId,
  contextNote,
  defaultCategory = 'charge_dispute',
  label = 'Report an issue',
  className,
}: {
  invocationId?: number | null;
  contextNote?: string | null;
  defaultCategory?: CreditFeedbackCategory;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<CreditFeedbackCategory>(defaultCategory);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticketId, setTicketId] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    textareaRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, busy]);

  const close = () => {
    if (busy) return;
    setOpen(false);
    if (ticketId !== null) {
      setTicketId(null);
      setDescription('');
      setCategory(defaultCategory);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = description.trim();
    if (text.length < 10) {
      toast.error('Please describe the issue in at least 10 characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await submitCreditFeedback({
        category,
        description: text,
        invocation_id: invocationId ?? null,
        context_note: contextNote ?? null,
      });
      setTicketId(res.id);
      toast.success('Feedback submitted — our team will review your credits.');
    } catch (err) {
      toast.error(extractApiError(err).message || 'Failed to submit feedback');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCategory(defaultCategory);
          setOpen(true);
        }}
        className={
          className ??
          'rounded-md px-2 py-1 text-xs font-semibold text-muted-2 transition-colors hover:bg-line-soft hover:text-ink'
        }
      >
        {label}
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4"
          onClick={close}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="credit-feedback-title"
            className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2 id="credit-feedback-title" className="text-base font-bold text-ink">
                Report a credit issue
              </h2>
              <button
                type="button"
                onClick={close}
                disabled={busy}
                aria-label="Close"
                className="rounded-md px-2 py-0.5 text-sm text-muted-2 hover:bg-line-soft hover:text-ink"
              >
                ×
              </button>
            </div>

            {ticketId !== null ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm leading-relaxed text-ink-2">
                  Thank you — your report has been logged as ticket <strong className="font-mono">#{ticketId}</strong>.
                  We will review the charge and your balance ledger.
                </p>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={close}
                    className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-surface transition-opacity hover:opacity-90"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-3">
                <label className="block text-xs font-semibold text-ink-2">
                  Issue type
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as CreditFeedbackCategory)}
                    className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm font-normal text-ink outline-none focus:border-ink"
                  >
                    {CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-ink-2">
                  What happened?
                  <textarea
                    ref={textareaRef}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={4}
                    maxLength={2000}
                    placeholder="Tell us what you expected and what happened to your credits…"
                    className="mt-1 w-full resize-none rounded-lg border border-line bg-surface px-3 py-2 text-sm font-normal text-ink outline-none focus:border-ink"
                  />
                </label>
                {(invocationId || contextNote) && (
                  <p className="truncate text-xs text-muted-2">
                    Attached context:{' '}
                    {[invocationId ? `Run #${invocationId}` : null, contextNote].filter(Boolean).join(' · ')}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={close}
                    disabled={busy}
                    className="rounded-lg border border-line px-3.5 py-2 text-sm font-semibold text-ink-2 hover:bg-line-soft"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy || description.trim().length < 10}
                    className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-surface transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {busy ? 'Submitting…' : 'Submit report'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
