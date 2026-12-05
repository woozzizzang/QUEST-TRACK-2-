// 주고받는 코드는 모두 이 파일에 모아 둔다.
// (익명 로그인 · 방 만들기 · 들어가기 · 들어와 있는지 · 대화)
// 주고받는 값은 Realtime Database 의 apps/woozzizzang/rooms/<방 코드> 아래에 둔다.
// 보안 규칙(database.rules.json)은 선생님이 게시한 것이라 고치지 않는다.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, get, set, push, remove, query, orderByKey, limitToLast,
  onValue, onChildAdded, onChildChanged, onChildRemoved, onDisconnect,
  serverTimestamp, goOffline, goOnline,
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

export const NAME_MAX = 10;   // 규칙: 별명 1~10글자
export const TEXT_MAX = 200;  // 규칙: 말 1~200글자
export const CODE_RE = /^[A-Z0-9]{4}$/; // 규칙: 방 코드는 대문자·숫자 네 글자

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

let me = null;   // 로그인한 사람 (익명)
let room = null; // 지금 들어가 있는 방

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

// view: { people(list), messages(list), error(e) } 화면을 그리는 함수들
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
    members: {}, online: {}, messages: new Map(),
    conn: null,               // 이 탭의 "들어와 있어요" 표시
    pendingConn: null,        // 서버가 아직 받아 주지 않은 내 표시
    pendingMsgs: new Set(),   // 서버가 아직 받아 주지 않은 내 말
  };
  const fail = e => view.error(e);

  r.stops.push(onValue(ref(db, `${base}/members`), s => { r.members = s.val() || {}; drawPeople(r); }, fail));
  r.stops.push(onValue(ref(db, `${base}/online`), s => { r.online = s.val() || {}; drawPeople(r); }, fail));

  const recent = query(ref(db, `${base}/messages`), orderByKey(), limitToLast(100));
  const keep = s => { r.messages.set(s.key, s.val()); drawMessages(r); };
  r.stops.push(onChildAdded(recent, keep, fail));
  r.stops.push(onChildChanged(recent, keep, fail));
  r.stops.push(onChildRemoved(recent, s => { r.messages.delete(s.key); drawMessages(r); }, fail));

  // 서버와 이어질 때마다(처음 · 끊겼다 다시 · 돌아왔을 때) 이 탭의 표시를 새로 단다.
  r.stops.push(onValue(ref(db, '.info/connected'), s => { if (s.val() === true) markOnline(r); }));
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
  }
}

export function leaveRoom() {
  if (!room) return;
  room.stops.forEach(stop => stop());
  if (room.conn) { onDisconnect(room.conn).cancel(); remove(room.conn); }
  room = null;
}

// 탭을 닫거나, 뒤로 가거나, 다른 주소로 가면 곧바로 끊어서 나간 것으로 보이게 한다.
// (뒤로 가기로 페이지가 그대로 남아 있다가 돌아와도 다시 이어서 들어온 것으로 보이게 한다)
addEventListener('pagehide', () => {
  if (room?.conn) remove(room.conn);
  goOffline(db);
});
addEventListener('pageshow', e => { if (e.persisted) goOnline(db); });

// ── 대화 ─────────────────────────────────────────────
// 보낸 시각은 서버 시각(serverTimestamp)으로 남긴다.
export async function sendMessage(text) {
  const r = room;
  if (!r) throw new Error('먼저 방에 들어가 주세요.');
  const msg = push(ref(db, `${r.base}/messages`));
  r.pendingMsgs.add(msg.key);
  try {
    await set(msg, { uid: me.uid, name: r.name, text, at: serverTimestamp() });
  } finally {
    r.pendingMsgs.delete(msg.key);
    drawMessages(r);
  }
}

// ── 화면에 넘겨줄 값 (서버가 받아 준 값만) ───────────
function drawPeople(r) {
  if (room !== r) return;
  const list = Object.entries(r.members).map(([uid, m]) => {
    const tabs = Object.keys(r.online[uid] || {}).filter(k => !(uid === me.uid && k === r.pendingConn));
    return { uid, name: m?.name ?? '?', online: tabs.length > 0, me: uid === me.uid };
  });
  list.sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name, 'ko'));
  r.view.people(list);
}

function drawMessages(r) {
  if (room !== r) return;
  const list = [...r.messages]
    .filter(([key]) => !r.pendingMsgs.has(key))
    .map(([key, m]) => ({ key, ...m, mine: m.uid === me.uid }))
    .sort((a, b) => (a.at - b.at) || (a.key < b.key ? -1 : 1));
  r.view.messages(list);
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
  if (isDenied(e)) return '보안 규칙에 막혔어요. 방 코드·별명(1~10글자)·말(1~200글자)을 확인해 주세요.';
  return text || '알 수 없는 문제가 생겼어요.';
}
