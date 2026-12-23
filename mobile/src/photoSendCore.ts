// "Send photos to my PC", the parts that don't need the phone (tested in test/mobile/photoSend.test.mjs).
//
// The person picks photos in Android's photo picker (PhotoSend.java); each goes, full quality and as it is, to
// kea/Documents/<folder>/<name> in their Kea storage. That is the Kea cloud folder Kea on the PC mirrors
// (electron/core/account/hubsync.cjs into <userData>/hub-sync, shown as Kea cloud's Documents), so the photos appear on the
// PC by themselves, in Documents → Phone photos.
//
// - A photo already in that folder with the same name and size is skipped (picked again, or sent from another phone).
// - A different photo with a name already there gets "name (2).jpg", and so on; nothing in Kea storage is replaced.
// - One at a time, with progress; it keeps going when the screen changes (the sender lives outside the screens).
// - Over 100 MB in one go: the size is said first and the person says Send. Over the account's free space: nothing
//   is sent and that's said. Over 64 MB for one photo (Kea storage's limit for a file): that one stays on the phone.
import { encodeSeg } from './sync/paths';

export const DEFAULT_FOLDER = 'Phone photos';
/** The largest file Kea storage takes (KeaC maxFileBytes). */
export const MAX_FILE = 64 * 1024 * 1024;
/** Batches bigger than this are confirmed first, with their size. */
export const CONFIRM_OVER = 100 * 1024 * 1024;

export interface Picked {
  id: string;
  name: string;
  /** Bytes; -1 when the phone didn't say. */
  size: number;
  type: string;
}
export interface CloudFile {
  path: string;
  size: number;
}
export interface PlanItem {
  photo: Picked;
  /** The name it gets in the folder. */
  name: string;
  /** Its place in Kea storage: kea/Documents/<folder>/<name>, names encoded as Kea on the PC writes them. */
  path: string;
}
export interface Plan {
  send: PlanItem[];
  /** Already in the folder (same name and size), or picked twice. */
  already: Picked[];
  /** Over MAX_FILE: stays on the phone. */
  tooBig: Picked[];
  /** The bytes that will go up. */
  bytes: number;
}

/** "1.2 MB", "340 KB", "1.40 GB". */
export function sizeText(bytes: number): string {
  const b = Math.max(0, bytes || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(b / 1024))} KB`;
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The folder name from Advanced: one plain folder (no slashes or characters Windows refuses); empty → "Phone photos". */
export function cleanFolder(input: string | null | undefined): string {
  const n = String(input ?? '')
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim();
  if (!n || /^\.+$/.test(n) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) return DEFAULT_FOLDER;
  return n;
}

const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/heif': '.heif', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/bmp': '.bmp', 'image/x-adobe-dng': '.dng', 'image/dng': '.dng' };

/**
 * The photo's own name, made safe for Windows (where the PC saves it): characters Windows refuses become "_", no
 * trailing dots or spaces, at most 120 characters, the extension from its type when it has none. No name at all:
 * "Photo <n>.jpg".
 */
export function cleanName(name: string, type: string, n = 1): string {
  let s = String(name || '')
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  const ext = EXT[String(type || '').toLowerCase()] || (String(type || '').startsWith('image/') ? '.jpg' : '');
  if (!s || /^\.+$/.test(s)) s = `Photo ${n}`;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`;
  if (!/\.[a-z0-9]{2,5}$/i.test(s) && ext) s += ext;
  if (s.length > 120) {
    const dot = s.lastIndexOf('.');
    const e = dot > 0 && s.length - dot <= 6 ? s.slice(dot) : '';
    s = s.slice(0, 120 - e.length).trim() + e;
  }
  return s;
}

/** "kea/Documents/Phone photos/" */
export const remoteDir = (folder: string) => `kea/Documents/${encodeSeg(cleanFolder(folder))}/`;
export const remotePath = (folder: string, name: string) => remoteDir(folder) + encodeSeg(name);
/** "IMG_1.jpg" → "IMG_1 (2).jpg" */
export function numbered(name: string, k: number): string {
  if (k <= 1) return name;
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  return `${base} (${k})${ext}`;
}

/**
 * What to send, from the picked photos and the folder's listing in Kea storage. Names compare without case (the PC
 * is Windows, where IMG_1.JPG and img_1.jpg are one file).
 */
export function planBatch(picked: Picked[], cloud: CloudFile[], folder: string): Plan {
  const dir = remoteDir(folder);
  const there = new Map<string, number>();
  for (const f of cloud) if (f.path.startsWith(dir) && !f.path.slice(dir.length).includes('/')) there.set(f.path.slice(dir.length).toLowerCase(), f.size);
  const taken = new Set<string>();
  const plan: Plan = { send: [], already: [], tooBig: [], bytes: 0 };
  const seen = new Set<string>();
  picked.forEach((p, i) => {
    const name = cleanName(p.name, p.type, i + 1);
    const twice = `${name.toLowerCase()}|${p.size}`;
    if (p.size >= 0 && seen.has(twice)) return void plan.already.push(p);
    seen.add(twice);
    if (p.size > MAX_FILE) return void plan.tooBig.push(p);
    for (let k = 1; k < 1000; k++) {
      const cand = numbered(name, k);
      const key = encodeSeg(cand).toLowerCase();
      if (there.has(key)) {
        if (p.size >= 0 && there.get(key) === p.size) return void plan.already.push(p);
        continue;
      }
      if (taken.has(key)) continue;
      taken.add(key);
      plan.send.push({ photo: p, name: cand, path: dir + encodeSeg(cand) });
      plan.bytes += Math.max(0, p.size);
      return;
    }
    plan.already.push(p);
  });
  return plan;
}

/** The line shown before a big batch goes. */
export const confirmText = (plan: Plan) => `${plural(plan.send.length, 'photo')}, ${sizeText(plan.bytes)} in all, full quality. Send ${plan.send.length === 1 ? 'it' : 'them'} to your PC?`;
/** Does the batch need the person's go-ahead first? */
export const needsConfirm = (plan: Plan) => plan.bytes > CONFIRM_OVER;
/** Room in Kea storage for the batch (unknown storage: assume it fits; the server says if not). */
export function roomText(plan: Plan, used?: number | null, quota?: number | null): string | null {
  if (used == null || quota == null || !(quota > 0)) return null;
  const free = Math.max(0, quota - used);
  if (plan.bytes <= free) return null;
  return `These photos need ${sizeText(plan.bytes)}, and your Kea storage has ${sizeText(free)} free (of ${sizeText(quota)}). Nothing was sent. Pick fewer photos, or delete some files to make room.`;
}

/** Where the photos show on the PC, for the finished message. */
export const whereOnPc = (folder: string) => `On your PC they’re in Kea cloud → Documents → ${cleanFolder(folder)}.`;

/** The finished message: what was sent, what was skipped and why. */
export function doneText(r: { sent: number; already: number; tooBig: number; failed: number; folder: string }): string {
  const parts: string[] = [];
  if (r.sent) parts.push(`Sent ${plural(r.sent, 'photo')}. ${whereOnPc(r.folder)}`);
  else if (r.already && !r.tooBig && !r.failed) parts.push(`${r.already === 1 ? 'That photo is' : 'Those photos are'} already on your PC. ${whereOnPc(r.folder)}`);
  if (r.already && (r.sent || r.tooBig || r.failed)) parts.push(`${r.already} ${r.already === 1 ? 'was' : 'were'} already there.`);
  if (r.tooBig) parts.push(`${plural(r.tooBig, 'photo')} over ${sizeText(MAX_FILE)} stayed on this phone (that’s the most Kea storage takes for one file).`);
  if (r.failed) parts.push(`${plural(r.failed, 'photo')} couldn’t be sent. Pick ${r.failed === 1 ? 'it' : 'them'} again to try once more.`);
  return parts.join(' ') || 'Nothing to send.';
}

// ---------- The sender: one batch at a time, outside the screens ----------

export interface SendState {
  phase: 'idle' | 'checking' | 'confirm' | 'sending' | 'done' | 'failed';
  folder: string;
  /** Photos to send in this batch, and how many have gone. */
  total: number;
  done: number;
  bytes: number;
  sentBytes: number;
  /** The photo going up now, and how much of it has gone. */
  current: string;
  currentSent: number;
  /** Shown above the button: the confirm line, the finished message or why it stopped. */
  message: string;
}
export interface SenderDeps {
  /** Opens the photo picker; [] when closed. */
  pick(): Promise<Picked[]>;
  /** The folder's files in Kea storage, with the account's storage; throws { status, message } (0: not reachable). */
  list(prefix: string): Promise<{ files: CloudFile[]; used?: number | null; quota?: number | null }>;
  /** One photo up; { status, body } (status 0 or a throw: the connection broke). */
  send(id: string, path: string): Promise<{ status: number; body?: string }>;
  stop(): Promise<void> | void;
  forget(ids: string[]): Promise<void> | void;
  /** Signed in online? (false: say so before the picker opens.) */
  ready(): Promise<boolean>;
  wait(ms: number): Promise<void>;
}

const parse = (s?: string) => {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
};
export const NOT_SIGNED_IN = 'Sign in to your Kea account first (Settings → Kea account). Photos go to your Kea cloud, and Kea on your PC brings them down.';
const OFFLINE = 'Can’t reach your Kea account right now. Check your connection and try again.';

export function createPhotoSender(deps: SenderDeps) {
  const idle = (folder = DEFAULT_FOLDER): SendState => ({ phase: 'idle', folder, total: 0, done: 0, bytes: 0, sentBytes: 0, current: '', currentSent: 0, message: '' });
  let st = idle();
  let pending: { plan: Plan; folder: string } | null = null;
  let stopped = false;
  let starting = false;
  const subs = new Set<(s: SendState) => void>();
  const set = (p: Partial<SendState>) => {
    st = { ...st, ...p };
    for (const fn of [...subs]) {
      try {
        fn(st);
      } catch {}
    }
  };
  const busy = () => st.phase === 'checking' || st.phase === 'sending';

  async function run(plan: Plan, folder: string) {
    stopped = false;
    set({ phase: 'sending', folder, total: plan.send.length, done: 0, bytes: plan.bytes, sentBytes: 0, current: '', currentSent: 0, message: '' });
    let sent = 0;
    let failed = 0;
    let tooBig = plan.tooBig.length;
    let already = plan.already.length;
    let stopWith = '';
    const taken = new Set(plan.send.map((x) => x.path.toLowerCase()));
    for (const item of plan.send) {
      if (stopped) break;
      set({ current: item.name, currentSent: 0 });
      let path = item.path;
      let tries = 0;
      let k = 1;
      for (;;) {
        let r: { status: number; body?: string };
        try {
          r = await deps.send(item.photo.id, path);
        } catch (e: any) {
          r = { status: 0, body: JSON.stringify({ error: String(e?.message || e) }) };
        }
        if (stopped) break;
        const data = parse(r.body);
        if (r.status >= 200 && r.status < 300) {
          sent++;
          break;
        }
        // A file with that name arrived meanwhile: the next free name (or it's this same photo, sent from elsewhere).
        if (r.status === 412 && k < 50) {
          do path = remotePath(folder, numbered(item.name, ++k));
          while (taken.has(path.toLowerCase()));
          taken.add(path.toLowerCase());
          continue;
        }
        if (r.status === 413) {
          tooBig++;
          break;
        }
        // Too many at once: wait as asked and try again. A day's limit or a full Kea storage: stop, said plainly.
        if (r.status === 429 && Number(data.retryAfter) <= 60 && tries < 6) {
          tries++;
          await deps.wait(Math.max(1, Number(data.retryAfter) || 5) * 1000);
          continue;
        }
        if (r.status === 507 || r.status === 429 || r.status === 503) {
          stopWith = data.error || 'Kea storage can’t take more right now.';
          break;
        }
        if (r.status === 401 || r.status === 428 || r.status === 426) {
          stopWith = r.status === 401 ? 'Your Kea account sign-in ended. Sign in again under Settings → Kea account, then send the rest.' : data.error || 'Open Settings → Kea account first.';
          break;
        }
        // The connection broke, or the server hiccuped: a few more tries, a little apart.
        if ((r.status === 0 || r.status >= 500) && tries < 3) {
          tries++;
          await deps.wait(tries * 3000);
          continue;
        }
        if (r.status === 0) {
          stopWith = OFFLINE;
          break;
        }
        failed++;
        break;
      }
      if (stopped || stopWith) break;
      set({ done: st.done + 1, sentBytes: st.sentBytes + Math.max(0, item.photo.size), currentSent: 0 });
    }
    await Promise.resolve(deps.forget(plan.send.map((x) => x.photo.id).concat(plan.already.map((x) => x.id), plan.tooBig.map((x) => x.id)))).catch(() => {});
    const left = plan.send.length - sent - failed - (tooBig - plan.tooBig.length);
    const summary = doneText({ sent, already, tooBig, failed, folder });
    if (stopped) set({ phase: 'done', current: '', message: `Stopped. ${sent ? `${plural(sent, 'photo')} went to your PC before that; ` : ''}photos already sent are skipped next time.` });
    else if (stopWith) set({ phase: 'failed', current: '', message: `${stopWith} ${sent ? `${plural(sent, 'photo')} sent, ` : ''}${plural(left, 'photo')} not sent yet; photos already sent are skipped next time.` });
    else set({ phase: 'done', current: '', message: summary });
  }

  return {
    get: () => st,
    subscribe(fn: (s: SendState) => void) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    /** Progress of the photo going up (PhotoSend's "progress" events). */
    progress(sentNow: number) {
      if (st.phase === 'sending') set({ currentSent: sentNow });
    },
    /** Pick photos and send them (or ask first, for a big batch). */
    async start(folderIn?: string) {
      if (busy() || st.phase === 'confirm' || starting) return;
      starting = true;
      try {
        await begin(folderIn);
      } finally {
        starting = false;
      }
    },
    /** The person said Send to a big batch. */
    async confirm() {
      if (st.phase !== 'confirm' || !pending) return;
      const p = pending;
      pending = null;
      await run(p.plan, p.folder);
    },
    /** Cancel a batch waiting for its go-ahead, or stop the one going up (the photo half-sent is dropped). */
    async cancel() {
      if (st.phase === 'confirm' && pending) {
        const p = pending;
        pending = null;
        await Promise.resolve(deps.forget(p.plan.send.map((x) => x.photo.id).concat(p.plan.already.map((x) => x.id), p.plan.tooBig.map((x) => x.id)))).catch(() => {});
        return set(idle(st.folder));
      }
      if (st.phase === 'sending') {
        stopped = true;
        await Promise.resolve(deps.stop()).catch(() => {});
      }
    },
    /** The finished message read: back to the button. */
    dismiss() {
      if (!busy() && st.phase !== 'confirm') set(idle(st.folder));
    }
  };

  // (Two quick taps open the picker once.)
  async function begin(folderIn?: string) {
    const folder = cleanFolder(folderIn);
    if (!(await deps.ready().catch(() => false))) return set({ ...idle(folder), phase: 'failed', message: NOT_SIGNED_IN });
    let picked: Picked[];
    try {
      picked = await deps.pick();
    } catch (e: any) {
      return set({ ...idle(folder), phase: 'failed', message: String(e?.message || e) });
    }
    if (!picked.length) return set(idle(folder));
    set({ ...idle(folder), phase: 'checking', message: '' });
    let listing: Awaited<ReturnType<SenderDeps['list']>>;
    try {
      listing = await deps.list(remoteDir(folder));
    } catch (e: any) {
      await Promise.resolve(deps.forget(picked.map((p) => p.id))).catch(() => {});
      return set({ ...idle(folder), phase: 'failed', message: e?.status ? String(e.message || e) : OFFLINE });
    }
    const plan = planBatch(picked, listing.files || [], folder);
    if (!plan.send.length) {
      await Promise.resolve(deps.forget(picked.map((p) => p.id))).catch(() => {});
      return set({ ...idle(folder), phase: 'done', message: doneText({ sent: 0, already: plan.already.length, tooBig: plan.tooBig.length, failed: 0, folder }) });
    }
    const room = roomText(plan, listing.used, listing.quota);
    if (room) {
      await Promise.resolve(deps.forget(picked.map((p) => p.id))).catch(() => {});
      return set({ ...idle(folder), phase: 'failed', message: room });
    }
    if (needsConfirm(plan)) {
      pending = { plan, folder };
      return set({ ...idle(folder), phase: 'confirm', total: plan.send.length, bytes: plan.bytes, message: confirmText(plan) });
    }
    await run(plan, folder);
  }
}
