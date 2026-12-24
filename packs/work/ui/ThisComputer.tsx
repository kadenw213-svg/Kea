// Settings of an organization that lives on this PC (the person here runs it): whether staff can reach it, the staff
// page and personal links for people without Kea, Payroll, and moving the organization to another computer.
import { useEffect, useState } from 'react';
import { ClipboardCopy, Link2, Trash2, Wallet } from 'lucide-react';
import { api } from '../../../src/core/packs/api/api';
import { ask, prompt, toast } from '../../../src/core/packs/api/store';
import { act, fmtWhen, post, useHub } from './workStore';
import { refreshOrgs } from './OrgAdmin';
import type { Org } from './types';
import { Advanced, Card, Field } from './ui';

interface StaffLink {
  personId: string;
  name: string;
  createdAt: number;
  lastUsed: number | null;
}
const copy = (text: string, said: string) => (navigator.clipboard.writeText(text), toast(said));

export function ThisComputer({ org }: { org: Org }) {
  return (
    <>
      <StaffAccess org={org} />
      <Payroll org={org} />
      <Card title="This computer" fold="work:thispc">
        <p className="muted af-small">{org.name} lives in Kea on this computer. Keep Kea running here so your staff can reach it; while it’s off they see the last saved schedule, and what they send waits.</p>
        <Advanced>
          <Move org={org} />
        </Advanced>
      </Card>
    </>
  );
}

/** How staff reach the organization: Kea with a join code (People → Join codes), or the staff page with a personal link. */
function StaffAccess({ org }: { org: Org }) {
  const [host, setHost] = useState<{ connected: boolean; error: string | null; signedIn: boolean } | null>(null);
  const info = useHub<{ handle: string | null; page: string | null }>(`/v1/orgs/${org.id}/host`);
  const links = useHub<{ links: StaffLink[] }>(`/v1/orgs/${org.id}/staff-links`);
  const [made, setMade] = useState<{ name: string; link: string; pin: string } | null>(null);
  useEffect(() => {
    let on = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    // (Asked again soon while it is still connecting, so "Connecting…" never stays up after it has.)
    const load = async () => {
      const r = await api.work.host();
      if (!on) return;
      if (r.ok) setHost(r.value);
      t = setTimeout(load, r.ok && r.value.connected ? 15_000 : 2_000);
    };
    load();
    return () => ((on = false), clearTimeout(t));
  }, [org.id]);
  const add = async (personId?: string) => {
    const name = personId ? undefined : (await prompt('A link for someone without Kea', 'Their name', '', 'For example Ren Rivera'))?.trim();
    if (!personId && !name) return;
    try {
      const r = await post<{ name: string; link: string; pin: string }>(`/v1/orgs/${org.id}/staff-links`, personId ? { personId } : { name });
      setMade(r);
      links.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  const said = !host ? null : host.connected ? 'Your staff can reach it now.' : host.error ?? (host.signedIn ? 'Connecting…' : 'Sign in to your Kea account so your staff can reach it.');
  return (
    <Card title="Staff access" fold="work:staff">
      {said && <p className={host?.connected ? 'muted af-small' : 'af-info'}>{said}</p>}
      <p className="muted af-small">People with Kea join with a code from People. People without Kea open a personal link on their phone and type a PIN: they can see their shifts, clock in and out and ask for time off.</p>
      {made && (
        <div className="wk-made-link">
          <span className="wk-row-title">Give these to {made.name}. The PIN is shown only now.</span>
          <div className="wk-row">
            <code className="wk-code wk-row-main">{made.link}</code>
            <button className="icon-btn sm" title="Copy the link" onClick={() => copy(made.link, 'Link copied.')}>
              <ClipboardCopy size={14} />
            </button>
          </div>
          <div className="wk-row">
            <span className="wk-row-main">
              PIN <code className="wk-code">{made.pin}</code>
            </span>
            <button className="icon-btn sm" title="Copy the PIN" onClick={() => copy(made.pin, 'PIN copied.')}>
              <ClipboardCopy size={14} />
            </button>
          </div>
        </div>
      )}
      {links.data?.links.map((l) => (
        <div key={l.personId} className="wk-row">
          <Link2 size={16} />
          <span className="wk-row-main">
            <span className="wk-row-title">{l.name}</span>
            <span className="wk-row-sub">{l.lastUsed ? `Last signed in ${fmtWhen(l.lastUsed)}` : 'Not used yet'}</span>
          </span>
          <button className="btn sm" title="The old link and PIN stop working" onClick={() => add(l.personId)}>
            New link
          </button>
          <button className="icon-btn sm" title="Turn this link off" onClick={() => act(`/v1/orgs/${org.id}/staff-links/${encodeURIComponent(l.personId)}/revoke`, {}, 'That link no longer works.').then(() => links.reload())}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <div className="wk-actions">
        <button className="btn sm" disabled={!info.data?.page} title={info.data?.page ? undefined : 'Sign in to your Kea account first'} onClick={() => add()}>
          <Link2 size={14} /> Add someone without Kea
        </button>
      </div>
    </Card>
  );
}

/** Payroll opens in its own window on this PC. The vault's passphrase is asked here the first time in a run. */
function Payroll({ org }: { org: Org }) {
  const [need, setNeed] = useState<'setup' | 'unlock' | null>(null);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<{ ok: true; value: { opened?: true; need?: 'setup' | 'unlock' } } | { ok: false; error: string }>) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return toast(r.error, 'error');
    setPass('');
    setAgain('');
    setNeed(r.value.need ?? null);
  };
  const weak = need === 'setup' && (pass.length < 12 || pass !== again);
  return (
    <Card title="Payroll" fold="work:payroll">
      <p className="muted af-small">Pay runs, tax forms and bank files are kept on this computer only, sealed with a passphrase. Only a person here can open Payroll or finalize a pay run.</p>
      {need && (
        <>
          <Field label={need === 'setup' ? 'Choose a passphrase for payroll' : 'Payroll passphrase'} hint={need === 'setup' ? 'At least 12 characters. Kea can’t recover it: without it, nobody can open payroll.' : undefined}>
            <input className="input" type="password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && need === 'unlock' && pass && !busy && run(() => api.work.payroll.unlock(org.id, pass))} />
          </Field>
          {need === 'setup' && (
            <Field label="Type it again">
              <input className="input" type="password" value={again} onChange={(e) => setAgain(e.target.value)} />
            </Field>
          )}
        </>
      )}
      <div className="wk-actions">
        {need && (
          <button className="btn" onClick={() => (setNeed(null), setPass(''), setAgain(''))}>
            Cancel
          </button>
        )}
        <button
          className="btn primary"
          disabled={busy || (!!need && (!pass || weak))}
          title={weak ? 'At least 12 characters, typed the same twice' : undefined}
          onClick={() => run(() => (need === 'setup' ? api.work.payroll.setup(org.id, pass) : need === 'unlock' ? api.work.payroll.unlock(org.id, pass) : api.work.payroll.open(org.id)))}
        >
          <Wallet size={15} /> {need === 'setup' ? 'Set up Payroll' : 'Open Payroll'}
        </button>
      </div>
    </Card>
  );
}

function Move({ org }: { org: Org }) {
  const out = async (move: boolean) => {
    if (move && (await ask(`Move ${org.name} to another computer?`, 'Kea saves it as one file, and it stops running here. Open Kea on the other computer, go to Work → Set up an organization → Import, and choose the file. Your staff keep their codes and links. Nothing is deleted from this computer.', [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Save the file and stop here', primary: true }])) !== 'yes') return;
    const r = await api.work.exportOrg(org.id, move);
    if (!r.ok) return toast(r.error, 'error');
    if (!r.value) return;
    toast(move ? `${org.name} is saved to ${r.value.file}. Import it on the other computer.` : `A copy is saved to ${r.value.file}.`);
    if (move) refreshOrgs();
  };
  return (
    <Field label="Move or back up" hint="The file holds the whole organization and its payroll (still sealed with the payroll passphrase). Keep it private.">
      <div className="wk-actions">
        <button className="btn sm" onClick={() => out(false)}>
          Save a backup copy
        </button>
        <button className="btn sm" onClick={() => out(true)}>
          Move to another computer
        </button>
      </div>
    </Field>
  );
}
