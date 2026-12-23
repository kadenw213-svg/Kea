// Which AI builds (2026-12-11): a small chip in the sidebar's header. It is the same choice as Settings → Pipelines →
// Which AI does what → Building pipelines (pipelines.ai.building): the AI that builds and changes pipelines, projects
// and whole businesses with you, in a pipeline's chat and in any sidebar chat once you ask it to build something
// (assistant.ts). Opus 5.5 is offered on your own Claude plan (with Kea Plus) and on your usual route (your API key,
// or Kea's AI at its normal price). Nothing falls back silently: when the choice can't be used, the chat says so.
import { Check, ChevronDown, Hammer } from 'lucide-react';
import { MenuButton } from '../Popover';
import { useSettings } from '../../core/settings';
import { useAiProvider } from '../../core/account/plusUi';
import { usePlus } from '../../core/account/plus';
import { kindKey, builderChoice, parseBrain } from '../../lib/brains';

const KEY = kindKey('building');

export function buildChoices(route: string, plusAllowed: boolean | undefined) {
  const usual = route === 'plan' ? 'your Claude plan' : route === 'api' ? 'your API key' : 'Kea’s AI, at its usual price';
  return [
    { id: 'default', label: 'Usual', note: `The sidebar’s own model, on ${usual}` },
    { id: 'plan:claude-opus-5-5', label: 'Opus 5.5 · your plan', note: plusAllowed === false ? 'Your own Claude plan through Claude Code: needs Kea Plus' : 'Your own Claude plan through Claude Code', off: plusAllowed === false },
    { id: 'claude-opus-5-5', label: route === 'kea' ? 'Opus 5.5 · Kea’s AI' : 'Opus 5.5 · API key', note: route === 'kea' ? 'On Kea’s AI at its normal price' : route === 'api' ? 'On your API key' : 'On your Claude plan, like the rest of the sidebar' }
  ];
}

export function buildLabel(raw: unknown, route: string): string {
  const b = parseBrain(raw);
  if (b.kind === 'plan') return 'Opus 5.5 · plan';
  if (b.kind === 'claude') return /opus/.test(b.model || '') ? 'Opus 5.5' : (b.model || '').replace(/^claude-/, '');
  if (b.kind === 'own') return 'Your AI';
  return route === 'kea' ? 'Kea’s AI' : 'Usual';
}

export function BuildChip() {
  const raw = String(useSettings((s) => s.values[KEY]) || 'default');
  const route = useAiProvider();
  const plusAllowed = usePlus((s) => s.state?.allowed);
  const choices = buildChoices(route, plusAllowed);
  const usable = builderChoice(raw, plusAllowed);
  const label = buildLabel(raw, route);
  const set = (id: string) => useSettings.getState().set({ [KEY]: id });
  const known = choices.some((c) => c.id === raw);
  return (
    <MenuButton
      align="right"
      title={`Which AI builds pipelines, projects and businesses with you: ${label}${usable.notice ? ` (${usable.notice})` : ''}`}
      button={(open) => (
        <button className={`model-chip compact build-chip ${open ? 'open' : ''} ${usable.notice ? 'warn' : ''}`} data-testid="build-chip" aria-label={`Builds with ${label}`}>
          <Hammer size={12} />
          <span>{label}</span>
          <ChevronDown size={12} className="model-caret" />
        </button>
      )}
    >
      {(close) => (
        <div className="model-menu" data-testid="build-menu">
          <div className="menu-title">Builds with</div>
          {choices.map((c) => {
            const on = c.id === raw || (c.id === 'default' && !known && parseBrain(raw).kind === 'default');
            return (
              <button key={c.id} className={`menu-item ${on ? 'checked' : ''}`} disabled={c.off} onClick={() => (set(c.id), close())}>
                <span className="menu-grow">
                  {c.label}
                  <span className="model-note">{c.note}</span>
                </span>
                {on && <Check size={14} />}
              </button>
            );
          })}
          {!known && parseBrain(raw).kind !== 'default' && <div className="model-foot">Now: {label} (set in Settings → Pipelines → Which AI does what).</div>}
          {usable.notice && <div className="model-foot">{usable.notice}</div>}
          <div className="model-foot">Used when you build or change pipelines, projects or a business here. Each pipeline’s own spending limits still apply.</div>
        </div>
      )}
    </MenuButton>
  );
}
