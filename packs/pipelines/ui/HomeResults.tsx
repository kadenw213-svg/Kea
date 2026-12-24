// What pipelines show on the chat home (the core's slot "chat.empty"): each "Show on Home" step's latest result as one
// quiet card under the heading: a number, a line of text, or the first few rows. Clicking the name opens what it
// links to, or the pipeline. A result is taken off with its x; the step puts it back the next time it runs.
import { X } from 'lucide-react';
import { useSetting } from '../../../src/core/packs/api/settings';
import { forgetFeed } from '../../../src/core/packs/api/homeBoard';
import type { Feed } from '../../../src/core/packs/api/homeFeeds';
import { openPaths } from '../../../src/core/packs/api/open';
import './homeResults.css';

const ROWS = 4;
const openLink = (t: string) => (/^https?:\/\//i.test(t.trim()) ? void window.open(t.trim()) : void openPaths([t.trim()]));

function Result({ f }: { f: Feed }) {
  const open = f.link ? () => openLink(f.link!) : f.path ? () => void openPaths([f.path!]) : undefined;
  const rows = f.kind === 'list' ? (f.rows || []).map((r) => ({ title: r.title, detail: r.detail, link: r.link })) : f.kind === 'table' ? (f.cells || []).map((c) => ({ title: c[0] || '', detail: c.slice(1).join(' · '), link: undefined })) : f.kind === 'chart' ? (f.bars || []).map((b) => ({ title: b.label, detail: String(b.value), link: undefined })) : [];
  return (
    <section className="hr-card" data-testid="home-result">
      <div className="hr-head">
        {open ? (
          <button className="hr-name" onClick={open}>
            {f.name}
          </button>
        ) : (
          <span className="hr-name">{f.name}</span>
        )}
        {f.test && <span className="hr-faint">Test run</span>}
        <button className="hr-x" title="Take this off the home" aria-label={`Take ${f.name} off the home`} onClick={() => forgetFeed(f.name)}>
          <X size={14} />
        </button>
      </div>
      {(f.kind === 'number' || f.kind === 'count') && (
        <div className="hr-big">
          <b>{f.value}</b>
          {f.caption && <span>{f.caption}</span>}
        </div>
      )}
      {f.kind === 'text' && <p className="hr-text">{f.text}</p>}
      {rows.slice(0, ROWS).map((r, i) =>
        r.link ? (
          <button key={i} className="hr-row" onClick={() => openLink(r.link!)}>
            <span className="hr-grow">{r.title}</span>
            {r.detail && <span className="hr-faint">{r.detail}</span>}
          </button>
        ) : (
          <div key={i} className="hr-row">
            <span className="hr-grow">{r.title}</span>
            {r.detail && <span className="hr-faint">{r.detail}</span>}
          </div>
        )
      )}
      {rows.length > ROWS && <div className="hr-faint">and {rows.length - ROWS} more</div>}
    </section>
  );
}

export function HomeResults({ project }: { project?: string }) {
  const feeds = useSetting<Record<string, Feed>>('home.feeds');
  // (On the home's own new chat only: a workspace's new chat stays about that workspace.)
  if (project) return null;
  const list = Object.values(feeds && typeof feeds === 'object' ? feeds : {})
    .filter((f) => f && f.name)
    .sort((a, b) => b.at - a.at)
    .slice(0, 3);
  if (!list.length) return null;
  return (
    <>
      {list.map((f) => (
        <Result key={f.name} f={f} />
      ))}
    </>
  );
}
