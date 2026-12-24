import 'dotenv/config';

const base = process.env.GACORD_API_BASE.replace(/\/+$/, '');
const res = await fetch(`${base}/gateway/bot`, {
  headers: { Authorization: `Bot ${process.env.GACORD_TOKEN}` }
});

console.log(res.status, await res.text());