// Two standing things about the outbox, shown under it only while there is something to say (they were on the post
// queue's own screen until the rebuild's Stage 12):
//   - approvals on your phone: the phones Kea trusts, and a new one waiting to be trusted. A phone is trusted only
//     after the person compares its code with the one in the phone app and clicks Trust here;
//   - the pipelines allowed to post without asking, each with Stop.
import { useEffect, useState } from 'react';
import { toast } from '../../store';
import type { ApprovalPhones, SocialAutoGrant } from '../../lib/api/pipelines';

const NAMES: Record<string, string> = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', threads: 'Threads', linkedin: 'LinkedIn', x: 'X' };
export const platformName = (id: string) => NAMES[id] || id;

export async function act(p: Promise<{ ok: boolean; error?: string }>, done?: string) {
  try {
    const r = await p;
    if (!r.ok) toast(r.error || 'That didn’t work.', 'error');
    else if (done) toast(done);
  } catch (e: any) {
    toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
  }
}

export function OutboxSetup() {
  const [p, setP] = useState<ApprovalPhones | null>(null);
  const [grants, setGrants] = useState<SocialAutoGrant[]>([]);
  useEffect(() => {
    const approvals = window.api.approvals;
    const social = window.api.social;
    let live = true;
    const phones = () => void approvals?.phones().then((r) => live && r.ok && setP(r.value));
    const auto = () => void social?.autoList?.().then((r) => live && r.ok && setGrants(r.value || []));
    phones();
    auto();
    const offA = approvals?.onChanged(phones);
    const offS = social?.onChanged(auto);
    // (A phone that asks to be trusted arrives through Kea cloud, with no event of its own.)
    const t = approvals ? setInterval(phones, 15000) : null;
    return () => {
      live = false;
      offA?.();
      offS?.();
      if (t) clearInterval(t);
    };
  }, []);
  const phonesShown = !!p && (p.trusted.length > 0 || p.waiting.length > 0);
  if (!phonesShown && !grants.length) return null;
  return (
    <section className="agenda-day ob-setup" data-testid="outbox-setup">
      {phonesShown && (
        <p data-testid="phone-approvals">
          {p!.trusted.length > 0 && (
            <>
              Approvals also go to {p!.trusted.map((x) => x.name || 'your phone').join(' and ')}.{' '}
              {p!.trusted.map((x) => (
                <button key={x.id} className="link-btn" onClick={() => void act(window.api.approvals!.forgetPhone(x.id), 'That phone can’t approve any more.')}>
                  Stop using {x.name || 'it'}
                </button>
              ))}
            </>
          )}
          {p!.waiting.map((x) => (
            <span key={x.id} className="ob-phone-new">
              {x.name || 'A phone'} asks to approve for you, with the code <b>{x.id}</b>. Trust it only if your phone shows the same code.{' '}
              <button className="btn primary sm" onClick={(e) => e.nativeEvent.isTrusted && void act(window.api.approvals!.trustPhone(x.id), 'Trusted. Approvals go to that phone now.')} data-testid="phone-trust">
                Trust
              </button>
            </span>
          ))}
        </p>
      )}
      {grants.map((g) => (
        <p key={g.id} data-testid="outbox-auto">
          “{g.pipeline}” posts to {platformName(g.platform)}
          {g.account ? ` (${g.account})` : ''} without asking, up to {g.perDay} a day.{' '}
          <button className="link-btn" onClick={() => void act(window.api.social!.stopAuto!(g.id), `“${g.pipeline}” asks again before posting.`)}>
            Stop
          </button>
        </p>
      ))}
    </section>
  );
}
