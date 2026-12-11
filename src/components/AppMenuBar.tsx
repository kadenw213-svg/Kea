// The File / Edit / View / Insert / Format / Tools row above an editor's toolbar, laid out like Google Docs and
// Sheets (and Word's menu names), so people find things where their hands already expect them (the owner's rule,
// 2026-11-28). Each editor builds its own menus from these pieces.
import { ReactNode } from 'react';
import { MenuButton } from './Popover';
import { toast } from '../store';
import './appMenuBar.css';

const act = (fn: () => unknown) => {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch((err) => toast(err?.message || String(err), 'error'));
  } catch (err: any) {
    toast(err?.message || String(err), 'error');
  }
};

/** The row of menus. */
export function AppMenuBar({ children }: { children: ReactNode }) {
  return (
    <div className="app-menubar" role="menubar">
      {children}
    </div>
  );
}

/** One menu ("File"): a word that opens its list. */
export function AppMenu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  return (
    <MenuButton
      button={(open) => (
        <button className={`app-menu-btn ${open ? 'on' : ''}`} role="menuitem" onMouseDown={(ev) => ev.preventDefault()}>
          {label}
        </button>
      )}
    >
      {(close) => <div className="app-menu-list">{children(close)}</div>}
    </MenuButton>
  );
}

/** One command in a menu: an optional icon, its name, its shortcut, a tick when it's on. */
export function MenuItem({ label, icon, kbd, onClick, close, disabled, check }: { label: ReactNode; icon?: ReactNode; kbd?: string; onClick(): void; close(): void; disabled?: boolean; check?: boolean }) {
  return (
    <button
      className="menu-item"
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        close();
        act(onClick);
      }}
    >
      <span className="app-menu-icon">{check ? '✓' : icon}</span>
      <span className="app-menu-label">{label}</span>
      {kbd && <span className="kbd">{kbd}</span>}
    </button>
  );
}

export const MenuSep = () => <div className="menu-sep" />;
export const MenuTitle = ({ children }: { children: ReactNode }) => <div className="menu-title">{children}</div>;
