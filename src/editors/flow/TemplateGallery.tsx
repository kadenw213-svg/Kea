// The template gallery (Kea P9): every launch template as a card (an icon, its name and a short description), grouped
// "For creators", "For business", "For school", with a search box. Studio shows it, and so does a new pipeline's empty
// canvas. Picking a card starts a pipeline from it.
import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { AUDIENCES, searchTemplates } from '../../lib/pipelines/templates';
import type { Template } from '../../lib/pipelines/format';
import { IconNamed } from './icons';
// (Kea 0.143: the product-video template registers itself with its steps.)
import '../../lib/pipelines/creatorSpecs';
import '../../lib/pipelines/directorSpecs';

/** The first sentence of a description (cards stay short; the whole thing is the card's tooltip). */
const short = (t: string) => {
  const s = t.split(/(?<=\.)\s/)[0];
  return s.length > 120 ? `${s.slice(0, 117).replace(/\s+\S*$/, '')}…` : s;
};

export function TemplateGallery({ onPick, compact = false }: { onPick: (t: Template) => void; compact?: boolean }) {
  const [q, setQ] = useState('');
  const found = useMemo(() => searchTemplates(q), [q]);
  return (
    <div className={`fl-gallery ${compact ? 'compact' : ''}`} data-testid="template-gallery">
      <label className="fl-gallery-search">
        <Search size={15} />
        <input placeholder="Search templates (e.g. video, invoices, notes)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search templates" />
      </label>
      {AUDIENCES.map((a) => {
        const list = found.filter((t) => (t.audience || 'creator') === a.id);
        if (!list.length) return null;
        return (
          <section key={a.id} className="fl-gallery-group" data-audience={a.id}>
            <h3>{a.label}</h3>
            <div className="fl-gallery-cards">
              {list.map((t) => (
                <button key={t.id} className="fl-tcard" onClick={() => onPick(t)} data-template={t.id} title={`${t.what}${t.sample ? `\n\nTry it with: ${t.sample}` : ''}`}>
                  <span className={`fl-tcard-icon a-${a.id}`}>
                    <IconNamed name={t.icon} size={18} />
                  </span>
                  <span className="fl-tcard-text">
                    <b>{t.name}</b>
                    <span>{short(t.what)}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
      {!found.length && <p className="fl-help">No template matches “{q}”. Describe what you want to the AI instead.</p>}
    </div>
  );
}
