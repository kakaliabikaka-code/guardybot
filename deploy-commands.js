import 'dotenv/config';

const base = (process.env.GACORD_API_BASE || 'https://gacord.com/api/v10').replace(/\/+$/, '');
const commands = [
  {
    name: 'settings',
    description: 'Server settings and moderation',
    default_member_permissions: '32',
    type: 1,
    options: [
      { name: 'view', description: 'Show current settings', type: 1 },
      {
        name: 'prefix',
        description: 'Change command prefix',
        type: 1,
        options: [{ name: 'value', description: 'New prefix (1-5 chars)', type: 3, required: true }]
      },
      {
        name: 'autorole',
        description: 'Set or clear auto-role',
        type: 1,
        options: [{ name: 'role', description: 'Role (leave empty to disable)', type: 8, required: false }]
      },
      {
        name: 'muterole',
        description: 'Set or clear mute role',
        type: 1,
        options: [{ name: 'role', description: 'Role (leave empty to disable)', type: 8, required: false }]
      },
      {
        name: 'profanity',
        description: 'Enable or disable anti-profanity',
        type: 1,
        options: [{ name: 'enabled', description: 'true / false', type: 5, required: true }]
      },
      {
        name: 'mute-toggle',
        description: 'Enable or disable mute command',
        type: 1,
        options: [{ name: 'enabled', description: 'true / false', type: 5, required: true }]
      },
      {
        name: 'mute',
        description: 'Mute a member',
        type: 1,
        options: [
          { name: 'user', description: 'Target member', type: 6, required: true },
          { name: 'duration', description: 'Duration (e.g. 10m, 1h, 1d)', type: 3, required: true },
          { name: 'reason', description: 'Reason', type: 3, required: false }
        ]
      },
      {
        name: 'kick',
        description: 'Kick a member',
        type: 1,
        options: [
          { name: 'user', description: 'Target member', type: 6, required: true },
          { name: 'reason', description: 'Reason', type: 3, required: false }
        ]
      },
      {
        name: 'ban',
        description: 'Ban a member',
        type: 1,
        options: [
          { name: 'user', description: 'Target member', type: 6, required: true },
          { name: 'reason', description: 'Reason', type: 3, required: false }
        ]
      }
    ]
  }
];

const res = await fetch(`${base}/applications/${process.env.GACORD_CLIENT_ID}/commands`, {
  method: 'PUT',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bot ${process.env.GACORD_TOKEN}`
  },
  body: JSON.stringify(commands)
});

console.log(res.status, await res.text());