// "Do a task: record" (Kea P9): the teleprompter a waiting run opens. The script large and scrolling at the step's
// speed (words a minute; faster, slower and the text size can change), and, when the step records, the webcam and
// microphone straight into a file: getUserMedia asks for them the normal way (Windows' camera and microphone settings
// apply), MediaRecorder records while the script scrolls, and each take is saved as a .webm in the pipeline's folder
// and attached. Takes made another way can be attached too. Done hands the takes to the next step.
import { useEffect, useRef, useState } from 'react';
import { Camera, Circle, FolderOpen, Minus, Pause, Play, Plus, Square, X } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import { safeFileName } from '../../../../src/core/packs/api/fileNames';
import type { TeleprompterAsk } from '../../lib/engine';

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}${name}`;

/** A free name in the folder: "Record it 1.webm", "Record it 2.webm"… */
async function freeName(folder: string, base: string, ext: string) {
  for (let i = 1; i < 500; i++) {
    const p = join(folder, `${base} ${i}.${ext}`);
    if (!(await api.fileExists(p).catch(() => false))) return p;
  }
  return join(folder, `${base} ${Date.now()}.${ext}`);
}

export function Teleprompter({ t, message, files, setFiles, needFiles, onDone, onClose }: { t: TeleprompterAsk; message: string; files: string[]; setFiles: React.Dispatch<React.SetStateAction<string[]>>; needFiles: boolean; onDone: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [scrolling, setScrolling] = useState(false);
  const [wpm, setWpm] = useState(t.speed || 140);
  const [size, setSize] = useState(44);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const started = useRef(0);
  const [secs, setSecs] = useState(0);
  const words = Math.max(1, t.script.split(/\s+/).filter(Boolean).length);
  const records = t.camera || t.mic;

  // Scrolling: the whole script passes in (words ÷ words-a-minute) minutes.
  useEffect(() => {
    if (!scrolling) return;
    let last = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const el = box.current;
      if (el) {
        const travel = el.scrollHeight - el.clientHeight;
        const perSec = travel / ((words / wpm) * 60);
        el.scrollTop += (perSec * (now - last)) / 1000;
        if (el.scrollTop >= travel - 1) setScrolling(false);
      }
      last = now;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [scrolling, wpm, words]);
  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => setSecs(Math.round((Date.now() - started.current) / 1000)), 500);
    return () => clearInterval(id);
  }, [recording]);
  // The camera goes off when the teleprompter closes.
  useEffect(() => () => stream?.getTracks().forEach((x) => x.stop()), [stream]);
  // Kea allows the camera only while a teleprompter is open (audit L9): open now, closed when this goes.
  useEffect(() => {
    api.teleprompterCamera?.(true).catch(() => {});
    return () => void api.teleprompterCamera?.(false).catch(() => {});
  }, []);
  useEffect(() => {
    if (video.current && stream) video.current.srcObject = stream;
  }, [stream]);

  const turnOn = async () => {
    setError('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: t.camera ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false, audio: t.mic });
      setStream(s);
    } catch (e: any) {
      setError(/denied|NotAllowed/i.test(String(e?.name || e?.message)) ? 'Kea wasn’t allowed to use the camera or microphone. Check Windows Settings → Privacy → Camera and Microphone, then try again.' : /NotFound|Requested device/i.test(String(e?.name || e?.message)) ? 'No camera or microphone was found. Plug one in, or record another way and attach the file.' : `The camera or microphone couldn’t start (${e?.message || e}).`);
    }
  };
  const start = () => {
    if (!stream) return;
    chunks.current = [];
    const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'audio/webm'].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || '';
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    r.onstop = async () => {
      setSaving(true);
      try {
        const blob = new Blob(chunks.current, { type: r.mimeType || 'video/webm' });
        const path = await freeName(t.folder, safeFileName(t.name) || 'Recording', 'webm');
        await api.writeFile(path, new Uint8Array(await blob.arrayBuffer()));
        setFiles((f) => [...f, path]);
      } catch (e: any) {
        setError(`The recording couldn’t be saved: ${e?.message || e}`);
      } finally {
        setSaving(false);
      }
    };
    r.start(1000);
    rec.current = r;
    started.current = Date.now();
    setSecs(0);
    setRecording(true);
    if (box.current) box.current.scrollTop = 0;
    setScrolling(true);
  };
  const stop = () => {
    rec.current?.stop();
    rec.current = null;
    setRecording(false);
    setScrolling(false);
  };
  const attach = async () => {
    const picked = await api.context.pickFiles({ title: 'Attach recordings' }).catch(() => []);
    if (picked.length) setFiles((f) => [...f, ...picked.filter((p) => !f.includes(p))]);
  };
  return (
    <div className="scrim fl-tp-scrim">
      <div className="dialog fl-tp" data-testid="flow-teleprompter" role="dialog" aria-label="Teleprompter">
        <div className="fl-tp-head">
          <b>{message}</b>
          <span className="tb-spacer" />
          <span className="fl-help">{wpm} words a minute</span>
          <button className="icon-btn sm" title="Slower" onClick={() => setWpm((w) => Math.max(40, w - 20))}>
            <Minus size={14} />
          </button>
          <button className="icon-btn sm" title="Faster" onClick={() => setWpm((w) => Math.min(400, w + 20))}>
            <Plus size={14} />
          </button>
          <button className="icon-btn sm" title="Smaller text" onClick={() => setSize((s) => Math.max(20, s - 6))}>
            A−
          </button>
          <button className="icon-btn sm" title="Bigger text" onClick={() => setSize((s) => Math.min(96, s + 6))}>
            A+
          </button>
          <button className="icon-btn" title="Close the teleprompter (the run keeps waiting)" onClick={() => (stop(), onClose())}>
            <X size={18} />
          </button>
        </div>
        <div className="fl-tp-main">
          <div className="fl-tp-script" ref={box} style={{ fontSize: size }} data-testid="flow-teleprompter-script">
            <div className="fl-tp-pad" />
            {t.script || 'No script came in. Read from your own notes, or go back and give the step a script.'}
            <div className="fl-tp-pad" />
          </div>
          {records && (
            <div className="fl-tp-side">
              {t.camera ? (
                <video ref={video} className={`fl-tp-cam ${stream ? '' : 'off'}`} autoPlay muted playsInline />
              ) : (
                <div className="fl-tp-cam off">{stream ? 'Microphone on' : ''}</div>
              )}
              {!stream ? (
                <button className="btn primary" onClick={turnOn} data-testid="flow-teleprompter-camera">
                  <Camera size={15} /> Turn on the {t.camera ? 'camera' : 'microphone'}
                </button>
              ) : recording ? (
                <button className="btn danger" onClick={stop} data-testid="flow-teleprompter-stop">
                  <Square size={14} /> Stop · {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}
                </button>
              ) : (
                <button className="btn primary" onClick={start} disabled={saving} data-testid="flow-teleprompter-record">
                  <Circle size={14} fill="currentColor" /> {files.length ? 'Record another take' : 'Record'}
                </button>
              )}
              {error && <span className="fl-help bad">{error}</span>}
              <span className="fl-help">Recording starts the script scrolling. Each take is saved in the pipeline’s folder.</span>
            </div>
          )}
        </div>
        <div className="fl-tp-foot">
          <button className="btn sm" onClick={() => setScrolling((s) => !s)} disabled={recording} title="Scroll the script without recording">
            {scrolling ? <Pause size={14} /> : <Play size={14} />} {scrolling ? 'Pause' : 'Scroll'}
          </button>
          <div className="fl-files">
            {files.map((p) => (
              <span key={p} className="fl-chip" title={p}>
                {fileName(p)}
                <button className="icon-btn sm" title="Remove" onClick={() => setFiles((f) => f.filter((x) => x !== p))}>
                  <X size={12} />
                </button>
              </span>
            ))}
            <button className="btn sm ghost" onClick={attach}>
              <FolderOpen size={14} /> Attach a recording…
            </button>
          </div>
          <span className="tb-spacer" />
          {needFiles && !files.length && <span className="fl-help">Record or attach at least one take.</span>}
          <button className="btn primary sm" disabled={(needFiles && !files.length) || recording || saving} onClick={() => (stream?.getTracks().forEach((x) => x.stop()), onDone())} data-testid="flow-teleprompter-done">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
