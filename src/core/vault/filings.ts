// The filing line (docs/contracts/stage6.md): when Kea saves something in a project's notes while answering, the
// chat it was said in gets one quiet line, "Saved to notes/january-plan.md · Undo" (core/chat/parts.tsx draws it).
import { vault } from '../../lib/api/vault';
import { uid } from '../../lib/util';
import { useAssistant, patchChat } from '../chat/store';

/** Start showing what the vault files. Returns a function that stops. */
export function watchFilings(): () => void {
  return vault.on((ev) => {
    if (ev.type !== 'filed' || !ev.chat || ev.filing.same) return;
    const f = ev.filing;
    if (!useAssistant.getState().chats[ev.chat]) return;
    patchChat(ev.chat, (c) => (c.items.some((i) => i.filing?.id === f.id) ? {} : { items: [...c.items, { id: uid(), kind: 'filed', text: f.text, filing: { id: f.id, line: f.line, project: f.project, note: f.note } }] }));
  });
}
