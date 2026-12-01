// One item, slid up from anywhere it's listed: what it is, when, points, what it covers, the details, where it's handed
// in and every link by its name (the same fields the desktop calendar shows since 0.119), and the checkbox.
import { BookOpen, Check, ExternalLink, FileText, FolderOpen, Link2, ScanLine, Upload, Video } from 'lucide-react';
import { useState } from 'react';
import { handInFolder, pickAndHandIn, scanAndHandIn } from '../files';
import { toast } from '../ui';
import type { ScholarItem, ScholarLink } from '../../../src/lib/api';
import { TODO, classSiteTag, handInText, isBreak, panelLinks, platformLine, quickVerb, shorten, typeLabel } from '../../../src/components/scholar/itemRules';
import { Kea } from '../kea';
import { setDone } from '../data/mine';
import { clock, dayName, isMissing, shortDate } from '../data/model';
import { Sheet } from './parts';

const open = (url: string) => Kea.open({ url }).catch(() => {});
const iconOf = (l: ScholarLink) => (/video|youtube|panopto|kaltura/i.test(`${l.kind} ${l.url}`) ? Video : /pdf|doc|handout|slides|ppt/i.test(`${l.kind} ${l.label}`) ? FileText : /read|chapter|text/i.test(l.kind) ? BookOpen : Link2);
const linkName = (l: ScholarLink) => shorten((l.label || l.url).replace(/^Open /, ''), 70);

export function ItemSheet({ it, className, onClose }: { it: ScholarItem; className?: string; onClose(): void }) {
  const links = panelLinks(it);
  const hand = handInText(it);
  const site = classSiteTag(it);
  const plat = platformLine(it);
  const when = isBreak(it)
    ? it.dateEnd && it.dateEnd !== it.date
      ? `${shortDate(it.date)} – ${shortDate(it.dateEnd)}`
      : dayName(it.date)
    : [dayName(it.date), it.start && it.end ? `${clock(it.start)} – ${clock(it.end)}` : clock(it.due || it.start)].filter(Boolean).join(' · ');
  const details = (it.description || it.sourceWording || '').trim();
  const missing = isMissing(it);
  const folder = !it.done && handInFolder(it);
  const [busy, setBusy] = useState(false);
  const handIn = async (how: typeof scanAndHandIn) => {
    setBusy(true);
    try {
      await how(it);
    } catch (e) {
      toast(e);
    }
    setBusy(false);
  };
  return (
    <Sheet onClose={onClose} label={it.title}>
      <div className="kicker">
        {[it.courseCode, className && className !== it.courseCode ? className : '', typeLabel(it)].filter(Boolean).join(' · ')}
      </div>
      <div className="sheet-head">
        <h2>{it.title}</h2>
      </div>
      <dl className="facts">
        <dt>{TODO.has(it.type) && it.due ? 'Due' : 'When'}</dt>
        <dd className={missing ? 'danger-text' : ''}>
          {when}
          {missing ? ' · Missing' : ''}
        </dd>
        {it.points != null && (
          <>
            <dt>Points</dt>
            <dd>{it.points}</dd>
          </>
        )}
        {it.location && (
          <>
            <dt>Where</dt>
            <dd>{it.location}</dd>
          </>
        )}
        {!!it.covered?.length && (
          <>
            <dt>Covers</dt>
            <dd>{it.covered.join(', ')}</dd>
          </>
        )}
        {site && (
          <>
            <dt>Class site</dt>
            <dd>{site.replace(/^Class [Ss]ite: /, '')}</dd>
          </>
        )}
        {it.extended?.later && it.extended.from && (
          <>
            <dt>Extended</dt>
            <dd>from {dayName(it.extended.from)}</dd>
          </>
        )}
      </dl>
      {hand && <p className={`small ${hand.muted ? 'muted' : ''}`} style={{ marginBottom: 6 }}>{hand.text}</p>}
      {plat && <p className="small muted" style={{ marginBottom: 6 }}>{plat}</p>}
      <div className="actions" style={{ marginTop: 6, marginBottom: 14 }}>
        {links.quick && (
          <button className="btn primary" onClick={() => open(links.quick!.url)}>
            <Upload size={16} /> {quickVerb(links.quick)}
          </button>
        )}
        {folder && (
          <button className="btn" disabled={busy} onClick={() => handIn(scanAndHandIn)}>
            <ScanLine size={16} /> Scan and hand in
          </button>
        )}
        {folder && (
          <button className="btn" disabled={busy} onClick={() => handIn(pickAndHandIn)}>
            <FolderOpen size={16} /> Hand in a file
          </button>
        )}
        {TODO.has(it.type) && (
          <button className="btn" onClick={() => setDone(it.id, !it.done)}>
            <Check size={16} /> {it.done ? 'Done · undo' : 'Mark done'}
          </button>
        )}
      </div>
      {details && <p className="text-block">{details}</p>}
      {!!it.studyFocus?.length && (
        <>
          <div className="kicker">Study</div>
          <p className="text-block">{it.studyFocus.join('\n')}</p>
        </>
      )}
      {(links.doc || links.platforms.length > 0 || links.rest.length > 0) && (
        <div className="links">
          {[...(links.doc ? [links.doc] : []), ...links.platforms, ...links.rest].map((l) => {
            const I = iconOf(l);
            return (
              <button key={l.url} onClick={() => open(l.url)}>
                <I size={16} className="muted" />
                <span>{linkName(l)}</span>
                <ExternalLink size={14} className="muted" />
              </button>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}
