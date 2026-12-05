// The pipeline chat box (Kea 0.138, gap audit P2 "Chat trigger"): for a pipeline that starts with a "Chat message" step.
// Each message runs the pipeline from that step with the message (and the last few messages as "history"); when the run
// finishes, what its last steps gave is the reply. A run that stops for the person (a checkpoint) shows in the run log
// as usual, and the reply comes when it finishes.
import { useEffect, useRef, useState } from 'react';
import { Loader2, MessagesSquare, Send, X } from 'lucide-react';
import { runPipeline } from '../../lib/pipelines/runner';
import { lastOutputs } from '../../lib/pipelines/engine';
import { chatItem, chatReply } from '../../lib/pipelines/nodes/chat';
import type { Execution, Flow } from '../../lib/pipelines/types';
import './integ.css';

interface Msg {
  role: 'you' | 'pipeline';
  text: string;
  bad?: boolean;
}

export function ChatDrawer({ tabId, flow, onClose, onChange }: { tabId: string; flow: () => Flow; onClose: () => void; onChange?: (e: Execution) => void }) {
  const node = flow().nodes.find((n) => n.type === 'chat');
  const [msgs, setMsgs] = useState<Msg[]>(() => [{ role: 'pipeline', text: String(node?.config.welcome || 'Hi! What can I help with?') }]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [msgs.length]);
  const send = async () => {
    const t = text.trim();
    const f = flow();
    const start = f.nodes.find((n) => n.type === 'chat');
    if (!t || busy || !start) return;
    setText('');
    const history = msgs.slice(1).map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: 'you', text: t }]);
    setBusy(true);
    try {
      const exec = await runPipeline(tabId, f, { trigger: 'chat', start: { node: start.id, items: [chatItem(t, history, Number(start.config.history ?? 6))] }, onChange, quiet: true });
      if (exec.status === 'done') setMsgs((m) => [...m, { role: 'pipeline', text: chatReply(lastOutputs(f, exec.nodes).filter((i) => !(i.json && 'message' in i.json && i.text === t && Object.keys(i.json).length <= 2))) }]);
      else {
        const bad = Object.entries(exec.nodes).find(([, n]) => n.status === 'failed');
        setMsgs((m) => [...m, { role: 'pipeline', bad: true, text: exec.status === 'stopped' ? 'The run was stopped.' : `It didn’t finish${bad ? `: “${f.nodes.find((n) => n.id === bad[0])?.title}” failed (${bad[1].error})` : '.'}` }]);
      }
    } catch (e: any) {
      setMsgs((m) => [...m, { role: 'pipeline', bad: true, text: String(e?.message || e) }]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fl-chat" data-testid="flow-chat">
      <div className="fl-chat-head">
        <MessagesSquare size={16} />
        <span>Chat with this pipeline</span>
        <button className="icon-btn sm" title="Close" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="fl-chat-list" ref={list}>
        {msgs.map((m, i) => (
          <div key={i} className={`fl-chat-msg ${m.role} ${m.bad ? 'bad' : ''}`}>
            {m.text}
          </div>
        ))}
        {busy && (
          <div className="fl-chat-msg pipeline">
            <Loader2 size={14} className="spin" /> Running…
          </div>
        )}
      </div>
      <form
        className="fl-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input className="input" value={text} placeholder="Type a message" onChange={(e) => setText(e.target.value)} disabled={busy} autoFocus data-testid="flow-chat-input" />
        <button className="btn primary sm" disabled={busy || !text.trim()} title="Send">
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
