import 'dotenv/config';
import http from 'node:http';
import WebSocket from 'ws';
import { getGuildConfig, updateGuildConfig } from './storage.js';
import { parseDuration } from './duration.js';
import { hasProfanity } from './profanity.js';
import { writeLog, installProcessErrorLogs } from './logger.js';

installProcessErrorLogs();

const TOKEN = process.env.GACORD_TOKEN;
const CLIENT_ID = process.env.GACORD_CLIENT_ID;
const API_BASE = (process.env.GACORD_API_BASE || 'https://gacord.com/api/v10').replace(/\/+$/, '');
const GATEWAY_URL = 'wss://gacord.com/';
const PORT = process.env.PORT || 3000;

const FULL_INTENTS = (1 << 0) | (1 << 1) | (1 << 9) | (1 << 15);
const SAFE_INTENTS = (1 << 0) | (1 << 9);

const activeMutes = new Map();
const guildCache = new Map();
const readyGuildIds = new Set();
const welcomedGuildIds = new Set();
let isReadyFinished = false;
let currentIntents = FULL_INTENTS;
let fallbackUsed = false;
let seq = null;
let heartbeatTimer = null;
let reconnectTimer = null;
let ws = null;

function apiHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bot ${TOKEN}`
  };
}

async function apiRequest(method, path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: apiHeaders(),
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`API ${method} ${path} -> ${res.status}: ${text}`);
    writeLog('ERROR', 'apiRequest failed', err);
    throw err;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function buildSettingsEmbed(guildName, cfg) {
  return {
    title: `Guardy — ${guildName} Settings`,
    color: 0x5865f2,
    description: 'Use `/settings <view|prefix|autorole|muterole|profanity|mute-toggle|mute|kick|ban>`.',
    fields: [
      { name: 'Prefix', value: `\`${cfg.prefix}\``, inline: true },
      { name: 'Auto-Role', value: cfg.autoRoleId ? `<@&${cfg.autoRoleId}>` : 'Disabled', inline: true },
      { name: 'Anti-Profanity', value: cfg.antiProfanity ? 'Enabled' : 'Disabled', inline: true },
      { name: 'Mute System', value: cfg.muteEnabled ? 'Enabled' : 'Disabled', inline: true },
      { name: 'Mute Role', value: cfg.muteRoleId ? `<@&${cfg.muteRoleId}>` : 'Timeout fallback', inline: true },
      { name: 'Moderation', value: `\`/settings mute|kick|ban\` or \`${cfg.prefix}mute @user 1d [reason]\``, inline: false }
    ]
  };
}

async function sendInteractionResponse(interaction, type, data) {
  return apiRequest('POST', `/interactions/${interaction.id}/${interaction.token}/callback`, {
    type,
    data
  });
}

async function sendChannelMessage(channelId, payload) {
  return apiRequest('POST', `/channels/${channelId}/messages`, payload);
}

async function sendOwnerWelcomeDM(guild) {
  const ownerId = guild?.owner_id;
  const guildId = guild?.id;
  if (!ownerId || !guildId || welcomedGuildIds.has(guildId)) return;

  welcomedGuildIds.add(guildId);

  try {
    const dmChannel = await apiRequest('POST', '/users/@me/channels', {
      recipient_id: ownerId
    });
    if (!dmChannel?.id) return;

    const embed = {
      title: `Thanks for adding Guardy to ${guild.name || 'your server'}!`,
      color: 0x5865f2,
      description: 'Thank you for using Guardy. Here are all available commands under `/settings`:',
      fields: [
        { name: '/settings view', value: 'Show current server settings', inline: false },
        { name: '/settings prefix', value: 'Change command prefix (default `!`)', inline: false },
        { name: '/settings autorole', value: 'Set or clear auto-role for new members', inline: false },
        { name: '/settings muterole', value: 'Set or clear mute role (timeout fallback)', inline: false },
        { name: '/settings profanity', value: 'Enable or disable anti-profanity filter', inline: false },
        { name: '/settings mute-toggle', value: 'Enable or disable the mute command', inline: false },
        { name: '/settings mute', value: 'Mute a member (`user`, `duration`, `reason`)', inline: false },
        { name: '/settings kick', value: 'Kick a member (`user`, `reason`)', inline: false },
        { name: '/settings ban', value: 'Ban a member (`user`, `reason`)', inline: false },
        { name: 'Prefix Command', value: '`!mute @user 1d [reason]` (uses your configured prefix)', inline: false }
      ]
    };

    await sendChannelMessage(dmChannel.id, { embeds: [embed] });
    writeLog('INFO', `Sent welcome DM to owner ${ownerId} for guild ${guildId}`);
  } catch (e) {
    writeLog('ERROR', `sendOwnerWelcomeDM failed for guild ${guildId}`, e);
  }
}

async function deleteMessage(channelId, messageId) {
  return apiRequest('DELETE', `/channels/${channelId}/messages/${messageId}`).catch((e) => {
    writeLog('ERROR', 'deleteMessage failed', e);
    return null;
  });
}

async function addMemberRole(guildId, userId, roleId) {
  return apiRequest('PUT', `/guilds/${guildId}/members/${userId}/roles/${roleId}`, undefined).catch((e) => {
    writeLog('ERROR', 'addMemberRole failed', e);
    return null;
  });
}

async function removeMemberRole(guildId, userId, roleId) {
  return apiRequest('DELETE', `/guilds/${guildId}/members/${userId}/roles/${roleId}`).catch((e) => {
    writeLog('ERROR', 'removeMemberRole failed', e);
    return null;
  });
}

async function timeoutMember(guildId, userId, isoUntil) {
  return apiRequest('PATCH', `/guilds/${guildId}/members/${userId}`, {
    communication_disabled_until: isoUntil
  }).catch((e) => {
    writeLog('ERROR', 'timeoutMember failed', e);
    return null;
  });
}

async function getGuildInfo(guildId) {
  if (guildCache.has(guildId)) return guildCache.get(guildId);
  const info = await apiRequest('GET', `/guilds/${guildId}`).catch(() => null);
  if (info) guildCache.set(guildId, info);
  return info;
}

function hasBit(member, bit) {
  if (!member?.permissions) return false;
  const perms = BigInt(member.permissions);
  const ADMINISTRATOR = 1n << 3n;
  return (perms & ADMINISTRATOR) === ADMINISTRATOR || (perms & bit) === bit;
}

async function isAuthorized(guildId, userId, member, bit) {
  if (!userId) return false;
  const guild = await getGuildInfo(guildId);
  if (guild?.owner_id && guild.owner_id === userId) return true;
  if (hasBit(member, bit)) return true;

  const remoteMember = await apiRequest('GET', `/guilds/${guildId}/members/${userId}`).catch(() => null);
  if (!remoteMember || !guild?.roles) return false;

  const roleMap = new Map(guild.roles.map((r) => [r.id, BigInt(r.permissions || '0')]));
  const ADMINISTRATOR = 1n << 3n;
  for (const roleId of remoteMember.roles || []) {
    const rp = roleMap.get(roleId) || 0n;
    if ((rp & ADMINISTRATOR) === ADMINISTRATOR || (rp & bit) === bit) return true;
  }
  return false;
}

async function applyMute(guildId, targetId, duration) {
  const until = new Date(Date.now() + duration.ms).toISOString();
  await timeoutMember(guildId, targetId, until);

  const cfg = getGuildConfig(guildId);
  if (cfg.muteRoleId) {
    await addMemberRole(guildId, targetId, cfg.muteRoleId);
    const key = `${guildId}:${targetId}`;
    if (activeMutes.has(key)) clearTimeout(activeMutes.get(key));
    const timer = setTimeout(async () => {
      await removeMemberRole(guildId, targetId, cfg.muteRoleId);
      activeMutes.delete(key);
    }, duration.ms);
    activeMutes.set(key, timer);
  }
}

async function handleGuildMemberAdd(data) {
  const cfg = getGuildConfig(data.guild_id);
  if (!cfg.autoRoleId || !data.user?.id) return;
  await addMemberRole(data.guild_id, data.user.id, cfg.autoRoleId);
}

async function handleInteractionCreate(interaction) {
  if (interaction.type !== 2 || interaction.data?.name !== 'settings') return;

  const guildId = interaction.guild_id;
  const guildInfo = await getGuildInfo(guildId);
  const guildName = guildInfo?.name || interaction.guild?.name || 'Server';
  const userId = interaction.member?.user?.id || interaction.user?.id;

  const sub = interaction.data?.options?.[0];
  const subName = sub?.name || 'view';
  const opts = new Map((sub?.options || []).map((o) => [o.name, o.value]));

  if (subName === 'mute') {
    const cfg = getGuildConfig(guildId);
    if (!cfg.muteEnabled) {
      return sendInteractionResponse(interaction, 4, { content: 'Mute command is disabled in `/settings`.' });
    }
    const allowed = await isAuthorized(guildId, userId, interaction.member, 1n << 40n);
    if (!allowed) {
      return sendInteractionResponse(interaction, 4, { content: 'You need **Moderate Members** permission.' });
    }

    const targetId = opts.get('user');
    const duration = parseDuration(opts.get('duration'));
    const reason = String(opts.get('reason') || 'No reason provided');

    if (!targetId || !duration) {
      return sendInteractionResponse(interaction, 4, { content: 'Invalid duration. Use `s`, `m`, `h`, `d` (max 28d).' });
    }

    await applyMute(guildId, targetId, duration);
    return sendInteractionResponse(interaction, 4, {
      content: `Muted <@${targetId}> for **${duration.label}**. Reason: ${reason}`
    });
  }

  if (subName === 'kick') {
    const allowed = await isAuthorized(guildId, userId, interaction.member, 1n << 1n);
    if (!allowed) {
      return sendInteractionResponse(interaction, 4, { content: 'You need **Kick Members** permission.' });
    }
    const targetId = opts.get('user');
    const reason = String(opts.get('reason') || 'No reason provided');
    await apiRequest('DELETE', `/guilds/${guildId}/members/${targetId}`, undefined);
    return sendInteractionResponse(interaction, 4, {
      content: `Kicked <@${targetId}>. Reason: ${reason}`
    });
  }

  if (subName === 'ban') {
    const allowed = await isAuthorized(guildId, userId, interaction.member, 1n << 2n);
    if (!allowed) {
      return sendInteractionResponse(interaction, 4, { content: 'You need **Ban Members** permission.' });
    }
    const targetId = opts.get('user');
    const reason = String(opts.get('reason') || 'No reason provided');
    await apiRequest('PUT', `/guilds/${guildId}/bans/${targetId}`, { reason });
    return sendInteractionResponse(interaction, 4, {
      content: `Banned <@${targetId}>. Reason: ${reason}`
    });
  }

  const allowed = await isAuthorized(guildId, userId, interaction.member, 1n << 5n);
  if (!allowed) {
    return sendInteractionResponse(interaction, 4, { content: 'You need **Manage Server** permission.' });
  }

  let cfg = getGuildConfig(guildId);
  if (subName === 'prefix') {
    const nextPrefix = String(opts.get('value') || '!').trim().slice(0, 5) || '!';
    cfg = updateGuildConfig(guildId, { prefix: nextPrefix });
  } else if (subName === 'autorole') {
    cfg = updateGuildConfig(guildId, { autoRoleId: opts.get('role') || null });
  } else if (subName === 'muterole') {
    cfg = updateGuildConfig(guildId, { muteRoleId: opts.get('role') || null });
  } else if (subName === 'profanity') {
    cfg = updateGuildConfig(guildId, { antiProfanity: Boolean(opts.get('enabled')) });
  } else if (subName === 'mute-toggle') {
    cfg = updateGuildConfig(guildId, { muteEnabled: Boolean(opts.get('enabled')) });
  }

  return sendInteractionResponse(interaction, 4, {
    embeds: [buildSettingsEmbed(guildName, cfg)]
  });
}

async function handleMessageCreate(message) {
  if (!message.guild_id || message.author?.bot) return;

  const content = message.content || '';
  if (!content) return;

  const cfg = getGuildConfig(message.guild_id);
  const modAllowed = await isAuthorized(message.guild_id, message.author?.id, message.member, 1n << 40n);

  if (cfg.antiProfanity && !modAllowed && hasProfanity(content)) {
    await deleteMessage(message.channel_id, message.id);
    const warn = await sendChannelMessage(message.channel_id, {
      content: `<@${message.author.id}>, profanity is not allowed in this server.`
    }).catch((e) => {
      writeLog('ERROR', 'profanity warning failed', e);
      return null;
    });
    if (warn?.id) setTimeout(() => deleteMessage(message.channel_id, warn.id), 4000);
    return;
  }

  if (!content.startsWith(cfg.prefix)) return;

  const args = content.slice(cfg.prefix.length).trim().split(/\s+/);
  const command = args.shift()?.toLowerCase();

  if (command === 'mute') {
    if (!cfg.muteEnabled) {
      return sendChannelMessage(message.channel_id, { content: 'Mute command is disabled in `/settings`.' });
    }
    if (!modAllowed) {
      return sendChannelMessage(message.channel_id, { content: 'You need **Moderate Members** permission.' });
    }

    const mentionMatch = /<@!?(\d+)>/.exec(args[0] || '');
    const rawIdMatch = /^(\d{15,22})$/.exec(args[0] || '');
    const mentionObj = Array.isArray(message.mentions) ? message.mentions[0] : null;
    const targetId = mentionMatch?.[1] || rawIdMatch?.[1] || mentionObj?.id || mentionObj?.user?.id;
    const duration = parseDuration(args[1]);
    const reason = args.slice(2).join(' ') || 'No reason provided';

    if (!targetId || !duration) {
      return sendChannelMessage(message.channel_id, {
        content: `Usage: \`${cfg.prefix}mute @user 1d [reason]\` (units: s, m, h, d, max 28d)`
      });
    }

    await applyMute(message.guild_id, targetId, duration);
    return sendChannelMessage(message.channel_id, {
      content: `Muted <@${targetId}> for **${duration.label}**. Reason: ${reason}`
    });
  }
}

function connectGateway() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  ws = new WebSocket(GATEWAY_URL);

  ws.on('open', () => writeLog('INFO', 'Connected to Gacord Gateway.'));

  ws.on('message', async (raw) => {
    let payload;
    try {
      payload = JSON.parse(raw.toString());
    } catch (e) {
      writeLog('ERROR', 'Gateway JSON parse failed', e);
      return;
    }

    if (typeof payload.s === 'number') seq = payload.s;

    if (payload.op === 10) {
      const interval = payload.d?.heartbeat_interval || 41250;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ op: 1, d: seq }));
        }
      }, interval);

      ws.send(JSON.stringify({
        op: 2,
        d: {
          token: TOKEN,
          intents: currentIntents,
          properties: { os: 'windows', browser: 'gacord-bot', device: 'gacord-bot' }
        }
      }));
      return;
    }

    if (payload.op === 0) {
      try {
        if (payload.t === 'READY') {
          writeLog('INFO', `Logged in as ${payload.d?.user?.username || CLIENT_ID} (intents: ${currentIntents})`);
          if (Array.isArray(payload.d?.guilds)) {
            for (const g of payload.d.guilds) {
              if (g?.id) readyGuildIds.add(g.id);
            }
          }
          setTimeout(() => {
            isReadyFinished = true;
          }, 3000);
        } else if (payload.t === 'GUILD_CREATE') {
          const guild = payload.d;
          if (guild?.id) guildCache.set(guild.id, guild);
          if (isReadyFinished && !readyGuildIds.has(guild?.id)) {
            await sendOwnerWelcomeDM(guild);
          }
        } else if (payload.t === 'GUILD_MEMBER_ADD') {
          await handleGuildMemberAdd(payload.d);
        } else if (payload.t === 'INTERACTION_CREATE') {
          await handleInteractionCreate(payload.d);
        } else if (payload.t === 'MESSAGE_CREATE') {
          await handleMessageCreate(payload.d);
        }
      } catch (err) {
        writeLog('ERROR', `Event ${payload.t} error`, err);
      }
    }
  });

  ws.on('close', (code) => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }

    if (code === 4014 && !fallbackUsed) {
      fallbackUsed = true;
      currentIntents = SAFE_INTENTS;
      writeLog('WARN', `Gateway closed (4014), retrying with safe intents (${SAFE_INTENTS}) in 2s...`);
      reconnectTimer = setTimeout(connectGateway, 2000);
      return;
    }

    writeLog('WARN', `Gateway closed (${code}), reconnecting in 5s...`);
    reconnectTimer = setTimeout(connectGateway, 5000);
  });

  ws.on('error', (err) => writeLog('ERROR', 'Gateway error', err));
}

http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
  })
  .listen(PORT, () => {
    writeLog('INFO', `HTTP health server listening on ${PORT}`);
  });

connectGateway();