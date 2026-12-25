// window.api.voice: voice everywhere (electron/core/voice, docs/contracts/stage19.md). The microphone, the speech
// model and the chat are in this window (src/core/voice); the main process reads the keys in every window Kea has
// open, draws the voice button in the windows beside this one, and passes both on as commands.

/** What voice is doing, as the buttons in Kea's other windows show it. */
export interface VoiceShown {
  on: boolean;
  status: 'off' | 'setup' | 'loading' | 'listening' | 'hearing' | 'speaking' | 'error';
  mode: 'talk' | 'type';
  holding: boolean;
}
/**
 * `toggle`: voice on or off (Ctrl+Alt+V, or a button; `away`: pressed in another window). `hold`: the hold-to-talk
 * key went down or came up (`cancel`: it was part of a shortcut, so nothing was said).
 */
export type VoiceCmd = { type: 'toggle'; away?: boolean } | { type: 'hold'; down: boolean; cancel?: boolean };

/** This module’s part of window.api. */
export interface VoicePart {
  voice?: {
    /** This window's voice code is listening. → the hold-to-talk key and how to name it ('' when it is off). */
    hello(): Promise<{ key: string; keyLabel: string }>;
    state(s: VoiceShown): Promise<boolean>;
    /** Bring this window to the front (voice needs the person here). */
    front(): Promise<boolean>;
    onCmd(cb: (cmd: VoiceCmd) => void): () => void;
  };
}
