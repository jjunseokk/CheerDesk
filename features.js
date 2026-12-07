// CheerDesk 메인 프로세스용 기능 로직 (반복 일정 · 마감 알림 · 주간 업무 보고)
// Electron에 의존하지 않는 순수 함수만 모아둠 → 단독 테스트 가능
'use strict';

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const diffDays = (fromKey, toKey) => Math.round((parseKey(toKey) - parseKey(fromKey)) / 86400000);
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const md = (k) => { const d = parseKey(k); return `${d.getMonth() + 1}/${d.getDate()}`; };

// ---------- 반복 일정 ----------
const isRepeat = (t) => !!(t.repeat && t.repeat.type && t.repeat.type !== 'none');

function repeatMatches(t, key) {
  if (!isRepeat(t)) {
    const end = t.deadline && t.deadline >= t.date ? t.deadline : t.date;
    return t.date <= key && key <= end;
  }
  if (key < t.date) return false;
  const d = parseKey(key);
  const s = parseKey(t.date);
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

// ---------- 마감 알림 (D-3 · D-1 · D-day) ----------
const ALERT_DAYS = [3, 1, 0];

function dueDeadlineAlerts(todos, now, notified) {
  const today = keyOf(now);
  const out = [];
  for (const t of todos || []) {
    if (!t.deadline || t.alarm === false) continue;
    if (!isRepeat(t) && t.done) continue;
    const d = diffDays(today, t.deadline);
    if (!ALERT_DAYS.includes(d)) continue;
    const key = `${t.id}|${t.deadline}|${d}`;
    if (notified.includes(key)) continue;
    out.push({ key, task: t, d });
  }
  return out;
}

function alertText(task, d) {
  const dd = parseKey(task.deadline);
  const date = `${dd.getMonth() + 1}월 ${dd.getDate()}일 (${WEEK[dd.getDay()]})`;
  const tag = d === 0 ? 'D-day' : `D-${d}`;
  const body = d === 0 ? '오늘 마감이에요. 화이팅!' : d === 1 ? `내일(${date}) 마감이에요` : `${date} 마감이에요`;
  return { title: `마감 ${tag} · ${task.text}`, body, tag };
}

// ---------- 주간 업무 보고 ----------
const mondayOf = (d) => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const wk = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return `${y}-W${pad(wk)}`;
}

const REPORT_DEFAULTS = {
  enabled: false,
  dir: '',
  weekday: 5, // 1=월 … 7=일
  time: '18:00',
  format: 'md',
  include: { done: true, doing: true, notes: true, next: false },
  lastSavedWeek: null,
  lastSavedAt: null,
  lastFile: null,
};

// 이번 주 저장 예정 시각
function scheduledAt(opt, ref) {
  const [h, m] = String(opt.time || '18:00').split(':').map(Number);
  const day = addDays(mondayOf(ref), (Number(opt.weekday) || 5) - 1);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h || 0, m || 0);
}

function noteLines(t) {
  return [['문제', t.problem], ['원인', t.cause], ['해결', t.solution]]
    .filter(([, v]) => (v || '').trim())
    .map(([k, v]) => `${k}: ${v.trim().replace(/\s*\n\s*/g, ' / ')}`);
}

function buildReport(todos, optIn, ref = new Date()) {
  const opt = { ...REPORT_DEFAULTS, ...optIn, include: { ...REPORT_DEFAULTS.include, ...((optIn || {}).include || {}) } };
  const start = mondayOf(ref);
  const days = [...Array(7)].map((_, i) => keyOf(addDays(start, i)));
  const fri = days[4];
  const weekEnd = days[6];
  const todayKey = keyOf(ref);
  const list = todos || [];

  // 완료: 이번 주에 완료한 항목 (반복 일정은 날짜를 모아서 한 줄로)
  const doneMap = new Map();
  for (const t of list) {
    for (const k of days) {
      if (repeatMatches(t, k) && isDoneOn(t, k)) {
        if (!doneMap.has(t.id)) doneMap.set(t.id, { t, dates: [] });
        doneMap.get(t.id).dates.push(k);
      }
    }
  }
  const done = [...doneMap.values()].sort((a, b) => (a.dates[0] < b.dates[0] ? -1 : 1));

  // 진행중: 최근 4주부터 이번 주까지 기간이 겹치는 미완료 업무 (반복 일정 제외)
  const from = keyOf(addDays(start, -28));
  const doing = list
    .filter((t) => !isRepeat(t) && !t.done && t.date <= weekEnd && (t.deadline || t.date) >= from)
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  // 다음 주 일정: 다음 주 날짜 업무 + 다음 주 마감
  const nStart = addDays(start, 7);
  const nDays = [...Array(7)].map((_, i) => keyOf(addDays(nStart, i)));
  const nEnd = nDays[nDays.length - 1];
  const next = list
    .filter((t) => !isRepeat(t) && !t.done && t.date <= nEnd && (t.deadline || t.date) >= nDays[0])
    .sort((a, b) => ((a.deadline || a.date) < (b.deadline || b.date) ? -1 : 1));

  const dl = (t) => {
    if (!t.deadline) return '';
    const d = diffDays(todayKey, t.deadline);
    const tag = d === 0 ? 'D-day' : d > 0 ? `D-${d}` : '지남';
    return ` · 마감 ${md(t.deadline)} (${tag})`;
  };

  const isMd = opt.format !== 'txt';
  const H1 = (s) => (isMd ? `# ${s}` : `■ ${s}`);
  const H2 = (s) => (isMd ? `## ${s}` : `▶ ${s}`);
  // 주말에 한 일이 있으면 기간을 일요일까지 표시
  const weekendUsed = done.some((x) => x.dates.some((k) => k > fri)) || doing.some((t) => t.date > fri && t.date <= weekEnd);
  const endKey = weekendUsed ? weekEnd : fri;
  const lines = [H1(`주간 업무 보고 (${md(days[0])} ~ ${md(endKey)})`), ''];

  const section = (title, items, render) => {
    lines.push(H2(`${title} (${items.length})`));
    if (!items.length) lines.push('- 없음');
    items.forEach((it) => render(it));
    lines.push('');
  };

  if (opt.include.done) {
    section('완료', done, ({ t, dates }) => {
      lines.push(`- ${t.text} (${dates.map(md).join(', ')})`);
      if (opt.include.notes) noteLines(t).forEach((l) => lines.push(`  - ${l}`));
    });
  }
  if (opt.include.doing) {
    section('진행중', doing, (t) => {
      lines.push(`- ${t.text}${dl(t)}`);
      if (opt.include.notes) noteLines(t).forEach((l) => lines.push(`  - ${l}`));
    });
  }
  if (opt.include.next) {
    section('다음 주 일정', next, (t) => {
      if (nDays.includes(t.date)) {
        const d = parseKey(t.date);
        lines.push(`- ${md(t.date)} (${WEEK[d.getDay()]}) ${t.text}${dl(t)}`);
      } else {
        const d = parseKey(t.deadline);
        lines.push(`- ${md(t.deadline)} (${WEEK[d.getDay()]}) 마감 · ${t.text}`);
      }
    });
  }

  const week = isoWeek(ref);
  return {
    text: lines.join('\n').replace(/\n+$/, '\n'),
    week,
    fileName: `${week}_주간보고.${isMd ? 'md' : 'txt'}`,
    range: `${md(days[0])} ~ ${md(endKey)}`,
  };
}

module.exports = {
  keyOf, parseKey, addDays, diffDays, isRepeat, repeatMatches, isDoneOn,
  dueDeadlineAlerts, alertText, isoWeek, mondayOf, scheduledAt, buildReport, REPORT_DEFAULTS,
};
