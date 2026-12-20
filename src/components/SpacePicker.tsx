// The space picker (Kea 0.184), at the top of the navigation rail: Everything, or one of the person's spaces (Media,
// YMCA…). A space narrows Files, Pipelines and Sessions to its own folder, and new files are saved into it. Making,
// renaming and deleting a space are in the same menu. (src/lib/spaces.ts, electron/spaces.cjs.)
import { useEffect } from 'react';
import { Layers, Check, Plus, Pencil, Trash2 } from 'lucide-react';
import { MenuButton } from './Popover';
import { ask, prompt, toast } from '../store';
import { createSpace, deleteSpace, pickSpace, refreshSpaces, renameSpace, useActiveSpace, useSpaces } from '../lib/spaces';
import { useKeaCloud } from '../lib/keaCloud';

const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');

export function SpacePicker() {
  const spaces = useSpaces((s) => s.spaces);
  const active = useActiveSpace();
  // (Spaces live in Kea cloud: read them again when a sync brings changes from another PC.)
  const tick = useKeaCloud((s) => `${s.status?.root}:${s.status?.last}`);
  useEffect(() => {
    void refreshSpaces();
  }, [tick]);
  const label = active ? active.name : 'All';
  const make = async () => {
    const name = await prompt('New space', 'Name (for example Media or YMCA)', '');
    if (!name?.trim()) return;
    try {
      const s = await createSpace(name.trim());
      await pickSpace(s.name);
      toast(`${s.name} made. New files and pipelines go into it while it’s picked.`, 'success');
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const rename = async () => {
    if (!active) return;
    const name = await prompt('Rename space', 'New name', active.name);
    if (!name?.trim() || name.trim() === active.name) return;
    try {
      await renameSpace(active.name, name.trim());
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const remove = async () => {
    if (!active) return;
    const ok = await ask(`Delete the space “${active.name}”?`, 'Only an empty space can be deleted, so nothing in it is lost.', [
      { id: 'cancel', label: 'Cancel' },
      { id: 'del', label: 'Delete', danger: true, primary: true }
    ]);
    if (ok !== 'del') return;
    try {
      await deleteSpace(active.name);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  return (
    <MenuButton
      align="side"
      title="Space"
      button={() => (
        <button className={`rail-item rail-space ${active ? 'on' : ''}`} title={active ? `Space: ${active.name}. Files, Pipelines and Sessions show only what’s in it.` : 'All spaces: everything you have. Pick a space to see only what’s in it.'} aria-label={`Space: ${label}`} data-testid="space-picker">
          <Layers size={20} strokeWidth={active ? 2.1 : 1.7} />
          <span className="rail-label rail-space-name">{label}</span>
        </button>
      )}
    >
      {(close) => (
        <div role="menu" aria-label="Spaces" data-testid="space-menu">
          <button role="menuitemradio" aria-checked={!active} className="menu-item" onClick={() => (close(), pickSpace(''))}>
            {!active ? <Check size={16} /> : <span className="menu-gap" />} Everything
          </button>
          {spaces.map((s) => (
            <button key={s.dir} role="menuitemradio" aria-checked={active?.dir === s.dir} className="menu-item" onClick={() => (close(), pickSpace(s.name))}>
              {active?.dir === s.dir ? <Check size={16} /> : <span className="menu-gap" />} {s.name}
            </button>
          ))}
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => (close(), make())} data-testid="space-new">
            <Plus size={16} /> New space…
          </button>
          {active && (
            <>
              <button className="menu-item" onClick={() => (close(), rename())}>
                <Pencil size={16} /> Rename {active.name}…
              </button>
              <button className="menu-item danger" onClick={() => (close(), remove())}>
                <Trash2 size={16} /> Delete {active.name}…
              </button>
            </>
          )}
        </div>
      )}
    </MenuButton>
  );
}
