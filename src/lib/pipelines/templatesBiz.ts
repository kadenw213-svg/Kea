// Pipelines, the business templates (Kea biz2), on real steps: rows go into spreadsheets with "Add rows" (no AI asked
// to "open the spreadsheet and add a row"), Work's own data and actions replace uploaded staff lists, and the AI
// presets replace free prompts plus Code steps. Pure, so the tests load and validate every one; templates.ts adds them
// to the gallery (replacing the earlier versions with the same ids).
//
// Sending steps (Send email, Post to Slack) keep “Ask me before it sends” on: each real run shows exactly what goes out
// first. Work changes always ask (workSpecs.ts).
import type { Flow, FlowNode } from './types';
import { defaultConfig } from './specs';
import type { Template } from './format';
import './triggerSpecs';
import './remoteSpecs';
import './bizSpecs';
import './workSpecs';
import './aiPresets';
import './nodes/task';
import './sendSpecs';
import './mailSpecs';

const node = (id: string, type: string, title: string, x: number, y: number, config: Record<string, any> = {}): FlowNode => ({ id, type, title, x, y, config: { ...defaultConfig(type), ...config } });
const chain = (...ids: string[]) => ids.slice(1).map((to, i) => ({ from: ids[i], to }));
const flow = (name: string, nodes: FlowNode[], edges: Flow['edges']): Flow => ({ v: 1, name, nodes, edges });

export const BUSINESS_TEMPLATES: Template[] = [
  {
    // (Kea 0.139.) Starts safe: one Reply step for every branch, with “Ask me before it sends” on, so each reply is
    // shown to the person first. Turning that one switch off makes it answer by itself.
    id: 'email-answer-act',
    name: 'Answer emails and do what they ask',
    what: 'When an email comes in, the AI sorts it: a question gets an answer, a meeting request goes on your calendar and gets a confirmation, an order or request is added to your “Email requests” spreadsheet and confirmed, and anything else waits for you to decide. Each reply is shown to you before it’s sent; switch off “Ask me before it sends” on the Reply step to let it answer by itself.',
    audience: 'business',
    icon: 'MailOpen',
    sample: 'Click the first step and press “Allow Kea to read Gmail…” (or choose Outlook and name your connection), then press Run to try it on an example email: nothing is sent. Turn it on to answer real emails.',
    make: () =>
      flow(
        'Answer emails and do what they ask',
        [
          node('n1', 'email-new', 'An email comes in', 80, 260),
          node('n2', 'ai-classify', 'What does it ask for?', 360, 260, {
            classes: [
              { label: 'Question', what: 'asks a question we can answer: prices, hours, how something works, availability' },
              { label: 'Meeting request', what: 'asks to meet, call or book a time on a particular day' },
              { label: 'Order or request', what: 'orders something, or asks us to do something for them (send, change, cancel, book a service)' }
            ],
            source: 'From: {{ $json.fromName }} <{{ $json.from }}>\nSubject: {{ $json.subject }}\n\n{{ $text }}'
          }),
          node('n3', 'ai-write', 'Write the answer', 750, 60, {
            instructions: 'A reply to {{ $json.fromName }}, who emailed: «{{ $text }}». Answer their question plainly. If you don’t know something for sure, say we’ll check and get back to them; never make up prices, dates or promises. Sign it from the team.',
            tone: 'friendly',
            length: 'short'
          }),
          node('n4', 'ai-extract', 'Find the day and time', 750, 220, {
            fields: [
              { name: 'date', what: 'the day they want to meet (YYYY-MM-DD)', kind: 'date' },
              { name: 'start', what: 'the start time they want, as HH:MM (24-hour)', kind: 'text' },
              { name: 'end', what: 'the end time, as HH:MM (24-hour); one hour after the start if they don’t say', kind: 'text' },
              { name: 'topic', what: 'what the meeting is about, in a few words', kind: 'text' }
            ]
          }),
          node('n5', 'cal-add', 'Put it on my calendar', 1030, 220, { title: '{{ $json.topic }} with {{ $json.fromName }}', date: '{{ $json.date }}', start: '{{ $json.start }}', end: '{{ $json.end }}' }),
          node('n6', 'ai-write', 'Write a confirmation', 1310, 220, {
            instructions: 'A short reply to {{ $json.fromName }} confirming our meeting about {{ $json.topic }} on {{ $json.date }} from {{ $json.start }} to {{ $json.end }}. Their email was: «{{ $node["n1"].text }}». Sign it from the team.',
            tone: 'friendly',
            length: 'short'
          }),
          node('n7', 'sheet-add', 'Add it to the requests sheet', 750, 380, {
            path: 'Email requests.xlsx',
            columns: [
              { column: 'Date', value: '{{ $now }}' },
              { column: 'From', value: '{{ $json.fromName }}' },
              { column: 'Email', value: '{{ $json.from }}' },
              { column: 'Subject', value: '{{ $json.subject }}' },
              { column: 'Request', value: '{{ $node["n1"].text }}' }
            ]
          }),
          node('n8', 'ai-write', 'Write a confirmation', 1030, 380, {
            instructions: 'A short reply to {{ $json.fromName }} saying we have their request and will take care of it, repeating in one line what they asked for. Their email was: «{{ $node["n1"].text }}». Don’t promise a date. Sign it from the team.',
            tone: 'friendly',
            length: 'short'
          }),
          node('n9', 'checkpoint', 'You decide', 750, 540, { message: 'Kea didn’t know how to answer this email from {{ $json.fromName }} ({{ $json.from }}): “{{ $json.subject }}”. Answer it yourself in your mailbox, then press Done.', attach: false }),
          node('n10-send', 'email-reply', 'Reply to the email', 1520, 220, { body: '{{ $text }}', askFirst: true })
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', fromPort: 'c1', to: 'n3' },
          { from: 'n2', fromPort: 'c2', to: 'n4' },
          { from: 'n2', fromPort: 'c3', to: 'n7' },
          { from: 'n2', fromPort: 'other', to: 'n9' },
          ...chain('n4', 'n5', 'n6'),
          { from: 'n7', to: 'n8' },
          { from: 'n3', to: 'n10-send' },
          { from: 'n6', to: 'n10-send' },
          { from: 'n8', to: 'n10-send' }
        ]
      )
  },
  {
    id: 'form-reply-log',
    name: 'Form → reply and log',
    what: 'Someone fills in the form; the AI sorts it (urgent or normal) and drafts a reply, you check it and it’s sent from your Gmail, and it’s logged as a row in your “Form log” spreadsheet. Swap the start for “Google Form submitted” to answer your Google Form.',
    audience: 'business',
    icon: 'ClipboardList',
    sample: 'Fill in the form with a made-up question, for example “Do you do birthday parties for 20 kids?”.',
    make: () =>
      flow(
        'Form → reply and log',
        [
          node('n1', 'form', 'Someone writes in', 80, 160, { fields: 'Name*\nEmail*\nMessage*: long text' }),
          node('n2', 'ai-classify', 'Urgent or normal?', 360, 160, { source: '{{ $json.Message }}' }),
          node('n3', 'ai-write', 'Draft a reply', 660, 160, { instructions: 'A short reply to {{ $json.Name }}, who wrote: «{{ $json.Message }}». Answer their question; if it’s urgent, say when we’ll get back to them today. Sign it from the team.', tone: 'friendly', length: 'short' }),
          node('n5-send', 'email', 'Send the reply', 940, 160, { to: '{{ $json.Email }}', subject: 'Re: your message', body: '{{ $text }}', each: true }),
          node('n6', 'sheet-add', 'Log it in a spreadsheet', 1220, 160, {
            path: 'Form log.xlsx',
            columns: [
              { column: 'Date', value: '{{ $now }}' },
              { column: 'Name', value: '{{ $json.Name }}' },
              { column: 'Email', value: '{{ $json.Email }}' },
              { column: 'Message', value: '{{ $json.Message }}' },
              { column: 'Urgent', value: '{{ $json.class }}' },
              { column: 'Reply', value: '{{ $text }}' }
            ]
          })
        ],
        [{ from: 'n1', to: 'n2' }, { from: 'n2', fromPort: 'c1', to: 'n3' }, { from: 'n2', fromPort: 'c2', to: 'n3' }, { from: 'n2', fromPort: 'other', to: 'n3' }, ...chain('n3', 'n5-send', 'n6')]
      )
  },
  {
    id: 'invoices-to-sheet',
    name: 'Invoice PDFs → spreadsheet',
    what: 'Pick invoice PDFs; Kea reads their text, the AI fills in vendor, number, date and total, invoices already added are skipped, and new ones become rows in your “Invoices” spreadsheet.',
    audience: 'business',
    icon: 'Receipt',
    sample: 'Two or three invoice PDFs.',
    make: () =>
      flow(
        'Invoice PDFs → spreadsheet',
        [
          node('n1', 'input', 'Invoice PDFs', 80, 160, { mode: 'file' }),
          node('n2', 'pdf-text', 'Read the text', 340, 160),
          node('n3', 'ai-extract', 'Find vendor, number, date, total', 600, 160, {
            fields: [
              { name: 'vendor', what: 'who sent the invoice (the company name)', kind: 'text' },
              { name: 'number', what: 'the invoice number', kind: 'text' },
              { name: 'date', what: 'the invoice date', kind: 'date' },
              { name: 'total', what: 'the total amount due, with tax', kind: 'number' }
            ]
          }),
          node('n4', 'dedupe', 'Skip ones already added', 880, 160, { field: 'number', scope: 'ever' }),
          node('n5', 'sheet-add', 'Add them to the spreadsheet', 1160, 160, {
            path: 'Invoices.xlsx',
            columns: [
              { column: 'Vendor', value: '{{ $json.vendor }}' },
              { column: 'Number', value: '{{ $json.number }}' },
              { column: 'Date', value: '{{ $json.date }}' },
              { column: 'Total', value: '{{ $json.total }}' },
              { column: 'File', value: '{{ $json.name }}' }
            ]
          })
        ],
        chain('n1', 'n2', 'n3', 'n4', 'n5')
      )
  },
  {
    id: 'availability-reminders',
    name: 'Who hasn’t sent availability?',
    what: 'Finds who in your organization hasn’t answered the open availability form, sends them Work’s own reminder after you approve it, and logs who was reminded in a spreadsheet. Add a Schedule start to run it every few days before the deadline.',
    audience: 'business',
    icon: 'UserCheck',
    sample: 'You need to manage an organization in Work with an availability form out. Press Run; nothing is sent until you approve it.',
    make: () =>
      flow(
        'Who hasn’t sent availability?',
        [
          node('n1', 'manual', 'Start', 80, 160),
          node('n2', 'work', 'Who hasn’t answered', 340, 160, { what: 'missing' }),
          node('n3', 'work-do', 'Remind them', 620, 160, { action: 'nudge', onlyListed: true }),
          node('n4', 'sheet-add', 'Log who was reminded', 900, 160, {
            path: 'Availability reminders.xlsx',
            columns: [
              { column: 'Date', value: '{{ $today }}' },
              { column: 'Name', value: '{{ $json.name }}' },
              { column: 'Email', value: '{{ $json.email }}' },
              { column: 'Form', value: '{{ $json.form }}' },
              { column: 'Reminded', value: '{{ $json.done }}' }
            ]
          })
        ],
        chain('n1', 'n2', 'n3', 'n4')
      )
  },
  {
    id: 'shift-swap-approval',
    name: 'Shift-swap approval',
    what: 'When someone takes a coworker’s shift, you’re asked to approve the swap (it shows who, which shift and when); approved or declined, it’s logged in a spreadsheet and you’re told.',
    audience: 'business',
    icon: 'Repeat2',
    sample: 'You need to decide shift swaps in an organization in Work. Press Run to try it on a swap that’s waiting now.',
    make: () =>
      flow(
        'Shift-swap approval',
        [
          node('n1', 'work-trigger', 'A swap comes in', 80, 160, { event: 'request', kind: 'swap' }),
          node('n2', 'filter', 'Only swaps someone took', 340, 160, { conditions: [{ field: 'status', op: 'equals', value: 'claimed' }] }),
          node('n3', 'work-do', 'Approve the swap', 600, 160, { action: 'decide', decision: 'approve' }),
          node('n4', 'sheet-add', 'Log it', 880, 160, {
            path: 'Shift swaps.xlsx',
            columns: [
              { column: 'Date', value: '{{ $now }}' },
              { column: 'From', value: '{{ $json.name }}' },
              { column: 'To', value: '{{ $json.takenBy }}' },
              { column: 'Shift', value: '{{ $json.date }} {{ $json.position }}' },
              { column: 'Approved', value: '{{ $json.done }}' }
            ]
          }),
          node('n5', 'notify', 'Tell me', 1160, 160, { title: 'Shift swap', message: '{{ $json.result }}' })
        ],
        chain('n1', 'n2', 'n3', 'n4', 'n5')
      )
  },
  {
    id: 'cert-reminders',
    name: 'Certification reminders',
    what: 'When someone’s certification is 30 days from expiring, the AI writes them a friendly reminder, it’s emailed after you check it, and a renewal deadline goes on your calendar.',
    audience: 'business',
    icon: 'ShieldCheck',
    sample: 'You need to manage certifications in an organization in Work. Press Run to try it on one expiring now.',
    make: () =>
      flow(
        'Certification reminders',
        [
          node('n1', 'work-trigger', 'A certification expires soon', 80, 160, { event: 'cert', withinDays: 30 }),
          node('n2', 'people', 'Find their email', 340, 160, { query: '{{ $json.name }}', source: 'work', limit: 1 }),
          node('n3', 'ai-write', 'Write a reminder', 600, 160, { instructions: 'A short reminder to {{ $node["n1"].json.name }} that their {{ $node["n1"].json.certification }} expires on {{ $node["n1"].json.expiresOn }}, asking them to renew it and send the new card.', tone: 'friendly', length: 'short' }),
          node('n4-send', 'email', 'Send the reminder', 860, 160, { to: '{{ $node["n2"].json.email }}', subject: 'Your {{ $node["n1"].json.certification }} expires on {{ $node["n1"].json.expiresOn }}', body: '{{ $text }}' }),
          node('n5', 'cal-add', 'Renewal deadline on my calendar', 1120, 160, { title: 'Renewal due: {{ $node["n1"].json.name }} · {{ $node["n1"].json.certification }}', date: '{{ $node["n1"].json.expiresOn }}', allDay: true, remind: 1440 })
        ],
        chain('n1', 'n2', 'n3', 'n4-send', 'n5')
      )
  },
  {
    id: 'lead-to-sheet',
    name: 'New lead → sheet',
    what: 'A Kea form page takes leads (even while this PC is off); each one becomes a row in your “Leads” spreadsheet with a one-line AI summary, and it’s posted to your team’s Slack after you check it.',
    audience: 'business',
    icon: 'UserPlus',
    sample: 'Make the form page (click the first step), then fill it in with a made-up lead. Needs a Kea account, and your Slack webhook saved as “Team Slack” (Settings → Pipelines → Connections).',
    make: () =>
      flow(
        'New lead → sheet',
        [
          node('n1', 'keaform', 'Lead form', 80, 160, { formTitle: 'Get in touch', fields: 'Name*\nEmail*: email\nCompany\nNeed*: long text', thanks: 'Thanks! We’ll get back to you within a day.' }),
          node('n2', 'ai-summarize', 'Sum it up', 340, 160, { style: 'short', source: '{{ $json.Need }}' }),
          node('n3', 'sheet-add', 'Add to Leads', 600, 160, {
            path: 'Leads.xlsx',
            columns: [
              { column: 'Date', value: '{{ $now }}' },
              { column: 'Name', value: '{{ $json.Name }}' },
              { column: 'Email', value: '{{ $json.Email }}' },
              { column: 'Company', value: '{{ $json.Company }}' },
              { column: 'Summary', value: '{{ $json.summary }}' }
            ]
          }),
          node('n4-send', 'slack', 'Tell the team in Slack', 860, 160, { connection: 'Team Slack', message: 'New lead: {{ $json.Name }} ({{ $json.Email }}, {{ $json.Company }}): {{ $json.summary }}', each: true })
        ],
        chain('n1', 'n2', 'n3', 'n4-send')
      )
  },
  {
    id: 'clocked-in-summary',
    name: 'Daily who’s clocked in',
    what: 'Every weekday at 9:30, Kea checks who’s clocked in, late or missing in your organization, the AI sums it up in two lines, and you get a notification.',
    audience: 'business',
    icon: 'Briefcase',
    sample: 'You need to see timecards in an organization in Work. Press Run to try it now.',
    make: () =>
      flow(
        'Daily who’s clocked in',
        [
          node('n1', 'schedule', 'Weekdays at 9:30', 80, 160, { every: 'week', atWeek: '09:30', days: 'Mon-Fri' }),
          node('n2', 'work', 'Today’s schedule', 340, 160, { what: 'clockedin', which: 'all' }),
          node('n3', 'ai-summarize', 'Sum it up', 600, 160, { style: 'short', each: false, focus: 'who is clocked in, who is late, and who has not come in' }),
          node('n4', 'notify', 'Tell me', 860, 160, { title: 'Who’s clocked in', message: '{{ $text }}' })
        ],
        chain('n1', 'n2', 'n3', 'n4')
      )
  }
];
