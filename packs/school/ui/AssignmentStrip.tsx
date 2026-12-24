// Above the message box of a file's chat (the core's slot "chat.strip"): which assignment this file is for, or a
// pasted rubric. The chat then knows the instructions and the rubric. Not on files that can't be handed in.
import { useEffect, useState } from 'react';
import { AssignmentChip, AssignmentPicker } from '../../../src/core/packs/api/AssignmentPicker';

const NOT_FOR = new Set(['chat', 'flow', 'code', 'video', 'image', 'photo']);

export function AssignmentStrip({ tabId, kind }: { tabId: string; kind?: string }) {
  const [picking, setPicking] = useState(false);
  useEffect(() => setPicking(false), [tabId]);
  if (!kind || NOT_FOR.has(kind)) return null;
  return (
    <>
      {picking && <AssignmentPicker tabId={tabId} onClose={() => setPicking(false)} />}
      <AssignmentChip tabId={tabId} open={picking} onOpen={() => setPicking((v) => !v)} />
    </>
  );
}
