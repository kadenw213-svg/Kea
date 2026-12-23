// Pipelines: the builder's own checks (Kea 0.146, the pipeline builder audit), on top of graph.ts's validate(). They
// catch what a test run can't: in a test run AI steps and steps that reach outside Kea are stubbed, so their {{ }}
// references are never filled in, and a reference to a step that doesn't exist, isn't linked in before it, or a form
// Kea doesn't understand only shows on the first real run. Also steps that aren't linked to anything, and steps no start
// step reaches. Each problem says how to fix it, for the AI's validate → repair loop (aiTools.ts) and the builder check.
// Pure, so it's tested directly.
import type { Flow, FlowNode } from './types';
import { fieldsOf, isTrigger, portsOf, specOf } from './specs';
import { upstreamOf, type Problem } from './graph';
import { JSON_REF } from './expr';

const named = (n: FlowNode) => `“${n.title || specOf(n.type)?.title || n.type}”`;

/** Every {{ }} in a value (a string, or strings inside lists and objects), with the setting key it's under. */
function refsIn(v: any, key: string, out: { key: string; inner: string }[] = []) {
  if (typeof v === 'string') {
    for (const m of v.matchAll(/\{\{([\s\S]*?)\}\}/g)) out.push({ key, inner: m[1].trim() });
  } else if (Array.isArray(v)) v.forEach((x) => refsIn(x, key, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => refsIn(x, key, out));
  return out;
}

/**
 * A test-run stop that isn't the pipeline's fault: a file, email or form trigger's sample item has no real file, so the
 * first step that reads one stops; a test run doesn't wait for the person.
 */
export const TEST_LIMIT = /^(No (PDF|files?|pictures?|images?|audio|sound|video|recordings?)\b[^.]* came in|Nothing came in|A test run doesn’t stop)/i;

const SIMPLE = /^\$(text|files|count|now|today|index)$/;
const NODE_REF = /^\$node\[\s*(["'])(.*?)\1\s*\](.*)$/;

/** What's wrong with one reference's form, or ''. (The forms expr.ts understands.) */
export function refFormProblem(inner: string): string {
  const e = inner.trim();
  if (SIMPLE.test(e) || JSON_REF.test(e)) return '';
  const n = NODE_REF.exec(e);
  if (n) {
    const rest = `$${n[3].trim().replace(/^\./, '')}`;
    return rest === '$' || /^\$(text|files|count)$/.test(rest) || JSON_REF.test(rest) ? '' : `{{ ${e} }}: after $node["…"] use .text, .files, .count, .json.<field> or .json["Field name"].`;
  }
  if (/^\$json\[/.test(e)) return `{{ ${e} }}: a field name in brackets needs quotes: $json["Field name"].`;
  if (/^\$json\.[\w$-]+\s+\w/.test(e)) return `{{ ${e} }}: a field name with spaces goes in quotes: $json["${e.slice(6)}"].`;
  if (/^\$(input|item|items|vars|env|workflow|execution|prevNode)\b/.test(e)) return `{{ ${e} }}: Kea has no ${e.split(/[.\[(]/)[0]}. Use $json.<field> (the item coming in), $text, $files or $node["step_id"].text.`;
  if (/[()+*/?:|&<>=]/.test(e)) return `{{ ${e} }}: references can’t hold code or maths. Work it out first in a Code step (a Date & time step for dates), then refer to its result.`;
  return `{{ ${e} }}: Kea doesn’t understand it. Use $text, $files, $json.<field>, $node["step_id"].text / .json.<field>, $now, $today or $index.`;
}

/** Problems with the {{ }} references in each step's settings. */
export function referenceProblems(flow: Flow): Problem[] {
  const out: Problem[] = [];
  for (const n of flow.nodes) {
    const spec = specOf(n.type);
    if (!spec) continue;
    const fields = fieldsOf(spec);
    const before = upstreamOf(flow, n.id);
    for (const [key, v] of Object.entries(n.config || {})) {
      if (key === 'notes') continue;
      const refs = refsIn(key === 'variants' ? (v as any)?.rows?.map((r: any) => r?.set) : v, key);
      if (!refs.length) continue;
      const f = fields.find((x) => x.key === key);
      // (A version's settings are filled in like the setting they replace.)
      // (A list's columns can take references on their own: a spreadsheet step's Value column.)
      // (Some steps fill a setting in themselves, and say so in its help: Run a pipeline's "Values to send".)
      if (f && !f.expressions && !f.columns?.some((c) => c.expressions) && !/\{\{ ?\}\}/.test(f.help || '') && key !== 'variants') {
        out.push({ node: n.id, level: 'warning', text: `${named(n)}: “${f.label}” (${key}) doesn’t fill in {{ }} references, so ${refs.map((r) => `{{ ${r.inner} }}`).slice(0, 2).join(', ')} stays as typed. Put the value in a setting that takes references, or use a fixed value.` });
        continue;
      }
      for (const r of refs) {
        const form = refFormProblem(r.inner);
        if (form) {
          out.push({ node: n.id, level: 'error', text: `${named(n)} (${key}): ${form}` });
          continue;
        }
        const m = NODE_REF.exec(r.inner);
        if (!m) {
          if (/^\$(json|text|files|count)/.test(r.inner) && !portsOf(n.type, n.config).inputs.length) out.push({ node: n.id, level: 'warning', text: `${named(n)} (${key}) uses {{ ${r.inner} }}, but nothing comes into a start step.` });
          continue;
        }
        const ref = m[2];
        const target = flow.nodes.find((x) => x.id === ref) || flow.nodes.find((x) => x.title.toLowerCase() === ref.toLowerCase());
        if (!target) out.push({ node: n.id, level: 'error', text: `${named(n)} (${key}) refers to a step “${ref}” that isn’t in the pipeline. Steps: ${flow.nodes.map((x) => x.id).join(', ')}.` });
        else if (target.id === n.id) out.push({ node: n.id, level: 'error', text: `${named(n)} (${key}) refers to its own output, which doesn’t exist yet when it runs.` });
        else if (!before.has(target.id)) out.push({ node: n.id, level: 'error', text: `${named(n)} (${key}) uses {{ $node["${ref}"]… }}, but ${named(target)} isn’t linked in before it, so it may not have run. Link ${target.id} into the steps before ${n.id}, or use what comes in ($json / $text).` });
      }
    }
  }
  return out;
}

/** Steps linked to nothing, and steps no start step leads to. */
export function structureProblems(flow: Flow): Problem[] {
  const out: Problem[] = [];
  if (flow.nodes.length < 2) return out;
  const linked = new Set(flow.edges.flatMap((e) => [e.from, e.to]));
  const triggers = flow.nodes.filter((n) => isTrigger(n.type));
  for (const n of flow.nodes) {
    if (!specOf(n.type)) continue;
    if (!linked.has(n.id)) {
      out.push({ node: n.id, level: 'warning', text: `${named(n)} isn’t linked to any other step, so it runs on its own. Link it in ({ "op": "connect", "from": "…", "to": "${n.id}" }) or remove it.` });
      continue;
    }
    // (With a start step, a step with nothing coming in that isn't a start step itself is a loose end.)
    if (triggers.length && !isTrigger(n.type) && portsOf(n.type, n.config).inputs.length && !flow.edges.some((e) => e.to === n.id))
      out.push({ node: n.id, level: 'warning', text: `${named(n)} has nothing coming into it, so it runs on its own when the pipeline starts instead of after the start step. Link a step into it.` });
  }
  return out;
}

/**
 * [[research:<slug>]] in a step's settings that names a report this pipeline doesn't have (prompt audit 2026-12-14 M3):
 * at run time the step would get "(report isn't available)" in place of the findings it was built on. `known`: the
 * slugs of the pipeline's reports, running ones too.
 */
export function researchProblems(flow: Flow, known: string[]): Problem[] {
  const out: Problem[] = [];
  const have = new Set(known.map((s) => s.toLowerCase()));
  for (const n of flow.nodes) {
    const seen = new Set<string>();
    const walk = (v: any) => {
      if (typeof v === 'string') for (const m of v.matchAll(/\[\[research:([^\]#]*)(?:#[^\]]*)?\]\]/gi)) seen.add(m[1].trim());
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(n.config);
    for (const slug of seen) if (!have.has(slug.toLowerCase())) out.push({ node: n.id, level: 'error', text: `${named(n)} uses [[research:${slug}]], but this pipeline has no research report “${slug}”.${known.length ? ` Its reports: ${known.join(', ')}.` : ' It has no reports yet.'} Use a report’s slug (research_status lists them), or take the reference out.` });
  }
  return out;
}

/** Everything the builder checks beyond validate(): references, loose steps and (when the reports are known) research references. */
export function builderProblems(flow: Flow, known?: { research?: string[] | null }): Problem[] {
  return [...referenceProblems(flow), ...structureProblems(flow), ...(known?.research ? researchProblems(flow, known.research) : [])];
}
