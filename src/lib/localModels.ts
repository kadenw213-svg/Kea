// Pipelines, "On this PC (free)" (Kea 0.137): the local models a step can choose, as plain data the step settings, the
// node picker and the sidebar AI's tools read. The files, checksums and downloads live in the main process
// (electron/core/engine/local.cjs, over the speech, models and ai managers); the tests check this list matches it.
// Local models are an option the person picks, never a default: Kea's AI (or the person's own provider) stays the
// default wherever quality matters, because a weaker model doesn't replace a stronger one without a blind test.

export type LocalTask = 'text-to-speech' | 'speech-to-text' | 'text';
export interface LocalModel {
  /** "<store or type>/<id>", as electron/core/engine/local.cjs names it. */
  key: string;
  task: LocalTask;
  label: string;
  /** Bytes to download. */
  size: number;
  license: string;
  /** What it's good for, in a few words. */
  note: string;
}

export const LOCAL_MODELS: LocalModel[] = [
  { key: 'tts/kokoro', task: 'text-to-speech', label: 'Kokoro (English, 8 voices)', size: 173516187, license: 'Apache-2.0', note: 'natural English voices, about 3× faster than real time on a laptop' },
  { key: 'speech/base-words', task: 'speech-to-text', label: 'Whisper base, English, times every word', size: 79563802, license: 'MIT', note: 'accurate, with word timing for captions' },
  { key: 'speech/tiny-words', task: 'speech-to-text', label: 'Whisper tiny, English, times every word', size: 43519516, license: 'MIT', note: 'fastest, with word timing' },
  { key: 'speech/small', task: 'speech-to-text', label: 'Whisper small, English', size: 251769085, license: 'MIT', note: 'most accurate English, slower' },
  { key: 'speech/base-multi', task: 'speech-to-text', label: 'Whisper base, about 100 languages', size: 79664191, license: 'MIT', note: 'many languages' },
  { key: 'speech/small-multi', task: 'speech-to-text', label: 'Whisper small, about 100 languages', size: 251846613, license: 'MIT', note: 'many languages, most accurate, slower' },
  { key: 'llm/light', task: 'text', label: 'Qwen 2.5 1.5B (light)', size: 986048768, license: 'Apache-2.0', note: 'quick; fine for sorting, pulling out fields and short summaries' },
  { key: 'llm/balanced', task: 'text', label: 'Llama 3.2 3B (balanced)', size: 2019377696, license: 'Llama 3.2 Community License', note: 'better writing; needs 8 GB of memory' },
  { key: 'llm/best', task: 'text', label: 'Qwen 2.5 7B (best)', size: 4683074240, license: 'Apache-2.0', note: 'the most capable local model; needs 16 GB of memory, slow without a strong graphics card' }
];

/** Kokoro's voices that come with the download (American and British English). */
export const KOKORO_VOICES: { id: string; label: string }[] = [
  { id: 'af_heart', label: 'Heart (American, female)' },
  { id: 'af_bella', label: 'Bella (American, female)' },
  { id: 'af_nicole', label: 'Nicole (American, female, soft)' },
  { id: 'am_michael', label: 'Michael (American, male)' },
  { id: 'am_fenrir', label: 'Fenrir (American, male, deep)' },
  { id: 'am_puck', label: 'Puck (American, male, upbeat)' },
  { id: 'bf_emma', label: 'Emma (British, female)' },
  { id: 'bm_george', label: 'George (British, male)' }
];

export const localModel = (key: string) => LOCAL_MODELS.find((m) => m.key === key);
export const localModelsFor = (task: LocalTask) => LOCAL_MODELS.filter((m) => m.task === task);

/** "92 MB", "1.0 GB". */
export function sizeText(bytes: number): string {
  if (!(bytes > 0)) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1000 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}

/** The choices for a step's model setting: label, size and licence, so the size is seen before anything downloads. */
export const localOptions = (task: LocalTask) => localModelsFor(task).map((m) => ({ value: m.key, label: `${m.label} · ${sizeText(m.size)}` }));

export interface LocalState {
  key: string;
  installed: boolean;
  size: number;
  have: number;
  download: { status: string; received: number; total: number; error?: string } | null;
}

/**
 * What a step does about its model before it runs. Pure.
 * - 'ready': it's on this PC.
 * - 'ask': a run the person started: ask them (with the size) before downloading.
 * - 'refuse': a run nobody's watching (a trigger, a test run): never download; say how to get it.
 */
export function downloadDecision(state: Pick<LocalState, 'installed'> | null | undefined, how: { trigger?: string; dry?: boolean }): 'ready' | 'ask' | 'refuse' {
  if (state?.installed) return 'ready';
  if (how.dry) return 'refuse';
  return !how.trigger || how.trigger === 'manual' ? 'ask' : 'refuse';
}

/** The question before a first download. */
export function downloadQuestion(key: string): { title: string; message: string } {
  const m = localModel(key);
  const name = m?.label || key;
  return {
    title: `Download ${name}?`,
    message: `This step runs on this PC with ${name}. It downloads once (${sizeText(m?.size || 0)}, ${m?.license || 'open'} licence) and is kept in Kea’s own folder; you can delete it in Settings → Pipelines → Models on this PC (Advanced). Nothing you give it leaves this PC.`
  };
}

/** Why a run nobody's watching can't download. */
export const refuseText = (key: string) => {
  const m = localModel(key);
  return `${m?.label || key} isn’t on this PC yet (${sizeText(m?.size || 0)}). Open this step and press “Download”, or run the pipeline yourself once; a run started by a trigger never downloads anything.`;
};

/** Download progress in words, for the run log and the step: "Downloading Kokoro… 45% of 165 MB". */
export function progressText(key: string, s: LocalState | null): string {
  const m = localModel(key);
  if (!s) return '';
  if (s.installed) return `${m?.label || key} is on this PC (${sizeText(s.size)}).`;
  const d = s.download;
  if (d?.status === 'error') return d.error || 'The download failed.';
  if (d?.status === 'downloading' || d?.status === 'verifying') return `Downloading ${m?.label || key}… ${Math.floor(((d.received || 0) / Math.max(1, d.total || s.size)) * 100)}% of ${sizeText(d.total || s.size)}`;
  if (d?.status === 'paused' || s.have > 0) return `Partly downloaded (${sizeText(s.have)} of ${sizeText(s.size)}); it carries on from there.`;
  return `Not on this PC yet: ${sizeText(s.size)} to download once.`;
}
