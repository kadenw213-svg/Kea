// The validate → repair loop (Kea 0.146, the pipeline builder audit): after Claude's turn, the editor checks what it
// made (a pipeline: its problems and a test run, FlowEditor.tsx afterTurn) and hands back what's still wrong; Claude
// gets one more turn with that, at most `max` times, before the person is left with it. Pure, so it's tested with
// stand-in replies (packs/pipelines/test/builder.test.mjs).

/**
 * `check(attempt)`: what's still wrong (a message for Claude), or null when it's fine. `send(message)`: one more turn.
 * `alive()`: false once the person stopped or cleared the chat. Returns how many repair turns were sent.
 */
export async function repairLoop(check: (attempt: number) => Promise<string | null>, send: (message: string) => Promise<unknown>, opts: { max?: number; alive?: () => boolean; onRepair?: (message: string, attempt: number) => void } = {}): Promise<number> {
  const max = opts.max ?? 2;
  const alive = opts.alive ?? (() => true);
  let sent = 0;
  for (let attempt = 1; attempt <= max && alive(); attempt++) {
    const fix = await check(attempt).catch(() => null);
    if (!fix || !alive()) break;
    opts.onRepair?.(fix, attempt);
    await send(fix);
    sent++;
  }
  return sent;
}
