// window.api: the window’s side of the bridge to the main process (electron/preload.cjs), typed. Each module’s part of
// it, with the types it uses, is a file in api/; this file is only the list. A new module is a new file there, and a
// line in each of the three lists here.
import type { AppPart } from './api/app';
import type { UpdatesPart } from './api/updates';
import type { FilesPart } from './api/files';
import type { EditorsPart } from './api/editors';
import type { AiPart } from './api/ai';
import type { SourcesPart } from './api/sources';
import type { ConnectPart } from './api/connect';
import type { AccountPart } from './api/account';
import type { CloudPart } from './api/cloud';
import type { SchoolPart } from './api/school';
import type { WorkPart } from './api/work';
import type { PersonalPart } from './api/personal';
import type { PipelinesPart } from './api/pipelines';
import type { VaultPart } from './api/vault';
import type { PacksPart } from './api/packs';
import type { DatesPart } from './api/dates';
import type { JobsPart } from './api/jobs';
import type { BrainPart } from './api/brain';
import type { SavedToolsPart } from './api/savedTools';
import type { ChatsPart } from './api/chats';
import type { GotoPart } from './api/goto';
import type { VoicePart } from './api/voice';
import type { PayPart } from './api/pay';

export * from './api/app';
export * from './api/updates';
export * from './api/files';
export * from './api/editors';
export * from './api/ai';
export * from './api/sources';
export * from './api/connect';
export * from './api/account';
export * from './api/cloud';
export * from './api/school';
export * from './api/work';
export * from './api/personal';
export * from './api/pipelines';
export * from './api/vault';
export * from './api/packs';
export * from './api/dates';
export * from './api/jobs';
export * from './api/savedTools';
export * from './api/chats';
export * from './api/goto';
export * from './api/voice';
export * from './api/pay';

export interface KeaApi extends AppPart, UpdatesPart, FilesPart, EditorsPart, AiPart, SourcesPart, ConnectPart, AccountPart, CloudPart, SchoolPart, WorkPart, PersonalPart, PipelinesPart, VaultPart, PacksPart, DatesPart, JobsPart, BrainPart, SavedToolsPart, ChatsPart, GotoPart, VoicePart, PayPart {}

declare global {
  interface Window {
    api: KeaApi;
  }
}

export const api: KeaApi = window.api;
