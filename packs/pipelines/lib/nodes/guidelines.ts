// Pipelines, "Follow my guidelines" in the app (Kea 0.143): how it reads a guidelines file (declared in
// ../guidelineSpecs.ts, which stays pure).
import { api } from '../../../../src/core/packs/api/api';
import { setGuidelineReader } from '../guidelineSpecs';

setGuidelineReader(async (p) => new TextDecoder().decode((await api.readFile(p)).data));
