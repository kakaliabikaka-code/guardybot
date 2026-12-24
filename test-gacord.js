import 'dotenv/config';

const base = process.env.GACORD_API_BASE.replace(/\/+$/, '');
const url = `${base}/applications/${process.env.GACORD_CLIENT_ID}/commands`;

const res = await fetch(url, {
  headers: { Authorization: `Bot ${process.env.GACORD_TOKEN}` }
});

console.log('Status:', res.status);
console.log(await res.text());