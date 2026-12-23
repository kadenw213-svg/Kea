// The gate's question as the chat shows it (electron/core/tools/gate.cjs asks; families.ts shows it with Allow /
// Don’t): "Kea wants to post to the class board (text: …). Allow it?"

/** The sentence for one question. `what`: the action (a tool's title, or the gate's own words); `where`: a site, a connection, or nothing. */
export function askSentence(q: { effect: string; what: string; where?: string }): string {
  let host = q.where || '';
  try {
    host = new URL(host).hostname;
  } catch {}
  // (A tool's title starts with a capital, "Post to the class board": mid-sentence it doesn't. A name, "Gmail: …", stays.)
  const what = /^[A-Z][a-z]+\s/.test(q.what) ? q.what[0].toLowerCase() + q.what.slice(1) : q.what;
  // (Where it happens is said once: not again when the action names it, "use Gmail: send message".)
  const on = host && !what.toLowerCase().includes(host.toLowerCase()) ? ` on ${host}` : '';
  return `Kea wants to ${what}${on}.${q.effect === 'spends-money' ? ' This costs money.' : ''} Allow it?`;
}
