// Pipelines: "When this pipeline fails, tell me" (Kea 0.137). A per-pipeline setting (flow.settings.failAlert), on by
// default for runs a trigger starts (nobody is watching those), and optional for runs you start yourself. A failed run
// then shows a notification on this PC and an entry in Studio and Alerts with the step, the error and "Fix it" (which
// opens the pipeline with the AI asked to fix that step), and can also send an email or a chat post. Pure: the app's
// side is nodes/bizApp.ts.
import type { Execution, Flow } from './types';

export interface FailAlertSettings {
  /** Off: no alert at all. (On unless turned off.) */
  off?: boolean;
  /** Also for runs you start yourself (Run button, the AI). Off by default: you're watching those. */
  manual?: boolean;
  /** Also email this address (through your Gmail). */
  email?: string;
  /** Also post to a chat: which kind of step and the secret web address connection. */
  chat?: { type: 'slack' | 'discord' | 'teams' | 'hookout'; connection: string };
}

export interface FailureNotice {
  title: string;
  message: string;
  stepId: string;
  step: string;
  error: string;
}

export const failSettingsOf = (flow: Flow): FailAlertSettings => (flow.settings as any)?.failAlert || {};

/** Should this ended run tell the person, and what? null: no. `triggered`: a trigger started it. */
export function failureNotice(flow: Flow, exec: Pick<Execution, 'status' | 'nodes' | 'dry' | 'trigger'>, triggered: boolean, name = flow.name): FailureNotice | null {
  if (exec.status !== 'failed' || exec.dry) return null;
  const s = failSettingsOf(flow);
  if (s.off) return null;
  if (!triggered && !s.manual) return null;
  const bad = flow.nodes.map((n) => [n, exec.nodes[n.id]] as const).find(([, r]) => r?.status === 'failed' && r.error && r.error !== 'Stopped.');
  const step = bad?.[0].title || 'A step';
  const error = bad?.[1]?.error || 'It stopped with an error.';
  return {
    title: `${name || 'A pipeline'} failed`,
    message: `“${step}” failed: ${error}`,
    stepId: bad?.[0].id || '',
    step,
    error
  };
}

/** What the person tells the AI when they press "Fix it". */
export const fixPrompt = (n: Pick<FailureNotice, 'step' | 'stepId' | 'error'>) =>
  `The step “${n.step}”${n.stepId ? ` (${n.stepId})` : ''} failed with: ${n.error}\nFind out why (pipeline_run_data on it and on the step before it), fix it with pipeline_apply_changes, then check with pipeline_dry_run. Tell me what was wrong in one or two sentences.`;

/** The email or chat text of a failure notice. */
export const noticeText = (n: FailureNotice, when = new Date()) => `${n.title} (${when.toLocaleString()}).\n\n${n.message}\n\nOpen the pipeline in Kea and press “Fix it” to have it fixed.`;
