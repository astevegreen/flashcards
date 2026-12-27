import { FREE_TIER_DECKS_TEXT, type EntitlementState } from '@flash/core/license';
import type { StoreCheckout, StoreUnlockOutcome } from '@flash/platform';
import { useEffect, useState, type FormEvent } from 'react';
import { useApp } from '../state/AppContext.tsx';

const STORE_UNLOCKED_TEXT = 'Unlocked. Thank you!';
const STORE_PENDING_TEXT =
  'Payment pending. The app unlocks once the store confirms your payment; tap Restore Purchase to check.';
const STORE_CANCELLED_TEXT = 'Purchase cancelled. Nothing was charged.';
const STORE_FAILED_TEXT =
  "The purchase didn't go through. Check your connection and store account, then try again.";

interface StoreMessage {
  ok: boolean;
  text: string;
}

const STORE_OUTCOME_MESSAGES: Record<StoreUnlockOutcome['status'], StoreMessage> = {
  unlocked: { ok: true, text: STORE_UNLOCKED_TEXT },
  pending: { ok: true, text: STORE_PENDING_TEXT },
  cancelled: { ok: false, text: STORE_CANCELLED_TEXT },
};

const ONE_TIME_UNLOCK_TEXT =
  'One-time unlock: no subscriptions, offline verification, your data stays yours.';

/** The badge, and the line under the title, for the edition and what unlocked it. */
function licenseText(entitlement: EntitlementState | undefined): { badge: string; about: string } {
  const about = ONE_TIME_UNLOCK_TEXT;
  if (!entitlement) return { badge: 'Loading…', about };
  if (entitlement.personalBuild) {
    if (entitlement.edition !== 'desktop') {
      return { badge: 'Personal / Family Build (Unlocked)', about };
    }
    return {
      badge: 'Desktop edition — free',
      about: 'Unlimited decks and cloud sync are included. Your data stays yours.',
    };
  }
  if (entitlement.unlocked) {
    const source = entitlement.source === 'store_iap' ? 'Store IAP' : 'Ed25519 Key';
    return { badge: `Unlocked (${source})`, about };
  }
  if (entitlement.edition === 'web_demo') {
    return {
      badge: `Web demo (${FREE_TIER_DECKS_TEXT} + starter decks)`,
      about: 'Try the app in your browser, with no account.',
    };
  }
  return { badge: `Free Starter Tier (${FREE_TIER_DECKS_TEXT} + starter decks)`, about };
}

function storeButtonLabel(buying: boolean, price: string | undefined): string {
  if (buying) return 'Waiting for the store…';
  return price ? `Unlock · ${price}` : 'Unlock';
}

/**
 * App Store / Play builds: buys the unlock in the store at the store's localized price. A
 * completed purchase unlocks through the same entitlement refresh as a licence key.
 */
function StoreUnlockButton({
  checkout,
  disabled,
  onStart,
  onDone,
}: Readonly<{
  checkout: StoreCheckout;
  disabled: boolean;
  onStart: () => void;
  onDone: (message: StoreMessage) => void;
}>) {
  const { refreshEntitlement } = useApp();
  const [price, setPrice] = useState<string | undefined>(undefined);
  const [buying, setBuying] = useState(false);

  useEffect(() => {
    let live = true;
    void checkout
      .getProductPrice()
      .then((p) => {
        if (live) setPrice(p);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [checkout]);

  const handleBuy = async () => {
    onStart();
    setBuying(true);
    let message: StoreMessage;
    try {
      const outcome = await checkout.buyUnlock();
      await refreshEntitlement();
      message = STORE_OUTCOME_MESSAGES[outcome.status];
    } catch {
      message = { ok: false, text: STORE_FAILED_TEXT };
    }
    setBuying(false);
    onDone(message);
  };

  return (
    <button
      type="button"
      data-testid="store-buy-btn"
      disabled={disabled}
      aria-busy={buying}
      onClick={() => void handleBuy()}
      className="self-start rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
    >
      {storeButtonLabel(buying, price)}
    </button>
  );
}

/**
 * Lazy-loaded License, Unlock & Sunset Promise card for Settings (§12.1, §12.2, §15 Phase 8).
 * - Personal/family builds default to `personalBuild: true` (all features unlocked, zero gate).
 * - Store / direct-sale builds verify StoreKit 2 / Play Billing IAP or offline Ed25519 keys.
 */
export function UnlockAndSunsetCard() {
  const { platform, entitlement, refreshEntitlement } = useApp();
  const [keyInput, setKeyInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A store build that refuses licence keys says how it unlocks instead of offering the field. */
  const [keysOffMessage, setKeysOffMessage] = useState<string | undefined>(undefined);
  /** App Store / Play builds only: the in-app checkout. */
  const [storeCheckout, setStoreCheckout] = useState<StoreCheckout | undefined>(undefined);
  /**
   * `getPurchase()` has answered (or there is none), so the card knows whether this build takes
   * licence keys: the key field waits for it, so a build that refuses keys never flashes it.
   */
  const [purchaseKnown, setPurchaseKnown] = useState(!platform.getPurchase);

  useEffect(() => {
    void refreshEntitlement();
  }, [refreshEntitlement]);

  useEffect(() => {
    let live = true;
    void platform
      .getPurchase?.()
      .then((purchase) => {
        if (!live) return;
        setKeysOffMessage(purchase.licenseKeysOffMessage);
        setStoreCheckout(purchase.storeCheckout);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setPurchaseKnown(true);
      });
    return () => {
      live = false;
    };
  }, [platform]);

  const startStorePurchase = () => {
    setBusy(true);
    setError(null);
    setFeedback(null);
  };

  const endStorePurchase = (message: StoreMessage) => {
    setBusy(false);
    if (message.ok) setFeedback(message.text);
    else setError(message.text);
  };

  const handleActivateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!platform.getPurchase || !keyInput.trim()) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const purchase = await platform.getPurchase();
      const res = await purchase.activateLicenseKey(keyInput.trim());
      await refreshEntitlement();
      if (res.valid) {
        setFeedback(
          `License key activated offline (${res.payload?.keyId ?? 'verified'}). Thank you!`,
        );
        setKeyInput('');
      } else {
        const raw = res.reason ?? '';
        setError(
          /base64|ed25519|signature|payload|canonical|byte/i.test(raw)
            ? "That license key isn't valid. Check that you pasted the full key starting with FLASH1."
            : raw || "That license key isn't valid.",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!platform.getPurchase) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const purchase = await platform.getPurchase();
      await purchase.restorePurchases();
      const ent = await refreshEntitlement();
      setFeedback(
        ent.unlocked
          ? 'Purchase entitlement restored.'
          : 'No prior store purchase found on this account.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClearKey = async () => {
    if (!platform.getPurchase) return;
    setBusy(true);
    setError(null);
    try {
      const purchase = await platform.getPurchase();
      await purchase.clearLicenseKey();
      await refreshEntitlement();
      setFeedback('Cleared stored license key.');
    } finally {
      setBusy(false);
    }
  };

  const { badge, about } = licenseText(entitlement);
  /** Nothing can unlock the web demo, so it offers no key field and no restore. */
  const isDemo = entitlement?.edition === 'web_demo' && !entitlement.unlocked;

  return (
    <div
      data-testid="unlock-sunset-card"
      className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">License</h2>
          <p className="text-xs text-[var(--muted)]">{about}</p>
        </div>
        <span
          data-testid="license-status-badge"
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            !entitlement || entitlement.unlocked
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
          }`}
        >
          {badge}
        </span>
      </div>

      {isDemo && (
        <p data-testid="web-demo-note" className="text-sm">
          For unlimited decks and cloud sync, get the free desktop app, or the phone app with its
          one-time unlock. To take your decks with you, export a <code>.flashpkg</code> backup here
          and import it there.
        </p>
      )}

      {entitlement && !entitlement.personalBuild && !isDemo && (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
          {entitlement.unlocked ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Active license: <strong>{entitlement.keyId ?? 'Lifetime Unlock'}</strong>
                {entitlement.holder ? ` · ${entitlement.holder}` : ''}
              </span>
              {entitlement.source === 'license_key' && (
                <button
                  type="button"
                  data-testid="license-clear-btn"
                  disabled={busy}
                  onClick={() => void handleClearKey()}
                  className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--surface-2)]"
                >
                  Deactivate Key
                </button>
              )}
            </div>
          ) : (
            <>
              {storeCheckout && (
                <StoreUnlockButton
                  checkout={storeCheckout}
                  disabled={busy}
                  onStart={startStorePurchase}
                  onDone={endStorePurchase}
                />
              )}
              {keysOffMessage && (
                <p data-testid="license-keys-off" className="text-xs text-[var(--muted)]">
                  {keysOffMessage}
                </p>
              )}
              <form onSubmit={(e) => void handleActivateKey(e)} className="flex flex-wrap gap-2">
                {purchaseKnown && !keysOffMessage && (
                  <>
                    <input
                      type="text"
                      data-testid="license-key-input"
                      aria-label="License key"
                      placeholder="Paste your FLASH1… license key"
                      value={keyInput}
                      onChange={(e) => setKeyInput(e.target.value)}
                      className="min-w-[12rem] flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-mono text-xs text-[var(--fg)]"
                    />
                    <button
                      type="submit"
                      data-testid="license-activate-btn"
                      disabled={busy || !keyInput.trim()}
                      className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-50"
                    >
                      Activate Offline Key
                    </button>
                  </>
                )}
                <button
                  type="button"
                  data-testid="license-restore-btn"
                  disabled={busy}
                  onClick={() => void handleRestore()}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  Restore Purchase
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          data-testid="license-feedback"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {feedback}
        </div>
      )}
      {error && (
        <div
          role="alert"
          data-testid="license-error"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          {error}
        </div>
      )}
    </div>
  );
}

/** The sunset promise prose; Settings shows it under "About & legal". */
export function SunsetPromise() {
  return (
    <div
      data-testid="sunset-promise"
      className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-xs text-[var(--muted)]"
    >
      <div className="font-semibold text-[var(--fg)]">Sunset Promise (§12.2)</div>
      <ul className="mt-1 list-disc space-y-1 pl-4">
        <li>
          Your collection, smart scheduling, and media stay 100% local and keep working offline
          forever with zero developer servers.
        </li>
        <li>
          Sync uses your own Google Drive, Dropbox App Folder, iCloud Drive, or local desktop
          folders.
        </li>
        <li>
          All formats (<code>.flashpkg</code>, <code>sync/v1</code>, event log schema) are open and
          documented; if development ever ends, a final unlocked build and full source are
          published.
        </li>
      </ul>
    </div>
  );
}
