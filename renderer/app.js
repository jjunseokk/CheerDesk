'use strict';

// Electron 밖(브라우저)에서 열어도 동작하도록 localStorage 대체 구현
const api = window.widget || {
  load: async () => ({ todos: JSON.parse(localStorage.getItem('todos') || '[]'), settings: {} }),
  saveTodos: async (t) => localStorage.setItem('todos', JSON.stringify(t)),
  setMode: async (m) => { applyMode(m); return m; },
  setPinnedOpen: async (v) => ({ pinnedOpen: v }),
  setAlwaysOnTop: async (v) => ({ alwaysOnTop: v }),
  hide: async () => {},
  dragStart: () => {},
  dragEnd: async () => false,
  onDragMoved: () => {},
  onMode: () => {},
  onSettings: () => {},
  listImages: async () => JSON.parse(localStorage.getItem('customImages') || '[]'),
  getUsage: async () => null,
  openClaudeUsage: async () => window.open('https://claude.ai/settings/usage'),
  connectClaude: async () => ({ ok: false, error: '앱에서만 연결할 수 있어요' }),
  aiStatus: async () => ({ codex: { installed: true, hasData: true }, claude: { installed: true, connected: false } }),
  connectAll: async () => ({ codex: { installed: true, hasData: true }, claude: { installed: true, connected: true, result: { ok: true } } }),
  disconnectClaude: async () => ({ ok: true }),
  setOnboarded: async () => true,
  onShowConnect: () => {},
  setUserMode: async (v) => { localStorage.setItem('userMode', v); return v; },
  setCharacter: async (v) => { localStorage.setItem('character', v); return v; },
  showMenu: async () => {},
  onMenuAction: () => {},
  onOnboard: () => {},
  onDeadlineAlert: () => {},
  saveTimetable: async (l) => localStorage.setItem('timetable', JSON.stringify(l)),
  getReport: async () => ({ enabled: false, dir: '문서\\CheerDesk 주간보고', weekday: 5, time: '18:00', format: 'md', include: { done: true, doing: true, notes: true, next: false }, preview: '(앱에서 미리보기가 표시돼요)', fileName: '2026-W49_주간보고.md' }),
  setReport: async (p) => ({ ...(await api.getReport()), ...p }),
  chooseReportDir: async () => api.getReport(),
  saveReportNow: async () => ({ ok: true, fileName: '2026-W49_주간보고.md' }),
  openReportDir: async () => {},
  onReportSaved: () => {},
  onUsage: () => {},
  setImage: async (v) => { localStorage.setItem('image', v); return v; },
  addImage: async () => ({ ok: false, browser: true }),
  removeImage: async (id) => {
    const l = JSON.parse(localStorage.getItem('customImages') || '[]').filter((c) => c.id !== id);
    localStorage.setItem('customImages', JSON.stringify(l));
    return true;
  },
};

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

const state = {
  todos: [],
  view: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selected: keyOf(new Date()),
  pinned: false,
  mode: 'collapsed',
  image: 'auto',       // 'auto' | 'p:<장면>' | 'c:<내 이미지 id>'
  custom: [],          // [{ id, name, url }]
  successUntil: 0,
  scene: null,
  userMode: 'worker',  // 'worker' | 'student'
  timetable: [],       // [{ id, name, room, day(0~6), start:'HH:MM', end:'HH:MM' }]
  tab: 'calendar',     // 학생 모드 탭
  character: 'mongsil',
};

// ---------- 위젯 이미지 ----------
// 캐릭터 (고양이 3마리) · 장면 6개
const CHARACTERS = [
  { id: 'mongsil', name: '몽실이', desc: '폭신폭신 장모 냥이' },
  { id: 'cheese', name: '치즈', desc: '낮잠 좋아하는 치즈냥' },
  { id: 'kongtteok', name: '콩떡이', desc: '모자 쓴 부지런 냥이' },
];
const charById = (id) => CHARACTERS.find((c) => c.id === id) || CHARACTERS[0];
const sceneSrc = (char, idx, id) => `images/${charById(char).id}/${idx}-${id}.png`;
const PRESETS = [['coding', '코딩'], ['eating', '식사'], ['commute', '출근'], ['coffee', '커피'], ['tired', '지침'], ['success', '성공']]
  .map(([id, label], i) => ({ id, label, get src() { return sceneSrc(state.character, i + 1, id); } }));
const presetById = (id) => PRESETS.find((p) => p.id === id);

// '자동'일 때 시간대 · 할 일 상태에 맞춰 장면 선택
function autoScene() {
  if (Date.now() < state.successUntil) return 'success';
  const list = todosOn(keyOf(new Date()));
  if (list.length && list.every((t) => t.done)) return 'success';
  const now = new Date();
  const m = now.getHours() * 60 + now.getMinutes();
  if (m < 6 * 60 || m >= 23 * 60) return 'tired';
  if (m >= 7 * 60 + 30 && m < 9 * 60 + 30) return 'commute';
  if ((m >= 11 * 60 + 30 && m < 13 * 60) || (m >= 18 * 60 && m < 19 * 60)) return 'eating';
  if (m >= 14 * 60 + 30 && m < 16 * 60) return 'coffee';
  return 'coding';
}

function currentImage() {
  if (state.image.startsWith('c:')) {
    const c = state.custom.find((x) => 'c:' + x.id === state.image);
    if (c) return { scene: 'custom', src: c.url };
  }
  const scene = state.image.startsWith('p:') && presetById(state.image.slice(2)) ? state.image.slice(2) : autoScene();
  return { scene, src: presetById(scene).src };
}

function updateImage() {
  const { scene, src } = currentImage();
  document.querySelectorAll('.dragon').forEach((img) => {
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
  });
  ['bigDragon', 'miniDragon'].forEach((id) => { $(id).dataset.scene = scene; });
  state.scene = scene;
}

function renderPicker() {
  const grid = $('pickerGrid');
  grid.innerHTML = '';
  const add = (value, label, src, removable) => {
    const b = document.createElement('button');
    b.className = 'pick' + (state.image === value ? ' on' : '');
    b.title = label;
    if (src) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      b.appendChild(img);
    } else {
      const t = document.createElement('div');
      t.className = 'big';
      t.textContent = value === 'auto' ? '⟳' : '+';
      b.appendChild(t);
    }
    const s = document.createElement('span');
    s.textContent = label;
    b.appendChild(s);
    b.addEventListener('click', async () => {
      if (value === 'add') return addImage();
      state.image = await api.setImage(value);
      updateImage();
      renderPicker();
    });
    if (removable) {
      const x = document.createElement('i');
      x.className = 'x';
      x.textContent = '×';
      x.title = '삭제';
      x.addEventListener('click', async (e) => {
        e.stopPropagation();
        await api.removeImage(removable);
        if (state.image === value) state.image = 'auto';
        state.custom = await api.listImages();
        updateImage();
        renderPicker();
      });
      b.appendChild(x);
    }
    grid.appendChild(b);
  };
  add('auto', '자동');
  PRESETS.forEach((p) => add('p:' + p.id, p.label, p.src));
  state.custom.forEach((c, i) => add('c:' + c.id, `내 이미지 ${i + 1}`, c.url, c.id));
  add('add', '추가');
}

async function addImage() {
  const res = await api.addImage();
  if (res && res.browser) return $('fileInput').click(); // 브라우저 미리보기용
  if (res && res.error) return say(res.error);
  if (res && res.ok) {
    state.custom = await api.listImages();
    state.image = 'c:' + res.id;
    updateImage();
    renderPicker();
  }
}

function openPicker(open) {
  $('picker').hidden = !open;
  if (open) renderPicker();
}

// ---------- 시계 ----------
let lastDay = keyOf(new Date());
function tick() {
  const now = new Date();
  $('hm').textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  $('sec').textContent = pad(now.getSeconds());
  $('dateText').textContent = `${now.getFullYear()}년 ${now.getMonth() + 1}월 ${now.getDate()}일 ${WEEK[now.getDay()]}요일`;
  $('miniTime').textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  $('miniDate').textContent = `${now.getMonth() + 1}.${now.getDate()} (${WEEK[now.getDay()]})`;

  // 자정이 지나면 오늘 표시 갱신
  if (now.getSeconds() === 0 || Date.now() - state.successUntil < 1000) updateImage();
  const today = keyOf(now);
  if (today !== lastDay) {
    if (state.selected === lastDay) state.selected = today;
    lastDay = today;
    renderAll();
  }
}

// ---------- 캘린더 ----------
// ---------- 반복 일정 · 마감 ----------
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const diffDays = (fromKey, toKey) => Math.round((parseKey(toKey) - parseKey(fromKey)) / 86400000);
const isRepeat = (t) => !!(t.repeat && t.repeat.type && t.repeat.type !== 'none');
function repeatMatches(t, key) {
  if (!isRepeat(t)) {
    const end = t.deadline && t.deadline >= t.date ? t.deadline : t.date;
    return t.date <= key && key <= end;
  }
  if (key < t.date) return false;
  const d = parseKey(key), s = parseKey(t.date);
  switch (t.repeat.type) {
    case 'daily': return true;
    case 'weekdays': return d.getDay() >= 1 && d.getDay() <= 5;
    case 'weekly': return d.getDay() === s.getDay();
    case 'monthly': return d.getDate() === s.getDate();
    case 'custom': return Array.isArray(t.repeat.days) && t.repeat.days.includes(d.getDay());
    default: return t.date === key;
  }
}
const isDoneOn = (t, key) => (isRepeat(t) ? !!(t.doneOn && t.doneOn[key]) : !!t.done);
const fmtDate = (k) => { const d = parseKey(k); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`; };

function repeatLabel(t) {
  if (!isRepeat(t)) return '반복 안 함';
  const s = parseKey(t.date);
  switch (t.repeat.type) {
    case 'daily': return '매일';
    case 'weekdays': return '평일 (월~금)';
    case 'weekly': return `매주 ${WEEK[s.getDay()]}요일`;
    case 'monthly': return `매월 ${s.getDate()}일`;
    case 'custom': return '매주 ' + [1, 2, 3, 4, 5, 6, 0].filter((d) => (t.repeat.days || []).includes(d)).map((d) => WEEK[d]).join('·');
    default: return '반복 안 함';
  }
}

function deadlineTag(t, done, key = keyOf(new Date())) {
  if (!t.deadline || t.deadline < t.date || done) return null;
  const d = diffDays(key, t.deadline);
  if (d < 0) return { text: '마감 지남', cls: 'd' };
  if (d === 0) return { text: '오늘 마감', cls: 'd' };
  return { text: `D-${d}`, cls: d <= 3 ? 'd1' : 't' };
}

function deadlineTone(t, done, key) {
  if (done) return 'due-done';
  if (!t.deadline || t.deadline < t.date) return 'due-normal';
  const d = diffDays(key, t.deadline);
  return d <= 0 ? 'due-urgent' : d <= 3 ? 'due-soon' : 'due-normal';
}

// 그날 보여줄 항목 (반복 일정 포함). occ = 해당 날짜, done = 그날 완료 여부
function todosOn(key) {
  return state.todos.filter((t) => repeatMatches(t, key)).map((t) => ({ ...t, done: isDoneOn(t, key), occ: key }));
}

function renderCalendar() {
  const y = state.view.getFullYear();
  const m = state.view.getMonth();
  $('monthLabel').textContent = `${y}년 ${m + 1}월`;

  const grid = $('grid');
  grid.innerHTML = '';
  const start = new Date(y, m, 1 - new Date(y, m, 1).getDay());
  const todayKey = keyOf(new Date());

  // 항상 6주(42칸) 표시 → 높이 고정
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = keyOf(d);
    const cell = document.createElement('button');
    cell.className = 'day';
    if (d.getMonth() !== m) cell.classList.add('other');
    if (d.getDay() === 0) cell.classList.add('sun');
    if (d.getDay() === 6) cell.classList.add('sat');
    if (key === todayKey) cell.classList.add('today');
    if (key === state.selected) cell.classList.add('selected');

    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = d.getDate();
    cell.appendChild(num);

    const list = todosOn(key);
    if (list.length) {
      const dots = document.createElement('span');
      dots.className = 'dots';
      const b = document.createElement('b');
      if (list.every((t) => t.done)) b.className = 'ok';
      dots.appendChild(b);
      cell.appendChild(dots);
      cell.title = list.map((t) => (t.done ? '[완료] ' : '[진행중] ') + t.text).join('\n');
    }
    const dues = state.todos.filter((t) => t.deadline === key && t.deadline >= t.date && !(!isRepeat(t) && t.done));
    if (dues.length) {
      const dd = document.createElement('span');
      dd.className = 'dd';
      dd.textContent = '마감';
      cell.appendChild(dd);
      cell.title = (cell.title ? cell.title + '\n' : '') + dues.map((t) => '[마감] ' + t.text).join('\n');
    }

    cell.addEventListener('click', () => {
      state.selected = key;
      if (d.getMonth() !== m) state.view = new Date(d.getFullYear(), d.getMonth(), 1);
      // 날짜는 선택만 → 오른쪽 목록이 그날 업무로 바뀜. 상세는 오른쪽 업무를 눌러서 열기
      state.selected = key;
      if (detail.open) { detail.open = false; detail.itemId = null; }
      renderAll();
    });
    grid.appendChild(cell);
  }
}

// ---------- 할 일 ----------
function selLabelText() {
  const [y, mo, da] = state.selected.split('-').map(Number);
  const d = new Date(y, mo - 1, da);
  const diff = Math.round((d - new Date(new Date().toDateString())) / 86400000);
  const rel = diff === 0 ? ' (오늘)' : diff === 1 ? ' (내일)' : diff === -1 ? ' (어제)' : '';
  return `${mo}월 ${da}일 ${WEEK[d.getDay()]}요일${rel}`;
}

function statusChip(t) {
  const b = document.createElement('button');
  b.className = 'st ' + (t.done ? 'done' : 'doing');
  b.textContent = t.done ? '완료' : '진행중';
  b.title = t.done ? '진행중으로 되돌리기' : '완료로 바꾸기';
  b.addEventListener('click', (e) => { e.stopPropagation(); toggleTodo(t.id, t.occ); });
  return b;
}
const hasNote = (t) => !!((t.problem || '').trim() || (t.cause || '').trim() || (t.solution || '').trim());
const sortTodos = (list) => [...list].sort((a, b) => a.done - b.done || a.createdAt - b.createdAt);

function renderTodos() {
  $('selLabel').textContent = selLabelText();
  const today = keyOf(new Date());
  const list = todosOn(state.selected);
  const done = list.filter((t) => t.done).length;
  $('progressText').textContent = list.length ? `진행중 ${list.length - done} · 완료 ${done}` : '';
  $('progressBar').style.width = list.length ? `${(done / list.length) * 100}%` : '0';

  const ul = $('todoList');
  ul.innerHTML = '';
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = state.userMode === 'student' ? '등록된 할 일이 없어요' : '등록된 업무가 없어요';
    ul.appendChild(li);
    return;
  }

  sortTodos(list).forEach((t) => {
    const li = document.createElement('li');
    li.className = `todo ${deadlineTone(t, t.done, today)}` + (t.done ? ' done' : '');
    li.title = '눌러서 상세 보기';
    li.addEventListener('click', () => openItem(t.id, 'list', t.occ));

    const main = el('span', 'todo-main');
    const text = document.createElement('span');
    text.className = 'text';
    text.textContent = t.text;
    main.appendChild(text);
    if (!isRepeat(t) && t.deadline && t.deadline >= t.date) {
      const start = parseKey(t.date), end = parseKey(t.deadline);
      main.appendChild(el('span', 'date-range', `${start.getMonth() + 1}/${start.getDate()} 시작 · ${end.getMonth() + 1}/${end.getDate()} 마감`));
    }

    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '×';
    del.title = '삭제';
    del.addEventListener('click', (e) => { e.stopPropagation(); removeTodo(t.id); });

    li.append(statusChip(t), main);
    const meta = document.createElement('span');
    meta.className = 'meta';
    const dt = deadlineTag(t, t.done, today);
    if (dt) meta.appendChild(el('span', 'tag ' + dt.cls, dt.text));
    if (isRepeat(t)) { const r = el('span', 'tag r', '🔁'); r.title = repeatLabel(t); meta.appendChild(r); }
    if (meta.childNodes.length) li.appendChild(meta);
    if (hasNote(t)) {
      const n = document.createElement('i');
      n.className = 'note';
      n.title = '문제/원인/해결 기록 있음';
      li.appendChild(n);
    }
    li.appendChild(del);
    ul.appendChild(li);
  });
}

// ---------- 날짜 상세 / 업무 상세 ----------
const detail = { open: false, itemId: null, from: 'day' };

function openDay(key) {
  state.selected = key;
  detail.open = true;
  detail.itemId = null;
  openPicker(false);
  renderAll();
  setTimeout(() => $('dvInput').focus(), 50);
}

function openItem(id, from, occ) {
  const t = state.todos.find((x) => x.id === id);
  if (!t) return;
  detail.open = true;
  detail.itemId = id;
  detail.from = from;
  detail.occ = occ || t.date;
  $('repeatPop').hidden = true;
  $('ivTitle').value = t.text;
  $('fProblem').value = t.problem || '';
  $('fCause').value = t.cause || '';
  $('fSolution').value = t.solution || '';
  renderDetail();
}

function closeItem() {
  detail.itemId = null;
  if (detail.from !== 'day') detail.open = false;
  renderAll();
}

function closeDetail() {
  detail.open = false;
  detail.itemId = null;
  renderAll();
}

function ticket(t) {
  const el = document.createElement('div');
  el.className = 'ticket' + (t.done ? ' done' : '');
  el.addEventListener('click', () => openItem(t.id, 'day', t.occ));

  const body = document.createElement('div');
  body.className = 'tk-body';
  const title = document.createElement('div');
  title.className = 'tk-title';
  title.textContent = t.text;
  body.appendChild(title);
  const first = [['문제', t.problem], ['원인', t.cause], ['해결', t.solution]].find(([, v]) => (v || '').trim());
  if (first) {
    const n = document.createElement('div');
    n.className = 'tk-note';
    const b = document.createElement('b');
    b.textContent = first[0];
    n.append(b, document.createTextNode(first[1].trim().split('\n')[0]));
    body.appendChild(n);
  }

  const mv = document.createElement('button');
  mv.className = 'tk-move';
  mv.textContent = t.done ? '↺ 진행중' : '✓ 완료';
  mv.addEventListener('click', (e) => { e.stopPropagation(); toggleTodo(t.id, t.occ); });

  el.append(body, mv);
  return el;
}

function fillCol(elId, items, emptyText) {
  const box = $(elId);
  box.innerHTML = '';
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'col-empty';
    e.textContent = emptyText;
    box.appendChild(e);
    return;
  }
  items.forEach((t) => box.appendChild(ticket(t)));
}

function renderDetail() {
  $('detail').hidden = !detail.open;
  if (!detail.open) return;
  const item = detail.itemId && state.todos.find((x) => x.id === detail.itemId);
  if (detail.itemId && !item) { detail.itemId = null; }

  $('dayView').hidden = !!item;
  $('itemView').hidden = !item;

  if (item) {
    const occ = detail.occ || item.date;
    document.querySelectorAll('.seg button').forEach((b) => {
      b.classList.toggle('on', (b.dataset.s === 'done') === isDoneOn(item, occ));
    });
    renderItemChips(item);
    return;
  }

  const list = sortTodos(todosOn(state.selected));
  const doing = list.filter((t) => !t.done);
  const done = list.filter((t) => t.done);
  $('dvTitle').textContent = selLabelText();
  $('dvCount').textContent = list.length ? `전체 ${list.length} · 진행중 ${doing.length} · 완료 ${done.length}` : '';
  $('cDoing').textContent = doing.length;
  $('cDone').textContent = done.length;
  fillCol('listDoing', doing, '진행중인 업무가 없어요');
  fillCol('listDone', done, '아직 완료한 업무가 없어요');
}

let fieldTimer = null;
function updateItemField(key, value) {
  const t = state.todos.find((x) => x.id === detail.itemId);
  if (!t) return;
  t[key] = value;
  clearTimeout(fieldTimer);
  fieldTimer = setTimeout(() => { persist(); renderTodos(); renderCalendar(); }, 300);
}

function setDone(id, v) {
  const t = state.todos.find((x) => x.id === id);
  const occ = detail.occ || (t && t.date);
  if (t && isDoneOn(t, occ) !== v) toggleTodo(id, occ);
}

function persist() { api.saveTodos(state.todos); }

function addTodo(text) {
  state.todos.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    date: state.selected,
    text,
    done: false,
    problem: '',
    cause: '',
    solution: '',
    createdAt: Date.now(),
  });
  persist();
  renderAll();
  say(pick(['좋아요! 하나씩 해봐요 💪', '목표 등록 완료! 할 수 있어요!', '오, 계획적이에요! 👍']));
}

function toggleTodo(id, key) {
  const t = state.todos.find((x) => x.id === id);
  if (!t) return;
  const occ = key || t.date;
  let nowDone;
  if (isRepeat(t)) {
    t.doneOn = { ...(t.doneOn || {}) };
    if (t.doneOn[occ]) delete t.doneOn[occ]; else t.doneOn[occ] = true;
    nowDone = !!t.doneOn[occ];
  } else {
    t.done = !t.done;
    nowDone = t.done;
  }
  persist();
  renderAll();
  if (nowDone) {
    state.successUntil = Date.now() + 4000; // 자동 모드면 잠깐 '성공' 장면
    updateImage();
    const list = todosOn(occ);
    if (list.every((x) => x.done)) {
      hype(40);
      say('전부 끝냈어요! 진짜 최고예요! 🎉');
    } else {
      hype(18);
      say(pick(['해냈다! 멋져요! ✨', '한 개 클리어! 계속 가보자고!', '역시! 그 기세 그대로! 🔥', `와! ${list.filter((x) => x.done).length}개 완료!`]));
    }
  }
}

function removeTodo(id) {
  state.todos = state.todos.filter((x) => x.id !== id);
  persist();
  renderAll();
}

// ---------- 응원 캐릭터 ----------
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
let bubbleTimer = null;

// 말풍선 상자는 그대로 두고 안쪽 글자만 바꿈 (투명 창에서 상자·그림자가 깜빡이며 잔상이 남던 문제)
function bubbleText(b) {
  let t = b.querySelector(':scope > .bt');
  if (!t) { t = el('span', 'bt'); t.append(...b.childNodes); b.appendChild(t); } // 기존 글자는 그대로 옮김
  return t;
}

function fillBubble(box, msg) {
  const b = bubbleText(box);
  b.innerHTML = '';
  if (msg && typeof msg === 'object') {
    if (msg.tag) { b.appendChild(el('span', 'tag ' + (msg.tagCls || 'd1'), msg.tag)); b.appendChild(document.createTextNode(' ')); }
    if (msg.sub) b.appendChild(el('span', 'nc', msg.sub));
    if (msg.main) b.appendChild(el('b', '', msg.main));
    if (msg.rest) b.appendChild(document.createTextNode(msg.rest));
    if (msg.line2) { b.appendChild(document.createElement('br')); b.appendChild(document.createTextNode(msg.line2)); }
  } else {
    b.textContent = msg;
  }
  fitBubble(box);
}

// 말풍선이 창 밖으로 잘리지 않게: 글자를 조금씩 줄이고, 그래도 넘치면 줄 수를 제한(…)
function fitBubble(b) {
  b.style.fontSize = '';
  b.style.removeProperty('--lines');
  b.classList.remove('clamp');
  if (!b.offsetParent) return; // 지금 안 보이는 쪽(접힘/펼침)은 보일 때 다시 맞춤
  // 접힌 위젯: 시계 아래 ~ 창 아래까지만 / 펼친 위젯: 말풍선 위치 ~ 창 아래까지
  const clock = b.id === 'miniBubble' && document.querySelector('.mini-clock');
  const avail = clock
    ? () => b.closest('.mini-row').clientHeight - clock.offsetHeight - 8
    : () => window.innerHeight - b.getBoundingClientRect().top - 4;
  let fs = parseFloat(getComputedStyle(b).fontSize);
  while (b.offsetHeight > avail() && fs > 10) {
    fs -= 0.5;
    b.style.fontSize = fs + 'px';
  }
  if (b.offsetHeight > avail()) {
    const cs = getComputedStyle(b);
    const lh = parseFloat(cs.lineHeight) || fs * 1.4;
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    b.classList.add('clamp');
    b.style.setProperty('--lines', Math.max(1, Math.floor((avail() - pad) / lh)));
  }
}
function refitBubbles() { ['bubble', 'miniBubble'].forEach((id) => fitBubble($(id))); }

let lastSaid = '';
function say(msg) {
  const key = JSON.stringify(msg);
  if (key === lastSaid) { clearTimeout(bubbleTimer); bubbleTimer = setTimeout(idleTalk, 9000); return; }
  lastSaid = key;
  [$('bubble'), $('miniBubble')].forEach((box) => {
    const t = bubbleText(box);
    t.classList.add('fade');
    setTimeout(() => {
      fillBubble(box, msg);
      requestAnimationFrame(() => t.classList.remove('fade'));
    }, 160);
  });
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(idleTalk, 9000);
}

function idleMessage() {
  // 대학생: 다음 수업을 우선 보여줌
  if (state.userMode === 'student') {
    const nc = nextClassInfo();
    if (nc && Math.random() < 0.6) return { sub: nc.sub, main: nc.main, rest: nc.room ? ' · ' + nc.room : '' };
  }
  // 가까운 마감 (D-3 이내)
  const soon = state.todos
    .filter((t) => t.deadline && !(!isRepeat(t) && t.done))
    .map((t) => ({ t, d: diffDays(keyOf(new Date()), t.deadline) }))
    .filter((x) => x.d >= 0 && x.d <= 3)
    .sort((a, b) => a.d - b.d)[0];
  if (soon && Math.random() < 0.5) {
    return { tag: soon.d === 0 ? 'D-day' : `D-${soon.d}`, tagCls: soon.d === 0 ? 'd' : 'd1', rest: soon.t.text, line2: soon.d === 0 ? '오늘 마감이에요! 화이팅 🔥' : `마감까지 ${soon.d}일 남았어요` };
  }
  return idleMessageBase();
}

function idleMessageBase() {
  const h = new Date().getHours();
  const list = todosOn(keyOf(new Date()));
  const left = list.filter((t) => !t.done).length;
  const pool = ['할 수 있어요! 화이팅! 📣', '천천히 해도 괜찮아요', '물 한 잔 마시고 해요 💧', '잠깐 스트레칭 어때요?', '오늘의 나, 응원해요!', '집중! 집중! 👀'];

  if (h >= 5 && h < 11) pool.push('좋은 아침이에요! ☀️', '상쾌하게 시작해봐요!');
  else if (h >= 11 && h < 14) pool.push('점심 맛있게 드세요! 🍚');
  else if (h >= 14 && h < 18) pool.push('오후도 힘내요! 거의 다 왔어요', '졸리면 잠깐 산책! 🚶');
  else if (h >= 18 && h < 23) pool.push('오늘도 수고 많았어요 🌙', '저녁은 드셨어요?');
  else pool.push('늦었어요, 푹 쉬어요 😴', '내일의 나에게 맡겨요!');

  if (list.length && left === 0) return pick(['오늘 할 일 완료! 최고예요 🏆', '다 했으니 푹 쉬어요! 🎉']);
  if (left > 0) pool.push(`오늘 할 일 ${left}개 남았어요! 가보자고!`, `${left}개만 더 하면 끝! 💪`);
  if (!list.length) pool.push('오늘 할 일을 적어볼까요? ✏️');
  const sceneLines = {
    eating: ['맛있게 드세요! 🍽️', '든든하게 먹고 힘내요'],
    commute: ['출근 화이팅! 🏃', '오늘도 늦지 않게!'],
    coffee: ['커피 한 잔 어때요? ☕', '카페인 충전 타임!'],
    tired: ['너무 무리하지 마요', '조금 쉬었다 해요 😴'],
    coding: ['오늘도 버그 없이! 💻', '커밋 잊지 마세요!'],
  };
  if (sceneLines[state.scene]) pool.push(...sceneLines[state.scene], ...sceneLines[state.scene]);
  return pick(pool);
}

function idleTalk() { say(idleMessage()); }

function updateMood() {
  const list = todosOn(keyOf(new Date()));
  const allDone = list.length > 0 && list.every((t) => t.done);
  ['bigDragon', 'miniDragon'].forEach((id) => $(id).classList.toggle('party', allDone));

  // 접힌 상태에서 오늘 남은 할 일 개수 배지
  const left = list.filter((t) => !t.done).length;
  const badge = $('miniBadge');
  badge.hidden = left === 0;
  badge.textContent = left;
  badge.title = `오늘 남은 할 일 ${left}개`;
}

function hype(count = 20) {
  ['bigDragon', 'miniDragon'].forEach((id) => {
    const wrap = $(id);
    wrap.classList.remove('hype');
    void wrap.offsetWidth; // 애니메이션 재시작
    wrap.classList.add('hype');
    setTimeout(() => wrap.classList.remove('hype'), 950);
  });
  if (state.mode !== 'expanded') return;

  const box = $('confetti');
  const colors = ['#7c3aed', '#a78bfa', '#c4b5fd', '#111111'];
  for (let i = 0; i < count; i++) {
    const c = document.createElement('i');
    c.style.background = pick(colors);
    c.style.setProperty('--x', `${55 + Math.random() * 30}%`);
    c.style.setProperty('--dx', `${(Math.random() - 0.5) * 220}px`);
    c.style.setProperty('--dy', `${-40 - Math.random() * 90}px`);
    c.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
    c.style.animationDelay = `${Math.random() * 0.15}s`;
    box.appendChild(c);
    setTimeout(() => c.remove(), 1400);
  }
}

// ---------- 공통 ----------
function renderAll() {
  updateImage();
  renderCalendar();
  renderDetail();
  renderTimetable();
  renderNextClass();
  renderTodos();
  updateMood();
}

function setPinned(v) {
  state.pinned = !!v;
  $('pinBtn').classList.toggle('on', state.pinned);
  $('pinBtn').title = state.pinned ? '펼침 고정: 켜짐 (다른 곳을 눌러도 안 접혀요)' : '펼침 고정: 꺼짐 (다른 곳을 누르면 접혀요)';
}

function applyMode(m) {
  state.mode = m === 'expanded' ? 'expanded' : 'collapsed';
  document.body.classList.toggle('expanded', state.mode === 'expanded');
  document.body.classList.toggle('collapsed', state.mode === 'collapsed');
  requestAnimationFrame(() => { renderTimetable(); renderNextClass(); refitBubbles(); });
}

function bind() {
  $('prevM').addEventListener('click', () => {
    state.view = new Date(state.view.getFullYear(), state.view.getMonth() - 1, 1);
    renderCalendar();
  });
  $('nextM').addEventListener('click', () => {
    state.view = new Date(state.view.getFullYear(), state.view.getMonth() + 1, 1);
    renderCalendar();
  });
  $('monthLabel').addEventListener('click', () => {
    const now = new Date();
    state.view = new Date(now.getFullYear(), now.getMonth(), 1);
    state.selected = keyOf(now);
    renderAll();
  });

  $('todoForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('todoInput').value.trim();
    if (!v) return;
    addTodo(v);
    $('todoInput').value = '';
  });

  // 접힌 캐릭터 클릭 → 펼치기
  $('miniDragon').addEventListener('click', () => {
    api.setMode('expanded');
    setTimeout(() => { hype(14); say(idleMessage()); }, 120);
  });
  $('bigDragon').addEventListener('click', () => { hype(14); say(idleMessage()); });

  $('foldBtn').addEventListener('click', async () => {
    if (state.pinned) {
      const s = await api.setPinnedOpen(false);
      setPinned(s && s.pinnedOpen);
    }
    api.setMode('collapsed');
  });
  $('pinBtn').addEventListener('click', async () => {
    const s = await api.setPinnedOpen(!state.pinned);
    setPinned(s && s.pinnedOpen);
  });
  $('hideBtn').addEventListener('click', () => api.hide());
  api.onSettings((s) => setPinned(s.pinnedOpen));
  api.onMode((m) => {
    applyMode(m);
    if (m !== 'expanded') {
      openPicker(false);
      if (fieldTimer) { clearTimeout(fieldTimer); fieldTimer = null; persist(); }
    }
  });

  $('imgBtn').addEventListener('click', (e) => { e.stopPropagation(); openPicker($('picker').hidden); });
  $('pickerClose').addEventListener('click', () => openPicker(false));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('connect').hidden) return closeConnect();
    if (!$('charStep').hidden && !charStepOpts.fromMode && !charStepOpts.needConnect) { $('charStep').hidden = true; return; }
    if (!$('clsForm').hidden) { $('clsForm').hidden = true; return; }
    if (!$('repeatPop').hidden) { $('repeatPop').hidden = true; return; }
    if (!$('report').hidden) { $('report').hidden = true; return; }
    if (!$('picker').hidden) return openPicker(false);
    if (detail.itemId) return closeItem();
    if (detail.open) closeDetail();
  });

  // 날짜 상세
  $('dvClose').addEventListener('click', closeDetail);
  $('dvForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('dvInput').value.trim();
    if (!v) return;
    addTodo(v);
    $('dvInput').value = '';
  });

  // 업무 상세
  $('ivBack').addEventListener('click', closeItem);
  $('ivTitle').addEventListener('input', (e) => {
    const v = e.target.value.trim();
    if (v) updateItemField('text', v);
  });
  [['fProblem', 'problem'], ['fCause', 'cause'], ['fSolution', 'solution']].forEach(([id, key]) => {
    $(id).addEventListener('input', (e) => updateItemField(key, e.target.value));
  });
  document.querySelectorAll('.seg button').forEach((b) => {
    b.addEventListener('click', () => setDone(detail.itemId, b.dataset.s === 'done'));
  });
  $('ivDel').addEventListener('click', () => {
    const id = detail.itemId;
    closeItem();
    removeTodo(id);
  });
  // 브라우저 미리보기에서만 쓰는 파일 선택
  $('fileInput').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = async () => {
      const id = Date.now().toString(36);
      const list = JSON.parse(localStorage.getItem('customImages') || '[]');
      list.push({ id, name: f.name, url: r.result });
      try { localStorage.setItem('customImages', JSON.stringify(list)); } catch {}
      state.custom = list;
      state.image = await api.setImage('c:' + id);
      updateImage();
      renderPicker();
    };
    r.readAsDataURL(f);
    e.target.value = '';
  });
}

// ---------- AI 사용량 ----------
const fmtTokens = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n || 0));
const fmtTime = (ms) => {
  const d = new Date(ms);
  return isToday(ms) ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function isToday(ms) { return keyOf(new Date(ms)) === keyOf(new Date()); }

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// 사용량 말풍선은 짧게 (자세한 내용은 마우스를 올리면 나오는 설명에)
function usageSay(name, x, lines) {
  if (!x.primary) return name + ' · ' + lines[0];
  let rest = ` 5시간 ${Math.round(x.primary.left)}%`;
  if (x.secondary) rest += ` · 주간 ${Math.round(x.secondary.left)}%`;
  return { main: name, rest: rest + ' 남음', line2: x.primary.resetAt ? `${fmtTime(x.primary.resetAt)} 초기화` : '' };
}

function renderUsage(u) {
  document.querySelectorAll('[data-usage]').forEach((box) => {
    box.innerHTML = '';
    if (!u) return;

    // Codex — 남은 비율로 표시 (Codex 앱과 같은 기준)
    const cx = el('button', 'u-pill');
    cx.appendChild(el('b', '', 'Codex'));
    const c = u.codex || {};
    const lines = [];
    if (c.available && c.primary) {
      const bar = el('span', 'u-bar');
      const fill = el('i', c.primary.left <= 20 ? 'warn' : '');
      fill.style.width = c.primary.left + '%';
      bar.appendChild(fill);
      cx.append(bar, el('span', 'u-lbl', '잔여'), el('span', '', Math.round(c.primary.left) + '%'));
      if (c.secondary) cx.appendChild(el('span', 'muted u-week', '주' + Math.round(c.secondary.left) + '%'));
      lines.push(`5시간: ${Math.round(c.primary.left)}% 남음` + (c.primary.resetAt ? ` (${fmtTime(c.primary.resetAt)} 초기화)` : c.primary.expired ? ' (초기화됨)' : ''));
      if (c.secondary) lines.push(`주간: ${Math.round(c.secondary.left)}% 남음` + (c.secondary.resetAt ? ` (${fmtTime(c.secondary.resetAt)} 초기화)` : c.secondary.expired ? ' (초기화됨)' : ''));
      if (c.asOf) lines.push(`기록 시각 ${fmtTime(c.asOf)}`);
    } else if (c.available) {
      cx.appendChild(el('span', '', '오늘 ' + fmtTokens(c.todayTokens)));
      lines.push('기록에 한도 정보가 없어 오늘 토큰만 표시해요');
    } else {
      cx.appendChild(el('span', 'muted', '기록 없음'));
      lines.push('Codex 사용 기록을 찾지 못했어요');
    }
    if (c.todayTokens) lines.push(`오늘 토큰 ${fmtTokens(c.todayTokens)}`);
    cx.title = lines.join('\n');
    // 누르면 말풍선으로 자세히
    cx.addEventListener('click', (e) => { e.stopPropagation(); say(usageSay('Codex', c, lines)); });
    box.appendChild(cx);

    // Claude — Claude Code 상태줄로 받은 요금제 한도 (claude.ai와 같은 한도)
    const cl = el('button', 'u-pill');
    cl.appendChild(el('b', '', 'Claude'));
    const k = u.claude || {};
    const kl = [];
    if (k.available && k.primary) {
      const bar = el('span', 'u-bar');
      const fill = el('i', k.primary.left <= 20 ? 'warn' : '');
      fill.style.width = k.primary.left + '%';
      bar.appendChild(fill);
      cl.append(bar, el('span', 'u-lbl', '잔여'), el('span', '', Math.round(k.primary.left) + '%'));
      if (k.secondary) cl.appendChild(el('span', 'muted u-week', '주' + Math.round(k.secondary.left) + '%'));
      kl.push(`5시간: ${Math.round(k.primary.left)}% 남음` + (k.primary.resetAt ? ` (${fmtTime(k.primary.resetAt)} 초기화)` : k.primary.expired ? ' (초기화됨)' : ''));
      if (k.secondary) kl.push(`주간: ${Math.round(k.secondary.left)}% 남음` + (k.secondary.resetAt ? ` (${fmtTime(k.secondary.resetAt)} 초기화)` : k.secondary.expired ? ' (초기화됨)' : ''));
      if (k.asOf) kl.push(`기록 시각 ${fmtTime(k.asOf)}`);
      if (k.todayTokens) kl.push(`Claude Code 오늘 토큰 ${fmtTokens(k.todayTokens)}`);
      cl.addEventListener('click', (e) => { e.stopPropagation(); say(usageSay('Claude', k, kl)); });
    } else if (k.connected) {
      cl.appendChild(el('span', 'muted', '대기 중'));
      kl.push('연결됨. Claude Code에서 한 번 대화하면 사용량이 표시돼요');
      cl.addEventListener('click', (e) => { e.stopPropagation(); say(kl[0]); });
    } else {
      cl.appendChild(el('span', 'muted', '연결'));
      kl.push('눌러서 Claude Code와 연결');
      cl.addEventListener('click', (e) => { e.stopPropagation(); openConnect(); });
    }
    cl.title = kl.join('\n');
    box.appendChild(cl);
  });
}

// ---------- AI 사용량 연결 패널 ----------
function setSt(id, text, cls) {
  const e = $(id);
  e.textContent = text;
  e.className = 'cn-st' + (cls ? ' ' + cls : '');
}

function showStatus(st) {
  if (!st) return;
  const c = st.codex || {};
  if (c.hasData) setSt('cnCodex', '자동 연결됨 ✓', 'ok');
  else if (c.installed) setSt('cnCodex', '설치됨 · Codex를 한 번 쓰면 표시돼요', '');
  else setSt('cnCodex', '설치되지 않음', 'warn');

  const k = st.claude || {};
  const r = k.result;
  if (r && !r.ok && r.error) setSt('cnClaude', r.error, 'warn');
  else if (k.connected) setSt('cnClaude', r && r.keptPrevious ? '연결됨 ✓ (기존 상태줄 유지)' : '연결됨 ✓', 'ok');
  else if (k.installed) setSt('cnClaude', '연결 전', '');
  else setSt('cnClaude', '설치되지 않음', 'warn');
}

async function openConnect() {
  if (state.mode !== 'expanded') await api.setMode('expanded');
  openPicker(false);
  $('connect').hidden = false;
  $('cnNote').textContent = '';
  $('cnGo').disabled = false;
  $('cnGo').textContent = '한 번에 연결하기';
  setSt('cnCodex', '확인 중…'); setSt('cnClaude', '확인 중…');
  showStatus(await api.aiStatus());
}

function closeConnect() {
  $('connect').hidden = true;
  api.setOnboarded();
}

async function runConnectAll() {
  $('cnGo').disabled = true;
  $('cnGo').textContent = '연결 중…';
  const r = await api.connectAll();
  showStatus(r);
  const okClaude = r && r.claude && r.claude.connected;
  $('cnNote').textContent = okClaude
    ? 'Claude Code에서 한 번 대화하면 남은 사용량이 위젯에 나타나요. (Pro/Max 요금제)'
    : 'Codex는 따로 연결할 필요 없이 쓰기만 하면 자동으로 표시돼요.';
  $('cnGo').textContent = '완료';
  setTimeout(() => { $('cnGo').disabled = false; }, 300);
  api.getUsage().then(renderUsage).catch(() => {});
  if (okClaude) say('연결 완료! 이제 사용량을 같이 볼게요 🎉');
}

// ---------- 업무 옵션 (날짜 · 반복 · 마감 · 알림) ----------
function curItem() { return state.todos.find((x) => x.id === detail.itemId); }

function saveItem() { persist(); renderAll(); }

function renderItemChips(t) {
  const rep = isRepeat(t);
  $('chDate').textContent = `📅 시작 ${fmtDate(t.date)}`;
  $('chRepeat').textContent = `🔁 ${repeatLabel(t)}`;
  $('chRepeat').classList.toggle('on', rep);
  const dl = $('chDeadline');
  dl.innerHTML = '';
  if (t.deadline) {
    dl.classList.add('on');
    dl.appendChild(document.createTextNode(`🏁 마감 ${fmtDate(t.deadline)}`));
    const x = el('span', 'x', '×');
    x.title = '마감일 지우기';
    x.addEventListener('click', (e) => { e.stopPropagation(); delete t.deadline; saveItem(); });
    dl.appendChild(x);
  } else {
    dl.classList.remove('on');
    dl.textContent = '🏁 마감일 추가';
  }
  $('chAlarm').hidden = !t.deadline;
  $('alarmTg').classList.toggle('off', t.alarm === false);
}

function openRepeatPop() {
  const t = curItem();
  if (!t) return;
  const pop = $('repeatPop');
  if (!pop.hidden) { pop.hidden = true; return; }
  const s = parseKey(t.date);
  const cur = isRepeat(t) ? t.repeat.type : 'none';
  pop.innerHTML = '';
  pop.appendChild(el('div', 'hint', '반복'));
  const opts = [['none', '반복 안 함'], ['daily', '매일'], ['weekdays', '평일 (월~금)'], ['weekly', `매주 ${WEEK[s.getDay()]}요일`], ['monthly', `매월 ${s.getDate()}일`]];
  opts.forEach(([type, label]) => {
    const b = el('button', 'it' + (cur === type ? ' on' : ''));
    b.appendChild(el('span', '', label));
    if (cur === type) b.appendChild(el('span', '', '✓'));
    b.addEventListener('click', () => {
      if (type === 'none') {
        // 반복 해제: 지금 보고 있는 날짜의 완료 여부를 그대로 유지
        const occ = detail.occ || t.date;
        t.done = isDoneOn(t, occ);
        delete t.repeat; delete t.doneOn;
      } else {
        if (!isRepeat(t)) { t.doneOn = t.done ? { [t.date]: true } : {}; delete t.done; }
        t.repeat = { type };
      }
      pop.hidden = true;
      saveItem();
    });
    pop.appendChild(b);
  });
  pop.appendChild(el('div', 'sep'));
  pop.appendChild(el('div', 'hint', '요일 직접 선택'));
  const days = el('div', 'days');
  const sel = new Set(cur === 'custom' ? t.repeat.days || [] : []);
  [1, 2, 3, 4, 5, 6, 0].forEach((d) => {
    const b = el('button', sel.has(d) ? 'on' : '', WEEK[d]);
    b.addEventListener('click', () => {
      if (sel.has(d)) sel.delete(d); else sel.add(d);
      if (!isRepeat(t)) { t.doneOn = t.done ? { [t.date]: true } : {}; delete t.done; }
      if (sel.size) t.repeat = { type: 'custom', days: [...sel] };
      else { t.done = isDoneOn(t, detail.occ || t.date); delete t.repeat; delete t.doneOn; }
      b.classList.toggle('on', sel.has(d));
      persist(); renderTodos(); renderCalendar(); renderItemChips(t);
    });
    days.appendChild(b);
  });
  pop.appendChild(days);
  const r = $('chRepeat');
  pop.style.left = r.offsetLeft + 'px';
  pop.style.top = (r.offsetTop + r.offsetHeight + 40) + 'px';
  pop.hidden = false;
}

function pickDate(inputId, current, onPick) {
  const inp = $(inputId);
  inp.value = current || keyOf(new Date());
  inp.onchange = () => { if (inp.value) onPick(inp.value); };
  try { inp.showPicker(); } catch { inp.focus(); inp.click(); }
}

// ---------- 사용자 모드 (직장인 / 대학생) ----------
function applyUserMode(m) {
  state.userMode = m === 'student' ? 'student' : 'worker';
  document.body.dataset.user = state.userMode;
  const student = state.userMode === 'student';
  $('tabs').hidden = !student;
  if (!student) state.tab = 'calendar';
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
  $('todoInput').placeholder = student ? '할 일 추가' : '업무 추가';
  if (!student) $('report').hidden = $('report').hidden; // 유지
  else $('report').hidden = true;
  renderAll();
}

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  if (tab === 'timetable') { detail.open = false; detail.itemId = null; }
  renderAll();
}

// ---------- 온보딩: 모드 선택 → AI 연결 ----------
let onboard = { needCharacter: false, needConnect: false, full: false };
function openModeStep(opts) {
  onboard = { needCharacter: false, needConnect: false, full: false, ...(opts || {}) };
  const steps = 1 + (onboard.needCharacter ? 1 : 0) + (onboard.needConnect ? 1 : 0);
  const next = onboard.needCharacter ? '캐릭터 선택' : onboard.needConnect ? 'AI 사용량 연결' : '';
  $('obSteps').textContent = next ? `1 / ${steps} · 다음 단계: ${next}` : '모드 선택';
  $('obNext').textContent = next ? '다음' : '확인';
  document.querySelectorAll('.ob-opt').forEach((b) => b.classList.toggle('sel', b.dataset.mode === (state.userMode || 'worker')));
  $('modeStep').hidden = false;
}

async function finishModeStep() {
  const sel = document.querySelector('.ob-opt.sel');
  const m = await api.setUserMode(sel ? sel.dataset.mode : 'worker');
  applyUserMode(m);
  $('modeStep').hidden = true;
  if (onboard.needCharacter) openCharStep({ ...onboard, fromMode: true });
  else if (onboard.needConnect) openConnect();
  else say(state.userMode === 'student' ? '대학생 모드! 시간표를 넣어볼까요? 🎓' : '직장인 모드! 오늘도 화이팅 💼');
}

// ---------- 캐릭터 선택 ----------
let charStepOpts = {};
let charPick = 'mongsil';
function renderCharStep() {
  const box = $('chCards');
  box.innerHTML = '';
  CHARACTERS.forEach((c) => {
    const b = el('button', 'cc' + (c.id === charPick ? ' sel' : ''));
    b.appendChild(el('span', 'ck', '✓'));
    const img = el('img'); img.src = sceneSrc(c.id, 6, 'success'); img.alt = c.name;
    b.append(img, el('b', '', c.name), el('span', 'ds', c.desc));
    b.addEventListener('click', () => { charPick = c.id; renderCharStep(); });
    box.appendChild(b);
  });
  const strip = $('chStrip');
  strip.innerHTML = '';
  PRESETS.forEach((p, i) => {
    const d = el('div');
    const img = el('img'); img.src = sceneSrc(charPick, i + 1, p.id); img.alt = '';
    d.append(img, el('span', '', p.label));
    strip.appendChild(d);
  });
}

function openCharStep(opts) {
  charStepOpts = opts || {};
  charPick = state.character;
  const total = (charStepOpts.fromMode ? 2 : 1) + (charStepOpts.needConnect ? 1 : 0);
  const idx = charStepOpts.fromMode ? 2 : 1;
  $('chSteps').textContent = charStepOpts.needConnect ? `${idx} / ${total} · 다음 단계: AI 사용량 연결` : (charStepOpts.fromMode ? `${idx} / ${total}` : '캐릭터 선택');
  $('chNext').textContent = charStepOpts.needConnect ? '다음' : '확인';
  $('chPrev').style.display = charStepOpts.fromMode ? '' : 'none';
  renderCharStep();
  $('charStep').hidden = false;
}

function applyCharacter(c) {
  state.character = charById(c).id;
  updateImage();
  if (!$('picker').hidden) renderPicker();
}

async function finishCharStep() {
  const c = await api.setCharacter(charPick);
  applyCharacter(c);
  $('charStep').hidden = true;
  if (charStepOpts.needConnect) openConnect();
  else { hype(14); say(`${charById(state.character).name}(이)가 함께할게요! 🐾`); }
}

// ---------- 메뉴 동작 (우클릭 메뉴에서) ----------
function handleMenuAction(a) {
  closeOverlays();
  if (a === 'addTask') {
    if (state.userMode === 'student') setTab('calendar');
    setTimeout(() => $('todoInput').focus(), 80);
  } else if (a === 'image') {
    openPicker(true);
  } else if (a === 'report') {
    openReport();
  } else if (a === 'character') {
    openCharStep({});
  } else if (a === 'timetable') {
    setTab('timetable');
  }
}

function closeOverlays() {
  openPicker(false);
  $('report').hidden = true;
  $('repeatPop').hidden = true;
  $('clsForm').hidden = true;
}

// ---------- 주간 업무 보고 (직장인) ----------
let report = null;

function shortDir(p) {
  const parts = String(p || '').split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? '…\\' + parts.slice(-2).join('\\') : p;
}

function renderReport() {
  if (!report) return;
  $('rpToggle').classList.toggle('off', !report.enabled);
  $('report').classList.toggle('disabled', !report.enabled);
  $('rpDir').textContent = shortDir(report.dir);
  $('rpDir').title = report.dir;
  $('rpDay').value = String(report.weekday || 5);
  $('rpTime').value = report.time || '18:00';
  document.querySelectorAll('#report [data-fmt]').forEach((b) => b.classList.toggle('on', b.dataset.fmt === (report.format || 'md')));
  document.querySelectorAll('#report [data-inc]').forEach((b) => b.classList.toggle('on', !!(report.include || {})[b.dataset.inc]));
  $('rpPre').textContent = report.preview || '';
  $('rpFile').textContent = report.fileName || '';
  $('rpLast').textContent = report.lastSavedAt
    ? `마지막 저장: ${fmtTime(report.lastSavedAt)} · ${String(report.lastFile || '').split(/[\\/]/).pop()}`
    : (report.enabled ? `매주 ${'일월화수목금토일'[report.weekday % 7 === 0 ? 0 : report.weekday]}요일 ${report.time}에 자동 저장돼요` : '꺼져 있어요. 오른쪽 위 스위치로 켤 수 있어요');
}

async function openReport() {
  report = await api.getReport();
  $('report').hidden = false;
  renderReport();
}

async function updateReport(patch) {
  report = await api.setReport(patch);
  renderReport();
}

// ---------- 시간표 (대학생) ----------
const CLASS_COLORS = [['#ede9fe', '#5b21b6'], ['#e0f2fe', '#075985'], ['#fef3c7', '#92400e'], ['#dcfce7', '#166534'], ['#fce7f3', '#9d174d'], ['#ffedd5', '#9a3412'], ['#e0e7ff', '#3730a3']];
const colorOf = (name) => CLASS_COLORS[[...String(name)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % CLASS_COLORS.length];
const toMin = (hm) => { const [h, m] = String(hm).split(':').map(Number); return (h || 0) * 60 + (m || 0); };

function renderTimetable() {
  const show = state.userMode === 'student' && state.tab === 'timetable' && state.mode === 'expanded';
  $('tt').hidden = !show;
  if (!show) return;
  const g = $('ttGrid');
  g.innerHTML = '';
  const list = state.timetable;
  const weekend = list.some((c) => c.day === 6 || c.day === 0);
  const days = weekend ? [1, 2, 3, 4, 5, 6, 0] : [1, 2, 3, 4, 5];
  let h0 = 9, h1 = 18;
  list.forEach((c) => { h0 = Math.min(h0, Math.floor(toMin(c.start) / 60)); h1 = Math.max(h1, Math.ceil(toMin(c.end) / 60)); });
  const LEFT = 34, TOP = 18;
  const W = g.clientWidth - LEFT, H = g.clientHeight - TOP;
  if (W <= 0 || H <= 0) { requestAnimationFrame(renderTimetable); return; }
  const cw = W / days.length, rh = H / (h1 - h0);
  days.forEach((d, i) => {
    const h = el('div', 'h', WEEK[d]);
    h.style.left = (LEFT + i * cw) + 'px'; h.style.width = cw + 'px';
    g.appendChild(h);
  });
  for (let hr = h0; hr <= h1; hr++) {
    const y = TOP + (hr - h0) * rh;
    const ln = el('div', 'ln'); ln.style.top = y + 'px'; g.appendChild(ln);
    if (hr < h1) { const t = el('div', 'tm', String(hr)); t.style.top = y + 'px'; g.appendChild(t); }
  }
  list.forEach((c) => {
    const col = days.indexOf(c.day);
    if (col < 0) return;
    const [bg, fg] = colorOf(c.name);
    const b = el('div', 'cls');
    b.style.cssText = `left:${LEFT + col * cw + 2}px;width:${cw - 4}px;top:${TOP + (toMin(c.start) / 60 - h0) * rh + 1}px;height:${Math.max(18, (toMin(c.end) - toMin(c.start)) / 60 * rh - 2)}px;background:${bg};color:${fg}`;
    b.appendChild(el('b', '', c.name));
    b.appendChild(el('span', '', [c.room, `${c.start}~${c.end}`].filter(Boolean).join(' · ')));
    b.addEventListener('click', () => openClassForm(c));
    g.appendChild(b);
  });
  if (!list.length) g.appendChild(el('div', 'tt-empty', '오른쪽 위 [+ 수업 추가]로 시간표를 만들어 보세요'));
  // 지금 시각 표시
  const now = new Date();
  const col = days.indexOf(now.getDay());
  const nm = now.getHours() + now.getMinutes() / 60;
  if (col >= 0 && nm >= h0 && nm <= h1) {
    const n = el('div', 'now');
    n.style.cssText = `left:${LEFT + col * cw}px;width:${cw}px;top:${TOP + (nm - h0) * rh}px`;
    g.appendChild(n);
  }
}

let editingClass = null;
function openClassForm(c) {
  editingClass = c || null;
  $('cfTitle').textContent = c ? '수업 수정' : '수업 추가';
  $('cfName').value = c ? c.name : '';
  $('cfRoom').value = c ? c.room || '' : '';
  $('cfDay').value = String(c ? c.day : (new Date().getDay() >= 1 && new Date().getDay() <= 5 ? new Date().getDay() : 1));
  $('cfStart').value = c ? c.start : '09:00';
  $('cfEnd').value = c ? c.end : '10:30';
  $('cfDel').style.visibility = c ? 'visible' : 'hidden';
  $('clsForm').hidden = false;
  setTimeout(() => $('cfName').focus(), 30);
}

function saveClassForm() {
  const name = $('cfName').value.trim();
  const start = $('cfStart').value, end = $('cfEnd').value;
  if (!name) { $('cfName').focus(); return; }
  if (!start || !end || toMin(end) <= toMin(start)) { $('cfEnd').focus(); return; }
  const data = { name, room: $('cfRoom').value.trim(), day: Number($('cfDay').value), start, end };
  if (editingClass) Object.assign(editingClass, data);
  else state.timetable.push({ id: Date.now().toString(36), ...data });
  api.saveTimetable(state.timetable);
  $('clsForm').hidden = true;
  renderAll();
}

function deleteClass() {
  if (!editingClass) return;
  state.timetable = state.timetable.filter((c) => c !== editingClass);
  api.saveTimetable(state.timetable);
  $('clsForm').hidden = true;
  renderAll();
}

// 다음 수업 (수업 중이면 '수업 중')
function nextClassInfo() {
  const list = state.timetable;
  if (!list.length) return null;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const today = list.filter((c) => c.day === now.getDay()).sort((a, b) => toMin(a.start) - toMin(b.start));
  const cur = today.find((c) => toMin(c.start) <= nowMin && nowMin < toMin(c.end));
  if (cur) return { sub: `수업 중 · ${cur.end} 종료`, main: `${cur.start} ${cur.name}`, room: cur.room };
  const nxt = today.find((c) => toMin(c.start) > nowMin);
  if (nxt) {
    const left = toMin(nxt.start) - nowMin;
    const rel = left >= 60 ? `${Math.floor(left / 60)}시간 ${left % 60 ? (left % 60) + '분 ' : ''}후` : `${left}분 후`;
    return { sub: `다음 수업 · ${rel}`, main: `${nxt.start} ${nxt.name}`, room: nxt.room };
  }
  for (let i = 1; i <= 7; i++) {
    const dow = (now.getDay() + i) % 7;
    const first = list.filter((c) => c.day === dow).sort((a, b) => toMin(a.start) - toMin(b.start))[0];
    if (first) return { sub: i === 1 ? '오늘 수업 끝! 내일 첫 수업' : `오늘 수업 끝! ${WEEK[dow]}요일 첫 수업`, main: `${first.start} ${first.name}`, room: first.room };
  }
  return null;
}

function renderNextClass() {
  const box = $('nextClass');
  const nc = state.userMode === 'student' ? nextClassInfo() : null;
  box.hidden = !nc;
  if (!nc) return;
  box.innerHTML = '';
  box.appendChild(el('div', 'k', nc.sub));
  box.appendChild(el('b', '', nc.main));
  if (nc.room) box.appendChild(el('span', 'r', nc.room));
}

// ---------- 새 기능 이벤트 연결 ----------
function bindFeatures() {
  // 업무 옵션
  $('chDate').addEventListener('click', () => {
    const t = curItem(); if (!t) return;
    $('inDate').min = '';
    $('inDate').max = t.deadline >= t.date ? t.deadline : '';
    pickDate('inDate', t.date, (v) => {
      t.date = v;
      if (t.deadline && t.deadline < v) t.deadline = v;
      if (!isRepeat(t)) state.selected = v;
      detail.occ = isRepeat(t) ? detail.occ : v;
      saveItem();
    });
  });
  $('chRepeat').addEventListener('click', (e) => { e.stopPropagation(); openRepeatPop(); });
  $('chDeadline').addEventListener('click', () => {
    const t = curItem(); if (!t) return;
    $('inDeadline').min = t.date;
    $('inDeadline').max = '';
    pickDate('inDeadline', t.deadline && t.deadline >= t.date ? t.deadline : t.date, (v) => { t.deadline = v; if (t.alarm === undefined) t.alarm = true; saveItem(); });
  });
  $('chAlarm').addEventListener('click', () => {
    const t = curItem(); if (!t) return;
    t.alarm = t.alarm === false;
    saveItem();
    say(t.alarm ? '마감 D-3 · D-1 · D-day에 알려드릴게요 🔔' : '이 업무는 마감 알림을 끌게요');
  });
  document.addEventListener('click', (e) => {
    if (!$('repeatPop').hidden && !e.target.closest('#repeatPop') && !e.target.closest('#chRepeat')) $('repeatPop').hidden = true;
  });

  // 탭 · 모드
  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  document.querySelectorAll('.ob-opt').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.ob-opt').forEach((x) => x.classList.toggle('sel', x === b));
  }));
  $('obNext').addEventListener('click', finishModeStep);
  api.onOnboard((o) => {
    if (!o) return;
    if (o.needMode) openModeStep({ needCharacter: o.needCharacter, needConnect: o.needConnect });
    else if (o.needCharacter) openCharStep({ needConnect: o.needConnect });
    else if (o.needConnect) openConnect();
  });
  $('chNext').addEventListener('click', finishCharStep);
  $('chPrev').addEventListener('click', () => { $('charStep').hidden = true; openModeStep({ needCharacter: true, needConnect: charStepOpts.needConnect }); });
  api.onSettings((s) => { if (s && s.character && s.character !== state.character) { applyCharacter(s.character); hype(14); say(`${charById(s.character).name}(으)로 바꿨어요! 🐾`); } });
  api.onSettings((s) => { if (s && s.userMode && s.userMode !== state.userMode) { applyUserMode(s.userMode); say(s.userMode === 'student' ? '대학생 모드로 바꿨어요 🎓' : '직장인 모드로 바꿨어요 💼'); } });

  // 우클릭 메뉴
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, pre')) return; // 입력칸은 기본 메뉴(복사/붙여넣기)
    e.preventDefault();
    api.showMenu();
  });
  api.onMenuAction(handleMenuAction);

  // 주간 업무 보고
  $('rpToggle').addEventListener('click', () => updateReport({ enabled: !report.enabled }));
  $('rpDirBtn').addEventListener('click', async () => { report = await api.chooseReportDir(); renderReport(); });
  $('rpDir').addEventListener('click', () => api.openReportDir());
  $('rpDay').addEventListener('change', (e) => updateReport({ weekday: Number(e.target.value) }));
  $('rpTime').addEventListener('change', (e) => { if (e.target.value) updateReport({ time: e.target.value }); });
  document.querySelectorAll('#report [data-fmt]').forEach((b) => b.addEventListener('click', () => updateReport({ format: b.dataset.fmt })));
  document.querySelectorAll('#report [data-inc]').forEach((b) => b.addEventListener('click', () => updateReport({ include: { [b.dataset.inc]: !(report.include || {})[b.dataset.inc] } })));
  $('rpSave').addEventListener('click', async () => {
    const r = await api.saveReportNow();
    if (r && r.ok) { say(`주간 보고 저장 완료! 📄 ${r.fileName}`); report = await api.getReport(); renderReport(); }
    else if (r && r.error) say(r.error);
  });
  $('rpClose').addEventListener('click', () => { $('report').hidden = true; });
  api.onReportSaved((r) => say(`이번 주 업무 보고를 저장했어요 📄 ${r.fileName}`));

  // 시간표
  $('ttAdd').addEventListener('click', () => openClassForm(null));
  $('cfSave').addEventListener('click', saveClassForm);
  $('cfCancel').addEventListener('click', () => { $('clsForm').hidden = true; });
  $('cfDel').addEventListener('click', deleteClass);
  $('clsForm').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveClassForm(); });
  window.addEventListener('resize', () => renderTimetable());

  // 마감 알림 (메인 프로세스가 오전 9시 이후 D-3 · D-1 · D-day에 보냄)
  api.onDeadlineAlert((a) => {
    hype(16);
    say({ tag: a.tag, tagCls: a.d === 0 ? 'd' : 'd1', rest: a.text, line2: a.d === 0 ? '오늘 마감이에요! 화이팅 🔥' : a.d === 1 ? '내일 마감이에요! 🔥' : `마감까지 ${a.d}일 남았어요 📎` });
  });
}

// ---------- 자유 이동 ----------
// 캐릭터·시계·빈 공간 어디를 눌러도 창을 끌 수 있음 (실제 이동은 메인 프로세스가 처리).
// 4px 이상 움직였으면 이동, 아니면 클릭으로 처리.
const NO_DRAG = 'button, input, textarea, select, a, .todo, .ticket, .pick, .day, .picker, .detail, .todos, .calendar, .connect, .report, .tt';
let drag = null;
let suppressClick = false;

let mainDragging = false;

function initDrag() {
  api.onDragMoved(() => {
    if (drag) drag.moved = true;
    document.body.classList.add('dragging');
  });

  const end = async () => {
    const d = drag;
    drag = null;
    document.body.classList.remove('dragging');
    if (d && d.moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 50); }
    if (!mainDragging) return;
    mainDragging = false;
    await api.dragEnd();
  };

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest(NO_DRAG) && !e.target.closest('.dragon-wrap')) return;
    drag = { sx: e.screenX, sy: e.screenY, moved: false };
    mainDragging = true;
    api.dragStart();
  });
  document.addEventListener('pointermove', (e) => {
    // 버튼이 이미 떼어졌는데 이동이 계속되면 즉시 멈춤 (놓쳐도 마우스만 움직이면 풀림)
    if (mainDragging && e.buttons === 0) return end();
    if (drag && !drag.moved && (Math.abs(e.screenX - drag.sx) >= 4 || Math.abs(e.screenY - drag.sy) >= 4)) {
      drag.moved = true;
      document.body.classList.add('dragging');
    }
  });
  document.addEventListener('pointerup', end);
  document.addEventListener('mouseup', end);
  document.addEventListener('pointercancel', end);
  document.addEventListener('mouseleave', (e) => { if (e.buttons === 0) end(); });
  window.addEventListener('blur', end);
  // 드래그 직후 발생하는 클릭(펼치기 등)은 무시
  document.addEventListener('click', (e) => {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}

(async function init() {
  const data = await api.load();
  state.todos = Array.isArray(data.todos) ? data.todos : [];
  setPinned(data.settings && data.settings.pinnedOpen);
  applyMode(data.mode || 'collapsed');
  state.image = (data.settings && data.settings.image) || localStorage.getItem('image') || 'auto';
  state.custom = await api.listImages();
  state.timetable = Array.isArray(data.timetable) ? data.timetable : JSON.parse(localStorage.getItem('timetable') || '[]');
  state.userMode = (data.settings && data.settings.userMode) || localStorage.getItem('userMode') || 'worker';
  state.character = charById((data.settings && data.settings.character) || localStorage.getItem('character') || 'mongsil').id;
  bind();
  bindFeatures();
  applyUserMode(state.userMode);
  initDrag();
  api.onUsage(renderUsage);
  api.onShowConnect(openConnect);
  $('cnGo').addEventListener('click', () => {
    if ($('cnGo').textContent === '완료') return closeConnect();
    runConnectAll();
  });
  $('cnLater').addEventListener('click', closeConnect);
  api.getUsage().then(renderUsage).catch(() => {});
  tick();
  setInterval(tick, 1000);
  renderAll();
  idleTalk();
})();
