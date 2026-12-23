// Connections, the quick way (Kea 0.143): paste any key and Kea knows what it's for. One table of the services a
// pipeline step can use with a key (the Generate providers, AI APIs, the app steps' services, chat webhooks), each with
//   - the shape its keys have (a prefix like "sk-ant-" or "r8_", or a pattern), when the service has a recognizable one;
//   - the name steps look for by default ("ElevenLabs key": genSpecs.ts connectionOf), the hosts it may go to, and how
//     it's sent (a Bearer token, a header of its own, or a secret web address);
//   - a free, read-only call that tells whether the service accepts the key (listing models, "who am I"), or none when
//     the service has no such call (Kea then saves it as "not checked" and says so).
// Recognizing and checking happen here in the main process (credentials.cjs: credentials:recognize, credentials:quick-
// add); the page only gets the service's name and plain words back, never the key. Nothing here logs a key.
//
// Shapes were checked against each service's own key format (2026-12-08). A key that fits several shapes (a 51-char
// "sk-…" is OpenAI's older format and Stability AI's) gives every candidate, most likely first, for the person to pick.
'use strict';

/**
 * kind: how the key is sent by the generic steps (HTTP, apps): bearer, header (headerName), address (a secret web
 * address; it's never "checked", since posting to it would send a message). check: { path on the first host, method,
 * headers(secret), auth(secret) → headers, ok: statuses meaning "accepted" }. getKey: where the person makes one.
 */
const bearer = (s) => ({ authorization: `Bearer ${s}` });
const SERVICES = [
  // ---------- AI ----------
  { id: 'anthropic', name: 'Anthropic (Claude API)', group: 'ai', connName: 'Anthropic key', hosts: ['api.anthropic.com'], kind: 'header', headerName: 'x-api-key', shape: /^sk-ant-(api|admin)\d{2}-[A-Za-z0-9_-]{20,}$/, check: { url: 'https://api.anthropic.com/v1/models', auth: (s) => ({ 'x-api-key': s, 'anthropic-version': '2023-06-01' }) }, getKey: 'https://console.anthropic.com/settings/keys' },
  { id: 'openrouter', name: 'OpenRouter', group: 'ai', connName: 'OpenRouter key', hosts: ['openrouter.ai'], kind: 'bearer', shape: /^sk-or-(v1-)?[A-Za-z0-9]{32,}$/, check: { url: 'https://openrouter.ai/api/v1/key', auth: bearer }, getKey: 'https://openrouter.ai/settings/keys' },
  // (OpenAI: "sk-proj-…", "sk-svcacct-…", "sk-admin-…", or the older "sk-" + 48 with T3BlbkFJ in the middle.)
  { id: 'openai', name: 'OpenAI', group: 'ai', connName: 'OpenAI key', hosts: ['api.openai.com'], kind: 'bearer', shape: /^sk-(proj|svcacct|admin)-[A-Za-z0-9_-]{20,}$|^sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/, check: { url: 'https://api.openai.com/v1/models', auth: bearer, limited: [403] }, getKey: 'https://platform.openai.com/api-keys' },
  { id: 'deepseek', name: 'DeepSeek', group: 'ai', connName: 'DeepSeek key', hosts: ['api.deepseek.com'], kind: 'bearer', shape: /^sk-[a-f0-9]{32}$/, check: { url: 'https://api.deepseek.com/models', auth: bearer }, getKey: 'https://platform.deepseek.com/api_keys' },
  { id: 'gemini', name: 'Google Gemini', group: 'ai', connName: 'Google Gemini key', hosts: ['generativelanguage.googleapis.com'], kind: 'header', headerName: 'x-goog-api-key', shape: /^AIza[0-9A-Za-z_-]{35}$/, check: { url: 'https://generativelanguage.googleapis.com/v1beta/models', auth: (s) => ({ 'x-goog-api-key': s }) }, getKey: 'https://aistudio.google.com/apikey' },
  { id: 'xai', name: 'xAI (Grok)', group: 'ai', connName: 'xAI key', hosts: ['api.x.ai'], kind: 'bearer', shape: /^xai-[A-Za-z0-9]{40,}$/, check: { url: 'https://api.x.ai/v1/models', auth: bearer }, getKey: 'https://console.x.ai' },
  { id: 'groq', name: 'Groq', group: 'ai', connName: 'Groq key', hosts: ['api.groq.com'], kind: 'bearer', shape: /^gsk_[A-Za-z0-9]{40,}$/, check: { url: 'https://api.groq.com/openai/v1/models', auth: bearer }, getKey: 'https://console.groq.com/keys' },
  { id: 'mistral', name: 'Mistral', group: 'ai', connName: 'Mistral key', hosts: ['api.mistral.ai'], kind: 'bearer', check: { url: 'https://api.mistral.ai/v1/models', auth: bearer }, getKey: 'https://console.mistral.ai/api-keys' },
  { id: 'huggingface', name: 'Hugging Face', group: 'ai', connName: 'Hugging Face key', hosts: ['huggingface.co', 'router.huggingface.co'], kind: 'bearer', shape: /^hf_[A-Za-z0-9]{30,}$/, check: { url: 'https://huggingface.co/api/whoami-v2', auth: bearer, limited: [403] }, getKey: 'https://huggingface.co/settings/tokens' },
  // ---------- Creator tools (the Generate steps: the names are genSpecs.ts connectionOf's defaults) ----------
  // (ElevenLabs: "sk_" + 48 hex since 2025; older keys are 32 hex with no prefix.)
  { id: 'elevenlabs', name: 'ElevenLabs', group: 'create', connName: 'ElevenLabs key', hosts: ['api.elevenlabs.io'], kind: 'header', headerName: 'xi-api-key', shape: /^sk_[a-f0-9]{48}$/, check: { url: 'https://api.elevenlabs.io/v1/models', auth: (s) => ({ 'xi-api-key': s }), ok: [200], limited: [403] }, getKey: 'https://elevenlabs.io/app/developers/api-keys' },
  { id: 'higgsfield', name: 'Higgsfield', group: 'create', connName: 'Higgsfield key', hosts: ['api.higgsfield.ai'], kind: 'key', pair: true, check: { url: 'https://api.higgsfield.ai/requests/00000000-0000-4000-8000-000000000000/status', auth: (s) => ({ authorization: `Key ${s}` }), ok: [200, 404] }, getKey: 'https://cloud.higgsfield.ai/api-keys', help: 'Higgsfield gives a key id and a secret: paste them as one, joined by a colon (id:secret).' },
  { id: 'replicate', name: 'Replicate', group: 'create', connName: 'Replicate key', hosts: ['api.replicate.com', '*.replicate.delivery'], kind: 'bearer', shape: /^r8_[A-Za-z0-9]{30,}$/, check: { url: 'https://api.replicate.com/v1/account', auth: bearer }, getKey: 'https://replicate.com/account/api-tokens' },
  { id: 'fal', name: 'fal.ai', group: 'create', connName: 'fal.ai key', hosts: ['queue.fal.run', 'rest.fal.ai', 'fal.run'], kind: 'key', pair: true, shape: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}$/, getKey: 'https://fal.ai/dashboard/keys' },
  { id: 'stability', name: 'Stability AI', group: 'create', connName: 'Stability AI key', hosts: ['api.stability.ai'], kind: 'bearer', shape: /^sk-[A-Za-z0-9]{48}$/, check: { url: 'https://api.stability.ai/v1/user/account', auth: bearer }, getKey: 'https://platform.stability.ai/account/keys' },
  { id: 'runway', name: 'Runway', group: 'create', connName: 'Runway key', hosts: ['api.dev.runwayml.com'], kind: 'bearer', shape: /^key_[A-Za-z0-9]{32,}$/, check: { url: 'https://api.dev.runwayml.com/v1/organization', auth: (s) => ({ authorization: `Bearer ${s}`, 'x-runway-version': '2024-11-06' }) }, getKey: 'https://dev.runwayml.com' },
  { id: 'luma', name: 'Luma', group: 'create', connName: 'Luma key', hosts: ['agents.lumalabs.ai'], kind: 'bearer', shape: /^luma-[A-Za-z0-9_-]{20,}$/, check: { url: 'https://agents.lumalabs.ai/v1/credits', auth: bearer }, getKey: 'https://platform.lumalabs.ai' },
  { id: 'kling', name: 'Kling', group: 'create', connName: 'Kling key', hosts: ['api-singapore.klingai.com'], kind: 'bearer', getKey: 'https://kling.ai/dev/api-key', help: 'Use a new Kling API key (made with “Create a new API Key”). The older access key and secret key pair doesn’t work here.' },
  { id: 'heygen', name: 'HeyGen', group: 'create', connName: 'HeyGen key', hosts: ['api.heygen.com', 'upload.heygen.com'], kind: 'header', headerName: 'x-api-key', check: { url: 'https://api.heygen.com/v1/user/me', auth: (s) => ({ 'x-api-key': s }) }, getKey: 'https://app.heygen.com/settings?nav=API' },
  { id: 'hedra', name: 'Hedra', group: 'create', connName: 'Hedra key', hosts: ['api.hedra.com'], kind: 'bearer', pair: true, getKey: 'https://www.hedra.com/develop/api-keys' },
  // (Kea 0.148: Ideogram, Recraft and sync.so for the Generate steps. None has a key shape or a free check Kea could
  // verify, so their keys are saved as "not checked".)
  { id: 'ideogram', name: 'Ideogram', group: 'create', connName: 'Ideogram key', hosts: ['api.ideogram.ai'], kind: 'header', headerName: 'Api-Key', getKey: 'https://ideogram.ai/platform' },
  { id: 'recraft', name: 'Recraft', group: 'create', connName: 'Recraft key', hosts: ['external.api.recraft.ai'], kind: 'bearer', check: { url: 'https://external.api.recraft.ai/v1/users/me', auth: bearer }, getKey: 'https://www.recraft.ai/app/api/api-keys' },
  { id: 'sync', name: 'sync.so', group: 'create', connName: 'sync.so key', hosts: ['api.sync.so'], kind: 'header', headerName: 'x-api-key', getKey: 'https://sync.so/settings/api-keys' },
  // ---------- Apps the app steps use ----------
  { id: 'github', name: 'GitHub', group: 'apps', connName: 'GitHub token', hosts: ['api.github.com'], kind: 'bearer', shape: /^(ghp|gho|ghu|ghs)_[A-Za-z0-9]{30,}$|^github_pat_[A-Za-z0-9_]{60,}$/, check: { url: 'https://api.github.com/user', auth: (s) => ({ authorization: `Bearer ${s}`, accept: 'application/vnd.github+json' }) }, getKey: 'https://github.com/settings/personal-access-tokens' },
  // (Stripe: a restricted key may not read the balance: 403 means the key is real but limited, so it counts as accepted.)
  { id: 'stripe', name: 'Stripe', group: 'apps', connName: 'Stripe key', hosts: ['api.stripe.com'], kind: 'bearer', shape: /^(sk|rk)_(live|test)_[A-Za-z0-9]{20,}$/, check: { url: 'https://api.stripe.com/v1/balance', auth: bearer, ok: [200, 403] }, getKey: 'https://dashboard.stripe.com/apikeys' },
  { id: 'notion', name: 'Notion', group: 'apps', connName: 'Notion', hosts: ['api.notion.com'], kind: 'bearer', shape: /^(secret_[A-Za-z0-9]{40,}|ntn_[A-Za-z0-9]{40,})$/, check: { url: 'https://api.notion.com/v1/users/me', auth: (s) => ({ authorization: `Bearer ${s}`, 'notion-version': '2022-06-28' }) }, getKey: 'https://app.notion.com/profile/integrations' },
  { id: 'airtable', name: 'Airtable', group: 'apps', connName: 'Airtable', hosts: ['api.airtable.com'], kind: 'bearer', shape: /^pat[A-Za-z0-9]{14}\.[a-f0-9]{64}$/, check: { url: 'https://api.airtable.com/v0/meta/whoami', auth: bearer }, getKey: 'https://airtable.com/create/tokens' },
  // ---------- Chat webhooks: secret web addresses ----------
  { id: 'slack', name: 'Slack channel', group: 'chat', connName: 'Slack channel', kind: 'address', shape: /^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/\S+$/, getKey: 'https://api.slack.com/apps' },
  { id: 'discord', name: 'Discord channel', group: 'chat', connName: 'Discord channel', kind: 'address', shape: /^https:\/\/(ptb\.|canary\.)?(discord|discordapp)\.com\/api\/webhooks\/\S+$/, getKey: 'https://support.discord.com/hc/en-us/articles/228383668' },
  { id: 'teams', name: 'Teams channel', group: 'chat', connName: 'Teams channel', kind: 'address', shape: /^https:\/\/[a-z0-9.-]+\.(webhook\.office\.com|logic\.azure\.com|environment\.api\.powerplatform\.com)(:443)?\/\S+$/, getKey: 'https://support.microsoft.com/en-us/office/send-messages-in-teams-using-incoming-webhooks-323660ec-12ca-40b1-a1d3-a3df47e808c4' },
  { id: 'zapier', name: 'Zapier or Make', group: 'chat', connName: 'Zapier webhook', kind: 'address', shape: /^https:\/\/(hooks\.zapier\.com|hook\.[a-z0-9]+\.make\.com)\/\S+$/, getKey: 'https://help.zapier.com/hc/en-us/articles/8496288690317' }
];
const byId = (id) => SERVICES.find((s) => s.id === id) || null;

/**
 * Guided setup (Kea 0.150): for each service, the exact steps to make a key on its site, what the key looks like, and
 * which permissions to pick. Checked against each vendor's own docs on 2026-12-10 (research/tools-setup-2026-12-10.md).
 * Shown under "Paste key", in a step's "Connect", and in the card the AI shows when it walks someone through it.
 */
const GUIDES = {
  anthropic: { steps: ['Sign in to the Claude Console (the link opens it).', 'Open API keys and press Create key.', 'Name it “Kea” and copy it: it’s shown only once.'], looks: 'Starts with sk-ant-api03-', perms: 'No permissions to choose. The account needs credit (Billing).' },
  openrouter: { steps: ['Sign in to OpenRouter.', 'Open Settings → Keys and press Create Key (you can set a spending limit).', 'Copy the key.'], looks: 'Starts with sk-or-v1-', perms: 'Add credits under Settings → Credits.' },
  openai: { steps: ['Sign in to the OpenAI platform.', 'Open API keys and press “Create new secret key”.', 'Pick a project, set permissions to All, and copy the key: it’s shown only once.'], looks: 'Starts with sk-proj-', perms: 'All, or Restricted with Models: Read plus what your steps use. The account needs credit.' },
  deepseek: { steps: ['Sign in to the DeepSeek platform.', 'Open API keys and press “Create new API key”.', 'Copy it: it’s shown only once.'], looks: 'Starts with sk- and 32 letters and numbers', perms: 'Top up the balance first.' },
  gemini: { steps: ['Open Google AI Studio (the link).', 'Press “Create API key” and pick or create a Google Cloud project.', 'Copy the key.'], looks: 'Starts with AIza (39 characters)', perms: 'Some models (Veo, Lyria) need billing turned on for the project.' },
  xai: { steps: ['Sign in to the xAI console.', 'Open API Keys and press Create API Key.', 'Leave all endpoints and models allowed, and copy the key.'], looks: 'Starts with xai-', perms: 'The team needs credits.' },
  groq: { steps: ['Sign in to the Groq console.', 'Open API Keys and press Create API Key.', 'Name it and copy it: it’s shown only once.'], looks: 'Starts with gsk_', perms: '' },
  mistral: { steps: ['Sign in to Mistral’s console (the free plan needs no card).', 'Open API keys and press “Create new key”.', 'Choose the workspace and copy the key: it’s shown only once.'], looks: 'About 32 letters and numbers', perms: '' },
  huggingface: { steps: ['Sign in to Hugging Face.', 'Open Settings → Access Tokens and press “Create new token”.', 'Choose Fine-grained, tick “Make calls to Inference Providers”, create it and copy it.'], looks: 'Starts with hf_', perms: 'Inference Providers, plus read access to the repositories you use.' },
  elevenlabs: { steps: ['Sign in to ElevenLabs.', 'Open Developers → API Keys and press Create Key.', 'Name it, turn on Text to Speech, Voices and Models (or leave it unrestricted), and copy it.'], looks: 'Starts with sk_ and 48 letters and numbers', perms: 'Text to Speech, Speech to Text, Music, Sound Effects, Voices (read) and Models (read), for the steps you use.' },
  higgsfield: { steps: ['Sign in to Higgsfield Cloud.', 'Open API Keys and press Create.', 'Copy the key id and the secret (the secret is shown once), and paste them as one: id:secret.'], looks: 'Two parts joined by a colon: id:secret', perms: 'The account needs credits.' },
  replicate: { steps: ['Sign in to Replicate.', 'Open Account → API tokens and press Create token.', 'Name it and copy it.'], looks: 'Starts with r8_', perms: 'Most models need billing set up.' },
  fal: { steps: ['Sign in to fal.ai (pick your team top right if you have one).', 'Open Keys and press Create Key.', 'Choose the scope API and copy it: it’s shown only once.'], looks: 'Two parts joined by a colon (an id, a colon, 32 letters and numbers)', perms: 'Scope: API. The account needs credits.' },
  stability: { steps: ['Sign in to the Stability AI platform.', 'Open Account → API Keys (one is made when you sign up).', 'Copy the key.'], looks: 'Starts with sk- and 48 letters and numbers', perms: 'Buy credits first.' },
  runway: { steps: ['Sign in to Runway’s developer portal (not the regular app).', 'Make a project, open its API Keys tab and press “Create new key”.', 'Name it and copy it: it’s shown only once.'], looks: 'Starts with key_', perms: 'You need the Admin or Developer role, and API credits (separate from the app’s).' },
  luma: { steps: ['Sign up on Luma’s API platform.', 'Open API keys in the dashboard and create a key.', 'Copy it: it’s shown only once.'], looks: 'Starts with luma-api-', perms: 'The account needs credits.' },
  kling: { steps: ['Sign in to Kling’s developer site and buy an API resource pack.', 'Press “+ Create a new API Key” and name it.', 'Copy it: it’s shown only once.'], looks: 'A long code (not the older access key and secret key pair)', perms: 'Leave the IP allowlist empty, or add this PC’s address.' },
  heygen: { steps: ['Sign in to HeyGen.', 'Open Settings → API and generate an API token.', 'Copy it: it’s shown only once.'], looks: 'A long code', perms: 'If it asks for scopes: video and avatar access.' },
  hedra: { steps: ['Sign in to Hedra.', 'Open Develop → API keys and press Generate key.', 'Copy the whole id:secret: it’s shown only once.'], looks: 'Two parts joined by a colon: id:secret', perms: 'The account needs credits.' },
  ideogram: { steps: ['Sign in to Ideogram and open the API platform (the link).', 'Add a payment method under Wallet & Billing and buy credits ($10 minimum).', 'Open Settings → API, press Create key and copy it: it’s shown only once.'], looks: 'A long code', perms: 'Keys pause when the balance is $0.' },
  recraft: { steps: ['Sign in to Recraft and buy API units (a key needs a balance above 0).', 'Open the API keys page and press Create token.', 'Copy it.'], looks: 'A long code', perms: '' },
  sync: { steps: ['Sign in to sync.so.', 'Open Settings → API Keys and press Create.', 'Copy it: it’s shown only once.'], looks: 'A long code', perms: '' },
  github: { steps: ['On GitHub open Settings → Developer settings → Fine-grained tokens → Generate new token.', 'Set an expiry and choose “Only select repositories”.', 'Give Contents, Issues and Pull requests Read and write (only what your steps need), generate it and copy it.'], looks: 'Starts with github_pat_', perms: 'Repository permissions: Contents, Issues, Pull requests (read and write as needed). Metadata read is added by itself.' },
  stripe: { steps: ['In the Stripe Dashboard open Developers → API keys.', 'Press “Create restricted key”.', 'Give Read (or Write) only to what your steps use, create it and copy it.'], looks: 'Starts with rk_live_ (or rk_test_ in test mode)', perms: 'For example Customers, Payment Intents and Balance: Read. Use a test key while you build.' },
  notion: { steps: ['Open Notion’s integrations page and press New integration (Internal).', 'Choose the workspace, allow Read, Update and Insert content, save, and copy the Internal Integration Secret.', 'On each page or database Kea should use, press ••• → Connections and add the integration.'], looks: 'Starts with ntn_', perms: 'Read content, Update content, Insert content. Pages must be shared with the integration (step 3) or Notion says they don’t exist.' },
  airtable: { steps: ['Open Airtable’s token page and press Create token.', 'Add the scopes data.records:read, data.records:write and schema.bases:read.', 'Add the bases Kea should use, create it and copy it: it’s shown only once.'], looks: 'Starts with pat, with a dot in the middle', perms: 'data.records:read, data.records:write, schema.bases:read; only the bases you need.' },
  slack: { steps: ['Open Slack’s apps page and press Create New App → From scratch, then choose your workspace.', 'Open Incoming Webhooks, turn it on, and press “Add New Webhook to Workspace”.', 'Choose the channel, press Allow, and copy the address.'], looks: 'https://hooks.slack.com/services/…', perms: '' },
  discord: { steps: ['In Discord open the channel’s settings → Integrations → Webhooks.', 'Press New Webhook and name it.', 'Press Copy Webhook URL.'], looks: 'https://discord.com/api/webhooks/…', perms: 'You need the Manage Webhooks permission on the server.' },
  teams: { steps: ['In Teams open the channel’s ••• menu → Workflows.', 'Choose “Send webhook alerts to a channel”, pick the team and channel, and save.', 'Copy the address it shows.'], looks: 'https://…logic.azure.com/… or …powerplatform.com/…', perms: 'Not the old “Incoming Webhook” connector: Microsoft retired those in 2026.' },
  zapier: { steps: ['Zapier: make a Zap with the trigger Webhooks by Zapier → Catch Hook, and copy its address.', 'Or Make: add Webhooks → Custom webhook to a scenario, press Add and Save, and copy its address.', 'Paste the address here.'], looks: 'https://hooks.zapier.com/hooks/catch/… or https://hook.<region>.make.com/…', perms: 'Webhooks by Zapier needs a paid Zapier plan.' }
};

/** Text that is an MCP server's address rather than a key ("https://mcp.example.com/mcp", "…/sse"). */
function looksLikeMcp(text) {
  const t = String(text || '').trim();
  if (!/^https?:\/\/\S+$/.test(t)) return false;
  try {
    const u = new URL(t);
    return /(^|\.)mcp\./i.test(u.hostname) || /\/(mcp|sse)\/?$/i.test(u.pathname) || /\/mcp\//i.test(u.pathname);
  } catch {
    return false;
  }
}

/**
 * What a pasted text is: { kind: 'key' | 'address' | 'mcp' | 'unknown', candidates: [{ id, name, sure }] }. A text
 * with spaces or that's too short isn't a key. `sure`: only one service has this shape.
 */
function recognize(text) {
  const t = String(text || '').trim();
  if (!t) return { kind: 'unknown', candidates: [] };
  const matches = SERVICES.filter((s) => s.shape && s.shape.test(t));
  if (matches.length) {
    const kind = matches[0].kind === 'address' ? 'address' : 'key';
    // (The older 51-char "sk-…": OpenAI's has T3BlbkFJ in it, so a match without it is Stability AI's first.)
    return { kind, candidates: matches.map((s) => ({ id: s.id, name: s.name, sure: matches.length === 1 })) };
  }
  if (looksLikeMcp(t)) return { kind: 'mcp', candidates: [] };
  if (/^https?:\/\//.test(t)) return { kind: 'unknown', candidates: [] };
  // (A key-like text with no shape Kea knows: an id:secret pair suits Higgsfield, fal.ai and Hedra; otherwise any.)
  if (/\s/.test(t) || t.length < 16) return { kind: 'unknown', candidates: [] };
  if (/^[\w-]{6,}:[\w-]{16,}$/.test(t)) return { kind: 'key', candidates: SERVICES.filter((s) => s.pair).map((s) => ({ id: s.id, name: s.name, sure: false })) };
  return { kind: 'key', candidates: [] };
}

/**
 * The services for the page: no shapes or check details, only what to show. (Where a key is made and the steps on
 * that site, getKey and GUIDES, are no longer shown to the person: they are what Kea's connect run starts from,
 * connectFlow.cjs.)
 */
const publicList = () => SERVICES.map((s) => ({ id: s.id, name: s.name, group: s.group, connName: s.connName, hosts: s.hosts || [], kind: s.kind, checks: !!s.check, ...(s.help ? { help: s.help } : {}) }));

// (Tests and the app's harness: send every check to a local stand-in, as /<service id><path>. Never in an installed Kea.)
let fakeBase = '';
const setCheckBase = (b) => (fakeBase = String(b || '').replace(/\/+$/, ''));
(() => {
  let packaged = false;
  try {
    packaged = !!require('electron').app?.isPackaged;
  } catch {}
  if (!packaged && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.KEA_KEYCHECK_FAKE || '')) setCheckBase(process.env.KEA_KEYCHECK_FAKE);
})();

/**
 * Does the service accept this key? One free, read-only call. Resolves { ok: true } (accepted), { ok: false,
 * rejected: true, words } (the service said no: wrong or revoked key), or { ok: false, words } (Kea couldn't tell:
 * no check for this service, offline, or the service answered something else). `request` is net.cjs's.
 */
async function check(id, secret, { request = require('./net.cjs').request, timeoutMs = 15000 } = {}) {
  const s = byId(id);
  if (!s) return { ok: false, words: 'Kea doesn’t know that service.' };
  if (!s.check) return { ok: false, words: `${s.name} has no free way to check a key, so Kea saved it without checking.` };
  const key = String(secret || '').trim();
  if (!key) return { ok: false, rejected: true, words: 'There’s no key to check.' };
  let url = s.check.url;
  if (fakeBase) {
    const u = new URL(url);
    url = `${fakeBase}/${s.id}${u.pathname}${u.search}`;
  }
  let res;
  try {
    res = await request({ method: s.check.method || 'GET', url, headers: { accept: 'application/json', ...s.check.auth(key) } }, { allowLocal: !!fakeBase, httpsOnly: !fakeBase, timeoutMs, maxBytes: 4 * 1024 * 1024, allowHop: () => false, userAgent: 'Kea' });
  } catch (e) {
    return { ok: false, words: `Kea couldn’t reach ${s.name} to check the key (${String(e?.message || e).split(key).join('****').slice(0, 160)}).` };
  }
  const okStatuses = s.check.ok || [200];
  if (okStatuses.includes(res.status) || (res.status >= 200 && res.status < 300)) return { ok: true };
  // (Kea 0.150: a restricted key that may not read the list Kea checks with is real; 401 is a wrong key, 403 a limited one.)
  if ((s.check.limited || []).includes(res.status)) return { ok: true, limited: true, words: `${s.name} accepted the key. It’s a restricted key, so it may not be allowed everything: if a step is refused, give the key more permissions on ${s.name}’s site.` };
  if (res.status === 401 || res.status === 403) return { ok: false, rejected: true, words: `${s.name} didn’t accept this key. Check you copied all of it, and that it hasn’t been deleted.` };
  if (res.status === 429) return { ok: false, words: `${s.name} is busy, so Kea couldn’t check the key right now.` };
  return { ok: false, words: `${s.name} answered ${res.status}, so Kea couldn’t tell whether the key works.` };
}

module.exports = { SERVICES, GUIDES, byId, recognize, looksLikeMcp, publicList, check, setCheckBase, checkBase: () => fakeBase };
