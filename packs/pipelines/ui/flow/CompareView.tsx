// The Compare view (Kea P8): a Compare step's versions side by side, one column each (stacked on a narrow window).
// Text in a reading view with a Differences switch (words not in the first column are marked); documents as a
// rendered first page with "Open"; values as a small table; images at the same size; audio and video players with
// "Play all together" (one playhead, sound from the first); each column's time and cost, and the AI judge's score and
// reason when it judged first. Blind by default: A, B, C in a shuffled order; the names show after the pick (in the
// run log). "Use this one" answers the waiting run.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, ExternalLink, Pause, Play, Sparkles, Wallet, X } from 'lucide-react';
import { openPaths } from '../../../../src/core/packs/api/open';
import { extOf } from '../../../../src/core/packs/api/fileTypes';
import { money } from '../../lib/variants';
import type { CompareAsk } from '../../lib/engine';
import type { Item } from '../../lib/types';
import { Preview } from '../../../../src/core/packs/api/Preview';
import { AUDIO_EXTS, IMAGE_EXTS, VIDEO_EXTS, playUrl } from '../../../../src/core/packs/api/videoHost';

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const secs = (ms?: number) => (ms === undefined ? '' : ms < 1000 ? '<1 s' : ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);
const HIDDEN = /^(variant|variantLabel|variantMs|variantCost|variantError|step|testRun|path|name)$/;

function useUrl(path: string) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true;
    playUrl(path)
      .then((u) => live && setUrl(u))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [path]);
  return url;
}

function Media({ path, kind, register }: { path: string; kind: 'video' | 'audio' | 'image'; register: (el: HTMLMediaElement | null) => void }) {
  const url = useUrl(path);
  if (!url) return <div className="fl-cmp-media loading">{fileName(path)}</div>;
  if (kind === 'image') return <img className="fl-cmp-img" src={url} alt={fileName(path)} />;
  if (kind === 'audio') return <audio ref={register} className="fl-cmp-audio" src={url} controls preload="metadata" />;
  return <video ref={register} className="fl-cmp-video" src={url} controls preload="metadata" playsInline />;
}

/** The words of a text, lower-cased, for the Differences marks. */
const wordsOf = (t: string) => new Set((t.toLowerCase().match(/[\p{L}\p{N}']+/gu) || []).map((w) => w));

function Text({ text, base, diff }: { text: string; base: Set<string> | null; diff: boolean }) {
  if (!diff || !base) return <div className="fl-cmp-text">{text}</div>;
  const parts = text.split(/([\p{L}\p{N}']+)/u);
  return (
    <div className="fl-cmp-text">
      {parts.map((p, i) => (i % 2 === 1 && !base.has(p.toLowerCase()) ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}
    </div>
  );
}

function Values({ items }: { items: Item[] }) {
  const rows = items.map((i) => Object.fromEntries(Object.entries(i.json || {}).filter(([k]) => !HIDDEN.test(k))));
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].slice(0, 8);
  if (!keys.length) return null;
  return (
    <table className="fl-cmp-table">
      <thead>
        <tr>
          {keys.map((k) => (
            <th key={k}>{k}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, 20).map((r, i) => (
          <tr key={i}>
            {keys.map((k) => (
              <td key={k}>{r[k] === undefined ? '' : typeof r[k] === 'object' ? JSON.stringify(r[k]).slice(0, 80) : String(r[k]).slice(0, 120)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function CompareView({ compare, message, onPick, onClose }: { compare: CompareAsk; message: string; onPick: (label: string) => void; onClose: () => void }) {
  const [diff, setDiff] = useState(false);
  const [playing, setPlaying] = useState(false);
  const media = useRef<Set<HTMLMediaElement>>(new Set());
  const register = (el: HTMLMediaElement | null) => {
    if (el) media.current.add(el);
  };
  const live = compare.options.filter((o) => !o.error);
  const texts = compare.options.map((o) => o.items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n'));
  const base = useMemo(() => (texts[0] ? wordsOf(texts[0]) : null), [texts[0]]);
  const hasMedia = compare.options.some((o) => o.items.some((i) => (i.files || []).some((f) => [...VIDEO_EXTS, ...AUDIO_EXTS].includes(extOf(f)))));
  const hasText = texts.filter(Boolean).length > 1;
  // Play all together: one playhead (the first player's), sound from the first only.
  const all = () => [...media.current].filter((m) => m.isConnected);
  const playAll = () => {
    const list = all();
    if (!list.length) return;
    if (playing) {
      list.forEach((m) => m.pause());
      setPlaying(false);
      return;
    }
    const t = list[0].currentTime;
    list.forEach((m, i) => {
      m.muted = i > 0;
      try {
        m.currentTime = t;
      } catch {}
      m.play().catch(() => {});
    });
    setPlaying(true);
  };
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const [lead, ...rest] = all();
      if (!lead) return;
      if (lead.paused || lead.ended) {
        rest.forEach((m) => m.pause());
        setPlaying(false);
        return;
      }
      for (const m of rest) if (Math.abs(m.currentTime - lead.currentTime) > 0.25) m.currentTime = lead.currentTime;
    }, 250);
    return () => clearInterval(id);
  }, [playing]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const judge = compare.judge;
  return (
    <div className="scrim fl-cmp-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog fl-cmp ${compare.options.length === 1 ? 'one' : ''}`} data-testid="flow-compare" role="dialog" aria-label="Compare versions">
        <div className="fl-cmp-head">
          <div className="fl-cmp-title">
            <h2>{compare.options.length === 1 ? 'Check the one version' : `Compare ${compare.options.length} versions`}</h2>
            <span className="fl-help">
              {message}
              {compare.blind && compare.options.length > 1 ? ' Their names are hidden until you pick.' : ''}
            </span>
          </div>
          {hasText && (
            <label className="fl-cmp-switch" title="Mark the words that aren’t in the first column">
              <input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} /> Differences
            </label>
          )}
          {hasMedia && (
            <button className="btn sm tonal" onClick={playAll} data-testid="flow-compare-playall" title="Play every video and recording together, from the same moment (sound from the first)">
              {playing ? <Pause size={14} /> : <Play size={14} />} {playing ? 'Pause all' : 'Play all together'}
            </button>
          )}
          <button className="icon-btn" title="Close (the run keeps waiting; open it again from the run log)" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="fl-cmp-cols" style={{ ['--cols' as any]: Math.min(4, compare.options.length) }}>
          {compare.options.map((o, k) => {
            const score = judge?.scores[o.label];
            const files = [...new Set(o.items.flatMap((i) => i.files || []))];
            return (
              <section key={o.label} className={`fl-cmp-col ${o.error ? 'failed' : ''} ${judge?.winner === o.label ? 'suggested' : ''}`} data-option={o.label}>
                <header className="fl-cmp-colhead">
                  <span className="fl-cmp-label">{o.label}</span>
                  {!compare.blind && o.name !== o.label && <span className="fl-help">{o.name}</span>}
                  <span className="tb-spacer" />
                  {o.ms !== undefined && (
                    <span className="fl-cmp-meta" title="How long it took">
                      <Clock size={12} /> {secs(o.ms)}
                    </span>
                  )}
                  {o.cost !== undefined && (
                    <span className="fl-cmp-meta" title="What it cost (at API prices)">
                      <Wallet size={12} /> {o.cost ? money(o.cost) : '$0.00'}
                    </span>
                  )}
                </header>
                {score && (
                  <div className="fl-cmp-judge" title="The AI judge’s score and reason">
                    <Sparkles size={13} /> <b>{score.total.toFixed(1)}/10</b>
                    {judge?.winner === o.label && <span className="fl-cmp-tag">The AI’s pick</span>}
                    <span>{score.reason}</span>
                  </div>
                )}
                <div className="fl-cmp-body">
                  {o.error ? (
                    <div className="fl-cmp-err">This version failed: {o.error}</div>
                  ) : (
                    <>
                      {texts[k] && <Text text={texts[k]} base={k > 0 ? base : null} diff={diff} />}
                      {files.map((p) => {
                        const ext = extOf(p);
                        const kind = VIDEO_EXTS.includes(ext) ? 'video' : AUDIO_EXTS.includes(ext) ? 'audio' : IMAGE_EXTS.includes(ext) ? 'image' : null;
                        return (
                          <div key={p} className="fl-cmp-file">
                            {kind ? <Media path={p} kind={kind} register={register} /> : <div className="fl-cmp-doc"><Preview path={p} name={fileName(p)} /></div>}
                            <button className="link-btn sm" onClick={() => openPaths([p])} title={`Open ${p} in a tab`}>
                              <ExternalLink size={12} /> {fileName(p)}
                            </button>
                          </div>
                        );
                      })}
                      {!texts[k] && !files.length && <Values items={o.items} />}
                      {texts[k] && <span className="fl-help">{texts[k].split(/\s+/).filter(Boolean).length} words</span>}
                    </>
                  )}
                </div>
                <footer className="fl-cmp-foot">
                  <button className={`btn sm ${judge?.winner === o.label ? 'primary' : 'tonal'}`} disabled={!!o.error} onClick={() => onPick(o.label)} data-testid={`flow-compare-pick-${o.label}`}>
                    <Check size={14} /> Use this one
                  </button>
                </footer>
              </section>
            );
          })}
        </div>
        {live.length < compare.options.length && <p className="fl-help">{compare.options.length - live.length} version{compare.options.length - live.length === 1 ? '' : 's'} failed; the run history keeps why.</p>}
      </div>
    </div>
  );
}
