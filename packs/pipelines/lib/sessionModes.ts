// What a pipeline's "Ask Claude Code" step may let Claude Code do without asking (audit 2026-12-11 H4). A pipeline can
// start from an email, a class message or a web trigger, and its prompt takes {{ }} values from them, so:
//   - permission modes: only ones that ask the person, plan only, or refuse. A mode that skips or auto-approves
//     permission checks (bypassPermissions, acceptEdits, auto) would let whoever wrote that text run commands or change
//     files without the person; anything else, saved in an older pipeline or typed into the file, runs as "Ask me";
//   - "Allowed without asking" (Claude Code permission rules): when the prompt carries outside text ({{ }} values),
//     only narrow rules stay: Read, Grep and Glob; a Bash rule for one specific command the person typed
//     (Bash(npm test:*)); Edit, Write, MultiEdit or NotebookEdit scoped to a path (Edit(src/**)). Broad ones (Bash,
//     Bash(*), a shell or interpreter such as Bash(sh:*), Write or Edit with no path, WebFetch, WebSearch, any mcp__
//     rule) are dropped. Without outside text, the person's own prompt, their rules are left as they are.
// Pure: format.ts uses it when a pipeline loads. The main process enforces the same lists (electron/sessions/live.cjs
// PIPELINE_MODES, narrowRule); test/security/audit-2026-12-11.test.mjs checks they agree.
export const PIPELINE_MODES = ['', 'plan', 'dontAsk'] as const;

/** The mode a pipeline step really runs with: one of PIPELINE_MODES, else '' (Ask me). */
export function pipelineMode(mode: unknown): string {
  const m = typeof mode === 'string' ? mode : '';
  return (PIPELINE_MODES as readonly string[]).includes(m) ? m : '';
}

/** Whether a prompt template takes values from earlier steps (outside text). */
export const hasOutsideText = (template: unknown) => typeof template === 'string' && /\{\{[\s\S]*?\}\}/.test(template);

// (A command that runs whatever comes after it: a shell, an interpreter, or a downloader. Pre-approving one is Bash(*).)
const RUNS_ANYTHING = /^(sh|bash|zsh|fish|dash|ksh|cmd|cmd\.exe|command|powershell|powershell\.exe|pwsh|node|nodejs|python|python3|py|perl|ruby|php|deno|bun|bunx|npx|pnpx|env|xargs|eval|exec|source|sudo|runas|start|iex|invoke-expression|curl|wget|ssh|scp|nc|ncat|wsl)$/i;

/** Whether one Claude Code permission rule is narrow enough to pre-approve in a prompt that carries outside text. */
export function narrowRule(rule: string): boolean {
  const r = String(rule || '').trim();
  if (/^(Read|Grep|Glob)(\([^()]*\))?$/.test(r)) return true;
  const bash = /^Bash\(([^()]*)\)$/.exec(r);
  if (bash) {
    const cmd = bash[1].trim().replace(/:\*$/, '').trim();
    if (!cmd || /[*?;|&`$<>\n]/.test(cmd)) return false;
    return !RUNS_ANYTHING.test(cmd.split(/\s+/)[0]);
  }
  const edit = /^(Edit|Write|MultiEdit|NotebookEdit)\(([^()]*)\)$/.exec(r);
  if (edit) {
    const scope = edit[2].trim();
    if (/^[\s/\\*.~]*$/.test(scope)) return false;
    return !/(^|[\\/])\.\.([\\/]|$)/.test(scope);
  }
  return false;
}

/** "Allowed without asking" split into the rules that stay and the ones dropped (outside text in the prompt). */
export function narrowRules(list: unknown): { kept: string; dropped: string[] } {
  const rules = String(list || '')
    .split(/,(?![^()]*\))/)
    .map((x) => x.trim())
    .filter(Boolean);
  return { kept: rules.filter(narrowRule).join(', '), dropped: rules.filter((x) => !narrowRule(x)) };
}
