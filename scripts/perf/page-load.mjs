#!/usr/bin/env node
/**
 * Page-load measurement of the running stand (docs/diploma/PERFORMANCE.md). Read-only: it signs in through the
 * real sign-in page with the demo users of infra/dev/demo-users.env and opens pages; nothing is written.
 *
 *   node scripts/perf/page-load.mjs [--runs 5] [--profile desktop|phone] [--base http://localhost:8088]
 *                                   [--json out.json] [--pages public,me,journal,gradebook,admin,admin-students]
 *
 * Per page and run it records, relative to the navigation start:
 *   - ttfb, fcp, dcl, load                      (Navigation Timing, Paint Timing)
 *   - ready                                     first moment with no skeleton, no aria-busy and a filled <main>
 *   - api: number of /api calls before ready, the critical chain (calls that started only after an earlier
 *     call finished) and the slowest call
 *   - js/css: number of script and style files and their transferred and decoded bytes
 * «cold» = the browser HTTP cache is cleared and disabled for that navigation; «warm» = a second navigation of the
 * same page with the cache on. Service workers are blocked so that both runs measure the HTTP path only.
 * The result is the median over --runs runs (default 5); the machine load is printed next to it.
 *
 * Playwright comes from web/node_modules (`cd web && npm ci`). The Chromium of Playwright is used unless
 * PW_CHROMIUM_PATH points at another one.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, freemem, loadavg, totalmem } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(resolve(ROOT, 'web', 'package.json'));
const { chromium } = require('@playwright/test');

const args = parseArgs(process.argv.slice(2));
const BASE = (args.base ?? process.env.PERF_BASE_URL ?? 'http://localhost:8088').replace(/\/$/, '');
const RUNS = Number(args.runs ?? 5);
/**
 * Network and CPU profile. `desktop` = no throttling (the stand on the same machine). `phone` = the mobile
 * profile of Lighthouse (150 ms round trip, 1.6 Mbit/s down, 0.75 Mbit/s up, CPU 4× slower), which is what a
 * teacher on a phone between pairs gets on mobile data.
 */
const PROFILE = args.profile ?? 'desktop';
const PROFILES = {
  desktop: null,
  phone: { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8, cpu: 4 },
};
if (!(PROFILE in PROFILES)) throw new Error(`unknown --profile ${PROFILE}: ${Object.keys(PROFILES).join(', ')}`);

/** Pages of the owner's complaint (OWNER-FEEDBACK §3, lane 1f-3). `:gradebook` is the first gradebook of the teacher. */
const PAGES = [
  { id: 'public', user: null, path: '/' },
  { id: 'me', user: 'TEACHER', path: '/me' },
  { id: 'journal', user: 'TEACHER', path: '/me/journal' },
  { id: 'gradebook', user: 'TEACHER', path: '/me/journal/:gradebook' },
  { id: 'admin', user: 'ADMIN', path: '/admin' },
  { id: 'admin-students', user: 'ADMIN', path: '/admin/students' },
].filter((page) => !args.pages || args.pages.split(',').includes(page.id));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    out[key] = argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? 'true' : argv[++i];
  }
  return out;
}

function demoUsers() {
  const text = readFileSync(resolve(ROOT, 'infra', 'dev', 'demo-users.env'), 'utf8');
  return Object.fromEntries(
    text.split(/\r?\n/).filter((line) => /^[A-Z0-9_]+=/.test(line)).map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at), line.slice(at + 1).trim()];
    }),
  );
}

export function median(values) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Depth of the request chain: a call is one level deeper than the latest call that finished before it started. */
export function chainDepth(calls) {
  const sorted = [...calls].sort((a, b) => a.start - b.start);
  const depth = [];
  for (let i = 0; i < sorted.length; i++) {
    let level = 1;
    for (let j = 0; j < i; j++) {
      if (sorted[j].end <= sorted[i].start) level = Math.max(level, depth[j] + 1);
    }
    depth.push(level);
  }
  return depth.length ? Math.max(...depth) : 0;
}

async function signIn(page, role) {
  const users = demoUsers();
  const username = users[`${role}_USERNAME`];
  const password = users[`${role}_PASSWORD`];
  if (!username || !password) throw new Error(`infra/dev/demo-users.env has no ${role} user`);
  await page.goto(`${BASE}/login`);
  await page.waitForURL((url) => url.pathname === '/auth/login', { timeout: 30_000 });
  await page.getByLabel('Логін або e-mail', { exact: true }).fill(username);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Увійти', exact: true }).click();
  await page.waitForURL(
    (url) => !url.pathname.startsWith('/auth/') && !url.pathname.startsWith('/login'),
    { timeout: 30_000 },
  );
}

async function firstGradebook(page) {
  return page.evaluate(async () => {
    const key = Object.keys(sessionStorage).find((name) => name.startsWith('oidc.user:'));
    const token = key ? JSON.parse(sessionStorage.getItem(key) ?? '{}').access_token : null;
    const response = await fetch('/api/me/journal/gradebooks', { headers: { Authorization: `Bearer ${token}` } });
    const list = await response.json();
    return Array.isArray(list) && list.length ? list[0].id : null;
  });
}

/** Waits until the page shows real content: no skeleton, no busy region, the sign-in check is over. */
async function waitReady(page) {
  await page.waitForFunction(
    () => {
      const busy = document.querySelector('.animate-shimmer, .bg-skeleton, [aria-busy="true"]');
      const main = document.querySelector('main');
      return !busy && main !== null && (main.textContent ?? '').trim().length > 20;
    },
    null,
    { timeout: 60_000, polling: 25 },
  );
  return page.evaluate(() => performance.now());
}

async function measure(page, cdp, url, cold) {
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: cold });
  if (cold) await cdp.send('Network.clearBrowserCache');
  await page.goto(url, { waitUntil: 'commit' });
  const ready = await waitReady(page);
  // a short quiet period so that late resource entries of the same render are counted
  await page.waitForTimeout(300);
  const data = await page.evaluate((readyAt) => {
    const nav = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByType('paint').find((entry) => entry.name === 'first-contentful-paint');
    const resources = performance.getEntriesByType('resource');
    const pick = (filter) => resources.filter(filter);
    const sum = (list, field) => list.reduce((total, entry) => total + (entry[field] ?? 0), 0);
    const api = pick((entry) => new URL(entry.name).pathname.startsWith('/api/') && entry.startTime <= readyAt)
      .filter((entry) => !entry.name.includes('/api/events/stream'))
      .map((entry) => ({
        path: new URL(entry.name).pathname,
        start: Math.round(entry.startTime),
        end: Math.round(entry.responseEnd),
        ms: Math.round(entry.responseEnd - entry.startTime),
      }));
    const js = pick((entry) => /\.m?js(\?|$)/.test(entry.name));
    const css = pick((entry) => /\.css(\?|$)/.test(entry.name));
    return {
      ttfb: Math.round(nav.responseStart),
      fcp: fcp ? Math.round(fcp.startTime) : null,
      dcl: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd),
      ready: Math.round(readyAt),
      api,
      jsFiles: js.length,
      jsTransferKb: Math.round(sum(js, 'transferSize') / 1024),
      jsDecodedKb: Math.round(sum(js, 'decodedBodySize') / 1024),
      cssFiles: css.length,
      cssTransferKb: Math.round(sum(css, 'transferSize') / 1024),
    };
  }, ready);
  return {
    ...data,
    apiCalls: data.api.length,
    apiChain: chainDepth(data.api),
    apiSlowest: data.api.reduce((max, call) => (call.ms > max.ms ? call : max), { ms: 0, path: '-' }),
  };
}

function summarize(runs) {
  const fields = ['ttfb', 'fcp', 'dcl', 'load', 'ready', 'apiCalls', 'apiChain', 'jsFiles', 'jsTransferKb', 'jsDecodedKb', 'cssFiles', 'cssTransferKb'];
  const out = Object.fromEntries(fields.map((field) => [field, median(runs.map((run) => run[field]))]));
  out.apiSlowestMs = median(runs.map((run) => run.apiSlowest.ms));
  out.apiSlowestPath = runs.at(-1)?.apiSlowest.path;
  out.apiPaths = [...new Set(runs.flatMap((run) => run.api.map((call) => call.path)))];
  // the waterfall of the median run by «ready», for the record
  const typical = [...runs].sort((a, b) => a.ready - b.ready)[Math.floor(runs.length / 2)];
  out.waterfall = typical ? [...typical.api].sort((a, b) => a.start - b.start) : [];
  return out;
}

function machine() {
  return {
    cpus: cpus().length,
    // always 0 on Windows: there `docker stats` (api_timing.py prints the busy containers) tells more
    loadavg: loadavg().map((value) => value.toFixed(2)).join(' '),
    freeMemGb: (freemem() / 2 ** 30).toFixed(1),
    totalMemGb: (totalmem() / 2 ** 30).toFixed(1),
  };
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
  const results = { base: BASE, runs: RUNS, profile: PROFILE, startedAt: new Date().toISOString(), machine: machine(), pages: {} };
  const byUser = new Map();
  for (const spec of PAGES) {
    const list = byUser.get(spec.user) ?? [];
    list.push(spec);
    byUser.set(spec.user, list);
  }
  for (const [user, specs] of byUser) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'uk-UA',
      timezoneId: 'Europe/Kyiv',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    if (user) await signIn(page, user);
    const throttle = PROFILES[PROFILE];
    if (throttle) {
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: throttle.latency,
        downloadThroughput: throttle.downloadThroughput,
        uploadThroughput: throttle.uploadThroughput,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle.cpu });
    }
    const gradebook = user === 'TEACHER' ? await firstGradebook(page) : null;
    for (const spec of specs) {
      if (spec.path.includes(':gradebook') && !gradebook) {
        console.warn(`skip ${spec.id}: the teacher has no gradebook`);
        continue;
      }
      const url = BASE + spec.path.replace(':gradebook', gradebook ?? '');
      const cold = [];
      const warm = [];
      for (let run = 0; run < RUNS; run++) {
        cold.push(await measure(page, cdp, url, true));
        warm.push(await measure(page, cdp, url, false));
      }
      results.pages[spec.id] = { path: spec.path, cold: summarize(cold), warm: summarize(warm) };
      const c = results.pages[spec.id].cold;
      const w = results.pages[spec.id].warm;
      console.log(
        `${spec.id.padEnd(15)} cold ready ${String(c.ready).padStart(5)} ms fcp ${String(c.fcp).padStart(5)} ` +
          `js ${c.jsFiles} files ${c.jsTransferKb} KB | warm ready ${String(w.ready).padStart(5)} ms | ` +
          `api ${w.apiCalls} calls, chain ${w.apiChain}, slowest ${w.apiSlowestMs} ms ${w.apiSlowestPath}`,
      );
    }
    await context.close();
  }
  await browser.close();
  results.machineAfter = machine();
  console.log(`machine: ${JSON.stringify(results.machine)} -> ${JSON.stringify(results.machineAfter)}`);
  if (args.json) writeFileSync(args.json, JSON.stringify(results, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
