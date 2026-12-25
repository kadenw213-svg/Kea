// Voice typing (docs/contracts/stage19.md): with voice set to type, what is said is typed where the cursor is:
// documents, slides, cells, text files, any box.
import { toast } from '../../store';
import { setting } from '../settings';
import { clean, typingParts } from './text';

let target: Element | null = null;

const isEditable = (el: Element | null): el is HTMLElement =>
  !!el && el instanceof HTMLElement && (el.isContentEditable || (el.tagName === 'TEXTAREA' && !(el as HTMLTextAreaElement).readOnly) || (el.tagName === 'INPUT' && /^(text|search|email|url|)$/i.test((el as HTMLInputElement).type)));

/** Keep typing wherever the person last put the cursor. */
function onFocusIn(e: FocusEvent) {
  const el = e.target as Element;
  if (isEditable(el)) target = el;
}
/** Typing starts: where the cursor is now, and wherever it goes next. */
export function watchCursor(on: boolean) {
  window.removeEventListener('focusin', onFocusIn);
  if (!on) return;
  const active = document.activeElement;
  if (isEditable(active)) target = active;
  window.addEventListener('focusin', onFocusIn);
}

function charBefore(el: HTMLElement): string {
  const ed = (el.closest('.ProseMirror') as any)?.editor;
  if (ed) {
    const { from } = ed.state.selection;
    return from > 1 ? ed.state.doc.textBetween(Math.max(0, from - 1), from, '\n', '\n') || '\n' : '\n';
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.slice(0, el.selectionStart ?? el.value.length).slice(-1) || '\n';
  const sel = window.getSelection();
  const n = sel?.anchorNode;
  if (n && n.nodeType === Node.TEXT_NODE && sel!.anchorOffset > 0) return (n.textContent || '').charAt(sel!.anchorOffset - 1);
  return '\n';
}

function typeInto(el: HTMLElement, text: string) {
  const ed = (el.closest('.ProseMirror') as any)?.editor;
  if (document.activeElement !== el && !el.contains(document.activeElement)) el.focus();
  if (ed) {
    ed.chain().focus().insertContent(text).run();
    return;
  }
  if (!document.execCommand('insertText', false, text) && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    const s = el.selectionStart ?? el.value.length;
    el.setRangeText(text, s, el.selectionEnd ?? s, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function newLine(el: HTMLElement, para: boolean) {
  const ed = (el.closest('.ProseMirror') as any)?.editor;
  if (ed) {
    ed.chain().focus()[para ? 'splitBlock' : 'setHardBreak']().run();
    return;
  }
  if (el instanceof HTMLInputElement) return; // single-line box
  typeInto(el, para ? '\n\n' : '\n');
}

/** Type what was heard where the cursor is. → 'stop' when the person said to stop listening. */
export function typeHeard(raw: string, seconds: number): 'stop' | void {
  const text = clean(raw, seconds, setting('voice.filterFillers') !== false);
  if (!text) return;
  const el = target && document.contains(target) ? (target as HTMLElement) : isEditable(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  if (!el) return void toast('Click where the text should go, then keep talking.');
  let stop = false;
  for (const p of typingParts(text, setting('voice.commands') !== false)) {
    if (typeof p !== 'string') {
      if (p.cmd === 'stop') stop = true;
      else newLine(el, p.cmd === 'para');
      continue;
    }
    const before = charBefore(el);
    let t = p;
    // Lower-case a phrase that continues a sentence ("…and" + "Then we left" → "then we left").
    if (before !== '\n' && !/[.!?:]\s*$/.test(before) && /^[A-Z][a-z]/.test(t) && !/^I\b/.test(t)) t = t[0].toLowerCase() + t.slice(1);
    const space = before === '\n' || /\s/.test(before) || /^[.,!?;:)]/.test(t) ? '' : ' ';
    typeInto(el, space + t);
  }
  if (stop) return 'stop';
}
