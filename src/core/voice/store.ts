// What voice is doing now (docs/contracts/stage19.md). The button in the header, the buttons in Kea's other windows
// and the one-time download card all draw from this.
import { create } from 'zustand';
import type { SpeechModel } from '../../lib/api';

/**
 * 'off'; 'setup' (the speech model isn't downloaded yet); 'loading'; 'listening'; 'hearing' (the person is talking);
 * 'speaking' (Kea is reading its answer); 'error'.
 */
export type VoiceStatus = 'off' | 'setup' | 'loading' | 'listening' | 'hearing' | 'speaking' | 'error';

export interface VoiceState {
  /** Voice is on: Kea listens until it is turned off. */
  on: boolean;
  /** Where what is said goes: to Kea's chat, or typed where the cursor is. */
  mode: 'talk' | 'type';
  status: VoiceStatus;
  /** The hold-to-talk key is down. */
  holding: boolean;
  /** How loud the microphone is, 0 to 1. */
  level: number;
  /** Phrases still being turned into text. */
  busy: number;
  loadProgress: number;
  error: string;
  models: SpeechModel[];
  set(p: Partial<VoiceState>): void;
}

export const useVoice = create<VoiceState>((set) => ({
  on: false,
  mode: 'talk',
  status: 'off',
  holding: false,
  level: 0,
  busy: 0,
  loadProgress: 0,
  error: '',
  models: [],
  set: (p) => set(p)
}));

export const voice = () => useVoice.getState();
