// "From your guidelines or a skill" (Kea 0.143): paste your own AI guidelines or a Claude skill (SKILL.md), or open the
// file, and see the steps Kea reads in it, in plain words, before making the pipeline. "Make the pipeline" builds it
// straight away from the text's own steps (no AI: packs/pipelines/lib/skillImport.ts); "Let the AI build it" hands the text
// to the pipeline AI in the side panel for a fuller build.
import { useEffect, useMemo, useState } from 'react';
import { FileUp, Sparkles, X } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import { parseSkill, skillToFlow } from '../../lib/skillImport';
import { specOf } from '../../lib/specs';
import type { Flow } from '../../lib/types';
import { NodeIcon, colorOf } from './icons';
import { toast } from '../../../../src/core/packs/api/store';
import './skill.css';

const EXAMPLE = `---
name: product-launch-post
description: Write launch posts for a new product in our brand voice
---
# Product launch posts

## Steps
1. Research the product's market: who buys it and what they say about it.
2. Write three short posts from the research, one per angle.
3. Ask me to pick the post I like.
4. Make a picture for the post.

## Voice
- Warm, plain words, no hype. Never use "game-changer".
- Always end with a question.`;

export function SkillImport({ onMake, onAi, onClose }: { onMake: (f: Flow) => void; onAi: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const parsed = useMemo(() => (text.trim() ? parseSkill(text) : null), [text]);
  // (Escape closes it, like Kea's other dialogs. UI audit 2026-12-11.)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const openFile = async () => {
    const picked = await api.context.pickFiles({ title: 'Choose your guidelines or skill (.md or .txt)' }).catch(() => []);
    const p = picked?.[0];
    if (!p) return;
    if (!/\.(md|markdown|txt)$/i.test(p)) return toast('Choose a .md or .txt file (a SKILL.md works).', 'error');
    try {
      setText(new TextDecoder().decode((await api.readFile(p)).data));
    } catch {
      toast('Kea couldn’t read that file.', 'error');
    }
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog fl-skill" data-testid="flow-skill-import" role="dialog" aria-label="Make a pipeline from your guidelines">
        <div className="ai-settings-head">
          <h2>Make a pipeline from your guidelines</h2>
          <button className="icon-btn sm" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>
        <p className="fl-help">Paste your own AI guidelines or a Claude skill (SKILL.md). Kea turns its steps into pipeline steps you can read and change; your rules and tone go into every AI step.</p>
        <div className="fl-skill-body">
          <div className="fl-skill-in">
            <textarea className="input fl-skill-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={'Paste here, for example:\n\n' + EXAMPLE} spellCheck={false} aria-label="Your guidelines or skill" autoFocus />
            <div className="fl-row">
              <button className="btn sm" onClick={openFile}>
                <FileUp size={14} /> Open a file
              </button>
              {!text && (
                <button className="btn sm ghost" onClick={() => setText(EXAMPLE)}>
                  Try an example
                </button>
              )}
            </div>
          </div>
          <div className="fl-skill-preview" data-testid="flow-skill-preview">
            {!parsed ? (
              <p className="fl-help">The steps Kea finds show here.</p>
            ) : (
              <>
                <b className="fl-skill-name">{parsed.name}</b>
                {parsed.description && <span className="fl-help">{parsed.description}</span>}
                <ol className="fl-skill-steps">
                  <li>
                    <span className="fl-badge" style={{ background: colorOf('input') }}>
                      <NodeIcon type="input" size={13} />
                    </span>
                    <span>
                      What to start from <em>you type it when it runs</em>
                    </span>
                  </li>
                  {parsed.steps.map((s, i) => (
                    <li key={i}>
                      <span className="fl-badge" style={{ background: colorOf(s.type) }}>
                        <NodeIcon type={s.type} size={13} />
                      </span>
                      <span title={s.title}>
                        {s.title} <em>{s.type === 'ai' ? 'AI with web research' : specOf(s.type)?.title || s.type}</em>
                      </span>
                    </li>
                  ))}
                  <li>
                    <span className="fl-badge" style={{ background: colorOf('save') }}>
                      <NodeIcon type="save" size={13} />
                    </span>
                    <span>
                      Save the result <em>Save</em>
                    </span>
                  </li>
                </ol>
                {parsed.guidelines && <span className="fl-help">Your rules and tone ({parsed.guidelines.length.toLocaleString()} characters) go into each AI step.</span>}
              </>
            )}
          </div>
        </div>
        <div className="fl-ask-actions">
          <button className="btn sm ghost" disabled={!text.trim()} onClick={() => onAi(text)} title="The pipeline AI reads it and builds a fuller pipeline (uses your AI)">
            <Sparkles size={14} /> Let the AI build it
          </button>
          <button className="btn primary sm" disabled={!parsed} onClick={() => onMake(skillToFlow(text))} data-testid="flow-skill-make">
            Make the pipeline
          </button>
        </div>
      </div>
    </div>
  );
}
