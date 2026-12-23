// The activity log (Kea 0.137, activity.ts): everything this pipeline did outside Kea (emails sent and to whom, posts,
// webhook calls, web requests that write), newest first, with a CSV export. Opened from the Runs panel.
import { useEffect, useState } from 'react';
import { Download, ScrollText, X } from 'lucide-react';
import { exportFile } from '../../../../src/core/packs/api/save';
import { activityCsv, activityWords, type ActivityEntry } from '../../lib/activity';
import { readActivity } from '../../lib/nodes/bizApp';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function ActivityButton({ path, name }: { path?: string | null; name: string }) {
  const [open, setOpen] = useState(false);
  if (!path) return null;
  return (
    <>
      <button className="btn sm ghost" onClick={() => setOpen(true)} title="Everything this pipeline sent or changed outside Kea" data-testid="flow-activity">
        <ScrollText size={13} /> Activity
      </button>
      {open && <ActivityDialog path={path} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

function ActivityDialog({ path, name, onClose }: { path: string; name: string; onClose: () => void }) {
  const [list, setList] = useState<ActivityEntry[] | null>(null);
  useEffect(() => {
    readActivity(path)
      .then(setList)
      .catch(() => setList([]));
  }, [path]);
  const rows = (list || []).slice().reverse();
  return (
    <div className="fl-activity-back" onClick={onClose}>
      <div className="fl-activity" role="dialog" aria-label="Activity" onClick={(e) => e.stopPropagation()} data-testid="flow-activity-dialog">
        <div className="fl-activity-head">
          <ScrollText size={16} />
          <b>Activity</b>
          <span className="fl-help">What {name} sent or changed outside Kea. Test runs send nothing, so they aren’t here.</span>
          <span className="tb-spacer" />
          <button className="btn sm" disabled={!rows.length} onClick={() => exportFile(`${name} activity.csv`, { name: 'CSV', ext: 'csv', build: async () => new TextEncoder().encode(activityCsv(list || [])) })}>
            <Download size={13} /> Export CSV
          </button>
          <button className="icon-btn sm" title="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        {list === null ? (
          <div className="fl-help">Loading…</div>
        ) : !rows.length ? (
          <div className="fl-help">Nothing yet. Emails, posts and web requests that send something are listed here after a real run.</div>
        ) : (
          <div className="fl-activity-list">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Step</th>
                  <th>What</th>
                  <th>To</th>
                  <th>Details</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 500).map((e, i) => {
                  const w = activityWords(e);
                  return (
                    <tr key={i} className={`res-${e.result}`}>
                      <td>{when(e.at)}</td>
                      <td>{e.step}</td>
                      <td>{w.kind}</td>
                      <td>{e.to}</td>
                      <td>{e.what}</td>
                      <td title={e.detail || ''}>
                        {w.result}
                        {e.approved === 'not asked' ? ' (not asked)' : ''}
                        {e.result === 'failed' && e.detail ? `: ${e.detail}` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
