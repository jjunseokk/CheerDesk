#!/usr/bin/env node
// CheerDesk용 Claude Code 상태줄 스크립트
// 1) Claude Code가 넘겨주는 JSON의 rate_limits(5시간·7일 한도)를 파일로 저장 → 위젯이 읽음
// 2) 연결 전에 쓰던 상태줄 명령이 있으면 그대로 실행해서 그 출력을 보여줌 (기존 상태줄 유지)
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  let j = {};
  try { j = JSON.parse(input); } catch {}
  const rl = j.rate_limits;
  if (rl && (rl.five_hour || rl.seven_day)) {
    try {
      fs.writeFileSync(path.join(home, 'cheerdesk-usage.json'), JSON.stringify({ rate_limits: rl, updatedAt: Date.now() }));
    } catch {}
  }

  let out = '';
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(home, 'cheerdesk-statusline.json'), 'utf8'));
    if (cfg.prevCommand) {
      const shell = process.platform === 'win32' ? (process.env.SHELL || true) : (process.env.SHELL || '/bin/sh');
      const r = spawnSync(cfg.prevCommand, { input, shell, encoding: 'utf8', timeout: 5000, windowsHide: true });
      out = (r.stdout || '').replace(/\s+$/, '');
    }
  } catch {}

  if (!out) {
    const parts = [];
    if (j.model && j.model.display_name) parts.push(j.model.display_name);
    if (rl && rl.five_hour && typeof rl.five_hour.used_percentage === 'number') parts.push('5h ' + Math.round(rl.five_hour.used_percentage) + '%');
    if (rl && rl.seven_day && typeof rl.seven_day.used_percentage === 'number') parts.push('7d ' + Math.round(rl.seven_day.used_percentage) + '%');
    out = parts.join(' · ');
  }
  process.stdout.write(out);
});
