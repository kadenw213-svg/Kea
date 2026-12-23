import { Check } from 'lucide-react';
import { KeaMode, setModes, useModesNow, usePackChoices, workAvailable, type ModeChoice } from '../lib/modes';
import { packIcon } from '../core/packs/icons';

// (Work: until its pack, stage4-b; only where this copy of Kea has the Work area.)
const WORK: ModeChoice = { id: 'work', label: 'Work', blurb: 'Join your organization with its join link or code. Your shifts, time clock and pay show up in Kea.', icon: 'Briefcase' };

/** The choices as cards, any mix. `onChange` gets the new picks. */
export function ModeChoices({ value, onChange }: { value: Record<KeaMode, boolean>; onChange(v: Record<KeaMode, boolean>): void }) {
  const packs = usePackChoices();
  const shown = [...packs, ...(workAvailable ? [WORK] : [])];
  return (
    <div className="welcome-grid modes-grid" role="group" aria-label="How you use Kea">
      {shown.map((c) => {
        const on = !!value[c.id];
        const Icon = packIcon(c.icon);
        return (
          <button key={c.id} className={`welcome-card ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange({ ...value, [c.id]: !on })}>
            <span className="welcome-icon">
              <Icon size={22} />
            </span>
            <span className="welcome-text">
              <strong>{c.label}</strong>
              <span>{c.blurb}</span>
            </span>
            <span className="welcome-check">{on && <Check size={16} />}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Settings → Kea account: the same choices, saved as they're ticked. */
export function ModeSettings() {
  const value = useModesNow();
  return (
    <ModeChoices
      value={value}
      onChange={async (v) => {
        // (None is fine: Kea is then just documents, spreadsheets, slides and PDFs.)
        await setModes(v);
      }}
    />
  );
}
