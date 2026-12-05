// Pipelines: draft, published and earlier versions (Kea 0.133), kept in a sidecar beside the pipeline
// ("Ads.keaversions", like the runs file). The .keaflow itself is the draft the editor saves and autosaves; Publish
// copies it into the sidecar as the version triggers run (P4 reads it with publishedOf); every save that changes the
// design adds a version to the history, which "Version history" can restore. Formats in format.ts (pure).
import { api } from '../api';
import { setting } from '../settings';
import { addVersion, parseVersions, publishVersion, serializeVersions, versionsPathOf, VERSIONS_NEWER, type Versions } from './format';
import type { Flow } from './types';

export async function readVersions(path: string | null): Promise<Versions> {
  if (!path) return { published: null, history: [] };
  const file = versionsPathOf(path);
  if (!(await api.fileExists(file).catch(() => false))) return { published: null, history: [] };
  return parseVersions(new TextDecoder().decode((await api.readFile(file)).data));
}
async function write(path: string, v: Versions) {
  await api.writeFile(versionsPathOf(path), new TextEncoder().encode(serializeVersions(v)));
}
/**
 * The versions, read to be changed and written back. A file that couldn't be read whole (damaged, or from a newer Kea
 * on another PC through Kea cloud) is never written over: it's copied to .keaversions.bak once, and saving or
 * publishing a version is refused, saying why (audit M2: the published version and every earlier one were lost).
 * (api.writeFile itself writes to a temporary file and renames it, so a save is never left half written.)
 */
async function forWriting(path: string): Promise<Versions> {
  const v = await readVersions(path);
  if (!v.problem) return v;
  const file = versionsPathOf(path);
  const name = file.split(/[\\/]/).pop();
  const bak = `${file}.bak`;
  try {
    if (!(await api.fileExists(bak).catch(() => false))) await api.writeFile(bak, (await api.readFile(file)).data);
  } catch {}
  throw new Error(
    v.problem === VERSIONS_NEWER
      ? `${v.problem} Update Kea to save or publish versions of it; until then this Kea leaves the history as it is (a copy is in ${name}.bak).`
      : `${v.problem} Kea left ${name} as it is (a copy is in ${name}.bak) and won’t save or publish versions of this pipeline until that file is fixed or removed.`
  );
}
const keep = () => Math.max(5, Number(setting('pipelines.keepVersions')) || 30);

/** The version a pipeline's triggers run: the published one, or null when it was never published. */
export async function publishedOf(path: string): Promise<Flow | null> {
  return (await readVersions(path).catch(() => null))?.published?.flow || null;
}

/** Keep this design in the history (a save). Nothing is added when it's the same as the newest. */
export async function rememberVersion(path: string | null, flow: Flow, label = 'Saved'): Promise<Versions | null> {
  if (!path || !/\.keaflow$/i.test(path)) return null;
  const v = addVersion(await forWriting(path), flow, label, Date.now(), keep());
  await write(path, v);
  return v;
}

/** Publish this design: triggers run it from now on. */
export async function publish(path: string, flow: Flow): Promise<Versions> {
  const v = publishVersion(await forWriting(path), flow, Date.now(), keep());
  await write(path, v);
  return v;
}

/** Stop triggers running any version (the draft stays). */
export async function unpublish(path: string): Promise<Versions> {
  const v = { ...(await forWriting(path)), published: null };
  await write(path, v);
  return v;
}
