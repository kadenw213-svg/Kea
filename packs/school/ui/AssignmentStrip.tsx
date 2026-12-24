// Above the message box of a file's chat (the core's slot "chat.strip"): which assignment this file is for, or a
// pasted rubric. The chat then knows the instructions and the rubric. Only for School's files: a file in School's
// workspace, or one that already has its assignment. Not on files that can't be handed in.
import { useEffect, useState } from 'react';
import { AssignmentChip, AssignmentPicker } from '../../../src/core/packs/api/AssignmentPicker';
import { fileKey } from '../../../src/core/packs/api/files';
import { useAssignments } from '../lib/assignmentContext';

const NOT_FOR = new Set(['chat', 'flow', 'code', 'video', 'image', 'photo']);

export function AssignmentStrip({ tabId, kind, workspace }: { tabId: string; kind?: string; workspace?: string }) {
  const [picking, setPicking] = useState(false);
  const has = useAssignments((s) => !!s.byFile[fileKey(tabId)]);
  useEffect(() => setPicking(false), [tabId]);
  if (!kind || NOT_FOR.has(kind) || (workspace !== 'school' && !has)) return null;
  return (
    <>
      {picking && <AssignmentPicker tabId={tabId} onClose={() => setPicking(false)} />}
      <AssignmentChip tabId={tabId} open={picking} onOpen={() => setPicking((v) => !v)} />
    </>
  );
}
