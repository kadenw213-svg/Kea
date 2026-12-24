// Kea on any AI (Kea 0.186, the owner 2026-12-20: "connect to any AI with no Claude connected at all and have Kea's
// functions work"): Run AI features on 'own' sends the sidebar, pipeline steps and grading to the chosen connection;
// Kea's own web search (freeSearch.cjs) reads DuckDuckGo's and Bing's result pages. (Research on any AI is a job
// since Stage 11: test/brain/research.test.mjs.)
//   node --test test/ownai/anyAi.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../../packs/pipelines/test/stubBundle.mjs';

const require = createRequire(import.meta.url);
const OWN = 'own:c1:gpt-5';

test('Run AI features on another AI: Default, Kea’s AI and Claude names all go to it', async () => {
  const B = await bundleWith(`export * from '${src('src/lib/brains.ts')}';`);
  assert.deepEqual(B.routeOfBrain('default', 'own', OWN), { via: 'own', model: OWN });
  assert.deepEqual(B.routeOfBrain('claude-opus-5-5', 'own', OWN), { via: 'own', model: OWN });
  assert.deepEqual(B.routeOfBrain('kea', 'own', OWN), { via: 'own', model: OWN });
  // (A step that picked a particular other AI keeps it.)
  assert.deepEqual(B.routeOfBrain('own:c2:gemini-3-pro', 'own', OWN), { via: 'own', model: 'own:c2:gemini-3-pro' });
  // (Every AI can search now: Kea's own search for the ones that can't by themselves.)
  assert.equal(B.cantDo({ tools: false, webSearch: true }, { tools: true }, false), '');
});

test('the route: the one engine choice decides it, with or without Kea Plus', async () => {
  const P = await bundleWith(`export { routeOf, claudeRouteOf, choiceOf, programFor } from '${src('src/core/account/plus.ts')}';`, { 'src/lib/api': 'export const api = {};', 'src/core/settings': 'export const setting = () => undefined; export const useSettings = { getState: () => ({ values: {} }) };' });
  const c = (engine, model = '') => P.choiceOf({ 'ai.engine': engine, 'ai.model': model });
  assert.equal(P.routeOf(c('api', OWN), { allowed: false }), 'own', 'no Kea Plus needed');
  assert.equal(P.routeOf(c('api', ''), null), 'kea', 'no AI picked yet');
  assert.equal(P.routeOf(c('kea-account'), null), 'kea');
  assert.equal(P.routeOf(c('nonsense'), null), 'kea');
  // A program on this PC is the "plan" way; the Claude plan can be switched off from the Kea account server.
  for (const e of ['claude-code', 'codex', 'gemini-cli', 'antigravity']) assert.equal(P.routeOf(c(e), null), 'plan', e);
  assert.equal(P.routeOf(c('claude-code'), { claudePlan: false }), 'kea');
  assert.equal(P.routeOf(c('codex'), { claudePlan: false }), 'plan');
  // What is about Claude only: the other programs are not the person's Claude plan.
  assert.equal(P.claudeRouteOf(c('codex'), null), 'kea');
  assert.equal(P.claudeRouteOf(c('claude-code'), null), 'plan');
  assert.equal(P.claudeRouteOf(c('api', 'own:anthropic:claude-opus-5-5'), null), 'api');
  assert.equal(P.claudeRouteOf(c('api', OWN), null), 'own');
  assert.deepEqual(c('claude-code', 'auto'), { engine: 'claude-code', model: '', effort: 'medium' });
});

const S = require('../../electron/core/tools/builtin/freeSearch.cjs');

test('Kea’s own web search reads DuckDuckGo’s page (ads left out, real addresses) and Bing’s', () => {
  const ddg = `<div class="result results_links result--ad"><a class="result__a" href="https://ad.example/">Ad</a></div>
<div class="result results_links results_links_deep web-result "><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FKea&amp;rut=x">Kea - <b>Wikipedia</b></a></h2>
<a class="result__snippet" href="x">The kea is a species of large &amp; clever parrot.</a></div>
<div class="result results_links web-result "><a class="result__a" href="https://doc.govt.nz/kea">Kea | DOC</a><div class="result__snippet">Alpine parrot.</div></div>`;
  const r = S.parse(ddg, 10);
  assert.deepEqual(r.map((x) => x.url), ['https://en.wikipedia.org/wiki/Kea', 'https://doc.govt.nz/kea']);
  assert.equal(r[0].title, 'Kea - Wikipedia');
  assert.equal(r[0].snippet, 'The kea is a species of large & clever parrot.');
  const bing = `<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&&p=1&u=a1${Buffer.from('https://example.com/kea').toString('base64url')}&ntb=1">Kea facts</a></h2><p>Kea live in the mountains.</p></li><li class="b_algo"><h2><a href="https://example.org/">Second</a></h2><p>Two</p></li>`;
  assert.deepEqual(S.parseBing(bing, 5).map((x) => [x.url, x.title]), [['https://example.com/kea', 'Kea facts'], ['https://example.org/', 'Second']]);
});

test('the search tries Bing when DuckDuckGo turns Kea away', async () => {
  const seen = [];
  const fetch = async (url) => {
    seen.push(new URL(url).hostname);
    if (url.includes('duckduckgo')) return { ok: true, status: 200, text: async () => '<html>anomaly detected</html>' };
    return { ok: true, status: 200, text: async () => '<li class="b_algo"><h2><a href="https://example.com/">Found</a></h2><p>yes</p></li>' };
  };
  const r = await S.search('kea', { fetch, sites: ['example.com'] });
  assert.deepEqual(seen, ['html.duckduckgo.com', 'www.bing.com']);
  assert.equal(r[0].url, 'https://example.com/');
  await assert.rejects(S.search('  ', { fetch }), /nothing to search/);
});
