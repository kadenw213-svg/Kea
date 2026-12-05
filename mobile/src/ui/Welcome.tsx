// The first screen with no account signed in on this phone. Since Kea 0.136 it never traps anyone: the version on this
// phone and a newer Kea with its Download or Install button are always on it (an older phone stuck at sign-in could
// download an update but had nowhere to install it), and "Not now" opens Kea without an account (signing in is then in
// Settings). Sign-in itself: Google or Microsoft when the phone has their sign-in, or "Sign in with your computer".
import type { AccountStatus } from '../account';
import { SignIn } from './Account';
import { UpdateCard } from './UpdateCard';

const SKIP = 'kea.welcomeSkipped';
/** "Not now" was pressed on this phone before. */
export const welcomeSkipped = () => {
  try {
    return localStorage.getItem(SKIP) === '1';
  } catch {
    return false;
  }
};

export function Welcome({ s, onDone, onSkip }: { s: AccountStatus; onDone(s: AccountStatus): void; onSkip(): void }) {
  const skip = () => {
    try {
      localStorage.setItem(SKIP, '1');
    } catch {}
    onSkip();
  };
  return (
    <div className="page no-tabs welcome" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '100vh', gap: 12 }}>
      <div className="hero" style={{ marginBottom: 12 }}>
        <h1 style={{ fontSize: 34, lineHeight: '40px' }}>Kea</h1>
        <p>Your classes, due dates, grades and study, on your phone.</p>
      </div>
      <div className="card" style={{ padding: 16 }}>
        <p className="small" style={{ marginBottom: 14, color: 'var(--text-2)' }}>
          Sign in with the same Kea account you use on your computer. Your classes come through it by themselves; nothing to set up.
        </p>
        <SignIn s={s} onDone={onDone} />
      </div>
      <UpdateCard />
      <button className="btn ghost block" onClick={skip}>
        Not now: use Kea without signing in
      </button>
    </div>
  );
}
