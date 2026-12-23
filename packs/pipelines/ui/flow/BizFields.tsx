// Settings-panel controls for the Kea apps and Work steps (Kea biz2):
//   - WorkOrgField: the organization a Work step uses, chosen from the person's organizations in Work;
//   - PlacesButton: Kea cloud and shared work folders offered by name in a folder picker (stored as a named place, so
//     the pipeline finds the same folder on another PC: packs/pipelines/lib/places.ts).
import { useEffect, useState } from 'react';
import { Building2, Cloud, Loader2, Users } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import { listPlaces, placeLabel, type Place } from '../../lib/places';
import type { FieldSpec, FlowNode } from '../../lib/types';
import './biz.css';

export function WorkOrgField({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void }) {
  const [orgs, setOrgs] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.hubOrg
      .call('GET', '/v1/orgs')
      .then((r) => {
        if (!live) return;
        if (!r.ok) return setError(r.status === 401 ? 'Sign in to your Kea account to use Work steps.' : r.error);
        setOrgs(((r.value?.orgs || []) as any[]).filter((o) => !o.status || o.status === 'active').map((o) => ({ id: o.id, name: o.name })));
      })
      .catch((e) => live && setError(String(e?.message || e)));
    return () => {
      live = false;
    };
  }, []);
  const v = String(node.config[f.key] || '');
  if (error) return <span className="fl-help">{error}</span>;
  if (!orgs)
    return (
      <span className="fl-help">
        <Loader2 size={12} className="spin-slow" /> Finding your organizations…
      </span>
    );
  if (!orgs.length) return <span className="fl-help">You’re not in an organization in Work yet. Join one in Work, then come back.</span>;
  return (
    <select
      className="select"
      value={v}
      onChange={(e) => {
        const o = orgs.find((x) => x.id === e.target.value);
        onChange(f.key, e.target.value);
        onChange('orgName', o?.name || '');
      }}
    >
      <option value="">{orgs.length === 1 ? `${orgs[0].name} (the only one)` : 'Choose…'}</option>
      {orgs.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
      {v && !orgs.some((o) => o.id === v) && <option value={v}>{String(node.config.orgName || 'An organization you’ve left')}</option>}
    </select>
  );
}

/** A small menu next to a folder box: Kea cloud and shared work folders, by name. */
export function PlacesButton({ value, onPick }: { value: string; onPick: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [places, setPlaces] = useState<Place[] | null>(null);
  useEffect(() => {
    if (open && !places) listPlaces().then(setPlaces);
  }, [open]);
  return (
    <span className="fl-places">
      <button className="icon-btn sm" title="Kea cloud and shared folders" onClick={() => setOpen((x) => !x)}>
        <Cloud size={15} />
      </button>
      {open && (
        <div className="menu fl-places-menu" role="menu" onMouseLeave={() => setOpen(false)}>
          {!places && (
            <div className="menu-item">
              <Loader2 size={13} className="spin-slow" /> Looking…
            </div>
          )}
          {places && !places.length && <div className="menu-item disabled">No Kea cloud or shared folders on this PC</div>}
          {(places || []).map((p) => (
            <button
              key={p.value}
              className={`menu-item ${value.startsWith(p.value) ? 'on' : ''}`}
              disabled={p.readOnly}
              title={p.readOnly ? 'You can only view this folder' : p.path}
              onClick={() => {
                onPick(p.value);
                setOpen(false);
              }}
            >
              {p.kind === 'cloud' ? <Cloud size={13} /> : <Users size={13} />} {p.label}
              {p.readOnly ? ' (view only)' : ''}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/** How a folder setting reads (a named place by its name). */
export function PlaceText({ value }: { value: string }) {
  const [places, setPlaces] = useState<Place[]>([]);
  useEffect(() => {
    if (/^shared:/.test(value)) listPlaces().then(setPlaces);
  }, [value]);
  if (!/^(kea-cloud:|shared:)/.test(value)) return null;
  return (
    <span className="fl-help">
      <Building2 size={12} /> {placeLabel(value, places)}
    </span>
  );
}
