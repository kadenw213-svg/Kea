// Pipelines for organizations (Kea 0.138): the "Person or role" picker of Notify a person or role and of a Checkpoint
// assigned to someone. Lists the organization's active members and its roles (the step's organization: orgId, or
// assignOrg for a Checkpoint; empty: the only one). Keeps "person:<id>" or "role:<id>", and the name beside it
// (<key>Name) for the card's summary.
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import type { FieldSpec, FlowNode } from '../../lib/types';

type Choice = { value: string; label: string };

export function OrgTargetField({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void }) {
  const orgKey = node.type === 'checkpoint' ? 'assignOrg' : 'orgId';
  const chosenOrg = String(node.config[orgKey] || '');
  const [opts, setOpts] = useState<{ people: Choice[]; roles: Choice[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setOpts(null);
    setError('');
    (async () => {
      const orgs = await api.hubOrg.call('GET', '/v1/orgs');
      if (!orgs.ok) throw new Error(orgs.status === 401 ? 'Sign in to your Kea account to choose people.' : orgs.error);
      const list = ((orgs.value?.orgs || []) as any[]).filter((o) => !o.status || o.status === 'active');
      const org = chosenOrg ? list.find((o) => o.id === chosenOrg) : list.length === 1 ? list[0] : null;
      if (!org) throw new Error(list.length ? 'Choose the organization first.' : 'You’re not in an organization in Work yet.');
      const [m, r] = await Promise.all([api.hubOrg.call('GET', `/v1/orgs/${encodeURIComponent(org.id)}/members`), api.hubOrg.call('GET', `/v1/orgs/${encodeURIComponent(org.id)}/roles`)]);
      if (!m.ok) throw new Error(m.error);
      return {
        people: ((m.value?.members || []) as any[]).filter((x) => !x.status || x.status === 'active').map((x) => ({ value: `person:${x.id}`, label: x.name || x.email || 'Someone' })),
        roles: r.ok ? ((r.value?.roles || []) as any[]).map((x) => ({ value: `role:${x.id}`, label: `Everyone who is ${x.name}` })) : []
      };
    })()
      .then((o) => live && setOpts(o))
      .catch((e) => live && setError(String(e?.message || e)));
    return () => {
      live = false;
    };
  }, [chosenOrg]);
  const v = String(node.config[f.key] || '');
  if (error) return <span className="fl-help">{error}</span>;
  if (!opts)
    return (
      <span className="fl-help">
        <Loader2 size={12} className="spin-slow" /> Finding people…
      </span>
    );
  const all = [...opts.people, ...opts.roles];
  return (
    <select
      className="select"
      value={v}
      data-testid="org-target"
      onChange={(e) => {
        onChange(f.key, e.target.value);
        onChange(`${f.key}Name`, all.find((x) => x.value === e.target.value)?.label.replace(/^Everyone who is /, 'everyone who is ') || '');
      }}
    >
      <option value="">Choose…</option>
      <optgroup label="People">
        {opts.people.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </optgroup>
      {opts.roles.length > 0 && (
        <optgroup label="Roles">
          {opts.roles.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
