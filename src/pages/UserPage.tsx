import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Coins, ExternalLink, Loader2, LogOut, Pencil, Snowflake, Tag, X } from 'lucide-react';
import { toast } from 'sonner';
import PageShell from '../components/PageShell';
import { useAuth } from '../auth/AuthContext';
import { disconnectSocial, getBalance, getBillingState, socialConnectUrl, updateProfile, uploadAvatar } from '../lib/api';
import type { BalanceInfo, BillingState } from '../types';

const SOCIAL_PROVIDERS = [
  { id: 'github', label: 'GitHub' },
  { id: 'x', label: 'X' },
  { id: 'linkedin', label: 'LinkedIn' },
] as const;

const PROVIDER_LABELS: Record<string, string> = {
  github: 'GitHub',
  x: 'X',
  linkedin: 'LinkedIn',
};

const SOCIAL_ERRORS: Record<string, string> = {
  login_required: 'Sign in first to connect a social account.',
  provider_not_configured: 'That social provider is not available yet.',
  invalid_state: 'The connection request expired. Please try again.',
  social_oauth_denied: 'You cancelled the connection.',
  social_connect_failed: 'Could not connect that account. Please try again.',
};

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function planStatus(billing: BillingState | null): string {
  const sub = billing?.subscription;
  if (!sub) return 'No subscription';
  if (sub.cancelAtPeriodEnd) return `Cancels on ${fmtDate(sub.currentPeriodEnd)}`;
  return sub.status ? `${sub.status[0].toUpperCase()}${sub.status.slice(1)}` : 'Active';
}

export default function UserPage({ onBack, onOpenNav }: { onBack: () => void; onOpenNav: () => void }) {
  const { user, openLogin, signOut, refresh } = useAuth();
  const [balance, setBalance] = useState<BalanceInfo | null>(null);
  const [billing, setBilling] = useState<BillingState | null>(null);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState('');
  const [savingBio, setSavingBio] = useState(false);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const social = params.get('social');
    const error = params.get('error');
    if (!social && !error) return;
    if (social) {
      toast.success(`${PROVIDER_LABELS[social] ?? social} connected`);
      void refresh();
    } else if (error) {
      toast.error(SOCIAL_ERRORS[error] ?? 'Could not connect that account.');
    }
    window.history.replaceState({}, '', window.location.pathname);
  }, [refresh]);

  useEffect(() => {
    if (!user) return;
    getBalance().then(setBalance).catch(() => {});
    getBillingState().then(setBilling).catch(() => {});
  }, [user]);

  const planLabel = billing?.subscription?.planKey ?? 'Free';

  const startEditName = () => {
    setNameDraft(user?.name ?? '');
    setEditingName(true);
  };

  const saveName = async () => {
    const next = nameDraft.trim();
    if (!next) {
      toast.error('Name cannot be empty');
      return;
    }
    setSavingName(true);
    try {
      await updateProfile({ name: next });
      await refresh();
      toast.success('Name updated');
      setEditingName(false);
    } catch {
      toast.error('Could not update your name');
    } finally {
      setSavingName(false);
    }
  };

  const changeAvatar = async (file: File | undefined) => {
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const url = await uploadAvatar(file);
      if (!url) throw new Error('no url');
      await updateProfile({ avatar_url: url });
      await refresh();
      toast.success('Avatar updated');
    } catch {
      toast.error('Could not update your avatar');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const startEditBio = () => {
    setBioDraft(user?.bio ?? '');
    setEditingBio(true);
  };

  const saveBio = async () => {
    const next = bioDraft.trim();
    setSavingBio(true);
    try {
      await updateProfile({ bio: next });
      await refresh();
      toast.success(next ? 'Bio updated' : 'Bio cleared');
      setEditingBio(false);
    } catch {
      toast.error('Could not update your bio');
    } finally {
      setSavingBio(false);
    }
  };

  const disconnect = async (provider: string) => {
    setBusyProvider(provider);
    try {
      await disconnectSocial(provider);
      await refresh();
      toast.success('Account disconnected');
    } catch {
      toast.error('Could not disconnect that account');
    } finally {
      setBusyProvider(null);
    }
  };

  const socialLinks = user?.social_links ?? [];

  const detail = (label: string, value: string) => (
    <div className="flex items-center justify-between gap-4 border-b border-line-soft px-4 py-3 last:border-b-0">
      <span className="flex-none text-xs font-bold uppercase tracking-[0.1em] text-muted-2">{label}</span>
      <span className="min-w-0 truncate text-right text-sm font-semibold">{value}</span>
    </div>
  );

  return (
    <PageShell title="User" onBack={onBack} onOpenNav={onOpenNav}>
        {!user ? (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
            <p className="text-base text-muted">Sign in to see your account.</p>
            <button type="button" onClick={openLogin} className="mt-4 min-h-10 rounded-full bg-ink px-5 py-2 text-sm font-semibold text-surface">
              Sign in
            </button>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-bold tracking-[-0.03em]">Account</h1>
            <p className="mt-1 text-sm text-muted">Your profile, plan and credit balance.</p>

            {/* Profile */}
            <div className="mt-6 flex items-center gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
              <div className="relative flex-none">
                {user.avatar_url ? (
                  <img src={user.avatar_url} alt="" referrerPolicy="no-referrer" className="h-16 w-16 rounded-full object-cover" />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-orange/15 text-xl font-bold text-orange-ink">
                    {(user.name || user.email)[0]?.toUpperCase()}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  title="Change avatar"
                  className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-card transition-colors hover:bg-paper disabled:opacity-60"
                >
                  {uploadingAvatar ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    void changeAvatar(file);
                  }}
                />
              </div>

              <div className="min-w-0 flex-1">
                {editingName ? (
                  <div className="flex items-center gap-2">
                    <input
                      value={nameDraft}
                      onChange={(event) => setNameDraft(event.target.value)}
                      autoFocus
                      maxLength={255}
                      className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-base font-bold transition-colors focus:border-ink sm:text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => void saveName()}
                      disabled={savingName}
                      className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-ink text-surface disabled:opacity-60"
                      title="Save"
                    >
                      {savingName ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingName(false)}
                      className="flex h-8 w-8 flex-none items-center justify-center rounded-full border border-line text-muted-2 hover:text-ink"
                      title="Cancel"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 truncate text-base font-bold tracking-tight">{user.name || 'NeoSpark user'}</span>
                    <button
                      type="button"
                      onClick={startEditName}
                      title="Edit name"
                      className="flex h-7 w-7 flex-none items-center justify-center rounded-full text-muted-2 transition-colors hover:bg-paper hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                <div className="truncate text-sm text-muted-2">{user.email}</div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-2">
                  <span className="rounded-full bg-line-soft px-2 py-0.5 font-bold uppercase tracking-wide">{planLabel}</span>
                  <span>User #{user.id}</span>
                </div>
              </div>
            </div>

            {/* Bio */}
            <div className="mt-6 rounded-2xl border border-line bg-surface p-5 shadow-card">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xs font-bold uppercase tracking-[0.12em] text-muted-2">Bio</h2>
                {!editingBio && (
                  <button
                    type="button"
                    onClick={startEditBio}
                    className="flex min-h-8 items-center gap-1.5 rounded-full border border-line px-3 text-xs font-semibold text-muted-2 transition-colors hover:border-ink hover:text-ink"
                  >
                    <Pencil className="h-3 w-3" />
                    Edit
                  </button>
                )}
              </div>
              {editingBio ? (
                <div className="mt-3">
                  <textarea
                    value={bioDraft}
                    onChange={(event) => setBioDraft(event.target.value)}
                    maxLength={600}
                    rows={3}
                    autoFocus
                    placeholder="Tell creators and users a bit about yourself."
                    className="w-full resize-y rounded-xl border border-line bg-surface px-3 py-2 text-sm leading-relaxed transition-colors focus:border-ink"
                  />
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <span className="text-xs text-muted-2">{bioDraft.length}/600</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingBio(false)}
                        disabled={savingBio}
                        className="min-h-9 rounded-full border border-line px-3.5 py-1.5 text-xs font-semibold text-muted-2 transition-colors hover:text-ink disabled:opacity-60"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveBio()}
                        disabled={savingBio}
                        className="flex min-h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
                      >
                        {savingBio && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Save
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className={`mt-2 whitespace-pre-line text-sm leading-relaxed ${user.bio ? 'text-ink' : 'text-muted-2'}`}>
                  {user.bio || 'No bio yet. Connect a social account below to import one automatically.'}
                </p>
              )}
            </div>

            {/* Connected accounts */}
            <h2 className="mt-8 text-lg font-bold tracking-[-0.02em]">Connected accounts</h2>
            <p className="mt-1 text-sm text-muted">Link a social account to import your bio, name and avatar automatically.</p>
            <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
              {SOCIAL_PROVIDERS.map((provider) => {
                const link = socialLinks.find((item) => item.provider === provider.id);
                const busy = busyProvider === provider.id;
                const handle = link?.username ? `@${link.username}` : link?.name ?? provider.label;
                return (
                  <div
                    key={provider.id}
                    className="flex items-center justify-between gap-4 border-b border-line-soft px-4 py-3 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{provider.label}</div>
                      {link ? (
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-2">
                          <span className="truncate">
                            {link.name && link.username ? `${link.name} · ${handle}` : handle}
                          </span>
                          {link.profile_url && (
                            <a
                              href={link.profile_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex flex-none items-center gap-0.5 text-muted transition-colors hover:text-ink"
                            >
                              View
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      ) : (
                        <div className="mt-0.5 text-xs text-muted-2">Not connected</div>
                      )}
                    </div>
                    {link ? (
                      <button
                        type="button"
                        onClick={() => void disconnect(provider.id)}
                        disabled={busy}
                        className="flex min-h-9 flex-none items-center rounded-full border border-line px-3.5 py-1.5 text-xs font-semibold text-muted-2 transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-60"
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Disconnect'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          window.location.href = socialConnectUrl(provider.id);
                        }}
                        className="min-h-9 flex-none rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-surface transition-opacity hover:opacity-90"
                      >
                        Connect
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Account details */}
            <h2 className="mt-8 text-lg font-bold tracking-[-0.02em]">Account details</h2>
            <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
              {detail('Email', user.email)}
              {detail('Registered', fmtDate(user.created_at))}
              {detail('Plan', planLabel)}
              {detail('Subscription', planStatus(billing))}
              {detail('User ID', `#${user.id}`)}
              {detail('Role', user.is_admin ? 'Administrator' : 'Member')}
            </div>

            {/* Credits */}
            <h2 className="mt-8 text-lg font-bold tracking-[-0.02em]">Credits</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                  <Coins className="h-4 w-4" />
                  Available
                </div>
                <div className="mt-1.5 text-3xl font-bold tracking-[-0.03em]">
                  {balance ? balance.available_points.toLocaleString('en-US') : user.balance.toLocaleString('en-US')}
                </div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                  <Snowflake className="h-4 w-4" />
                  Frozen
                </div>
                <div className="mt-1.5 text-3xl font-bold tracking-[-0.03em]">
                  {balance ? balance.frozen_points.toLocaleString('en-US') : '—'}
                </div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-2">
                  <Tag className="h-4 w-4" />
                  Total
                </div>
                <div className="mt-1.5 text-3xl font-bold tracking-[-0.03em]">
                  {balance ? balance.total_points.toLocaleString('en-US') : '—'}
                </div>
              </div>
            </div>
            {balance?.points_expires_at && (
              <p className="mt-3 text-xs text-muted-2">
                {balance.points_expired ? 'Credits expired on' : 'Credits expire on'} {fmtDate(balance.points_expires_at)}
              </p>
            )}

            <button
              type="button"
              onClick={() => void signOut()}
              className="mt-8 flex min-h-10 items-center gap-2 rounded-full border border-line px-4 py-2 text-sm font-semibold text-danger transition-colors hover:border-danger/40 hover:bg-danger/5"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </>
        )}
    </PageShell>
  );
}
