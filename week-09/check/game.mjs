// 숫자 지우기 게임 확인 도구
// 쓰는 법 (QUEST-TRACK-2- 폴더에서):  node week-09/check/game.mjs
// 이 폴더를 작은 웹 서버(localhost)로 열고, 시험용 브라우저 두 개(A, B)를 띄워서
// 방 만들기 · 들어가기 · 들어와 있는지 · 숫자 지우기 한 판 · 한 판 더 · 구경을 실제 Firebase 에 대고 확인한다.
// 규칙: 새로 로그인하지 않는다. A 와 B 는 늘 browser-A, browser-B 폴더를 다시 써서
//       처음 한 번 만든 익명 계정 그대로 들어간다. (testers.json 에 적어 두고 매번 같은지 본다)
// (확인할 때마다 apps/woozzizzang/rooms 아래에 연습 방이 두 개 생긴다)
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
const G = t => t.ev(`({
  turn: document.getElementById('turn').textContent,
  p1: document.getElementById('seat-p1').innerText.replace(/\\s+/g, ' ').trim(),
  p2: document.getElementById('seat-p2').innerText.replace(/\\s+/g, ' ').trim(),
  gone: document.querySelectorAll('#board .cell.gone').length,
  picks: document.getElementById('picks').checkVisibility(),
  last: document.getElementById('last').textContent,
  result: document.getElementById('result').checkVisibility() ? document.getElementById('result').textContent : '',
  again: document.getElementById('againBtn').checkVisibility(),
  againInfo: document.getElementById('againInfo').hidden ? '' : document.getElementById('againInfo').textContent,
})`);
const seen = (t, sel) => t.ev(`!!document.querySelector(${JSON.stringify(sel)})?.checkVisibility()`);
const gone = (t, n, ms) => t.until(`document.querySelectorAll('#board .cell.gone').length === ${n}`, ms);
const pick = (t, n) => t.ev(`document.querySelector('#picks button[data-n="${n}"]').click()`);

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

  // ④ 숫자 지우기
  const read = path => a.ev(`(async () => {
    const { getDatabase, ref, get } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js');
    return (await get(ref(getDatabase(), 'apps/woozzizzang/rooms/${path}'))).val();
  })()`);
  const tryErase = (t, n) => t.ev(`(async () => { try { await (await import('./realtime.js')).erase(${n}); return 'ok'; } catch (e) { return 'no'; } })()`);
  const nameless = x => x.replace(' (나)', '');

  let ga = await G(a), gb = await G(b);
  check(/내 차례/.test(ga.turn) && /가람 님 차례/.test(gb.turn), '두 사람이 모이면 바로 시작: 먼저 들어온 가람 차례', `A: ${ga.turn} / B: ${gb.turn}`);
  check(nameless(ga.p1) === '가람 0' && nameless(ga.p2) === '나래 0' && nameless(gb.p1) === '가람 0' && nameless(gb.p2) === '나래 0', '점수판이 두 화면 모두 가람 0 : 0 나래', `A: ${ga.p1} | ${ga.p2} / B: ${gb.p1} | ${gb.p2}`);
  check(ga.picks && !gb.picks, '지우기 단추는 차례인 A 에게만 보임');
  check(await a.ev(`document.querySelectorAll('#board .cell').length`) === 21, '숫자판에 1~21 이 있음');
  check(await tryErase(b, 1) === 'no' && (await read(code + '/state/count')) === 0, '차례가 아닌 B 는 (코드로 억지로 해도) 못 지움');
  check(await tryErase(a, 4) === 'no' && (await read(code + '/state/count')) === 0, '한 번에 4개는 못 지움');

  await a.shot('2-시작-A');
  let t0 = Date.now();
  await pick(a, 3);
  check(await gone(b, 3) >= 0 && await gone(a, 3) >= 0, 'A 가 3개 지우면 두 화면 모두 1~3 이 지워짐', `B 화면까지 ${Date.now() - t0}ms`);
  ga = await G(a); gb = await G(b);
  check(/나래 님 차례/.test(ga.turn) && /내 차례/.test(gb.turn), '차례가 나래로 넘어감 (두 화면 같음)', `A: ${ga.turn} / B: ${gb.turn}`);
  check(/1~3/.test(ga.last) && /1~3/.test(gb.last), '누가 몇을 지웠는지 보임', `A: ${ga.last} / B: ${gb.last}`);

  // B 는 숫자판의 5 를 눌러서 4~5 (2개) 지우기. 7 은 4개라서 못 누름
  check(await b.ev(`document.querySelector('#board .cell[data-n="7"]').disabled && !document.querySelector('#board .cell[data-n="6"]').disabled`), 'B 화면: 4~6 만 누를 수 있고 7 은 못 누름');
  await b.ev(`document.querySelector('#board .cell[data-n="5"]').click()`);
  check(await gone(a, 5) >= 0, 'B 가 숫자판의 5 를 누르면 4~5 가 지워짐', `${(await G(a)).gone}`);

  // 끝까지: A3→8, B3→11, A3→14, B3→17, A3→20, B 는 21 만 남음
  const plan = [[a, 3, 8], [b, 3, 11], [a, 3, 14], [b, 3, 17], [a, 3, 20]];
  let ok = true;
  for (const [t, n, to] of plan) { await t.until(`!document.getElementById('picks').hidden`); await pick(t, n); ok = ok && (await gone(a, to) >= 0) && (await gone(b, to) >= 0); }
  check(ok, '번갈아 지워서 20 까지 지움 (두 화면 같음)', `${(await G(a)).gone} / ${(await G(b)).gone}`);
  await b.until(`!document.getElementById('picks').hidden`);
  check(await b.ev(`document.querySelector('#picks [data-n="2"]').disabled && document.querySelector('#picks [data-n="3"]').disabled`), '21 만 남으면 2개·3개 지우기는 못 누름');
  await b.shot('3-마지막-B');
  await pick(b, 1);
  await a.until(`!document.getElementById('result').hidden`, 10000);
  await b.until(`!document.getElementById('result').hidden`, 10000);
  ga = await G(a); gb = await G(b);
  check(/내가 이겼어요/.test(ga.result) && /가람 님이 이겼어요/.test(gb.result) && /나래 님이 21/.test(gb.result), '21 을 지운 나래가 짐: A "내가 이겼어요", B "가람 님이 이겼어요"', `A: ${ga.result} / B: ${gb.result}`);
  check(nameless(ga.p1) === '가람 1' && nameless(gb.p1) === '가람 1' && nameless(ga.p2) === '나래 0' && nameless(gb.p2) === '나래 0', '점수 1 : 0 이 두 화면 같음', `A: ${ga.p1} | ${ga.p2} / B: ${gb.p1} | ${gb.p2}`);
  check(ga.again && gb.again && !ga.picks && !gb.picks, '끝나면 지우기 단추 대신 "한 판 더" 가 둘 다 보임');
  check(await tryErase(a, 1) === 'no', '끝난 판에서는 더 못 지움');
  check(!(await seen(a, '#picks button')) && !(await seen(b, '#picks button')), '끝난 판에서는 지우기 단추가 눈에 안 보임');
  await a.shot('4-끝-A');
  await b.shot('4-끝-B');

  // 한 판 더: 한 명만 누르면 그대로, 둘 다 누르면 새 판 (이번엔 나래 먼저)
  await a.ev(`document.getElementById('againBtn').click()`);
  await b.until(`/가람 ✔/.test(document.getElementById('againInfo').textContent)`);
  ga = await G(a); gb = await G(b);
  check(!ga.again && gb.again && /나래 기다리는 중/.test(ga.againInfo) && /가람 ✔/.test(gb.againInfo) && ga.gone === 21, 'A 만 누르면 아직 새 판 아님 (A 는 단추가 사라지고, 두 화면에 가람 ✔)', `A: ${ga.againInfo} / B: ${gb.againInfo}`);
  await b.ev(`document.getElementById('againBtn').click()`);
  check(await gone(a, 0, 10000) >= 0 && await gone(b, 0, 10000) >= 0, '둘 다 누르면 새 판: 숫자판이 다시 1~21');
  ga = await G(a); gb = await G(b);
  check(/나래 님 차례/.test(ga.turn) && /내 차례/.test(gb.turn), '두 번째 판은 나래가 먼저', `A: ${ga.turn} / B: ${gb.turn}`);
  check(nameless(ga.p1) === '가람 1' && nameless(gb.p2) === '나래 0' && !ga.result && !gb.result, '점수는 1 : 0 그대로, 결과 글은 사라짐');

  // state 칸 확인
  const room1 = await read(code);
  check(Object.keys(room1).sort().join(',') === 'members,online,owner,state', '방에는 owner, members, online, state 칸만 있음', Object.keys(room1).sort().join(', '));
  console.log('state 칸:', JSON.stringify(room1.state));

  // 새로 고침해도 같은 자리
  await b.open(PAGE + '#' + code);
  check(await b.until(`!document.getElementById('room').hidden && /내 차례/.test(document.getElementById('turn').textContent)`) >= 0, 'B 를 새로 고침해도 같은 자리, 같은 차례');
  check(await uidOf(b) === uidB, '새로 고침해도 같은 사람(uid)');
  check(Object.keys((await read(code + '/state/players'))).length === 2, '자리는 그대로 두 개');
  check(await a.until(`${stateOf('나래')} === 'on'`, 15000) >= 0, 'A 화면: 나래가 다시 들어와 있음');

  // ⑤ 차례 시간제한 10초
  const T = t => t.ev(`({
    shown: document.getElementById('timer').checkVisibility(),
    text: document.getElementById('timerText').textContent,
    sec: Number((document.getElementById('timerText').textContent.match(/\\d+/) || [-1])[0]),
  })`);
  let ta = await T(a), tb = await T(b);
  check(ta.shown && tb.shown && Math.abs(ta.sec - tb.sec) <= 1 && ta.sec >= 1 && ta.sec <= 10, '두 화면 모두 차례 타이머가 보이고 남은 초가 같음', `A: ${ta.text} / B: ${tb.text}`);
  await sleep(1500);
  const tb2 = await T(b);
  check(tb2.sec < tb.sec, '타이머가 줄어듦', `${tb.sec}초 → ${tb2.sec}초`);
  // 나래(B) 차례에 아무것도 안 고르면 10초 뒤 가람 차례로
  const skipMs = await a.until(`/내 차례/.test(document.getElementById('turn').textContent)`, 14000);
  await b.until(`/가람 님 차례/.test(document.getElementById('turn').textContent)`, 3000);
  ga = await G(a); gb = await G(b);
  check(skipMs >= 0 && /가람 님 차례/.test(gb.turn) && ga.gone === 0 && gb.gone === 0, '10초 안에 안 고르면 상대(가람)에게 차례가 넘어감 (지운 숫자는 그대로)', `A: ${ga.turn} / B: ${gb.turn}`);
  check(/나래 님이 10초 안에 안 골라서/.test(ga.last) && /내가 10초 안에 안 골라서/.test(gb.last), '두 화면에 "10초 안에 안 골라서 차례가 넘어갔어요"', `A: ${ga.last} / B: ${gb.last}`);
  ta = await T(a); tb = await T(b);
  check(ta.sec >= 9 && Math.abs(ta.sec - tb.sec) <= 1, '넘어간 차례는 10초부터 다시', `A: ${ta.text} / B: ${tb.text}`);
  check((await read(code + '/state/skipped')) === 'p2' && typeof (await read(code + '/state/turnUntil')) === 'number', 'state 칸: skipped = p2, turnUntil 이 서버 시각으로 적힘');
  await a.shot('5-시간넘어감-A');
  // 가람도 안 고르면 다시 나래 차례
  check(await b.until(`/내 차례/.test(document.getElementById('turn').textContent)`, 14000) >= 0, '가람도 10초 안에 안 고르면 다시 나래 차례');

  // ⑥ 친구가 나갔을 때
  const P = t => t.ev(`({
    shown: document.getElementById('pause').checkVisibility(),
    who: document.getElementById('pauseWho').textContent,
    left: Number((document.getElementById('pauseLeft').textContent.match(/\\d+/) || [-1])[0]),
  })`);
  await b.until(`!document.getElementById('picks').hidden`);
  await pick(b, 2);
  check(await gone(a, 2) >= 0, '두 번째 판: 나래가 1~2 를 지움, 가람 차례');
  await sleep(4000); // 가람 차례 타이머가 몇 초 흐른 뒤에
  // B 가 나감 (다른 주소로 감)
  let tl = Date.now();
  await b.send('Page.navigate', { url: 'about:blank' });
  check(await a.until(`document.getElementById('pause').checkVisibility()`, 15000) >= 0, '나래가 나가면 A 화면에 게임이 멈춤', `${Date.now() - tl}ms`);
  let pa = await P(a);
  check(/나래 님이 나갔어요/.test(pa.who) && pa.left >= 18 && pa.left <= 20, '누가 나갔는지와 남은 시간이 보임', `${pa.who} · ${pa.left}초`);
  check(!(await seen(a, '#picks button')) && await a.ev(`[...document.querySelectorAll('#board .cell')].every(c => c.disabled)`), '멈춘 동안 A 는 단추도 숫자판도 못 누름');
  check(await tryErase(a, 1) === 'no', '멈춘 동안 (코드로 억지로 해도) 못 지움');
  const ps = await read(code + '/state/paused');
  check(ps?.seat === 'p2' && typeof ps.until === 'number', 'state 칸에 paused (나간 자리, 기다리는 끝 시각) 이 적힘', JSON.stringify(ps));
  await a.shot('6-멈춤-A');
  const tStop1 = await T(a);
  await sleep(3000);
  const pa2 = await P(a);
  check(pa2.left < pa.left, '남은 시간이 줄어듦', `${pa.left}초 → ${pa2.left}초`);
  const tStop2 = await T(a);
  check(/멈춤/.test(tStop1.text) && tStop1.text === tStop2.text && tStop1.sec <= 7, '멈춘 동안 차례 타이머도 멈춤 (3초가 지나도 그대로)', `${tStop1.text} → ${tStop2.text}`);
  check(typeof (await read(code + '/state/turnLeft')) === 'number' && !(await read(code + '/state/turnUntil')), 'state 칸: 멈추면 turnLeft 에 남은 시간을 적고 turnUntil 은 지움');
  // 20초 안에 돌아옴 → 이어서
  await b.open(PAGE + '#' + code);
  check(await a.until(`!document.getElementById('pause').checkVisibility()`, 15000) >= 0, '나래가 돌아오면 A 화면의 멈춤이 사라짐');
  check(await b.until(`!document.getElementById('room').hidden && !document.getElementById('pause').checkVisibility()`, 15000) >= 0, '돌아온 B 화면도 멈춤 없이 방으로');
  ga = await G(a); gb = await G(b);
  check(/내 차례/.test(ga.turn) && /가람 님 차례/.test(gb.turn) && ga.gone === 2 && gb.gone === 2, '하던 데서 이어서: 1~2 지워진 채로 가람 차례', `A: ${ga.turn} ${ga.gone} / B: ${gb.turn} ${gb.gone}`);
  check(!(await read(code + '/state/paused')), 'state 칸의 paused 가 지워짐');
  const tRes = await T(a);
  check(!/멈춤/.test(tRes.text) && tRes.sec >= tStop1.sec - 1 && tRes.sec <= tStop1.sec, '이어서 할 때 차례 타이머는 멈췄던 초부터 다시', `${tStop1.text} → ${tRes.text}`);
  await pick(a, 1);
  check(await gone(b, 3) >= 0, '이어서 가람이 3 을 지움 (B 화면에도)');

  // 다시 나가서 20초 동안 안 돌아옴 → 남은 사람(가람)이 이김
  tl = Date.now();
  await b.send('Page.navigate', { url: 'about:blank' });
  await a.until(`document.getElementById('pause').checkVisibility()`, 15000);
  const endMs = await a.until(`document.getElementById('result').checkVisibility()`, 30000);
  ga = await G(a);
  check(endMs >= 0 && /내가 이겼어요/.test(ga.result) && /20초 안에 돌아오지 않았어요/.test(ga.result), '20초 동안 안 돌아오면 가람이 이긴 것으로 끝남', `${((Date.now() - tl) / 1000).toFixed(1)}초 · ${ga.result}`);
  check(nameless(ga.p1) === '가람 2' && nameless(ga.p2) === '나래 0', '점수가 2 : 0 이 됨', `${ga.p1} | ${ga.p2}`);
  check(await seen(a, '#homeBtn') && !ga.again && !(await seen(a, '#pause')), '"처음 화면으로" 단추가 보이고, 한 판 더·멈춤은 안 보임');
  const st3b = await read(code + '/state');
  check(st3b.phase === 'over' && st3b.winner === 'p1' && st3b.reason === 'left' && !st3b.paused, 'state 칸: 끝남, 이긴 자리 p1, reason left', JSON.stringify({ phase: st3b.phase, winner: st3b.winner, reason: st3b.reason }));
  await a.shot('7-안돌아옴-A');
  // 늦게 돌아온 B 도 같은 결과를 봄
  await b.open(PAGE + '#' + code);
  await b.until(`document.getElementById('result').checkVisibility()`, 15000);
  gb = await G(b);
  check(/가람 님이 이겼어요/.test(gb.result) && await seen(b, '#homeBtn') && !gb.again, '늦게 돌아온 B 화면도 "가람 님이 이겼어요" 와 "처음 화면으로"', gb.result);
  check((await read(code + '/state/phase')) === 'over', '늦게 돌아와도 끝난 판은 다시 열리지 않음');
  // 처음 화면으로
  await a.ev(`document.getElementById('homeBtn').click()`);
  check(await a.until(`!document.getElementById('lobby').hidden && document.getElementById('room').hidden && location.hash === ''`) >= 0, '"처음 화면으로" 를 누르면 방 만들기·들어가기 화면');

  await sleep(400);
  await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  await b.shot('8-끝-B-폰');
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 760, deviceScaleFactor: 1, mobile: false });

  // ⑦ 세 번째 사람은 구경
  // 시험용 브라우저는 두 개뿐이라(새로 로그인하지 않기), 연습 방 하나를 더 만들어서
  // A 와 "가짜 친구" 가 두 자리를 먼저 차지한 것처럼 state 칸을 채워 두고 B 를 세 번째로 들여보낸다.
  await a.open(PAGE);
  await a.ev(`document.getElementById('createBtn').click()`);
  await a.until(`/^[A-Z0-9]{4}$/.test(document.getElementById('newCode').textContent)`);
  const code2 = await a.ev(`document.getElementById('newCode').textContent`);
  await a.ev(`document.getElementById('joinName').value='가람'; document.getElementById('joinForm').requestSubmit()`);
  await a.until(`/기다리는 중/.test(document.getElementById('turn').textContent)`);
  ga = await G(a);
  check(/기다리는 중.*1\/2/.test(ga.turn) && /빈자리/.test(ga.p2) && !ga.picks, '혼자 있으면 "친구를 기다리는 중 (1/2)", 빈자리, 단추 없음', `${ga.turn} · ${ga.p2}`);
  await a.ev(`(async () => {
    const { getDatabase, ref, update } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js');
    await update(ref(getDatabase(), 'apps/woozzizzang/rooms/${code2}/state'), {
      'players/p2': { uid: 'test-friend', name: '친구' }, phase: 'playing', count: 0, turn: 'p2', starter: 'p2', score: { p1: 0, p2: 0 }, round: 1 });
  })()`);
  await b.open(PAGE);
  await b.ev(`document.getElementById('joinCode').value='${code2}'; document.getElementById('joinName').value='나래'; document.getElementById('joinForm').requestSubmit()`);
  await b.until(`!document.getElementById('room').hidden && /차례/.test(document.getElementById('turn').textContent)`);
  gb = await G(b);
  check(/친구 님 차례.*구경 중/.test(gb.turn) && !gb.picks, '세 번째로 들어온 B: "구경 중", 지우기 단추 없음', gb.turn);
  check(await b.ev(`[...document.querySelectorAll('#board .cell')].every(c => c.disabled)`), '구경하는 사람은 숫자판도 못 누름');
  check(!(await seen(b, '#picks button')), '구경하는 사람 화면에 지우기 단추가 눈에 안 보임');
  check(await b.ev(`[...document.querySelectorAll('#people .who')].every(w => w.getBoundingClientRect().height < 30)`), '사람 목록 이름이 한 줄로 보임 (세로로 꺾이지 않음)');
  check(await b.until(`${stateOf('나래')} === 'on' && [...document.querySelectorAll('#people li')].find(li => li.textContent.includes('나래')).textContent.includes('구경')`) >= 0, '사람 목록에 나래는 "구경", 가람은 "선수"', JSON.stringify(await people(b)));
  await b.ev(`(async () => { try { await (await import('./realtime.js')).erase(1); } catch {} })()`);
  const st2 = await read(code2 + '/state');
  check(st2.count === 0 && st2.players.p1.uid === uidA && st2.players.p2.uid === 'test-friend' && !st2.players.p3, '구경하는 사람은 (코드로 억지로 해도) 못 지우고 자리도 안 생김');
  await b.shot('9-구경-B');
  console.log('방 코드:', code, '/ 구경 시험 방:', code2);
} catch (e) {
  fail++; console.log('확인 도중 문제:', e.message);
}
console.log(`--- 통과 ${pass} · 실패 ${fail} ---`);
console.log('--- 브라우저 오류 ---');
console.log(logs.length ? logs.join('\n') : '없음');
edges.forEach(e => e.kill()); server.close();
process.exit(0);
