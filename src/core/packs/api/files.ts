// The pack API, window side: what is kept per open file (docs/contracts/stage4.md, section 4).
/** The key a tab's file is remembered by, and hearing that it changed (a new file saved, Save as). */
export { fileKey, onFileKeyChange } from '../../../lib/fileKey';
/** A new file named on purpose: its first save suggests that name. */
export { markNamed, namedOnPurpose } from '../../../lib/namedTabs';
