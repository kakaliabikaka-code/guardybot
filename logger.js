import fs from 'node:fs';
import path from 'node:path';

const LOG_DIR = path.resolve('./logs');
const LOG_FILE = path.join(LOG_DIR, 'bot.log');

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function formatError(err) {
  if (!err) return '';
  if (err instanceof Error) return err.stack || err.message;
  return typeof err === 'string' ? err : JSON.stringify(err);
}

export function writeLog(level, message, err) {
  ensureLogDir();
  const time = new Date().toISOString();
  const details = err ? ` | ${formatError(err)}` : '';
  const line = `[${time}] [${level}] ${message}${details}\n`;

  fs.appendFileSync(LOG_FILE, line, 'utf8');

  if (level === 'ERROR') {
    console.error(line.trimEnd());
  } else {
    console.log(line.trimEnd());
  }
}

export function installProcessErrorLogs() {
  process.on('uncaughtException', (err) => {
    writeLog('ERROR', 'uncaughtException', err);
  });

  process.on('unhandledRejection', (reason) => {
    writeLog('ERROR', 'unhandledRejection', reason);
  });
}