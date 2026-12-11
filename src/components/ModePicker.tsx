import { Briefcase, Check, GraduationCap } from 'lucide-react';
import { KeaMode, setModes, useKeaModes, workAvailable } from '../lib/modes';

const CHOICES: { id: KeaMode; label: string; blurb: string; icon: JSX.Element }[] = [
  { id: 'school', label: 'School and study', blurb: 'Your school’s class site, classes you join with a code, and classes you make yourself to learn anything.', icon: <GraduationCap size={22} /> },
  { id: 'work', label: 'Work', blurb: 'Join your organization with its join link or code. Your shifts, time clock and pay show up in Kea.', icon: <Briefcase size={22} /> },
];
// (Work only where this copy of Kea has the Work area.)
const shown = () => CHOICES.filter((c) => c.id !== 'work' || workAvailable);

/** The choices as cards, any mix. `onChange` gets the new picks. */
export function ModeChoices({ value, onChange }: { value: Record<KeaMode, boolean>; onChange(v: Record<KeaMode, boolean>): void }) {
  return (
    <div className="welcome-grid modes-grid" role="group" aria-label="How you use Kea">
      {shown().map((c) => {
        const on = value[c.id];
        return (
          <button key={c.id} className={`welcome-card ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange({ ...value, [c.id]: !on })}>
            <span className="welcome-icon">{c.icon}</span>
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
  const m = useKeaModes();
  const value = { school: m.school, work: m.work };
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
