// 주고받는 코드는 모두 이 파일에 모아 둔다.
// (익명 로그인 · 방 만들기 · 들어가기 · 들어와 있는지 · 숫자 지우기 게임)
// week-08 의 realtime.js 에서 방 만들기·들어가기·들어와 있는지만 가져오고 대화는 뺐다.
// 두 사람이 함께 쓰는 게임 값은 apps/woozzizzang/rooms/<방 코드>/state 칸에만 둔다.
// 보안 규칙(database.rules.json)은 선생님이 게시한 것이라 고치지 않는다.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, get, set, push, remove, onValue, onDisconnect,
  runTransaction, goOffline, goOnline,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

// 선생님이 우리 반에 만들어 준 프로젝트 (공개해도 되는 이름표)
const firebaseConfig = {
  apiKey: "AIzaSyBHAxOD0IbfXH7YK6uY4gI8bxf7dS3gszE",
  authDomain: "quest08-realtime-test.firebaseapp.com",
  databaseURL: "https://quest08-realtime-test-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "quest08-realtime-test",
  storageBucket: "quest08-realtime-test.firebasestorage.app",
  messagingSenderId: "318241573036",
  appId: "1:318241573036:web:ef37549ffaf0fe5adb7709"
};

// 반 친구들과 같이 쓰는 데이터베이스라서 내 방은 모두 내 GitHub 아이디 아래에 만든다.
const APP_ID = 'woozzizzang';
const ROOMS = `apps/${APP_ID}/rooms`;

export const NAME_MAX = 10;              // 규칙: 별명 1~10글자
export const LAST = 21;                  // 1 부터 21 까지. 21 을 지운 사람이 진다
export const MAX_PICK = 3;               // 한 번에 1~3개
export const WAIT_MS = 20000;            // 게임 중에 친구가 나가면 20초 기다린다
export const TURN_MS = 10000;            // 한 차례에 10초. 안 고르면 상대에게 차례가 넘어간다
export const CODE_RE = /^[A-Z0-9]{4}$/;  // 규칙: 방 코드는 대문자·숫자 네 글자

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

let me = null;   // 로그인한 사람 (익명)
let room = null; // 지금 들어가 있는 방

// 서버 시각 = 내 컴퓨터 시각 + 차이. 두 화면이 같은 "남은 시간" 을 보도록 서버 시각으로 잰다.
let serverOffset = 0;
onValue(ref(db, '.info/serverTimeOffset'), s => { serverOffset = s.val() || 0; });
export const serverNow = () => Date.now() + serverOffset;

// ── 로그인 ───────────────────────────────────────────
// 같은 브라우저로 돌아오면 저장된 익명 계정을 그대로 쓰고, 없을 때만 새로 만든다.
export function login() {
  return new Promise((resolve, reject) => {
    const stop = onAuthStateChanged(auth, user => {
      if (user) { stop(); me = user; resolve(user.uid); return; }
      signInAnonymously(auth).catch(e => { stop(); reject(e); });
    }, e => { stop(); reject(e); });
  });
}

// ── 방 만들기 ────────────────────────────────────────
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 O·0·I·1 은 뺌
const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => CODE_CHARS[n % CODE_CHARS.length]).join('');

export async function createRoom() {
  for (let i = 0; i < 10; i++) {
    const code = newCode();
    const ownerRef = ref(db, `${ROOMS}/${code}/owner`);
    if ((await get(ownerRef)).exists()) continue; // 이미 있는 방 코드면 다시 뽑기
    try {
      await set(ownerRef, me.uid);
      return code;
    } catch (e) {
      if (!isDenied(e)) throw e; // 그 사이 누가 같은 코드를 가져갔으면 다시 뽑기
    }
  }
  throw new Error('빈 방 코드를 찾지 못했어요. 한 번 더 눌러 주세요.');
}

// ── 들어가기 ─────────────────────────────────────────
// 이 방에 이미 들어온 적이 있으면 그때 별명을, 아니면 null 을 준다.
export async function myNameIn(code) {
  try {
    return (await get(ref(db, `${ROOMS}/${code}/members/${me.uid}/name`))).val();
  } catch (e) {
    if (isDenied(e)) return null; // 아직 멤버가 아니면 읽을 수 없음
    throw e;
  }
}

// view: { people(list), game(model), error(e) } 화면을 그리는 함수들
export async function joinRoom(code, name, view) {
  leaveRoom();
  const base = `${ROOMS}/${code}`;
  if (!(await get(ref(db, `${base}/owner`))).exists()) {
    throw new Error(`"${code}" 방이 없어요. 방 코드를 다시 확인해 주세요.`);
  }
  await set(ref(db, `${base}/members/${me.uid}`), { name });

  const r = room = {
    code, name, base, view,
    stops: [],
    members: {}, online: {}, state: {},
    onlineReady: false,  // online 칸을 한 번이라도 받았는지 (받기 전에는 "나갔다" 고 판단하지 않음)
    judging: false,      // 멈춤·이어하기·시간 끝 처리를 서버에 보내는 중
    seen: new Set(),     // 이 방에서 한 번이라도 들어와 있는 걸 본 사람 (막 들어오는 중인 친구를 "나갔다" 고 보지 않으려고)
    conn: null,          // 이 탭의 "들어와 있어요" 표시
    pendingConn: null,   // 서버가 아직 받아 주지 않은 내 표시
  };
  const fail = e => view.error(e);

  r.stops.push(onValue(ref(db, `${base}/members`), s => { r.members = s.val() || {}; drawPeople(r); }, fail));
  r.stops.push(onValue(ref(db, `${base}/online`), s => { r.online = s.val() || {}; r.onlineReady = true; drawPeople(r); judge(r); }, fail));

  // 게임 값은 모두 state 칸 하나에 있다. (어떤 값이 있는지는 아래 "게임" 부분에 적어 둠)
  r.stops.push(onValue(ref(db, `${base}/state`), s => {
    if (room !== r) return;
    r.state = s.val() || {};
    drawGame(r);
    drawPeople(r);
    judge(r);
  }, fail));

  // 기다리는 20초, 차례 10초가 끝났는지 0.25초마다 본다.
  const tick = setInterval(() => judge(r), 250);
  r.stops.push(() => clearInterval(tick));

  // 서버와 이어질 때마다(처음 · 끊겼다 다시 · 돌아왔을 때) 이 탭의 표시를 새로 단다.
  r.stops.push(onValue(ref(db, '.info/connected'), s => { if (s.val() === true) markOnline(r); }));

  await takeSeat(r);
}

// 탭마다 online/<내 uid>/<탭 번호> 를 하나씩 단다. 탭이 닫히면 서버가 그 탭 것만 지운다.
// 그래서 탭이 하나라도 남아 있으면 계속 들어와 있는 것으로 보인다.
async function markOnline(r) {
  const conn = push(ref(db, `${r.base}/online/${me.uid}`));
  r.conn = conn;
  r.pendingConn = conn.key;
  try {
    await onDisconnect(conn).remove();
    await set(conn, true);
  } catch (e) {
    r.view.error(e);
  } finally {
    if (r.pendingConn === conn.key) r.pendingConn = null;
    drawPeople(r);
    judge(r);
  }
}

export function leaveRoom() {
  if (!room) return;
  room.stops.forEach(stop => stop());
  if (room.conn) { onDisconnect(room.conn).cancel(); remove(room.conn); }
  room = null;
}

// 탭을 닫거나, 뒤로 가거나, 다른 주소로 가면 곧바로 끊어서 나간 것으로 보이게 한다.
addEventListener('pagehide', () => {
  if (room?.conn) remove(room.conn);
  goOffline(db);
});
addEventListener('pageshow', e => { if (e.persisted) goOnline(db); });

// ── 게임: 숫자 지우기 ────────────────────────────────
// 1 부터 21 까지 차례대로, 한 번에 1~3개씩 지운다. 21 을 지운 사람이 진다.
// state 칸 (두 사람이 함께 쓰는 값은 모두 여기에만 둔다)
//   players : { p1: { uid, name }, p2: { uid, name } }  자리 두 개. 먼저 들어온 두 사람
//   phase   : 'waiting' | 'playing' | 'over'           기다리는 중 / 하는 중 / 끝남
//   count   : 0~21                                     지금까지 지운 마지막 숫자 (0 은 아직 안 지움)
//   turn    : 'p1' | 'p2'                              지금 차례
//   starter : 'p1' | 'p2'                              이번 판을 먼저 시작한 자리 (다음 판은 반대쪽이 먼저)
//   last    : { seat, from, to }                       바로 앞에 누가 몇부터 몇까지 지웠는지
//   winner  : 'p1' | 'p2'                              이긴 자리 (끝났을 때만)
//   score   : { p1, p2 }                               이긴 판 수
//   again   : { p1: true, p2: true }                   "한 판 더" 를 누른 자리 (끝났을 때만)
//   round   : 1, 2, 3 …                                몇 번째 판
//   paused  : { seat, until }                          게임 중에 나간 자리와, 그때까지 기다리는 서버 시각 (나갔을 때만)
//   reason  : 'left'                                   나간 친구가 20초 안에 안 돌아와서 끝났을 때만
//   turnUntil : 서버 시각                               이번 차례가 끝나는 시각 (10초 시간제한)
//   turnLeft  : 0~10000 (ms)                            멈춘 동안 이번 차례에 남아 있던 시간 (멈췄을 때만)
//   skipped   : 'p1' | 'p2'                             바로 앞 차례에 시간 안에 안 골라서 넘어간 자리
// 모든 바꾸기는 트랜잭션으로 하고 applyLocally: false 라서, 서버가 받아 준 뒤에만 화면이 바뀐다.
const SEATS = ['p1', 'p2'];
const other = seat => (seat === 'p1' ? 'p2' : 'p1');
const seatOf = (st, uid) => SEATS.find(s => st?.players?.[s]?.uid === uid) || null;
const stateRef = r => ref(db, `${r.base}/state`);

// 들어오면 빈자리에 앉는다. 두 자리가 다 차는 순간 첫 판이 시작된다. 세 번째부터는 구경.
async function takeSeat(r) {
  await runTransaction(stateRef(r), st => {
    if (!st?.players) st = {}; // 자리가 없으면(새 방이거나 예전 게임 값) 처음부터
    if (seatOf(st, me.uid)) return; // 이미 내 자리가 있음
    const empty = SEATS.find(s => !st.players?.[s]);
    if (!empty) return; // 두 자리가 다 참: 구경
    st.players = { ...st.players, [empty]: { uid: me.uid, name: r.name } };
    if (st.players.p1 && st.players.p2) {
      Object.assign(st, { phase: 'playing', count: 0, turn: 'p1', starter: 'p1', score: { p1: 0, p2: 0 }, round: 1,
        turnUntil: serverNow() + TURN_MS });
    } else {
      st.phase = 'waiting';
    }
    return st;
  }, { applyLocally: false });
}

// 내 차례에 n 개(1~3) 지우기
export async function erase(n) {
  const r = room;
  if (!r) throw new Error('먼저 방에 들어가 주세요.');
  if (!(Number.isInteger(n) && n >= 1 && n <= MAX_PICK)) throw new Error(`한 번에 1~${MAX_PICK}개만 지울 수 있어요.`);
  const res = await runTransaction(stateRef(r), st => {
    const seat = seatOf(st, me.uid);
    if (!st || st.phase !== 'playing' || !seat || st.turn !== seat) return; // 내 차례가 아님
    if (st.paused) return; // 친구가 나가서 멈춘 동안에는 못 지움
    const from = st.count + 1, to = st.count + n;
    if (to > LAST) return; // 21 을 넘어서 지울 수는 없음
    st.count = to;
    st.last = { seat, from, to };
    st.skipped = null;
    if (to === LAST) {            // 21 을 지웠으면 내가 짐
      st.phase = 'over';
      st.winner = other(seat);
      st.score = { ...st.score, [st.winner]: (st.score?.[st.winner] || 0) + 1 };
      st.turn = null;
      st.turnUntil = null;
    } else {
      st.turn = other(seat);
      st.turnUntil = serverNow() + TURN_MS; // 상대 차례 10초 새로 시작
    }
    return st;
  }, { applyLocally: false });
  if (!res.committed) throw new Error('지금은 지울 수 없어요. (내 차례인지 확인해 주세요)');
}

// 끝난 뒤 "한 판 더". 두 사람이 다 누르면 새 판이 시작된다. (이번엔 지난 판 반대쪽이 먼저)
export async function again() {
  const r = room;
  if (!r) throw new Error('먼저 방에 들어가 주세요.');
  await runTransaction(stateRef(r), st => {
    const seat = seatOf(st, me.uid);
    if (!st || st.phase !== 'over' || !seat || st.again?.[seat]) return;
    if (st.reason === 'left') return; // 친구가 안 돌아와서 끝난 판은 한 판 더가 없음 (처음 화면으로)
    st.again = { ...st.again, [seat]: true };
    if (st.again.p1 && st.again.p2) {
      const starter = other(st.starter || 'p2');
      Object.assign(st, { phase: 'playing', count: 0, turn: starter, starter, round: (st.round || 1) + 1,
        last: null, winner: null, again: null, reason: null, paused: null,
        turnUntil: serverNow() + TURN_MS, turnLeft: null, skipped: null });
    }
    return st;
  }, { applyLocally: false });
}

// ── 친구가 나갔을 때 · 차례 시간제한 ──────────────────
// 차례마다 10초(turnUntil). 시간이 지나면 선수 누구든 먼저 본 쪽이 차례를 상대에게 넘긴다(skipped).
// 게임이 멈추면 남은 시간을 turnLeft 에 적어 두고, 이어서 할 때 거기부터 다시 센다.
// 게임 중에 선수 한 명의 탭이 모두 닫히면(online 칸에서 사라지면) 남은 선수가 state.paused 를 적어 게임을 멈춘다.
//  · 20초 안에 돌아오면 (누구든 먼저 본 선수가) paused 를 지워서 하던 데서 이어 한다.
//  · 20초가 지나도 안 돌아오면 남은 선수가 자기가 이긴 것으로 끝낸다 (reason: 'left').
// 구경하는 사람은 아무것도 적지 않고 보기만 한다.
function isOnline(r, uid) {
  return Object.keys(r.online[uid] || {}).some(k => !(uid === me.uid && k === r.pendingConn));
}

async function judge(r) {
  if (room !== r || r.judging || !r.onlineReady) return;
  const st = r.state;
  const mySeat = seatOf(st, me.uid);
  if (!mySeat || st.phase !== 'playing') return;
  const uidOf = seat => st.players?.[seat]?.uid;
  for (const seat of SEATS) if (uidOf(seat) && isOnline(r, uidOf(seat))) r.seen.add(uidOf(seat));

  let change = null;
  if (st.paused) {
    const pausedSeat = st.paused.seat;
    if (isOnline(r, uidOf(pausedSeat))) {
      change = s => {                                                                                    // 돌아옴 → 이어서
        if (s?.paused?.seat !== pausedSeat) return;
        s.paused = null;
        s.turnUntil = serverNow() + (typeof s.turnLeft === 'number' ? s.turnLeft : TURN_MS); // 멈췄던 시간부터 다시
        s.turnLeft = null;
        return s;
      };
    } else if (pausedSeat !== mySeat && serverNow() >= st.paused.until) {
      change = s => {                                                                                    // 시간 끝 → 내가 이김
        if (s?.phase !== 'playing' || s.paused?.seat !== pausedSeat || serverNow() < s.paused.until) return;
        Object.assign(s, { phase: 'over', winner: mySeat, reason: 'left', turn: null, paused: null, turnUntil: null, turnLeft: null });
        s.score = { ...s.score, [mySeat]: (s.score?.[mySeat] || 0) + 1 };
        return s;
      };
    }
  } else {
    const opp = other(mySeat);
    if (r.seen.has(uidOf(opp)) && !isOnline(r, uidOf(opp))) {
      change = s => {                                                                                    // 친구가 나감 → 멈춤
        if (s?.phase !== 'playing' || s.paused) return;
        s.paused = { seat: opp, until: serverNow() + WAIT_MS };
        // 차례 타이머도 멈춤: 남아 있던 시간을 적어 두고 끝 시각은 지움
        s.turnLeft = typeof s.turnUntil === 'number' ? Math.max(0, Math.min(TURN_MS, s.turnUntil - serverNow())) : TURN_MS;
        s.turnUntil = null;
        return s;
      };
    } else if (typeof st.turnUntil !== 'number') {
      change = s => {                                                                                    // 타이머가 없는 판(예전 판) → 지금부터 10초
        if (s?.phase !== 'playing' || s.paused || typeof s.turnUntil === 'number') return;
        s.turnUntil = serverNow() + TURN_MS;
        return s;
      };
    } else if (serverNow() >= st.turnUntil) {
      const until = st.turnUntil, turn = st.turn;
      change = s => {                                                                                    // 10초 안에 안 고름 → 상대 차례
        if (s?.phase !== 'playing' || s.paused || s.turnUntil !== until || s.turn !== turn) return;
        s.skipped = turn;
        s.turn = other(turn);
        s.turnUntil = serverNow() + TURN_MS;
        return s;
      };
    }
  }
  if (!change) return;
  r.judging = true;
  try {
    await runTransaction(stateRef(r), change, { applyLocally: false });
  } catch (e) {
    r.view.error(e);
  } finally {
    r.judging = false;
  }
}

// ── 화면에 넘겨줄 값 (서버가 받아 준 값만) ───────────
function drawPeople(r) {
  if (room !== r) return;
  const list = Object.entries(r.members).map(([uid, m]) => {
    const tabs = Object.keys(r.online[uid] || {}).filter(k => !(uid === me.uid && k === r.pendingConn));
    const seat = seatOf(r.state, uid);
    return { uid, name: m?.name ?? '?', online: tabs.length > 0, me: uid === me.uid, role: seat ? '선수' : '구경' };
  });
  list.sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name, 'ko'));
  r.view.people(list);
}

// state 를 화면에서 쓰기 쉬운 모양으로 바꿔서 넘긴다.
function drawGame(r) {
  if (room !== r) return;
  const st = r.state;
  const mySeat = seatOf(st, me.uid);
  const player = seat => st.players?.[seat] ? {
    seat, name: st.players[seat].name, score: st.score?.[seat] || 0,
    me: seat === mySeat, turn: st.phase === 'playing' && st.turn === seat, again: !!st.again?.[seat],
  } : null;
  const nameOf = seat => st.players?.[seat]?.name ?? '?';
  r.view.game({
    phase: st.phase || 'waiting',
    count: typeof st.count === 'number' ? st.count : 0,
    players: SEATS.map(player),
    mySeat,
    spectator: !mySeat && !!(st.players?.p1 && st.players?.p2),
    myTurn: st.phase === 'playing' && !st.paused && !!mySeat && st.turn === mySeat,
    turnName: st.turn ? nameOf(st.turn) : null,
    last: st.last ? { ...st.last, name: nameOf(st.last.seat), me: st.last.seat === mySeat } : null,
    winner: st.winner ? { seat: st.winner, name: nameOf(st.winner), me: st.winner === mySeat } : null,
    loser: st.winner ? { name: nameOf(other(st.winner)) } : null,
    paused: st.paused && st.phase === 'playing' ? { name: nameOf(st.paused.seat), until: st.paused.until, me: st.paused.seat === mySeat } : null,
    reason: st.reason || null,
    turnUntil: typeof st.turnUntil === 'number' ? st.turnUntil : null,
    turnLeft: typeof st.turnLeft === 'number' ? st.turnLeft : null,
    skipped: st.skipped ? { name: nameOf(st.skipped), me: st.skipped === mySeat } : null,
    round: st.round || 1,
  });
}

// ── 오류를 알아듣기 쉬운 글로 ────────────────────────
function isDenied(e) {
  return /permission.denied/i.test(`${e?.code} ${e?.message}`);
}

export function explain(e) {
  const code = String(e?.code || '');
  const text = String(e?.message || e || '');
  if (code === 'auth/operation-not-allowed') return '익명 로그인이 켜져 있지 않아요. 선생님께 알려 주세요.';
  if (code === 'auth/network-request-failed') return '인터넷에 이어지지 않아 로그인하지 못했어요. 연결을 확인하고 새로 고침해 주세요.';
  if (code.startsWith('auth/')) return `로그인하지 못했어요. (${code})`;
  if (isDenied(e)) return '보안 규칙에 막혔어요. 방 코드와 별명(1~10글자)을 확인해 주세요.';
  return text || '알 수 없는 문제가 생겼어요.';
}
