const ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m'
};

function pickColor(msg, level) {
  if (level === 'error' || /error|fail|invalid/i.test(msg)) return ANSI.red;
  if (level === 'warn' || /warn|fallback|retry/i.test(msg)) return ANSI.yellow;
  if (/\[AudioEngine\]|\[Crossfade\]|\[Auto-Mix\]|Playing:|Skipped:|Preloading/i.test(msg)) return ANSI.green;
  if (/\[Lyrics\]|\[iTunes\]|\[Library\]/i.test(msg)) return ANSI.cyan;
  if (/\[Skin\]|\[Session\]|\[Hotkey\]/i.test(msg)) return ANSI.magenta;
  return ANSI.reset;
}

function initDebugLogger() {
  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  const formatLine = (level, args) => {
    const time = new Date().toLocaleTimeString();
    const text = args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ');
    const color = pickColor(text, level);
    return `${ANSI.dim}[${time}]${ANSI.reset} ${color}${text}${ANSI.reset}`;
  };

  console.log = (...args) => origLog(formatLine('log', args));
  console.warn = (...args) => origWarn(formatLine('warn', args));
  console.error = (...args) => origError(formatLine('error', args));
}

module.exports = { initDebugLogger };
