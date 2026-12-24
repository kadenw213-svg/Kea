// Work's tools for Kea's AI (docs/contracts/stage13.md, section 4). There is one, and it only reads: where payroll
// stands for the organizations on this PC, in words, with no pay in it. Asked to do anything in payroll (finalize a
// pay run, change a rate, read an SSN), it answers with the rule, so the AI says so and stops: payroll is done by a
// person in the Payroll window on this PC (main/host/gate.cjs is the one place that says no).
'use strict';

function records({ host, vaults }) {
  return [
    {
      id: 'work_payroll',
      title: 'Payroll: where it stands',
      description:
        'For the organizations run on this computer: whether payroll is set up. Read-only, and it never returns pay, rates, SSNs or bank details. ' +
        'Kea’s AI cannot run payroll, finalize a pay run, mark tax tables verified or open the payroll vault: only a person can, in Work → Payroll on this computer. ' +
        'If the person asks for any of those, tell them to open Payroll there.',
      effect: 'read',
      tags: ['work', 'payroll', 'pay run', 'finalize'],
      input_schema: { type: 'object', properties: { action: { type: 'string', description: 'Leave out (or "status") to see where payroll stands. Anything else is refused.' } } },
      async run(args = {}) {
        const action = String(args.action ?? 'status').trim().toLowerCase();
        if (action && action !== 'status') return { ok: false, refused: true, ...vaults.automation(action).body };
        const orgs = [];
        for (const o of host.list()) {
          const st = await vaults.status(o.id);
          orgs.push({ organization: o.name, payroll: st.initialized ? 'set up' : st.initialized === false ? 'not set up yet' : 'couldn’t be checked' });
        }
        return { ok: true, organizations: orgs, rule: 'Only a person can run or finalize payroll, in Work → Payroll on this computer.' };
      },
    },
  ];
}

module.exports = { records };
