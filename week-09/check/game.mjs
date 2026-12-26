// +1 게임 확인 도구
// 쓰는 법 (QUEST-TRACK-2- 폴더에서):  node week-09/check/game.mjs
// 이 폴더를 작은 웹 서버(localhost)로 열고, 시험용 브라우저 두 개(A, B)를 띄워서
// 방 만들기 · 들어가기 · 들어와 있는지 · +1 을 실제 Firebase 에 대고 확인한다.
// 규칙: 새로 로그인하지 않는다. A 와 B 는 늘 browser-A, browser-B 폴더를 다시 써서
//       처음 한 번 만든 익명 계정 그대로 들어간다. (testers.json 에 적어 두고 매번 같은지 본다)
// (확인할 때마다 apps/woozzizzang/rooms 아래에 연습 방이 하나 생긴다)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const SHOTS = resolve(HERE, 'shots');
const TESTERS = resolve(HERE, 'testers.json');
await mkdir(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = resolve(ROOT, '.' + (p.endsWith('/') ? p + 'index.html' : p));
    if (!file.startsWith(ROOT)) throw 0;
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(8809);
const PAGE = 'http://localhost:8809/week-09/';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const logs = [];
const edges = [];

// 시험용 브라우저 하나 = Edge 하나 + 늘 같은 폴더
async function browser(label, port) {
  const edge = spawn(EDGE, ['--headless', '--disable-gpu', `--remote-debugging-port=${port}`,
    `--user-data-dir=${resolve(HERE, 'browser-' + label)}`, 'about:blank']);
  edges.push(edge);
  let info;
  for (let i = 0; i < 50; i++) { try { info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch {} await sleep(200); }
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0;
  const waiting = new Map();
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') logs.push(`[${label}] 오류 ` + d.params.exceptionDetails.exception?.description);
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') logs.push(`[${label}] ` + d.params.entry.text);
  };
  const send = (method, params = {}, sessionId) => new Promise(r => {
    const i = ++id; waiting.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })).result;
  const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })).result;
  await send('Runtime.enable', {}, sessionId); await send('Page.enable', {}, sessionId); await send('Log.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 760, deviceScaleFactor: 1, mobile: false }, sessionId);
  const tab = {
    label, ws,
    send: (m, p) => send(m, p, sessionId),
    ev: async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
      return r.result?.result?.value;
    },
    until: async (expr, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await tab.ev(expr)) return Date.now() - t; } catch {} await sleep(50); } return -1; },
    open: async u => { await send('Page.navigate', { url: u }, sessionId); await sleep(300); await tab.until(`document.body?.dataset.ready`, 15000); },
    shot: async name => { const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId); await writeFile(resolve(SHOTS, name + '.png'), Buffer.from(r.result.data, 'base64')); },
  };
  return tab;
}

let pass = 0, fail = 0;
const check = (ok, what, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'} · ${what}${extra ? ' · ' + extra : ''}`); };
const people = t => t.ev(`[...document.querySelectorAll('#people li')].map(li => li.innerText.replace(/\\s+/g, ' ').trim())`);
const stateOf = name => `[...document.querySelectorAll('#people li')].find(li => li.querySelector('.who').textContent.startsWith(${JSON.stringify(name)}))?.className`;
const errText = t => t.ev(`document.getElementById('error').hidden ? '' : document.getElementById('error').textContent`);
const uidOf = t => t.ev(`(async () => (await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js')).getAuth().currentUser?.uid)()`);
const countOf = t => t.ev(`document.getElementById('count').textContent`);
const click = (t, n = 1) => t.ev(`for (let i = 0; i < ${n}; i++) document.getElementById('plusBtn').click()`);
const showsCount = (t, n, ms) => t.until(`document.getElementById('count').textContent === '${n}'`, ms);

try {
  const a = await browser('A', 9341);
  const b = await browser('B', 9342);
  await a.open(PAGE);
  await b.open(PAGE);
  check(await a.ev(`document.body.dataset.ready`) === '1', 'A: 페이지를 열면 로그인됨', await errText(a));
  check(await b.ev(`document.body.dataset.ready`) === '1', 'B: 페이지를 열면 로그인됨', await errText(b));
  const uidA = await uidOf(a), uidB = await uidOf(b);
  check(uidA && uidB && uidA !== uidB, 'A 와 B 는 다른 사람');

  // 새로 로그인하지 않았는지: 지난번에 적어 둔 사람과 같은지 본다
  let before = null;
  try { before = JSON.parse(await readFile(TESTERS, 'utf8')); } catch {}
  if (before) {
    check(before.A === uidA && before.B === uidB, '지난번과 같은 시험용 계정 그대로 (새로 로그인 안 함)');
  } else {
    await writeFile(TESTERS, JSON.stringify({ A: uidA, B: uidB }, null, 2));
    console.log('(처음 실행: 시험용 계정 A, B 를 testers.json 에 적어 둠. 다음부터는 이 둘만 씀)');
  }

  // ① 방 만들기 (A)
  await a.ev(`document.getElementById('createBtn').click()`);
  await a.until(`/^[A-Z0-9]{4}$/.test(document.getElementById('newCode').textContent)`);
  const code = await a.ev(`document.getElementById('newCode').textContent`);
  check(/^[A-Z0-9]{4}$/.test(code), '방 만들기를 누르면 네 글자 코드가 나옴', code);
  await a.shot('1-방만들기');

  // ② 들어가기
  await a.ev(`document.getElementById('joinName').value='가람'; document.getElementById('joinForm').requestSubmit()`);
  check(await a.until(`!document.getElementById('room').hidden`) >= 0, 'A: 별명 "가람" 으로 들어감', await errText(a));
  await b.ev(`document.getElementById('joinCode').value='${code}'; document.getElementById('joinName').value='나래'; document.getElementById('joinForm').requestSubmit()`);
  check(await b.until(`!document.getElementById('room').hidden`) >= 0, 'B: 방 코드와 별명 "나래" 로 들어감', await errText(b));
  check(await a.ev(`!document.getElementById('messages') && !document.getElementById('sendForm')`), '채팅(대화 칸·보내기)은 없음');

  // ③ 들어와 있는지
  check(await a.until(`${stateOf('나래')} === 'on'`) >= 0, 'A 화면: 나래가 들어와 있음', JSON.stringify(await people(a)));
  check(await b.until(`${stateOf('가람')} === 'on'`) >= 0, 'B 화면: 가람이 들어와 있음', JSON.stringify(await people(b)));

  // ④ 큰 숫자와 +1
  check(await showsCount(a, 0) >= 0 && await showsCount(b, 0) >= 0, '처음 숫자는 두 화면 모두 0', `${await countOf(a)} / ${await countOf(b)}`);
  const fontPx = await a.ev(`parseFloat(getComputedStyle(document.getElementById('count')).fontSize)`);
  check(fontPx >= 80, '숫자가 크게 보임', `${fontPx}px`);
  check(await a.ev(`document.getElementById('plusBtn').textContent`) === '+1', '"+1" 버튼이 보임');

  let t0 = Date.now();
  await click(a);
  check(await showsCount(b, 1) >= 0 && await showsCount(a, 1) >= 0, 'A 가 누르면 두 화면 모두 1', `B 화면까지 ${Date.now() - t0}ms`);
  t0 = Date.now();
  await click(b);
  check(await showsCount(a, 2) >= 0 && await showsCount(b, 2) >= 0, 'B 가 누르면 두 화면 모두 2', `A 화면까지 ${Date.now() - t0}ms`);

  // 둘이 동시에 마구 누르기: A 5번 + B 5번 → 12
  await Promise.all([click(a, 5), click(b, 5)]);
  const okA = await showsCount(a, 12, 15000), okB = await showsCount(b, 12, 15000);
  check(okA >= 0 && okB >= 0, '둘이 동시에 5번씩 눌러도 하나도 안 빠지고 두 화면 모두 12', `${await countOf(a)} / ${await countOf(b)}`);

  // 게임 값이 state 칸에 있는지 (서버에서 직접 읽어 봄)
  const server = await a.ev(`(async () => {
    const { getDatabase, ref, get } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js');
    const s = (await get(ref(getDatabase(), 'apps/woozzizzang/rooms/${code}'))).val();
    return { count: s?.state?.count, keys: Object.keys(s || {}).sort() };
  })()`);
  check(server.count === 12, '서버의 state/count 도 12', JSON.stringify(server));
  check(!server.keys.includes('messages') && !server.keys.includes('count'), '게임 값은 state 칸에만 있음', server.keys.join(', '));

  // 같은 브라우저로 다시 열면 같은 사람으로 같은 숫자를 봄
  await b.open(PAGE + '#' + code);
  check(await b.until(`!document.getElementById('room').hidden`) >= 0, 'B 를 새로 고침하면 바로 방으로 돌아옴');
  check(await uidOf(b) === uidB, '새로 고침해도 같은 사람(uid)');
  check(await showsCount(b, 12) >= 0, '돌아온 B 화면도 12', await countOf(b));
  check(await a.until(`${stateOf('나래')} === 'on'`, 15000) >= 0, 'A 화면: 나래가 다시 들어와 있음');
  check((await people(a)).length === 2, '사람은 그대로 두 명', JSON.stringify(await people(a)));

  await sleep(500);
  await a.shot('2-방안-A');
  await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  await b.shot('3-방안-B-폰');
  console.log('방 코드:', code);
} catch (e) {
  fail++; console.log('확인 도중 문제:', e.message);
}
console.log(`--- 통과 ${pass} · 실패 ${fail} ---`);
console.log('--- 브라우저 오류 ---');
console.log(logs.length ? logs.join('\n') : '없음');
edges.forEach(e => e.kill()); server.close();
process.exit(0);
