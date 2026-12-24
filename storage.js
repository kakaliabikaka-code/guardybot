import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve('./data');
const DB_PATH = path.join(DATA_DIR, 'guilds.json');

const DEFAULT_CONFIG = {
  prefix: '!',
  autoRoleId: null,
  muteRoleId: null,
  antiProfanity: false,
  muteEnabled: true
};

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) fs.writeFileSync(DB_PATH, '{}', 'utf8');
}

export function getGuildConfig(guildId) {
  ensureDb();
  const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  return { ...DEFAULT_CONFIG, ...(raw[guildId] || {}) };
}

export function updateGuildConfig(guildId, patch) {
  ensureDb();
  const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const next = { ...DEFAULT_CONFIG, ...(raw[guildId] || {}), ...patch };
  raw[guildId] = next;
  fs.writeFileSync(DB_PATH, JSON.stringify(raw, null, 2), 'utf8');
  return next;
}