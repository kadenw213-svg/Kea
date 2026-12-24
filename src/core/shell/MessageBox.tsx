// The message box under a place or a pack's screen: the same box as a chat's, without a conversation above it.
// Sending starts a new chat in the picked workspace with what was typed.
import { useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import '../chat/chat.css';

export function MessageBox({ onSend, placeholder = 'Ask anything, or say what to make…' }: { onSend: (text: string) => void; placeholder?: string }) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const send = () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    if (ref.current) ref.current.style.height = 'auto';
    onSend(t);
  };
  return (
    <div className="chat-composer page-ask" data-testid="page-ask">
      <div className="chat-box one-line" onClick={(e) => e.target === e.currentTarget && ref.current?.focus()}>
        <textarea
          ref={ref}
          rows={1}
          value={text}
          aria-label="Message"
          placeholder={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button className="chat-btn send" title="Send (Enter)" aria-label="Send" disabled={!text.trim()} onClick={send}>
          <ArrowUp size={17} />
        </button>
      </div>
    </div>
  );
}
