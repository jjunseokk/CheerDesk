const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, dialog, shell, Notification } = require('electron');
const F = require('./features');
const os = require('os');
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const isMac = process.platform === 'darwin';
const DATA_FILE = () => path.join(app.getPath('userData'), 'cheerdesk-data.json');

// 접힘 / 펼침 창 크기 (가로형)
const SIZES = {
  collapsed: { width: 320, height: 142 },
  expanded: { width: 780, height: 400 },
};

let win = null;
let tray = null;
let mode = 'collapsed';
let collapseTimer = null;
let data = {
  todos: [],
  timetable: [],
  settings: { alwaysOnTop: true, pinnedOpen: false, anchor: null, image: 'auto', customImages: [], userMode: null, character: null, notified: [], report: {} },
};
let dialogOpen = false;
let menuOpen = false;

// ---------- 데이터 저장/불러오기 ----------
function loadData() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE(), 'utf8'));
    data = {
      todos: Array.isArray(raw.todos) ? raw.todos : [],
      timetable: Array.isArray(raw.timetable) ? raw.timetable : [],
      settings: { ...data.settings, ...(raw.settings || {}) },
    };
    // 예전 버전 사용자도 한 번은 '최상단 고정'으로 켜 줌 (이후엔 사용자가 끈 값 유지)
    if (!data.settings.topDefaultV2) { data.settings.alwaysOnTop = true; data.settings.topDefaultV2 = true; }
  } catch {
    /* 첫 실행: 기본값 */
  }
}

let saveTimer = null;
function writeNow() {
  try {
    const tmp = DATA_FILE() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, DATA_FILE());
  } catch (e) {
    console.error('save failed', e);
  }
}
function saveData() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 200);
}

// ---------- 창 위치 계산 ----------
// 화면 오른쪽에 있으면 오른쪽 끝을 기준으로 늘어나고, 화면 밖으로 나가지 않게 보정
function computeBounds(prev, { width, height }) {
  const wa = screen.getDisplayMatching(prev).workArea;
  const rightSide = prev.x + prev.width / 2 > wa.x + wa.width / 2;
  let x = rightSide ? prev.x + prev.width - width : prev.x;
  let y = prev.y;
  x = Math.min(Math.max(x, wa.x), wa.x + wa.width - width);
  y = Math.min(Math.max(y, wa.y), wa.y + wa.height - height);
  return { x: Math.round(x), y: Math.round(y), width, height };
}

function defaultAnchor() {
  const wa = screen.getPrimaryDisplay().workArea;
  const s = SIZES.collapsed;
  return { x: wa.x + wa.width - s.width - 24, y: wa.y + 24, width: s.width, height: s.height };
}

function validAnchor(b) {
  if (!b || typeof b.x !== 'number') return false;
  return screen.getAllDisplays().some(({ workArea: w }) =>
    b.x + b.width > w.x + 20 && b.x < w.x + w.width - 20 && b.y >= w.y - 20 && b.y < w.y + w.height - 40
  );
}

function rememberBounds() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  data.settings.anchor = b;
  // 접힌 상태 위치는 따로 기억 → 펼쳤다 접어도 같은 자리로 돌아옴
  if (mode === 'collapsed') data.settings.collapsedPos = { x: b.x, y: b.y };
  saveData();
}

// 접힌 위젯이 화면 밖으로 나가지 않게만 보정 (화면 안이면 위치 그대로)
function keepOnScreen(b) {
  const wa = screen.getDisplayMatching(b).workArea;
  const x = Math.min(Math.max(b.x, wa.x), wa.x + wa.width - b.width);
  const y = Math.min(Math.max(b.y, wa.y), wa.y + wa.height - b.height);
  return { ...b, x: Math.round(x), y: Math.round(y) };
}

let expandedOpenPos = null; // 펼친 직후 창 위치 (펼친 상태에서 옮긴 거리 계산용)

function setMode(next) {
  if (!win || (next !== 'collapsed' && next !== 'expanded')) return mode;
  clearTimeout(collapseTimer);
  stopDrag(); // 펼치기/접기 전에 이동 중이던 상태를 반드시 끝냄
  const prevMode = mode;
  const cur = win.getBounds();
  let b;
  if (next === 'expanded') {
    if (prevMode === 'collapsed') data.settings.collapsedPos = { x: cur.x, y: cur.y };
    b = computeBounds(cur, SIZES.expanded);
    expandedOpenPos = { x: b.x, y: b.y };
  } else {
    const cp = data.settings.collapsedPos;
    if (prevMode === 'expanded' && cp && expandedOpenPos) {
      // 원래 접힌 자리 + 펼친 상태에서 직접 옮긴 만큼
      b = keepOnScreen({
        x: cp.x + (cur.x - expandedOpenPos.x),
        y: cp.y + (cur.y - expandedOpenPos.y),
        ...SIZES.collapsed,
      });
    } else if (cp && validAnchor({ ...cp, ...SIZES.collapsed })) {
      b = keepOnScreen({ ...cp, ...SIZES.collapsed });
    } else {
      b = computeBounds(cur, SIZES.collapsed);
    }
    expandedOpenPos = null;
  }
  mode = next;
  win.setResizable(true);
  win.setBounds(b);
  win.setResizable(false);
  win.webContents.send('mode:changed', mode);
  rememberBounds();
  return mode;
}

// ---------- 창 ----------
function createWindow() {
  mode = data.settings.pinnedOpen ? 'expanded' : 'collapsed';
  const cp = data.settings.collapsedPos;
  const cpBounds = cp && { ...cp, ...SIZES.collapsed };
  const anchor = validAnchor(cpBounds) ? cpBounds : validAnchor(data.settings.anchor) ? data.settings.anchor : defaultAnchor();
  const b = mode === 'collapsed' && validAnchor(cpBounds) ? keepOnScreen(cpBounds) : computeBounds(anchor, SIZES[mode]);
  if (mode === 'expanded') expandedOpenPos = { x: b.x, y: b.y };

  win = new BrowserWindow({
    ...b,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    title: 'CheerDesk',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // 가려져 있어도 시계가 멈추지 않게
    },
  });

  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  applyTop();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.on('moved', rememberBounds);
  win.on('move', rememberBounds);

  // 고정하지 않았으면 다른 곳을 클릭할 때 자동으로 접힘
  win.on('blur', () => {
    if (mode !== 'expanded' || data.settings.pinnedOpen || dialogOpen || menuOpen) return;
    clearTimeout(collapseTimer);
    collapseTimer = setTimeout(() => setMode('collapsed'), 250);
  });
  win.on('focus', () => clearTimeout(collapseTimer));
  // Windows는 다른 창이 포커스를 가져가면 최상단이 풀릴 때가 있어 다시 걸어 줌
  // (숨긴 창에는 하지 않음 — 숨기기(–)를 누른 직후 다시 떠오르던 문제)
  win.on('blur', () => { if (data.settings.alwaysOnTop && !hiddenByUser) setTimeout(applyTop, 50); });
  win.on('show', () => { hiddenByUser = false; applyTop(); });

  win.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });
}

function toggleWindow() {
  if (!win) return;
  if (win.isVisible()) hideWidget();
  else { hiddenByUser = false; win.show(); win.focus(); applyTop(); }
}

function broadcastSettings() {
  win && win.webContents.send('settings:changed', data.settings);
  buildTrayMenu();
}

// 최상단 고정: 다른 프로그램 창보다 항상 위
let hiddenByUser = false;
function applyTop() {
  if (!win || win.isDestroyed() || hiddenByUser || !win.isVisible()) return;
  if (data.settings.alwaysOnTop) {
    win.setAlwaysOnTop(true, 'screen-saver');
    if (!isMac) win.moveTop();
  } else win.setAlwaysOnTop(false);
}

function setAlwaysOnTop(v) {
  data.settings.alwaysOnTop = !!v;
  applyTop();
  saveData();
  broadcastSettings();
}

function setPinnedOpen(v) {
  data.settings.pinnedOpen = !!v;
  saveData();
  if (v) setMode('expanded');
  broadcastSettings();
}

// ---------- 트레이 / 메뉴바 ----------
function buildTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: '위젯 보이기/숨기기', click: toggleWindow },
    { label: '모드', submenu: modeSubmenu() },
    { label: '캐릭터', submenu: characterSubmenu() },
    { label: 'AI 사용량 연결 (Codex · Claude Code)…', click: showConnectPanel },
    { label: 'Claude Code 연결 해제', enabled: claudeConnected(), click: () => { disconnectClaude(); refreshUsage(); buildTrayMenu(); } },
    { type: 'separator' },
    { label: '펼친 상태로 고정', type: 'checkbox', checked: !!data.settings.pinnedOpen, click: (i) => setPinnedOpen(i.checked) },
    { label: '최상단에 고정', type: 'checkbox', checked: !!data.settings.alwaysOnTop, click: (i) => setAlwaysOnTop(i.checked) },
    { label: '로그인 시 자동 실행', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked }) },
    { label: '위치 초기화', click: () => {
        const a = defaultAnchor();
        data.settings.collapsedPos = { x: a.x, y: a.y };
        win.setBounds(computeBounds(a, SIZES[mode]));
        if (mode === 'expanded') expandedOpenPos = win.getPosition().reduce((o, v, i) => (i ? { ...o, y: v } : { x: v }), {});
        rememberBounds();
        win.show();
      } },
    { type: 'separator' },
    { label: '종료', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
}

// 트레이 아이콘: Windows는 고른 고양이 모양, Mac 메뉴바는 흑백 템플릿
function trayImage() {
  if (isMac) return nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'));
  const c = data.settings.character || 'mongsil';
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', `tray-${c}.png`));
  return img.isEmpty() ? nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')) : img;
}

function createTray() {
  const img = trayImage();
  if (isMac) img.setTemplateImage(true);
  tray = new Tray(img);
  tray.setToolTip('CheerDesk - 응원 위젯');
  if (!isMac) tray.on('click', toggleWindow);
  buildTrayMenu();
}

// ---------- 위젯 이미지 ----------
const IMG_DIR = () => path.join(app.getPath('userData'), 'images');
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAX_IMG = 10 * 1024 * 1024;

function customImageList() {
  const list = Array.isArray(data.settings.customImages) ? data.settings.customImages : [];
  return list.map((c) => {
    try {
      const buf = fs.readFileSync(path.join(IMG_DIR(), c.file));
      const mime = MIME[path.extname(c.file).toLowerCase()] || 'image/png';
      return { id: c.id, name: c.name, url: `data:${mime};base64,${buf.toString('base64')}` };
    } catch {
      return null;
    }
  }).filter(Boolean);
}

async function addCustomImage() {
  dialogOpen = true;
  try {
    const res = await dialog.showOpenDialog(win, {
      title: '위젯 이미지 선택',
      properties: ['openFile'],
      filters: [{ name: '이미지', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false };
    const src = res.filePaths[0];
    const ext = path.extname(src).toLowerCase();
    if (!MIME[ext]) return { ok: false, error: 'png, jpg, gif, webp 파일만 사용할 수 있어요.' };
    if (fs.statSync(src).size > MAX_IMG) return { ok: false, error: '10MB 이하 이미지만 사용할 수 있어요.' };
    fs.mkdirSync(IMG_DIR(), { recursive: true });
    const id = Date.now().toString(36);
    fs.copyFileSync(src, path.join(IMG_DIR(), id + ext));
    data.settings.customImages = [...(data.settings.customImages || []), { id, file: id + ext, name: path.basename(src) }];
    data.settings.image = 'c:' + id;
    saveData();
    return { ok: true, id };
  } finally {
    dialogOpen = false;
    if (win) { win.show(); win.focus(); }
  }
}

function removeCustomImage(id) {
  const list = data.settings.customImages || [];
  const item = list.find((c) => c.id === id);
  if (item) { try { fs.unlinkSync(path.join(IMG_DIR(), item.file)); } catch {} }
  data.settings.customImages = list.filter((c) => c.id !== id);
  if (data.settings.image === 'c:' + id) data.settings.image = 'auto';
  saveData();
  return true;
}

// ---------- AI 사용량 (Codex · Claude Code 로컬 기록) ----------
// 공식 API가 아니라 각 도구가 내 컴퓨터에 남기는 기록 파일을 읽음. 형식이 안 맞으면 '기록 없음'으로 표시.
const CLAUDE_USAGE_URL = 'https://claude.ai/settings/usage';

function isToday(ms) {
  const d = new Date(ms), n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

function readTail(file, bytes) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    if (len < size) lines.shift(); // 잘린 첫 줄 버림
    return lines;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

// 최근 파일부터 찾기: 하위 폴더 이름을 내림차순으로 훑으며 최대 max개 수집
function recentJsonl(root, max, depth = 0) {
  const out = [];
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  const files = entries.filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => {
    const f = path.join(root, e.name);
    try { return { file: f, mtime: fs.statSync(f).mtimeMs }; } catch { return null; }
  }).filter(Boolean);
  out.push(...files);
  if (depth < 4) {
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
    for (const d of dirs) {
      if (out.length >= max) break;
      out.push(...recentJsonl(path.join(root, d), max - out.length, depth + 1));
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, max);
}

// used_percent = 사용한 비율. 초기화 시각이 지났거나, 초기화 시각이 없는데 기록이 한도 기간보다 오래됐으면 '초기화됨'으로 봄
function parseLimit(l, eventMs, defaultWindowMin) {
  if (!l || typeof l.used_percent !== 'number') return null;
  const windowMin = l.window_minutes || defaultWindowMin;
  let resetAt = null;
  if (typeof l.resets_at === 'number') resetAt = l.resets_at > 1e12 ? l.resets_at : l.resets_at * 1000;
  else if (typeof l.resets_in_seconds === 'number' && eventMs) resetAt = eventMs + l.resets_in_seconds * 1000;
  const now = Date.now();
  const expired = resetAt ? resetAt <= now : (eventMs ? eventMs + windowMin * 60000 <= now : true);
  const used = expired ? 0 : Math.max(0, Math.min(100, l.used_percent));
  return { used, left: 100 - used, resetAt: expired ? null : resetAt, windowMin, expired };
}

function codexUsage() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const files = recentJsonl(path.join(home, 'sessions'), 40);
  if (!files.length) return { available: false };
  let limits = null;        // 가장 최근에 기록된 한도 정보
  let latestEvent = null;   // 가장 최근 token_count 이벤트 시각
  let todayTokens = 0;
  for (const { file, mtime } of files) {
    const lines = readTail(file, 512 * 1024);
    let lastTotal = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.includes('token_count')) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const p = o.payload || o;
      if (p.type !== 'token_count') continue;
      const t = Date.parse(o.timestamp) || mtime;
      if (!latestEvent || t > latestEvent) latestEvent = t;
      const total = p.info && p.info.total_token_usage && p.info.total_token_usage.total_tokens;
      if (lastTotal === null && typeof total === 'number') lastTotal = total;
      const rl = p.rate_limits || (p.info && p.info.rate_limits);
      if (rl && (!limits || t > limits.asOf)) {
        limits = { primary: parseLimit(rl.primary, t, 300), secondary: parseLimit(rl.secondary, t, 10080), asOf: t };
      }
      if (lastTotal !== null && limits) break;
    }
    if (isToday(mtime) && lastTotal) todayTokens += lastTotal;
    if (limits && !isToday(mtime)) break;
  }
  if (!limits && !todayTokens) return { available: false };
  return { available: true, ...(limits || {}), latestEvent, todayTokens };
}

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const CLAUDE_USAGE_FILE = () => path.join(claudeHome(), 'cheerdesk-usage.json');
const CLAUDE_SCRIPT = () => path.join(claudeHome(), 'cheerdesk-statusline.js');

function toEpochSec(v) {
  if (typeof v === 'number') return v > 1e12 ? v / 1000 : v;
  if (typeof v === 'string') { const t = Date.parse(v); return isNaN(t) ? undefined : t / 1000; }
  return undefined;
}

function claudeConnected() {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(claudeHome(), 'settings.json'), 'utf8'));
    return !!(s.statusLine && String(s.statusLine.command || '').includes('cheerdesk-statusline'));
  } catch { return false; }
}

function claudeCodeUsage() {
  const home = claudeHome();
  const result = { available: false, connected: claudeConnected(), todayTokens: 0 };

  // 1) 요금제 한도: Claude Code 상태줄이 저장한 rate_limits
  try {
    const u = JSON.parse(fs.readFileSync(CLAUDE_USAGE_FILE(), 'utf8'));
    const rl = u.rate_limits || {};
    const conv = (w) => w && typeof w.used_percentage === 'number'
      ? { used_percent: w.used_percentage, resets_at: toEpochSec(w.resets_at) } : null;
    result.primary = parseLimit(conv(rl.five_hour), u.updatedAt, 300);
    result.secondary = parseLimit(conv(rl.seven_day), u.updatedAt, 10080);
    result.asOf = u.updatedAt;
    result.available = !!(result.primary || result.secondary);
  } catch {}

  // 2) 오늘 토큰: Claude Code 대화 기록
  const files = recentJsonl(path.join(home, 'projects'), 60).filter((f) => isToday(f.mtime));
  const seen = new Set();
  for (const { file } of files) {
    for (const line of readTail(file, 8 * 1024 * 1024)) {
      if (!line.includes('"usage"')) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const us = o.message && o.message.usage;
      if (!us || !o.timestamp || !isToday(Date.parse(o.timestamp))) continue;
      const key = (o.message.id || '') + ':' + (o.requestId || '');
      if (key !== ':' && seen.has(key)) continue;
      seen.add(key);
      result.todayTokens += (us.input_tokens || 0) + (us.output_tokens || 0) + (us.cache_creation_input_tokens || 0);
    }
  }
  return result;
}

// ---------- 한 번에 연결 (Codex · Claude Code) ----------
const CLAUDE_CFG = () => path.join(claudeHome(), 'cheerdesk-statusline.json');
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

function hasNode() {
  try { execFileSync('node', ['--version'], { timeout: 4000, windowsHide: true, stdio: 'ignore' }); return true; }
  catch { return false; }
}

// 상태줄 실행 명령 만들기: node가 있으면 node, 없으면 CheerDesk 자신을 Node처럼 실행(ELECTRON_RUN_AS_NODE)
function statusLineCommand() {
  const script = CLAUDE_SCRIPT().replace(/\\/g, '/');
  if (hasNode()) return `node "${script}"`;
  const exe = process.execPath;
  if (process.platform === 'win32') {
    const wrapper = path.join(claudeHome(), 'cheerdesk-statusline.cmd');
    fs.writeFileSync(wrapper, `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${exe}" "%~dp0cheerdesk-statusline.js"\r\n`, 'utf8');
    return `"${wrapper.replace(/\\/g, '/')}"`;
  }
  const wrapper = path.join(claudeHome(), 'cheerdesk-statusline.sh');
  fs.writeFileSync(wrapper, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${exe}" "$(dirname "$0")/cheerdesk-statusline.js"\n`, 'utf8');
  fs.chmodSync(wrapper, 0o755);
  return `"${wrapper}"`;
}

function readClaudeSettings() {
  const p = path.join(claudeHome(), 'settings.json');
  if (!fs.existsSync(p)) return { path: p, settings: {} };
  return { path: p, settings: JSON.parse(fs.readFileSync(p, 'utf8')) }; // 파싱 실패 시 throw → 건드리지 않음
}

async function connectClaude() {
  const home = claudeHome();
  if (!fs.existsSync(home)) return { ok: false, reason: 'not_installed', error: 'Claude Code를 찾지 못했어요. 설치 후 한 번 실행하고 다시 눌러 주세요.' };
  let s;
  try { s = readClaudeSettings(); }
  catch { return { ok: false, error: 'Claude Code 설정 파일(settings.json) 형식이 올바르지 않아 건드리지 않았어요.' }; }
  try {
    const existing = s.settings.statusLine && String(s.settings.statusLine.command || '');
    // 기존 상태줄은 기억해 두었다가 계속 실행 (사용자 화면은 그대로)
    if (existing && !existing.includes('cheerdesk-statusline')) {
      fs.writeFileSync(CLAUDE_CFG(), JSON.stringify({ prevCommand: existing, prevStatusLine: s.settings.statusLine }, null, 2), 'utf8');
    } else if (!existing && !fs.existsSync(CLAUDE_CFG())) {
      fs.writeFileSync(CLAUDE_CFG(), JSON.stringify({ prevCommand: null, prevStatusLine: null }, null, 2), 'utf8');
    }
    const backup = s.path + '.cheerdesk-backup';
    if (fs.existsSync(s.path) && !fs.existsSync(backup)) fs.copyFileSync(s.path, backup);
    // asar 안의 파일은 readFileSync로 읽어서 복사
    fs.writeFileSync(CLAUDE_SCRIPT(), fs.readFileSync(path.join(__dirname, 'claude-statusline.js'), 'utf8'), 'utf8');
    s.settings.statusLine = { type: 'command', command: statusLineCommand() };
    fs.writeFileSync(s.path, JSON.stringify(s.settings, null, 2), 'utf8');
    return { ok: true, keptPrevious: !!(existing && !existing.includes('cheerdesk-statusline')) };
  } catch (e) {
    return { ok: false, error: '연결 중 오류: ' + e.message };
  }
}

function disconnectClaude() {
  try {
    const s = readClaudeSettings();
    let prev = null;
    try { prev = JSON.parse(fs.readFileSync(CLAUDE_CFG(), 'utf8')).prevStatusLine; } catch {}
    if (prev) s.settings.statusLine = prev; else delete s.settings.statusLine;
    fs.writeFileSync(s.path, JSON.stringify(s.settings, null, 2), 'utf8');
    for (const f of [CLAUDE_CFG(), CLAUDE_SCRIPT(), CLAUDE_USAGE_FILE(),
      path.join(claudeHome(), 'cheerdesk-statusline.cmd'), path.join(claudeHome(), 'cheerdesk-statusline.sh')]) {
      try { fs.unlinkSync(f); } catch {}
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: '해제 중 오류: ' + e.message };
  }
}

function aiStatus() {
  const cx = codexUsage();
  return {
    codex: { installed: fs.existsSync(codexHome()), hasData: !!cx.available },
    claude: { installed: fs.existsSync(claudeHome()), connected: claudeConnected() },
  };
}

async function connectAll() {
  const claude = fs.existsSync(claudeHome()) ? await connectClaude() : { ok: false, reason: 'not_installed' };
  const st = aiStatus();
  refreshUsage();
  return { codex: st.codex, claude: { ...st.claude, result: claude } };
}

function showConnectPanel() {
  if (!win) return;
  win.show();
  setMode('expanded');
  win.webContents.send('ui:showConnect');
}

// 상태줄이 사용량 파일을 갱신하면 바로 반영
let claudeWatchStarted = false;
function watchClaudeUsage() {
  if (claudeWatchStarted) return;
  claudeWatchStarted = true;
  fs.watchFile(CLAUDE_USAGE_FILE(), { interval: 3000 }, () => refreshUsage());
}

let lastUsage = null;
function refreshUsage() {
  try {
    lastUsage = { codex: codexUsage(), claude: claudeCodeUsage(), updatedAt: Date.now() };
  } catch (e) {
    lastUsage = { codex: { available: false }, claude: { available: false }, updatedAt: Date.now() };
  }
  if (win && !win.isDestroyed()) win.webContents.send('usage:update', lastUsage);
  return lastUsage;
}
setInterval(refreshUsage, 60 * 1000);
app.whenReady().then(watchClaudeUsage);

// ---------- 사용자 모드 (직장인 / 대학생) ----------
function setUserMode(v) {
  if (v !== 'worker' && v !== 'student') return data.settings.userMode;
  data.settings.userMode = v;
  saveData();
  if (win) win.webContents.send('settings:changed', data.settings);
  buildTrayMenu();
  return v;
}

const CHARACTERS = [['mongsil', '몽실이'], ['cheese', '치즈'], ['kongtteok', '콩떡이']];
function setCharacter(v) {
  if (!CHARACTERS.some(([id]) => id === v)) return data.settings.character;
  data.settings.character = v;
  saveData();
  if (tray && !isMac) tray.setImage(trayImage());
  if (win) win.webContents.send('settings:changed', data.settings);
  buildTrayMenu();
  return v;
}
function characterSubmenu() {
  const cur = data.settings.character || 'mongsil';
  return CHARACTERS.map(([id, name]) => ({ label: `🐱 ${name}`, type: 'radio', checked: cur === id, click: () => setCharacter(id) }));
}

function modeSubmenu() {
  const m = data.settings.userMode || 'worker';
  return [
    { label: '💼 직장인', type: 'radio', checked: m === 'worker', click: () => setUserMode('worker') },
    { label: '🎓 대학생', type: 'radio', checked: m === 'student', click: () => setUserMode('student') },
  ];
}

// 위젯 우클릭 메뉴
function sendUi(action) {
  if (!win) return;
  win.show();
  if (mode !== 'expanded') setMode('expanded');
  win.webContents.send('menu:action', action);
}

function showWidgetMenu() {
  if (!win) return;
  const student = data.settings.userMode === 'student';
  const template = [
    { label: '모드', submenu: modeSubmenu() },
    { label: '캐릭터', submenu: characterSubmenu() },
    { type: 'separator' },
    mode === 'expanded'
      ? { label: '접기', click: () => setMode('collapsed') }
      : { label: '펼치기', click: () => setMode('expanded') },
    { label: student ? '할 일 추가…' : '업무 추가…', click: () => sendUi('addTask') },
    ...(student ? [{ label: '시간표…', click: () => sendUi('timetable') }] : []),
    { label: '이미지 바꾸기…', click: () => sendUi('image') },
    { label: '최상단에 고정', type: 'checkbox', checked: !!data.settings.alwaysOnTop, click: (i) => setAlwaysOnTop(i.checked) },
    ...(!student ? [{ label: '주간 업무 보고 설정…', click: () => sendUi('report') }] : []),
    { type: 'separator' },
    { label: 'AI 사용량 연결…', click: showConnectPanel },
    { label: '숨기기', click: hideWidget },
  ];
  menuOpen = true;
  Menu.buildFromTemplate(template).popup({ window: win, callback: () => { setTimeout(() => { menuOpen = false; }, 300); } });
}

// ---------- 마감 알림 (D-3 · D-1 · D-day, 오전 9시 이후 한 번) ----------
function checkDeadlines() {
  const now = new Date();
  if (now.getHours() < 9) return;
  const notified = Array.isArray(data.settings.notified) ? data.settings.notified : [];
  const due = F.dueDeadlineAlerts(data.todos, now, notified);
  if (!due.length) return;
  for (const a of due) {
    const msg = F.alertText(a.task, a.d);
    try { if (Notification.isSupported()) new Notification({ title: msg.title, body: msg.body, silent: false }).show(); } catch {}
    if (win && !win.isDestroyed()) win.webContents.send('alert:deadline', { tag: msg.tag, text: a.task.text, body: msg.body, d: a.d });
    notified.push(a.key);
  }
  data.settings.notified = notified.slice(-500);
  saveData();
}

// ---------- 주간 업무 보고 (직장인) ----------
function reportOpt() {
  const r = { ...F.REPORT_DEFAULTS, ...(data.settings.report || {}) };
  r.include = { ...F.REPORT_DEFAULTS.include, ...((data.settings.report || {}).include || {}) };
  if (!r.dir) r.dir = path.join(app.getPath('documents'), 'CheerDesk 주간보고');
  return r;
}

function reportState() {
  const opt = reportOpt();
  const rep = F.buildReport(data.todos, opt, new Date());
  return { ...opt, preview: rep.text, fileName: rep.fileName };
}

function saveReport(manual) {
  const opt = reportOpt();
  const now = new Date();
  const rep = F.buildReport(data.todos, opt, now);
  try {
    fs.mkdirSync(opt.dir, { recursive: true });
    const file = path.join(opt.dir, rep.fileName);
    fs.writeFileSync(file, rep.text, 'utf8');
    data.settings.report = { ...(data.settings.report || {}), lastSavedWeek: rep.week, lastSavedAt: Date.now(), lastFile: file };
    saveData();
    if (!manual) {
      try { if (Notification.isSupported()) new Notification({ title: '주간 업무 보고 저장됨', body: rep.fileName }).show(); } catch {}
      if (win && !win.isDestroyed()) win.webContents.send('report:saved', { file, fileName: rep.fileName });
    }
    return { ok: true, file, fileName: rep.fileName };
  } catch (e) {
    return { ok: false, error: '저장하지 못했어요: ' + e.message };
  }
}

function checkWeeklyReport() {
  const opt = reportOpt();
  if (!opt.enabled || data.settings.userMode === 'student') return;
  const now = new Date();
  if (now < F.scheduledAt(opt, now)) return;
  if (opt.lastSavedWeek === F.isoWeek(now)) return;
  saveReport(false);
}

setInterval(() => { try { checkDeadlines(); checkWeeklyReport(); } catch (e) { console.error(e); } }, 60 * 1000);

// ---------- IPC ----------
ipcMain.handle('data:load', () => ({ ...data, mode }));
ipcMain.handle('todos:save', (_e, todos) => {
  if (Array.isArray(todos)) { data.todos = todos; saveData(); }
  return true;
});
ipcMain.handle('win:setMode', (_e, m) => setMode(m));
ipcMain.handle('settings:pinnedOpen', (_e, v) => { setPinnedOpen(v); return data.settings; });
ipcMain.handle('settings:alwaysOnTop', (_e, v) => { setAlwaysOnTop(v); return data.settings; });
function hideWidget() {
  if (!win) return;
  hiddenByUser = true;
  stopDrag();
  clearTimeout(collapseTimer);
  win.hide();
}
ipcMain.handle('win:hide', () => hideWidget());

// 자유 이동: 마우스를 누르는 동안 메인 프로세스가 커서 위치를 따라 창을 옮김
// (렌더러 이벤트에 의존하지 않아 창이 움직여도 끊기지 않음)
let dragState = null;
function stopDrag() {
  if (!dragState) return false;
  clearInterval(dragState.timer);
  const moved = dragState.moved;
  dragState = null;
  if (moved) rememberBounds();
  return moved;
}
ipcMain.on('win:dragStart', (e) => {
  if (!win) return;
  stopDrag();
  const start = screen.getCursorScreenPoint();
  const b = win.getBounds();
  dragState = { start, b, moved: false, timer: null };
  dragState.timer = setInterval(() => {
    if (!dragState || !win || win.isDestroyed()) return stopDrag();
    const p = screen.getCursorScreenPoint();
    const dx = p.x - dragState.start.x;
    const dy = p.y - dragState.start.y;
    if (!dragState.moved) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      dragState.moved = true;
      e.sender.send('win:dragMoved');
    }
    // 크기를 고정해서 setBounds (Windows 배율 환경에서 창 크기가 변하는 문제 방지)
    const size = SIZES[mode]; // 항상 현재 모드 크기로 고정
    win.setBounds({ x: dragState.b.x + dx, y: dragState.b.y + dy, width: size.width, height: size.height });
  }, 10);
  // 안전장치: 버튼을 놓는 이벤트를 못 받아도 30초 뒤 종료
  setTimeout(() => { if (dragState && Date.now() - dragState.started > 29000) stopDrag(); }, 30000);
  dragState.started = Date.now();
});
ipcMain.handle('win:dragEnd', () => stopDrag());
ipcMain.handle('image:list', () => customImageList());
ipcMain.handle('usage:get', () => refreshUsage());
ipcMain.handle('usage:openClaude', () => shell.openExternal(CLAUDE_USAGE_URL));
ipcMain.handle('usage:connectClaude', async () => { const r = await connectClaude(); refreshUsage(); return r; });
ipcMain.handle('ai:status', () => aiStatus());
ipcMain.handle('ai:connectAll', () => connectAll());
ipcMain.handle('ai:disconnectClaude', () => { const r = disconnectClaude(); refreshUsage(); buildTrayMenu(); return r; });
ipcMain.handle('ai:onboarded', () => { data.settings.onboarded = true; saveData(); return true; });
ipcMain.handle('settings:userMode', (_e, v) => setUserMode(v));
ipcMain.handle('settings:character', (_e, v) => setCharacter(v));
ipcMain.handle('menu:show', () => showWidgetMenu());
ipcMain.handle('timetable:save', (_e, list) => { if (Array.isArray(list)) { data.timetable = list; saveData(); } return true; });
ipcMain.handle('report:get', () => reportState());
ipcMain.handle('report:set', (_e, patch) => {
  const cur = data.settings.report || {};
  const next = { ...cur, ...(patch || {}) };
  if (patch && patch.include) next.include = { ...F.REPORT_DEFAULTS.include, ...(cur.include || {}), ...patch.include };
  data.settings.report = next;
  saveData();
  return reportState();
});
ipcMain.handle('report:chooseDir', async () => {
  dialogOpen = true;
  try {
    const r = await dialog.showOpenDialog(win, { title: '주간 업무 보고 저장 위치', defaultPath: reportOpt().dir, properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) { data.settings.report = { ...(data.settings.report || {}), dir: r.filePaths[0] }; saveData(); }
  } finally {
    dialogOpen = false;
    if (win) { win.show(); win.focus(); }
  }
  return reportState();
});
ipcMain.handle('report:saveNow', () => saveReport(true));
ipcMain.handle('report:openDir', () => { const d = reportOpt().dir; fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });
ipcMain.handle('image:set', (_e, v) => { if (typeof v === 'string') { data.settings.image = v; saveData(); } return data.settings.image; });
ipcMain.handle('image:add', () => addCustomImage());
ipcMain.handle('image:remove', (_e, id) => removeCustomImage(id));

// ---------- 앱 수명주기 ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });

  app.whenReady().then(() => {
    if (isMac && app.dock) app.dock.hide();
    if (process.platform === 'win32') app.setAppUserModelId('com.junseok.cheerdesk'); // Windows 알림 표시에 필요
    loadData();
    createWindow();
    createTray();
    // 처음 실행: 모드 선택 → AI 사용량 연결
    win.webContents.once('did-finish-load', () => {
      if (!data.settings.userMode || !data.settings.character || !data.settings.onboarded) {
        setTimeout(() => { win.show(); setMode('expanded'); win.webContents.send('ui:onboard', { needMode: !data.settings.userMode, needCharacter: !data.settings.character, needConnect: !data.settings.onboarded }); }, 600);
      }
      setTimeout(() => { try { checkDeadlines(); checkWeeklyReport(); } catch {} }, 5000);
    });
  });

  app.on('before-quit', () => {
    app.isQuitting = true;
    clearTimeout(saveTimer);
    writeNow();
  });

  app.on('window-all-closed', (e) => e.preventDefault());
  app.on('activate', () => { if (win) win.show(); });
}
