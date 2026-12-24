// What the shell remembers while Kea is open: whether the left side is folded to a strip, and what the one slot
// beside the chat shows (the project's Context). The slot's choice is per window, not per chat: it stays as the
// person moves between chats.
import { create } from 'zustand';

export interface ShellState {
  /** The left side as a 56px strip (the person's choice; a narrow window folds it by itself). */
  folded: boolean;
  /** Beside the chat: the project's Context panel, or nothing. */
  beside: 'context' | null;
}
const KEY = 'kea.shell.folded';
export const useShell = create<ShellState>(() => ({ folded: localStorage.getItem(KEY) === '1', beside: null }));
export function setFolded(folded: boolean) {
  localStorage.setItem(KEY, folded ? '1' : '0');
  useShell.setState({ folded });
}
export const toggleContext = () => useShell.setState((s) => ({ beside: s.beside === 'context' ? null : 'context' }));
