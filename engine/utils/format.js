export const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
};

export function c(color, text) {
  return `${ANSI[color] || ''}${text}${ANSI.reset}`;
}

export function fmtUsd(val) {
  if (!Number.isFinite(val)) return '$0.00';
  if (val > 0 && val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(2)}`;
}

export function fmtNum(val, maxDecimals = 6) {
  if (!Number.isFinite(val)) return '0';
  if (val === 0) return '0';
  if (Math.abs(val) < 0.000001) return val.toExponential(2);
  return Number(val.toFixed(maxDecimals)).toString();
}

export function shortAddr(addr, head = 6, tail = 4) {
  if (!addr || addr.length <= head + tail + 3) return addr || '';
  return `${addr.slice(0, head)}...${addr.slice(-tail)}`;
}

export function isPlaceholder(addr) {
  if (!addr || typeof addr !== 'string') return true;
  const trimmed = addr.trim();
  if (!trimmed) return true;
  return /YOUR_|0x0{40}|example/i.test(trimmed);
}

export function printDivider(title = '') {
  const line = '─'.repeat(72);
  if (!title) {
    console.log(c('dim', line));
  } else {
    console.log(`\n${c('cyan', '══')} ${c('bold', title)} ${c('cyan', '═'.repeat(Math.max(4, 66 - title.length)))}`);
  }
}

export function formatTable(headers, rows) {
  const widths = headers.map((h, i) =>
    Math.max(String(h).length, ...rows.map((r) => stripAnsi(String(r[i] ?? '')).length))
  );
  const pad = (str, w) => {
    const visible = stripAnsi(String(str ?? '')).length;
    return String(str ?? '') + ' '.repeat(Math.max(0, w - visible));
  };
  const headerLine = headers.map((h, i) => c('bold', pad(h, widths[i]))).join('  ');
  const sepLine = widths.map((w) => '─'.repeat(w)).join('  ');
  const bodyLines = rows.map((r) => r.map((cell, i) => pad(cell, widths[i])).join('  '));
  return [headerLine, c('dim', sepLine), ...bodyLines].join('\n');
}

export function stripAnsi(str) {
  return str.replace(/\x1b\[[0-9;]*m/g, '');
}
