// Connect, the window's side (electron/core/connect/connectFlow.cjs): every Connect button and the AI's
// connect_service start a run here. Kea does the setup itself in a Kea browser window; this side only shows its short
// lines and the result, and passes on the one question it may ask (which email to open an account with).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { uid } from '../../lib/util';
import { useMcpServers } from './mcpServers';

/**
 * What to connect: a service Kea knows (its id or name), an MCP server, a built-in sign-in, any site's API, or an AI
 * program Kea runs on (`engine`: Kea installs it and signs it in).
 */
export interface ConnectInput {
  engine?: string;
  service?: string;
  mcpUrl?: string;
  oauth?: string;
  /** A sign-in connection to sign in to again (its id). */
  id?: string;
  site?: { host: string; keyPage?: string; docs?: string; kind?: string; headerName?: string; paramName?: string };
  label?: string;
  /** The connection name a step looks for. */
  name?: string;
  why?: string;
  /** Connect again though it is connected (a new key). */
  again?: boolean;
  /** An MCP step's own sign-in, used as it is. */
  connection?: string;
}
/** `purchase`: what is being connected needs a paid plan; `id` is the purchase whose approval card to draw. */
export type ConnectEvent = { type: 'line' | 'waiting'; text: string } | { type: 'ask'; ask: string; question: string } | { type: 'purchase'; id: string };
export type ConnectResult =
  | { ok: true; route: 'already' | 'oauth' | 'mcp' | 'agent' | 'pack' | 'engine'; connection: string; words: string; engine?: string; mcp?: { url: string; name: string; tools: any[]; connection: string } }
  | { ok: false; error: string; stopped?: boolean; needsKey?: boolean; needsPurchase?: NeedsPurchase; link?: string; switchTo?: string };
/**
 * A paid plan the person needs before what they connected can be used (an AI program's plan). Kea never pays: the
 * card says so and opens the maker's plan page. (Kea's payment approval, when it is built, takes this same value.)
 */
export interface NeedsPurchase {
  vendor: string;
  plan: string;
  price?: string;
  url?: string;
}

interface Bridge {
  run(id: string, input: ConnectInput): Promise<ConnectResult>;
  stop(id: string): Promise<boolean>;
  answer(id: string, askId: string, value: string | null): Promise<boolean>;
  onEvent(cb: (m: { id: string; ev: ConnectEvent }) => void): () => void;
}
const bridge = (): Bridge | null => ((api as any).connect as Bridge) || null;

const listeners = new Map<string, (ev: ConnectEvent) => void>();
let hooked = false;
function hook() {
  if (hooked || !bridge()) return;
  hooked = true;
  bridge()!.onEvent((m) => listeners.get(m.id)?.(m.ev));
}

/** Start connecting. → { id, done, stop, answer }. An MCP server that connected is kept in the window's list too. */
export function startConnect(input: ConnectInput, onEvent: (ev: ConnectEvent) => void = () => {}) {
  const id = uid();
  const b = bridge();
  if (!b) return { id, done: Promise.resolve<ConnectResult>({ ok: false, error: 'This Kea can’t connect services by itself yet. Update Kea.' }), stop: () => {}, answer: () => {} };
  hook();
  listeners.set(id, onEvent);
  const done = b
    .run(id, input)
    .then((r) => {
      if (r?.ok && r.mcp && r.route === 'mcp') useMcpServers.getState().save({ url: r.mcp.url, name: r.mcp.name, connection: r.mcp.connection, tools: r.mcp.tools });
      return r || ({ ok: false, error: 'Kea couldn’t connect it.' } as ConnectResult);
    })
    .catch((e) => ({ ok: false, error: String(e?.message || e) }) as ConnectResult)
    .finally(() => listeners.delete(id));
  return { id, done, stop: () => void b.stop(id), answer: (askId: string, value: string | null) => void b.answer(id, askId, value) };
}

export interface ConnectState {
  state: 'idle' | 'working' | 'waiting' | 'done' | 'failed';
  /** The line to show now: what Kea is doing, or what it is waiting on the person for. */
  line: string;
  ask: { id: string; question: string } | null;
  /** A purchase waiting for the person's approval (core/pay/PurchaseCard.tsx draws its card). */
  purchase: string;
  result: ConnectResult | null;
}
/** One Connect in a component: start(), stop(), answer(), and what to show. */
export function useConnect(input: ConnectInput, onDone?: (r: ConnectResult & { ok: true }) => void) {
  const [st, setSt] = useState<ConnectState>({ state: 'idle', line: '', ask: null, purchase: '', result: null });
  const run = useRef<ReturnType<typeof startConnect> | null>(null);
  const live = useRef(true);
  const done = useRef(onDone);
  done.current = onDone;
  const inputRef = useRef(input);
  inputRef.current = input;
  useEffect(
    () => () => {
      live.current = false;
    },
    []
  );
  const start = useCallback((more: Partial<ConnectInput> = {}) => {
    if (run.current) return;
    setSt({ state: 'working', line: 'Starting', ask: null, purchase: '', result: null });
    const r = startConnect({ ...inputRef.current, ...more }, (ev) => {
      if (!live.current) return;
      if (ev.type === 'purchase') setSt((s) => ({ ...s, purchase: ev.id }));
      else if (ev.type === 'ask') setSt((s) => ({ ...s, state: 'waiting', ask: { id: ev.ask, question: ev.question }, line: ev.question }));
      else setSt((s) => ({ ...s, state: ev.type === 'waiting' ? 'waiting' : 'working', line: ev.text, ask: ev.type === 'waiting' ? s.ask : null }));
    });
    run.current = r;
    void r.done.then((result) => {
      run.current = null;
      if (live.current) setSt((s) => ({ state: result.ok ? 'done' : 'failed', line: result.ok ? result.words : result.error, ask: null, purchase: s.purchase, result }));
      if (result.ok) done.current?.(result);
    });
  }, []);
  const stop = useCallback(() => run.current?.stop(), []);
  const answer = useCallback((value: string | null) => {
    setSt((s) => {
      if (s.ask) run.current?.answer(s.ask.id, value);
      return { ...s, ask: null, state: 'working', line: 'Carrying on' };
    });
  }, []);
  return { ...st, start, stop, answer };
}
