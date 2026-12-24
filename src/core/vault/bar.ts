// The add-anything bar's state (core/vault/AddBar.tsx): closed, finding ("Search or go to", Ctrl+K), or adding to a
// project's context (the + in a chat's message box).
import { create } from 'zustand';

export interface BarState {
  open: boolean;
  /** 'find': search and go to; 'add': attach things to a project. */
  mode: 'find' | 'add';
  /** (add) The chat whose project gets what is picked: its tab id. Left out: the picked workspace. */
  chat?: string;
  /** What to start the box with. */
  query?: string;
}
export const useBar = create<BarState>(() => ({ open: false, mode: 'find' }));
export const openBar = (a: Partial<Omit<BarState, 'open'>> = {}) => useBar.setState({ open: true, mode: a.mode || 'find', chat: a.chat, query: a.query || '' });
export const closeBar = () => useBar.setState({ open: false });
