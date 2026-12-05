// How many pipeline runs are waiting for the person (the Studio badge on the rail). Kea P9.
import { useWaitingStore } from '../../lib/pipelines/waitingStore';

export const useWaitingCount = () => useWaitingStore((s) => s.runs.length);
