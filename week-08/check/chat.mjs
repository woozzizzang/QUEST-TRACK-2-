// 채팅방 확인 도구
// 쓰는 법 (QUEST-TRACK-2- 폴더에서):  node week-08/check/chat.mjs
// 이 폴더를 작은 웹 서버(localhost)로 열고, 화면 없는 Edge 로 두 사람(A, B)을 따로 띄워서
// 방 만들기 · 들어가기 · 들어와 있는지 · 대화 · 오류 글을 실제 Firebase 에 대고 확인한다.
// (확인할 때마다 apps/woozzizzang/rooms 아래에 연습 방이 하나 생긴다)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const SHOTS = resolve(HERE, 'shots');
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
}).listen(8808);
const PAGE = 'http://localhost:8808/week-08/';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9334;
const edge = spawn(EDGE, ['--headless', '--disable-gpu', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${resolve(HERE, 'edge-profile')}`, 'about:blank']);

let info;
for (let i = 0; i < 50; i++) { try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch {} await sleep(200); }
const ws = new WebSocket(info.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0;
const waiting = new Map();
const logs = [];
ws.onmessage = m => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') logs.push(`[${d.sessionId?.slice(0, 4)}] 오류 ` + d.params.exceptionDetails.exception?.description);
  if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') logs.push(`[${d.sessionId?.slice(0, 4)}] ` + d.params.entry.text);
};
const send = (method, params = {}, sessionId) => new Promise(r => {
  const i = ++id; waiting.set(i, r);
  ws.send(JSON.stringify({ id: i, method, params, sessionId }));
});

// 사람(브라우저 저장소가 따로인 창) 하나, 탭 하나
const person = async () => (await send('Target.createBrowserContext')).result.browserContextId;
async function openTab(ctx, url) {
  const { targetId } = (await send('Target.createTarget', { url: 'about:blank', browserContextId: ctx })).result;
  const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })).result;
  await send('Runtime.enable', {}, sessionId); await send('Page.enable', {}, sessionId); await send('Log.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 760, deviceScaleFactor: 1, mobile: false }, sessionId);
  const tab = {
    targetId, sessionId,
    ev: async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
      return r.result?.result?.value;
    },
    until: async (expr, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await tab.ev(expr)) return Date.now() - t; } catch {} await sleep(50); } return -1; },
    go: async u => { await send('Page.navigate', { url: u }, sessionId); },
    close: () => send('Target.closeTarget', { targetId }),
    shot: async name => { const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId); await writeFile(resolve(SHOTS, name + '.png'), Buffer.from(r.result.data, 'base64')); },
  };
  if (url) { await tab.go(url); await tab.until(`document.body?.dataset.ready`, 15000); }
  return tab;
}

let pass = 0, fail = 0;
const check = (ok, what, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'} · ${what}${extra ? ' · ' + extra : ''}`); };
const people = t => t.ev(`[...document.querySelectorAll('#people li')].map(li => li.innerText.replace(/\\s+/g, ' ').trim())`);
const stateOf = (t, name) => `[...document.querySelectorAll('#people li')].find(li => li.querySelector('.who').textContent.startsWith(${JSON.stringify(name)}))?.className`;
const errText = t => t.ev(`document.getElementById('error').hidden ? '' : document.getElementById('error').textContent`);
const uidOf = t => t.ev(`(async () => (await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js')).getAuth().currentUser?.uid)()`);

try {
  const ctxA = await person(), ctxB = await person();
  const a1 = await openTab(ctxA, PAGE);
  check(await a1.ev(`document.body.dataset.ready`) === '1', 'A: 페이지를 열면 저절로 익명 로그인', await errText(a1));
  check(await a1.ev(`!document.querySelector('[type=password], input[type=email]')`), '로그인 단추·창·메일 칸이 없음');
  const uidA = await uidOf(a1);

  // ① 방 만들기
  await a1.ev(`document.getElementById('createBtn').click()`);
  await a1.until(`/^[A-Z0-9]{4}$/.test(document.getElementById('newCode').textContent)`);
  const code = await a1.ev(`document.getElementById('newCode').textContent`);
  check(/^[A-Z0-9]{4}$/.test(code), '방 만들기를 누르면 네 글자 코드가 나옴', code);
  await a1.shot('1-방만들기');

  // ② 들어가기
  await a1.ev(`document.getElementById('joinName').value='가람'; document.getElementById('joinForm').requestSubmit()`);
  check(await a1.until(`!document.getElementById('room').hidden`) >= 0, 'A: 별명 "가람" 으로 들어감', await errText(a1));

  const b = await openTab(ctxB, PAGE);
  const uidB = await uidOf(b);
  check(uidA && uidB && uidA !== uidB, 'A 와 B 는 다른 사람으로 로그인');
  await b.ev(`document.getElementById('joinCode').value='${code}'; document.getElementById('joinName').value='나래'; document.getElementById('joinForm').requestSubmit()`);
  check(await b.until(`!document.getElementById('room').hidden`) >= 0, 'B: 방 코드와 별명 "나래" 로 들어감', await errText(b));

  // ③ 들어와 있는지
  check(await a1.until(`${stateOf(a1, '나래')} === 'on'`) >= 0, 'A 화면: 나래가 들어와 있음', JSON.stringify(await people(a1)));
  check(await b.until(`${stateOf(b, '가람')} === 'on'`) >= 0, 'B 화면: 가람이 들어와 있음', JSON.stringify(await people(b)));

  // ④ 대화
  const t0 = Date.now();
  await b.ev(`document.getElementById('sendText').value='안녕 가람!'; document.getElementById('sendForm').requestSubmit()`);
  const took = await a1.until(`[...document.querySelectorAll('#messages li')].some(li => li.innerText.includes('안녕 가람!'))`);
  check(took >= 0, 'B 가 보낸 말이 A 화면에 곧바로 보임', `${Date.now() - t0}ms`);
  const metaA = await a1.ev(`document.querySelector('#messages li[data-key] .meta').innerText`);
  check(/나래/.test(metaA) && /\d/.test(metaA), '누가 보냈는지와 시각이 보임', metaA);
  await b.until(`document.querySelectorAll('#messages li[data-key]').length === 1`);
  const atA = await a1.ev(`document.querySelector('#messages time').dateTime`);
  const atB = await b.ev(`document.querySelector('#messages time').dateTime`);
  check(atA === atB, '보낸 사람과 받은 사람 화면의 시각이 같음(서버 시각)', `${atA} / ${atB}`);
  await a1.ev(`document.getElementById('sendText').value='반가워 나래'; document.getElementById('sendForm').requestSubmit()`);
  check(await b.until(`document.querySelectorAll('#messages li[data-key]').length === 2`) >= 0, 'A 가 보낸 말도 B 화면에 보임');

  // 같은 사람이 탭 두 개 → 하나 닫기
  const a2 = await openTab(ctxA, PAGE + '#' + code);
  check(await a2.until(`!document.getElementById('room').hidden`) >= 0, 'A 의 두 번째 탭: 같은 사람이라 바로 방으로 들어감');
  check(await uidOf(a2) === uidA, '같은 브라우저의 두 번째 탭은 같은 사람(uid)');
  check((await people(b)).length === 2, '사람 목록은 그대로 두 명', JSON.stringify(await people(b)));
  await sleep(800);
  await a2.close();
  await sleep(2500);
  check(await b.ev(`${stateOf(b, '가람')}`) === 'on', 'A 가 탭 하나만 닫으면 계속 들어와 있음');

  // 탭을 모두 닫으면 나감
  const tc = Date.now();
  await a1.close();
  const offMs = await b.until(`${stateOf(b, '가람')} === 'off'`, 15000);
  check(offMs >= 0, 'A 가 탭을 닫으면 B 화면에 나감으로 보임', `${Date.now() - tc}ms`);

  // 같은 브라우저로 돌아오면 같은 사람으로 다시 들어옴
  const a3 = await openTab(ctxA, PAGE + '#' + code);
  check(await uidOf(a3) === uidA, '같은 브라우저로 돌아오면 같은 사람(uid)');
  check(await b.until(`${stateOf(b, '가람')} === 'on'`) >= 0, '돌아오면 다시 들어와 있음으로 보임');
  check((await people(b)).length === 2, '돌아와도 사람이 늘어나지 않음');

  // 다른 주소로 갔다가 뒤로 가기
  const tn = Date.now();
  await b.go('about:blank');
  check(await a3.until(`${stateOf(a3, '나래')} === 'off'`, 15000) >= 0, 'B 가 다른 주소로 가면 나감으로 보임', `${Date.now() - tn}ms`);
  await send('Runtime.evaluate', { expression: 'history.back()' }, b.sessionId);
  await b.until(`document.body?.dataset.ready && !document.getElementById('room').hidden`, 15000);
  check(await a3.until(`${stateOf(a3, '나래')} === 'on'`, 15000) >= 0, 'B 가 뒤로 가서 돌아오면 다시 들어와 있음');
  check(await b.ev(`document.querySelectorAll('#messages li[data-key]').length`) === 2, '돌아온 B 화면에 지난 대화가 보임');

  // 오류 글
  await a3.ev(`(async () => { await (await import('./realtime.js')).sendMessage('가'.repeat(201)).catch(e => { const box = document.getElementById('error'); box.textContent = 'x:' + e.code; }); })()`);
  await sleep(1500);
  check(await a3.ev(`document.querySelectorAll('#messages li[data-key]').length`) === 2, '규칙에 막힌 말(201글자)은 화면에 안 보임');
  await a3.ev(`document.getElementById('error').hidden = true`);

  const c = await person();
  const x = await openTab(c, PAGE);
  await x.ev(`document.getElementById('joinCode').value='ZZZZ'; document.getElementById('joinName').value='테스트'; document.getElementById('joinForm').requestSubmit()`);
  await x.until(`!document.getElementById('error').hidden`);
  check(/방이 없어요/.test(await errText(x)), '없는 방 코드면 오류 글이 보임', await errText(x));
  await x.ev(`document.getElementById('joinCode').value='${code}'; document.getElementById('joinName').value='열한글자넘는별명입니다'; document.getElementById('joinForm').requestSubmit()`);
  await sleep(300);
  check(/1~10글자/.test(await errText(x)) && await x.ev(`document.getElementById('room').hidden`), '별명이 10글자를 넘으면 들어가지 않고 오류 글이 보임', await errText(x));

  await b.ev(`document.getElementById('sendText').value='사진용 한마디'; document.getElementById('sendForm').requestSubmit()`);
  await sleep(800);
  await a3.shot('2-방안-A');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, b.sessionId);
  await sleep(300);
  await b.shot('3-방안-B-폰');
  console.log('방 코드:', code);
} catch (e) {
  fail++; console.log('확인 도중 문제:', e.message);
}
console.log(`--- 통과 ${pass} · 실패 ${fail} ---`);
console.log('--- 브라우저 오류 ---');
console.log(logs.length ? logs.join('\n') : '없음');
ws.close(); edge.kill(); server.close();
process.exit(0);
