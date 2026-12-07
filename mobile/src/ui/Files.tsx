// Files (Settings → Files, or Scan / Photos to PC on Today): the phone's scans and files chosen in Kea, and "Send
// photos to my PC" (ui/PhotoSend.tsx). Scan paper to a clean PDF,
// open a file in the phone's own viewer, rename, add pages, share, save to Downloads, hand in to an assignment's
// folder on the class site, delete.
import { useEffect, useMemo, useState } from 'react';
import { Camera, ChevronRight, Download, ExternalLink, File as FileIcon, FolderOpen, Loader2, Plus, ScanLine, Share2, Trash2, Upload } from 'lucide-react';
import type { ScholarItem } from '../../../src/lib/api';
import { Kea, type PhoneFile } from '../kea';
import { appendScan, bare, cancelled, handInFolder, pagesOf, setPages } from '../files';
import { addDays, dayName, ymd, type Model } from '../data/model';
import { size, toast, when } from '../ui';
import { Empty, Screen, Section, Sheet } from './parts';
import { PhotoSendCard } from './PhotoSend';

const stamp = () => `Scan ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;

export function Files({ m, onClose, scanFirst = false, photosFirst = false }: { m: Model; onClose(): void; scanFirst?: boolean; photosFirst?: boolean }) {
  const [files, setFiles] = useState<PhoneFile[] | null>(null);
  const [open, setOpen] = useState<{ f: PhoneFile; fresh: boolean } | null>(null);
  const list = () =>
    Kea.listFiles()
      .then((r) => (setFiles(r.files), r.files))
      .catch(() => (setFiles([]), [] as PhoneFile[]));
  const scan = async () => {
    try {
      const s = await Kea.scan({ name: stamp() });
      setPages(s.path, s.pages);
      const all = await list();
      const f = all.find((x) => x.path === s.path);
      if (f) setOpen({ f, fresh: true });
    } catch (e) {
      if (!cancelled(e)) toast(e);
    }
  };
  const pick = async () => {
    try {
      const f = await Kea.pickFile();
      const all = await list();
      const got = all.find((x) => x.path === f.path);
      if (got) setOpen({ f: got, fresh: false });
    } catch (e) {
      if (!cancelled(e)) toast(e);
    }
  };
  useEffect(() => {
    list();
    if (scanFirst) scan();
  }, []);
  return (
    <Screen title="Files" sub="Scans and files on this phone" onClose={onClose}>
      <div className="grid2" style={{ marginBottom: 12 }}>
        <button className="btn primary" onClick={scan}>
          <ScanLine size={18} /> Scan
        </button>
        <button className="btn" onClick={pick}>
          <FolderOpen size={18} /> Add a file
        </button>
      </div>
      <PhotoSendCard startNow={photosFirst} />
      {files === null ? (
        <div className="empty">
          <Loader2 size={18} className="spin" />
        </div>
      ) : !files.length ? (
        <Empty title="No files yet">Scan paper to a clean PDF, or add a file from the phone, to read, share or hand in.</Empty>
      ) : (
        <div className="card list">
          {files.map((f) => (
            <button key={f.path} className="row" style={{ paddingLeft: 12 }} onClick={() => setOpen({ f, fresh: false })}>
              <span className="lead" style={{ width: 24 }}>{f.kind === 'scan' ? <Camera size={18} /> : <FileIcon size={18} />}</span>
              <span className="row-main">
                <b>{bare(f.name)}</b>
                <span className="sub">{[f.kind === 'scan' ? 'Scan' : 'File', when(f.modified), pagesOf(f.path) ? `${pagesOf(f.path)} page${pagesOf(f.path) === 1 ? '' : 's'}` : null, size(f.size)].filter(Boolean).join(' · ')}</span>
              </span>
              <ChevronRight size={16} className="muted" />
            </button>
          ))}
        </div>
      )}
      {open && <FileSheet m={m} file={open.f} fresh={open.fresh} onClose={() => setOpen(null)} onChanged={list} />}
    </Screen>
  );
}

function FileSheet({ m, file, fresh, onClose, onChanged }: { m: Model; file: PhoneFile; fresh: boolean; onClose(): void; onChanged(): void }) {
  const [name, setName] = useState(bare(file.name));
  const [path, setPath] = useState(file.path);
  const [busy, setBusy] = useState(false);
  const [handIn, setHandIn] = useState(false);
  const [confirm, setConfirm] = useState(false);
  // Renamed when the name changed and something else is done (the file keeps its place).
  const commit = async () => {
    const n = name.trim();
    if (!n || n === bare(file.name) || path !== file.path) return path;
    try {
      const r = await Kea.renameFile({ path, name: n });
      setPages(r.path, pagesOf(path) || 0);
      setPath(r.path);
      onChanged();
      return r.path;
    } catch (e) {
      toast(e);
      return path;
    }
  };
  const close = () => void commit().then(onClose);
  const addPages = async () => {
    setBusy(true);
    try {
      const p = await commit();
      const s = await Kea.scan({ name: 'pages', temp: true });
      const n = await appendScan(p, s.path);
      setPages(p, n);
      onChanged();
      toast(`Added ${s.pages} page${s.pages === 1 ? '' : 's'}: ${n} in all.`);
    } catch (e) {
      if (!cancelled(e)) toast(e);
    }
    setBusy(false);
  };
  // Work that takes a file, soonest first: due in the last week or the next two.
  const work = useMemo(() => {
    const from = ymd(addDays(new Date(), -7));
    const to = ymd(addDays(new Date(), 14));
    return m.items.filter((it) => it.date >= from && it.date <= to && !it.done && handInFolder(it)).sort((a, b) => a.date.localeCompare(b.date));
  }, [m.items]);
  const give = async (it: ScholarItem) => {
    try {
      await Kea.handIn({ url: handInFolder(it)!, file: await commit() });
      onClose();
    } catch (e) {
      toast(e);
    }
  };
  const isPdf = /\.pdf$/i.test(file.name);
  return (
    <Sheet onClose={close} label={name}>
      <div className="kicker">{fresh ? `Scanned ${pagesOf(path) || ''} page${pagesOf(path) === 1 ? '' : 's'}` : file.kind === 'scan' ? 'Scan' : 'File'}</div>
      <label className="field">
        <span>Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void commit()} />
      </label>
      {!handIn ? (
        <>
          <div className="grid2">
            <button className="btn primary" onClick={async () => Kea.openFile({ path: await commit() }).catch(toast)}>
              <ExternalLink size={16} /> Open
            </button>
            <button className="btn" onClick={() => setHandIn(true)}>
              <Upload size={16} /> Hand in
            </button>
            {isPdf && (
              <button className="btn" disabled={busy} onClick={addPages}>
                {busy ? <Loader2 size={16} className="spin" /> : <Plus size={16} />} Add pages
              </button>
            )}
            <button className="btn" onClick={async () => Kea.share({ file: await commit(), name }).catch(toast)}>
              <Share2 size={16} /> Share
            </button>
            <button className="btn" onClick={async () => Kea.saveCopy({ file: await commit(), name }).then((r) => toast(`Saved to Downloads as ${r.name}`), toast)}>
              <Download size={16} /> Save to Downloads
            </button>
          </div>
          <div className="actions">
            {!confirm ? (
              <button className="btn ghost danger" onClick={() => setConfirm(true)}>
                <Trash2 size={16} /> Delete
              </button>
            ) : (
              <>
                <span className="small" style={{ alignSelf: 'center' }}>Delete it from this phone?</span>
                <button className="btn danger" onClick={() => Kea.deleteFile({ path }).then(onChanged).then(onClose).catch(toast)}>
                  Delete
                </button>
                <button className="btn ghost" onClick={() => setConfirm(false)}>
                  Keep
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <Section title="Hand in to" />
          {work.length ? (
            <div className="card list">
              {work.map((it) => (
                <button key={it.id} className="row" style={{ ['--c' as any]: m.colors[it.courseCode] }} onClick={() => give(it)}>
                  <span className="bar" />
                  <span className="row-main">
                    <b>{it.title}</b>
                    <span className="sub">{[it.courseCode, dayName(it.date)].join(' · ')}</span>
                  </span>
                  <ChevronRight size={16} className="muted" />
                </button>
              ))}
            </div>
          ) : (
            <p className="muted small">No work due in the next two weeks takes a file on your class site.</p>
          )}
          <p className="muted small" style={{ marginTop: 8 }}>
            Kea opens the assignment’s hand-in page with your file attached. Check it there and press Submit.
          </p>
          <button className="btn ghost" onClick={() => setHandIn(false)}>
            Back
          </button>
        </>
      )}
    </Sheet>
  );
}
