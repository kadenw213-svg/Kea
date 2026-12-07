// "Send photos to my PC": the phone's side (native PhotoSend.java), wired to the sender in photoSendCore.ts. One
// sender for the whole app, so a batch keeps going when the person leaves the Files screen; any screen can show it.
import { useEffect, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import { hubCall, hubInfo } from './hub';
import { cleanFolder, createPhotoSender, DEFAULT_FOLDER, type Picked, type SendState } from './photoSendCore';

interface PhotoSendNative {
  pick(): Promise<{ photos: Picked[] }>;
  send(o: { id: string; path: string }): Promise<{ status: number; body: string; version: string }>;
  stop(): Promise<void>;
  forget(o: { ids: string[] }): Promise<void>;
  addListener(event: 'progress', cb: (p: { id: string; sent: number; total: number }) => void): Promise<{ remove(): void }>;
}
const Native: PhotoSendNative = (globalThis as any).__photoSendMock || registerPlugin<PhotoSendNative>('PhotoSend');

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
const FOLDER_KEY = 'kea.photoFolder';

/** The folder photos go in (Advanced on the Files screen); "Phone photos" unless changed. */
export function photoFolder(): string {
  try {
    return cleanFolder(localStorage.getItem(FOLDER_KEY));
  } catch {
    return DEFAULT_FOLDER;
  }
}
export function setPhotoFolder(name: string) {
  try {
    const n = cleanFolder(name);
    if (n === DEFAULT_FOLDER) localStorage.removeItem(FOLDER_KEY);
    else localStorage.setItem(FOLDER_KEY, n);
  } catch {}
}

export const photoSender = createPhotoSender({
  pick: async () => (await Native.pick()).photos || [],
  list: async (prefix) => {
    const r = await hubCall<{ files: { path: string; size: number }[]; used?: number; quota?: number }>('GET', `/v1/files?prefix=${encodeURIComponent(prefix)}`, undefined, { limit: 'auth' });
    return { files: r.files || [], used: r.used ?? null, quota: r.quota ?? null };
  },
  send: (id, path) => Native.send({ id, path: `/v1/files/${enc(path)}` }),
  stop: () => Native.stop(),
  forget: (ids) => Native.forget({ ids }),
  ready: async () => (await hubInfo()).signedIn,
  wait: (ms) => new Promise((r) => setTimeout(r, ms))
});
try {
  void Native.addListener('progress', (p) => photoSender.progress(Number(p.sent) || 0)).catch(() => {});
} catch {}

/** The sender's state, kept current on a screen. */
export function usePhotoSend(): SendState {
  const [s, setS] = useState(photoSender.get());
  useEffect(() => photoSender.subscribe(setS), []);
  return s;
}
