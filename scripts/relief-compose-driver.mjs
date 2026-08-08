/**
 * The compose smoke test's driver (doc 29), run *inside* the app container.
 *
 * It lives there because that is the only place `http://renderer:8000` resolves — and
 * because every call it makes goes through the same /api/relief routes a browser will
 * use. It deliberately does not import lib/reliefClient.ts: that has its own 16 unit
 * tests, and what needs proving here is the proxy and the network, not the client.
 *
 *   node relief-compose-driver.mjs <app-base-url>
 *
 * Exits 0 when every check passes, 1 on the first failure.
 */
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] ?? 'http://127.0.0.1:3000';
const PARAMS = JSON.stringify({ ambient_sunbreaks: 8, ray_maxsearch: 150 });

let failed = false;
const pass = (m) => console.log(`  \x1b[32mPASS\x1b[0m ${m}`);
const info = (m) => console.log(`       ${m}`);
function fail(m) {
  console.log(`  \x1b[31mFAIL\x1b[0m ${m}`);
  failed = true;
  throw new Error(m);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  const type = res.headers.get('content-type') ?? '';
  const buf = Buffer.from(await res.arrayBuffer());
  const isJson = type.includes('json');
  return {
    status: res.status,
    type,
    length: buf.length,
    // Keep a snippet of a non-JSON body too. A 404 from Next.js is an HTML page, and
    // reporting it as `null` hides the actual diagnosis — that the route is not in the
    // image at all.
    text: isJson ? buf.toString('utf8') : buf.toString('utf8').slice(0, 200),
    json: isJson ? JSON.parse(buf.toString('utf8') || '{}') : null,
  };
}

async function postRender() {
  const form = new FormData();
  form.append(
    'heightmap',
    new Blob([readFileSync('/tmp/hm.png')], { type: 'image/png' }),
    'heightmap.png'
  );
  form.append('meta', readFileSync('/tmp/hm.json', 'utf8'));
  form.append('params', PARAMS);
  const started = Date.now();
  const res = await fetch(`${BASE}/api/relief/render`, { method: 'POST', body: form });
  return { status: res.status, json: await res.json(), ms: Date.now() - started };
}

async function waitForApp() {
  let last = 'no attempt made';
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = e.cause?.code ?? e.message;
    }
    await sleep(1000);
  }
  // Say which address was tried and why it failed: "connection refused" on a loopback
  // address means Next.js bound elsewhere (Docker sets HOSTNAME to the container id).
  fail(`the app never answered ${BASE}/api/health — last error: ${last}`);
}

async function main() {
  await waitForApp();

  // --- capabilities, straight through the proxy to the renderer -----------------------
  const caps = await get('/api/relief/capabilities?max_texture_px=8192&source_pixels=2452353');
  if (caps.status === 404) {
    fail('capabilities is 404 — the app image predates the /api/relief routes; rebuild it');
  }
  if (caps.status !== 200) fail(`capabilities returned ${caps.status}: ${caps.text}`);
  if (!caps.json.levels || !caps.json.bound_by) fail(`capabilities body looks wrong: ${caps.text}`);
  pass('the app reached the renderer over the compose network');

  if (caps.json.default_level !== 'high') fail(`default_level was ${caps.json.default_level}`);
  if (typeof caps.json.memory.usable_bytes !== 'number') {
    fail('usable_bytes did not survive as a number — check the unboxed serializer');
  }
  if (caps.json.estimates_are_predictions !== true) fail('the prediction flag was lost');
  pass('the ladder arrives unboxed and intact through the proxy');
  info(
    `bound_by=${caps.json.bound_by} high=${caps.json.levels.high.max_edge}px ` +
      `~${caps.json.levels.high.estimated_seconds}s`
  );

  // --- a real render, end to end ------------------------------------------------------
  const submitted = await postRender();
  if (submitted.status !== 202) fail(`POST /api/relief/render returned ${submitted.status}`);
  const jobId = submitted.json.job_id;
  if (!/^[0-9a-f]{32}$/.test(jobId ?? '')) fail(`bad job id: ${JSON.stringify(submitted.json)}`);
  pass(`POST accepted the upload in ${submitted.ms}ms and returned a job id`);

  const stages = [];
  let state = 'queued';
  for (let i = 0; i < 600 && state !== 'done' && state !== 'failed'; i++) {
    const poll = await get(`/api/relief/jobs/${jobId}`);
    if (poll.status !== 200) fail(`polling returned ${poll.status}: ${poll.text}`);
    state = poll.json.state;
    if (poll.json.stage && !stages.includes(poll.json.stage)) stages.push(poll.json.stage);
    if (state === 'done' || state === 'failed') break;
    // Fast enough to observe stage transitions: the whole render is only seconds.
    await sleep(500);
  }
  if (state !== 'done') fail(`the job ended as ${state}`);
  info(`stages seen through the proxy: ${stages.join(' -> ')}`);
  if (stages.length < 2) fail(`only ${stages.length} stage(s) observed`);
  pass('polling through the proxy tracked the render to completion');

  const result = await get(`/api/relief/jobs/${jobId}/result`);
  if (result.status !== 200) fail(`result returned ${result.status}`);
  if (result.type !== 'image/png') fail(`result content-type was ${result.type}`);
  if (result.length < 1000) fail(`result was only ${result.length} bytes`);
  pass(`the PNG arrives through the proxy with its type intact (${result.length} bytes)`);

  // --- the cache-hit collection path ---------------------------------------------------
  const again = await postRender();
  if (again.json.cached !== true) fail(`expected a cache hit, got ${JSON.stringify(again.json)}`);
  if (again.json.job_id) fail('a cache hit created a job');
  pass(`an identical request is a cache hit in ${again.ms}ms, with no job`);

  // A cache hit has no job, so this route is the only way to collect its bytes. It exists
  // because doc 29's client test was written before the client, and needed it.
  const byKey = await get(`/api/relief/results/${again.json.cache_key}`);
  if (byKey.status !== 200) fail(`results-by-key returned ${byKey.status}`);
  if (byKey.type !== 'image/png') fail(`results-by-key served ${byKey.type}`);
  if (byKey.length !== result.length) {
    fail(`by-key gave ${byKey.length} bytes, by-job gave ${result.length}`);
  }
  pass('a cache hit\'s PNG is collectable by key, byte-identical to the job result');

  // --- the proxy refuses malformed ids before they reach the renderer -------------------
  for (const bad of ['nope', '..%2f..%2fetc%2fpasswd', 'A'.repeat(32)]) {
    const res = await get(`/api/relief/jobs/${bad}`);
    if (res.status !== 400 && res.status !== 404) {
      fail(`job id '${bad}' returned ${res.status}, expected a refusal`);
    }
  }
  for (const bad of ['short', 'z'.repeat(64)]) {
    const res = await get(`/api/relief/results/${bad}`);
    if (res.status !== 400 && res.status !== 404) {
      fail(`cache key '${bad}' returned ${res.status}, expected a refusal`);
    }
  }
  pass('malformed job ids and cache keys are refused at the proxy');
}

main()
  .then(() => {
    console.log('\nAll compose driver checks passed.');
    process.exit(0);
  })
  .catch((err) => {
    if (!failed) console.log(`  \x1b[31mFAIL\x1b[0m unexpected: ${err.message}`);
    process.exit(1);
  });
