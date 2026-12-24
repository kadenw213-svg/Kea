// window.api.goto: "take me to …" (electron/core/goto, docs/contracts/stage18.md). What the person said is matched
// against everything Kea can open, with no AI; only when more than one thing fits is the AI asked one small question.
// The window's side (opening what was found, the bar's rows, the chat's tool) is src/core/goto/go.ts.

/** What the window opens. */
export type GoTarget =
  | { go: 'place'; place: string; args?: any }
  | { go: 'settings'; section?: string }
  | { go: 'workspace'; name: string; pack?: string }
  | { go: 'file'; path: string }
  | { go: 'tab'; tab: string }
  | { go: 'chat'; chat: string }
  | { go: 'date'; pack: string; item: string; day: string; open?: { place?: string; args?: any } }
  | { go: 'note'; project: string; note?: string }
  | { go: 'url'; url: string };

export interface GoCandidate {
  id: string;
  type: 'place' | 'setting' | 'workspace' | 'file' | 'tab' | 'chat' | 'date' | 'note' | 'site' | 'link';
  title: string;
  hint?: string;
  /** Other words it answers to (sent with the window's own candidates; not sent back). */
  also?: string;
  /** What kind of thing it is, in words ("file", "chat", "website"). */
  label?: string;
  target: GoTarget;
}
export interface GoAnswer {
  /** 'local': found with no AI. 'ai': the AI picked among `list`. 'none': nothing fits. */
  how: 'local' | 'ai' | 'none';
  /** One thing fits and nothing else comes close (or the AI picked): go there. */
  sure: boolean;
  pick: GoCandidate | null;
  /** The few that could be meant, best first. */
  list: GoCandidate[];
  /** How long the answer took, and the AI's part of it. */
  ms: number;
  aiMs?: number;
  aiTimedOut?: boolean;
  /** It was said the way people ask to be taken somewhere ("take me to", "open", "bring up"…). */
  go: boolean;
  /** It also asks for something to be made or changed: the chat AI's work, not only a place to go. */
  work: boolean;
  /** A sentence, not a search word. */
  natural: boolean;
}
export interface GoAsk {
  text: string;
  /** Candidates only the window knows: its open tabs, the Settings pages. */
  extra?: GoCandidate[];
  /** false: never ask the AI. */
  ai?: boolean;
  /** One of the list's ids: the choice is made. */
  choose?: string;
}

/** This module’s part of window.api. */
export interface GotoPart {
  goto?(a: GoAsk): Promise<{ ok: true; value: GoAnswer } | { ok: false; error: string }>;
}
