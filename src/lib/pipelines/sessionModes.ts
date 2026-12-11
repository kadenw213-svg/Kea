// Claude Code permission modes a pipeline's "Ask Claude Code" step may use (audit 2026-12-11 H4). A pipeline can start
// from an email, a class message or a web trigger, and its prompt takes {{ }} values from them, so a mode that skips
// or auto-approves permission checks (bypassPermissions, acceptEdits, auto) would let whoever wrote that text run
// commands or change files without the person. Only modes that ask the person, or refuse, are allowed; anything else,
// saved in an older pipeline or typed into the file, runs as "Ask me". Pure: format.ts uses it when a pipeline loads.
// (The main process refuses the others too: electron/sessions/live.cjs PIPELINE_MODES.)
export const PIPELINE_MODES = ['', 'plan', 'dontAsk'] as const;

/** The mode a pipeline step really runs with: one of PIPELINE_MODES, else '' (Ask me). */
export function pipelineMode(mode: unknown): string {
  const m = typeof mode === 'string' ? mode : '';
  return (PIPELINE_MODES as readonly string[]).includes(m) ? m : '';
}
