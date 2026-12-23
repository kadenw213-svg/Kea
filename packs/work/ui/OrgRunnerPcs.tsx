// Settings → Pipelines → "PCs that run my pipelines", the organization section (Kea 0.138). For each organization where
// I may run pipelines on a PC (pipelines.runner): its main and backup PC, "Make this PC the main / the backup", how long
// the main may be quiet before the backup takes over (Advanced), and pipeline changes waiting for approval with who
// changed what. An organization whose server is too old says it needs a newer server.
import { useEffect, useState } from 'react';
import { Building2, Check, Monitor } from 'lucide-react';
import { toast } from '../../../src/core/packs/api/store';
import { orgPipelines, type OrgPipelinesInfo } from '../../pipelines/lib/orgApi';
import { must } from '../../pipelines/lib/triggerApi';

const seen = (ms: number | null) => {
  if (!ms) return 'never';
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const CHANGE = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const;

export function OrgRunnerPcs() {
  const [data, setData] = useState<{ orgs: OrgPipelinesInfo[]; me: { id: string; name: string } } | null>(null);
  const [busy, setBusy] = useState('');
  const load = () =>
    must(orgPipelines.overview())
      .then(setData)
      .catch(() => setData({ orgs: [], me: { id: '', name: '' } }));
  useEffect(() => {
    load();
  }, []);
  if (!data) return null;
  // Shown for organizations where I may run pipelines on a PC, and ones whose server is too old to say.
  const orgs = data.orgs.filter((o) => (o.available ? o.can?.runner : o.state === 'old'));
  if (!orgs.length) return null;
  const act = async (key: string, fn: () => Promise<any>, done?: string) => {
    setBusy(key);
    try {
      await must(fn());
      if (done) toast(done, 'success');
      await load();
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <section data-testid="pl-org-runners" style={{ marginTop: 20 }}>
      <h3>PCs that run my organizations’ pipelines</h3>
      <p className="pl-sub">A pipeline saved in an organization’s shared folder belongs to the organization. Its webhooks, forms and organization events run on the organization’s main PC; when the main has been quiet for a while, the backup takes over. The AI in them uses that PC’s own AI.</p>
      {orgs.map((o) => {
        if (!o.available)
          return (
            <div key={o.org.id} className="pl-list" data-testid="pl-org-old">
              <div className="pl-row rp-row">
                <Building2 size={16} />
                <div className="pl-main">
                  <span className="pl-name">{o.org.name}</span>
                  <span className="pl-sub bad">{o.text}</span>
                </div>
              </div>
            </div>
          );
        const main = o.runners?.find((r) => r.role === 'main');
        const backup = o.runners?.find((r) => r.role === 'backup');
        const pc = (r: typeof main, label: string) => (
          <div className="pl-row rp-row" key={label}>
            <Monitor size={16} />
            <div className="pl-main">
              <span className="pl-name">
                {label}: {r ? (r.id === data.me.id ? `${r.name} (this PC)` : r.name) : 'none'}
              </span>
              <span className={`pl-sub ${r?.online ? 'on' : ''}`}>{r ? `${r.online ? 'On now' : `Last seen ${seen(r.lastSeen)}`}${r.accountName ? ` · set up by ${r.accountName}` : ''}${r.appVersion ? ` · Kea ${r.appVersion}` : ''}` : label === 'Backup' ? 'Optional: takes over when the main is quiet' : 'No PC runs this organization’s pipelines yet'}</span>
            </div>
          </div>
        );
        return (
          <div key={o.org.id} className="pl-list" data-testid="pl-org">
            <div className="pl-row rp-row">
              <Building2 size={16} />
              <div className="pl-main">
                <span className="pl-name">{o.org.name}</span>
                <span className="pl-sub">{o.role ? `This PC is the ${o.role} PC.` : 'This PC doesn’t run this organization’s pipelines.'}{o.waiting ? ` ${o.waiting} waiting.` : ''}</span>
              </div>
              <select
                className="select sm"
                aria-label={`This PC for ${o.org.name}`}
                value={o.role || ''}
                disabled={!!busy}
                data-testid="pl-org-role"
                onChange={(e) => act(`role:${o.org.id}`, () => orgPipelines.setRole(o.org.id, (e.target.value || null) as any), e.target.value ? `This PC is now ${o.org.name}’s ${e.target.value} PC.` : `This PC no longer runs ${o.org.name}’s pipelines.`)}
              >
                <option value="">Not this PC</option>
                <option value="main">This PC is the main</option>
                <option value="backup">This PC is the backup</option>
              </select>
            </div>
            {pc(main, 'Main')}
            {pc(backup, 'Backup')}
            {(o.pipelines || []).map((p) => (
              <div key={p.id} className="pl-row rp-row pl-approve" data-testid="pl-org-approve">
                <div className="pl-main">
                  <span className="pl-name">
                    {p.changedByName || 'Someone'} changed “{p.name}”
                  </span>
                  <span className="pl-sub">
                    It uses {p.connections.join(', ')}, so it waits for approval.{' '}
                    {p.changes
                      .slice(0, 6)
                      .map((c) => `${CHANGE[c.what]}: ${c.title}`)
                      .join(' · ')}
                  </span>
                </div>
                <button className="btn sm primary" disabled={!!busy} onClick={() => act(`ap:${p.id}`, () => orgPipelines.approve(o.org.id, p.id, p.sha256), `Approved. “${p.name}” runs again.`)}>
                  <Check size={13} /> Approve
                </button>
              </div>
            ))}
            <details className="pl-adv">
              <summary>Advanced</summary>
              <label className="pl-row">
                <span className="pl-main">The backup takes over after the main has been quiet for (minutes)</span>
                <input
                  className="input sm"
                  type="number"
                  min={2}
                  max={1440}
                  defaultValue={o.settings?.backupAfterMin ?? 10}
                  onBlur={(e) => {
                    const n = Number(e.target.value);
                    if (n !== (o.settings?.backupAfterMin ?? 10)) act(`ba:${o.org.id}`, () => orgPipelines.setBackupAfter(o.org.id, n), 'Saved.');
                  }}
                />
              </label>
            </details>
          </div>
        );
      })}
    </section>
  );
}
