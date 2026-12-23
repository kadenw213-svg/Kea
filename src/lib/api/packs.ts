// Packs: which are in this copy of Kea, which are on, and the switch (electron/core/packs/loader.cjs).
import type { PackInfo } from '../../core/packs/types';

/** This module’s part of window.api. */
export interface PacksPart {
  packs: {
    /** `list` → every pack; `set` { id, on } → that pack; `clearData` { id } (an off pack's own data and settings). */
    op(op: 'list'): Promise<{ ok: true; value: PackInfo[] } | { ok: false; error: string }>;
    op(op: 'set', args: { id: string; on: boolean }): Promise<{ ok: true; value: PackInfo } | { ok: false; error: string }>;
    op(op: 'clearData', args: { id: string }): Promise<{ ok: true; value: boolean } | { ok: false; error: string }>;
    /** After any pack is loaded or unloaded. Returns an unsubscribe. */
    onChanged(cb: (list: PackInfo[]) => void): () => void;
  };
}
