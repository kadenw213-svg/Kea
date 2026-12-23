// kea_batch, for an app outside Kea (the control server): several tool calls in order as one request, so an edit
// plan costs it one round trip. Each call is an ordinary call of its own: it goes through the gate, and is its own
// undo step. Stops at the first failure and reports each step.
// (Kea's own chats don't get it: an editor's batch tools do this better, in one undo step. docs/contracts/stage2.md.)
'use strict';

module.exports = {
  owner: 'batch',
  defaults: { tags: ['workspace', 'batch'], when: (scope) => !!scope.outside },
  records: [
    {
      id: 'kea_batch',
      title: 'Several calls',
      // (What each call does is the gate's to check, as that call.)
      effect: 'read',
      description: 'Run several tool calls in order as one request, for example to apply an edit plan. Stops at the first failure and reports each step. Each call is {name, input}. (Each call is still its own undo step.)',
      input_schema: { type: 'object', properties: { calls: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, input: { type: 'object' } }, required: ['name'] } } }, required: ['calls'] },
      async run({ calls }, ctx) {
        const list = Array.isArray(calls) ? calls : [];
        const lines = [];
        for (let i = 0; i < list.length; i++) {
          const c = list[i] || {};
          if (c.name === 'kea_batch') return { ok: false, text: `Step ${i + 1}: a batch can’t contain another batch.` };
          const r = await ctx.call(String(c.name || ''), c.input && typeof c.input === 'object' ? c.input : {});
          lines.push(`${i + 1}. ${c.name}: ${r.ok ? 'ok' : 'FAILED'}: ${r.text}`);
          if (!r.ok) return { ok: false, text: lines.join('\n') };
        }
        return { ok: true, text: lines.join('\n') || 'Nothing to do.' };
      }
    }
  ]
};
