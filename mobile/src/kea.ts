// The phone app's bridge to Kea's native side (KeaPlugin.java): the class site (signed in on the phone), the Kea account
// (Hub.java keeps the session token; web code never sees it), scanning, files, reading aloud, Work's organizations and
// updates. Since the rebuild (Kea 0.122) the class data comes from Kea cloud's phone feed (sync/feedSync.ts), not from
// drive files, so the drive and pairing methods are gone from here.
import { registerPlugin } from '@capacitor/core';
import type { NativeOrgs } from './orgCore';
import type { ScholarInboxItem } from '../../src/lib/api';

export interface NotifyPrefs {
  messages: boolean;
  announcements: boolean;
  grades: boolean;
  /** Classes whose notifications are off, by code. */
  classesOff: Record<string, boolean>;
  /** Quiet hours ("22:00" to "07:00"; empty for none): nothing buzzes; it waits for the end of quiet hours. */
  quietFrom: string;
  quietTo: string;
  /** How often Kea checks, in minutes (15 at the least; 0 = only when Kea is opened). */
  every: number;
  /** Grades come together, at most one notification this many hours apart (0: each as it comes). */
  gradeGap: number;
  /** Show scores on the lock screen. */
  scoresOnLock: boolean;
  /** Due-soon reminders: the evening before ("19:00", empty for none) and this many hours before the due time (0: none). */
  dueEvening: string;
  dueHours: number;
}

export interface KeaNative {
  /** Kea's colours for class sites opened on the phone (as JSON). */
  siteTheme?(o: { json: string }): Promise<void>;
  setup(o: { home: string; user?: string; pass?: string }): Promise<void>;
  state(): Promise<{ home: string; hasLogin: boolean; signedIn: boolean; notifications: boolean }>;
  signIn(o?: { show?: boolean }): Promise<{ signedIn: boolean }>;
  get(o: { url: string }): Promise<{ status: number; body: string }>;
  open(o: { url: string }): Promise<void>;
  handIn(o: { url: string; file: string }): Promise<void>;
  watch(o: { le?: string; lp?: string; platform?: string; courses: { code: string; ou: string }[] }): Promise<void>;
  allowNotifications(): Promise<{ on?: boolean }>;
  setNotify(o: NotifyPrefs): Promise<void>;
  /** Work due in the next two days that isn't checked off: [{ id, title, course, date, due, time }] (for due-soon reminders). */
  setDue?(o: { json: string }): Promise<void>;
  /** Where the computer's approvals are in Kea cloud (2026-12-11), for the background check. */
  setApprovalsFeed?(o: { path: string }): Promise<void>;
  reply(o: { conv: string; text: string }): Promise<void>;
  checkNow(): Promise<{ count: number }>;
  phoneInbox(): Promise<{ items: ScholarInboxItem[] }>;
  openFile(o: { path: string }): Promise<void>;
  scan(o?: { name?: string; temp?: boolean }): Promise<{ file: string; path: string; pages: number; name: string }>;
  replaceFile(o: { path: string; data: string }): Promise<{ path: string; size: number }>;
  share(o: { file: string; name?: string }): Promise<void>;
  saveCopy(o: { file: string; name: string }): Promise<{ name: string }>;
  listFiles(): Promise<{ files: PhoneFile[] }>;
  pickPdf(): Promise<{ path: string; name: string }>;
  pickFile(): Promise<{ path: string; name: string; type: string }>;
  openWith(o: { path: string }): Promise<void>;
  renameFile(o: { path: string; name: string }): Promise<{ path: string; name: string }>;
  deleteFile(o: { path: string }): Promise<void>;
  takeOpenedFile(): Promise<{ file?: OpenedFile }>;
  /** A tapped notification's screen ("alerts", "messages", "today"), once. */
  takeScreen?(): Promise<{ screen?: string }>;
  /** manufacturer, model, deviceName: Kea 0.136+ (what the computer shows when this phone signs in with it). */
  appInfo(): Promise<{ version: string; build: number; manufacturer?: string; model?: string; deviceName?: string }>;
  voices(): Promise<{ voices: PhoneVoice[] }>;
  say(o: { text: string; voice?: string; rate?: number }): Promise<void>;
  hubState(): Promise<{ url: string; signedIn: boolean; email: string; root: string }>;
  hubSetUrl(o: { url: string }): Promise<void>;
  hubRequest(o: { method: string; path: string; body?: string; contentType?: string; auth?: boolean; keepToken?: boolean; ifMatch?: string; ifNoneMatch?: boolean; connectMs?: number; readMs?: number; kind?: 'teach' | 'mark' | 'steps' }): Promise<{ status: number; body: string; version?: string }>;
  hubForget(): Promise<void>;
  accountsRead(): Promise<{ text: string }>;
  accountsWrite(o: { text: string }): Promise<void>;
  oauthOpen(o: { url: string }): Promise<void>;
  takeOauth(): Promise<{ url?: string }>;
  oauthToken(o: { provider: string; body: string }): Promise<{ status: number; body: string }>;
  orgList: NativeOrgs['orgList'];
  orgIdentity: NativeOrgs['orgIdentity'];
  orgAdd: NativeOrgs['orgAdd'];
  orgUpdate: NativeOrgs['orgUpdate'];
  orgRemove: NativeOrgs['orgRemove'];
  orgFetchPass: NativeOrgs['orgFetchPass'];
  orgSignIn: NativeOrgs['orgSignIn'];
  orgRequest: NativeOrgs['orgRequest'];
  orgDropSession: NativeOrgs['orgDropSession'];
  takeJoin(): Promise<{ link?: string }>;
  /** Kea 0.138: a kea://pair?o=… link (the computer's sign-in QR scanned with the camera app) that opened Kea, once. */
  takePair?(): Promise<{ link?: string }>;
  /** Kea 0.138: Play services' QR scanner. Rejects "No code…" when closed. */
  scanCode?(): Promise<{ text: string }>;
  downloadUpdate(o: { url: string }): Promise<{ path: string; version: string }>;
  installUpdate(): Promise<{ started: boolean; needsPermission?: boolean }>;
  addListener(event: 'opened', cb: (f: OpenedFile) => void): Promise<{ remove(): void }>;
  addListener(event: 'screen', cb: (p: { screen: string }) => void): Promise<{ remove(): void }>;
  addListener(event: 'oauth', cb: (p: { url: string }) => void): Promise<{ remove(): void }>;
  addListener(event: 'join', cb: (p: { link: string }) => void): Promise<{ remove(): void }>;
  addListener(event: 'pair', cb: (p: { link: string }) => void): Promise<{ remove(): void }>;
  addListener(event: 'update', cb: (p: { received: number; total: number }) => void): Promise<{ remove(): void }>;
}

/** A file another app opened with Kea. */
export type OpenedFile = { path: string; name: string; type: string };
export type PhoneVoice = { name: string; locale: string; country: string; quality: number; online: boolean; isDefault: boolean };
/** One of the phone's own files: a scan, or a PDF chosen in Kea. */
export type PhoneFile = { path: string; name: string; size: number; modified: number; kind: 'scan' | 'file' };

// (A test can stand in for the native side: window.__keaMock, set before the app loads. The app never sets it.)
export const Kea: KeaNative = (globalThis as any).__keaMock || registerPlugin<KeaNative>('Kea');

// ---------- Notification choices (Settings → Notifications; CheckWorker.java follows them) ----------
const NOTIFY = 'kea.notify';
export const NOTIFY_DEFAULT: NotifyPrefs = {
  messages: true,
  announcements: true,
  grades: true,
  classesOff: {},
  quietFrom: '22:00',
  quietTo: '07:00',
  every: 15,
  gradeGap: 3,
  scoresOnLock: false,
  dueEvening: '19:00',
  dueHours: 2
};
export function getNotify(): NotifyPrefs {
  try {
    return { ...NOTIFY_DEFAULT, ...JSON.parse(localStorage.getItem(NOTIFY) || '{}') };
  } catch {
    return NOTIFY_DEFAULT;
  }
}
export function setNotifyPrefs(patch: Partial<NotifyPrefs>) {
  const p = { ...getNotify(), ...patch };
  try {
    localStorage.setItem(NOTIFY, JSON.stringify(p));
  } catch {}
  // (Never lets a missing or failing native side stop the screen that changed it.)
  try {
    Kea.setNotify(p).catch(() => {});
  } catch {}
  return p;
}
