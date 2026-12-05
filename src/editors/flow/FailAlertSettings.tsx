// "When this pipeline fails, tell me" (Kea 0.137, failAlert.ts): the pipeline's own setting, in its side panel. On by
// default for runs a trigger starts; the email and chat post are under Advanced.
import { useState } from 'react';
import type { Flow, FlowSettings } from '../../lib/pipelines/types';

type Fail = NonNullable<FlowSettings['failAlert']>;
const CHATS: { value: NonNullable<Fail['chat']>['type']; label: string }[] = [
  { value: 'slack', label: 'Slack' },
  { value: 'discord', label: 'Discord' },
  { value: 'teams', label: 'Teams' },
  { value: 'hookout', label: 'A Zapier or Make webhook' }
];

export function FailAlertSettings({ flow, onFlow }: { flow: Flow; onFlow: (patch: Partial<Flow>, label: string, coalesce?: string) => void }) {
  const s: Fail = flow.settings?.failAlert || {};
  const [more, setMore] = useState(!!(s.email || s.chat || s.manual));
  const set = (patch: Partial<Fail>, label: string, coalesce?: string) => {
    const next: Fail = { ...s, ...patch };
    for (const k of Object.keys(next) as (keyof Fail)[]) if (next[k] === undefined || next[k] === false || next[k] === '') delete next[k];
    const settings = { ...flow.settings };
    if (Object.keys(next).length) settings.failAlert = next;
    else delete settings.failAlert;
    onFlow({ settings }, label, coalesce);
  };
  return (
    <div className="fl-field" data-testid="fail-alert">
      <label className="fl-toggle">
        <input type="checkbox" checked={!s.off} onChange={(e) => set({ off: e.target.checked ? undefined : true }, 'Failure notices')} />
        <span className="fl-label">When this pipeline fails, tell me</span>
      </label>
      <span className="fl-help">For runs a trigger starts (a schedule, a form, a webhook…): a notification on this PC, and an entry in Pipelines and Alerts with the error and “Fix it”.</span>
      {!s.off && (
        <button className="btn sm ghost fl-more" onClick={() => setMore(!more)}>
          {more ? 'Fewer options' : 'Also email or message me…'}
        </button>
      )}
      {!s.off && more && (
        <div className="fl-fail-more">
          <label className="fl-toggle">
            <input type="checkbox" checked={!!s.manual} onChange={(e) => set({ manual: e.target.checked || undefined }, 'Failure notices')} />
            <span>Also for runs I start myself</span>
          </label>
          <label className="fl-field">
            <span className="fl-label">Also email</span>
            <input className="input" placeholder="e.g. you@example.com (through your Gmail)" value={s.email || ''} onChange={(e) => set({ email: e.target.value || undefined }, 'Failure email', 'failEmail')} />
          </label>
          <div className="fl-field">
            <span className="fl-label">Also post to</span>
            <div className="fl-row">
              <select className="select" value={s.chat?.type || ''} onChange={(e) => set({ chat: e.target.value ? { type: e.target.value as any, connection: s.chat?.connection || '' } : undefined }, 'Failure post')}>
                <option value="">Nowhere</option>
                {CHATS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              {s.chat && <input className="input" placeholder="Secret web address (connection name)" value={s.chat.connection} onChange={(e) => set({ chat: { type: s.chat!.type, connection: e.target.value } }, 'Failure post', 'failChat')} />}
            </div>
          </div>
          <span className="fl-help">These go out without asking: they only say which step failed and why.</span>
        </div>
      )}
    </div>
  );
}
