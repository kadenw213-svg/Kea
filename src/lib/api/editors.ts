// What the editors use in the main process: presenting, speech and voices, video, on-device models, the engine.
export interface EngineStatus {
  available: boolean;
  running: boolean;
  gpuSupported: boolean;
  gpuCrashed: boolean;
  lastDevice: '' | 'gpu' | 'cpu';
  lastMs: number;
}
export interface SpeechModel {
  id: string;
  repo: string;
  label: string;
  blurb: string;
  englishOnly: boolean;
  /** Can time every word (timestamped export). */
  words?: boolean;
  size: number;
  installed: boolean;
  download: { status: string; received: number; total: number; error?: string } | null;
}
export interface AiModel {
  type: string;
  id: string;
  repo: string;
  label: string;
  blurb: string;
  license: string;
  task: string;
  dtype: string;
  default: boolean;
  size: number;
  installed: boolean;
  download: { status: string; received: number; total: number; error?: string } | null;
}

/** This module’s part of window.api. */
export interface EditorsPart {
  present: {
    screens(): Promise<number>;
    open(html: string, start: number): Promise<boolean>;
    goto(i: number, type: string, duration: number, dir: number): Promise<boolean>;
    close(): Promise<boolean>;
    onClosed(cb: () => void): () => void;
  };
  speech: {
    state(): Promise<SpeechModel[]>;
    download(id: string): Promise<boolean>;
    pause(id: string): Promise<boolean>;
    remove(id: string): Promise<boolean>;
    onDownload(cb: (m: SpeechModel) => void): () => void;
  };
  tts: {
    voices(): Promise<string[]>;
    speak(text: string, voice: string, rate: number): Promise<boolean>;
    stop(): Promise<boolean>;
  };
  /** The video editor's main-process helpers (electron/editors/media.cjs): streaming media, export writing, and the index cache. */
  video: {
    mediaUrl(path: string): string;
    openWrite(path: string): Promise<string>;
    writeAt(id: string, position: number, data: Uint8Array): Promise<void>;
    closeWrite(id: string, abort?: boolean): Promise<void>;
    indexGet(key: string): Promise<string | null>;
    indexSet(key: string, json: string): Promise<boolean>;
  };
  /** On-device AI models beyond speech (electron/editors/models.cjs): download/cache/run locally, by type. */
  models: {
    state(type: string): Promise<AiModel[]>;
    download(type: string, id: string): Promise<boolean>;
    pause(type: string, id: string): Promise<boolean>;
    remove(type: string, id: string): Promise<boolean>;
    onDownload(cb: (m: AiModel) => void): () => void;
  };
  /** The Kea engine (electron/editors/engine.cjs): native on-device compute, on the GPU (DirectML) where it can. */
  engine?: {
    status(): Promise<EngineStatus>;
    resetGpu(): Promise<EngineStatus>;
    segment(type: string, id: string, rgba: ArrayBuffer, width: number, height: number, accel: string): Promise<{ alpha: Uint8Array; width: number; height: number; ep: string; ms: number }>;
    faces(id: string, rgba: ArrayBuffer, width: number, height: number, accel: string): Promise<{ faces: { x: number; y: number; w: number; h: number; score: number }[]; ep: string }>;
    transcribe(repo: string, audio: ArrayBuffer, englishOnly: boolean, timestamps: boolean | 'word'): Promise<{ text: string; chunks: { text: string; timestamp: [number, number | null] }[] | null; words?: boolean; ms: number }>;
  };
}
