'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Load .env if present (no extra package needed).
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const { openDb } = require('./src/db');
const { createApp } = require('./src/app');

const devMode = process.env.DEV_MODE === '1';
const required = ['ADMIN_PASSWORD', 'SESSION_SECRET'];
if (!devMode) required.push('BOT_TOKEN');
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing settings: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
  process.exit(1);
}
if (devMode) console.warn('DEV_MODE is on: the app accepts test users without Telegram. Never use this in production.');

const db = openDb(process.env.DB_PATH || './data/clearline.db');
const app = createApp({
  db,
  botToken: process.env.BOT_TOKEN,
  adminPassword: process.env.ADMIN_PASSWORD,
  sessionSecret: process.env.SESSION_SECRET,
  devMode,
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Running on http://localhost:${port}  (admin panel: /admin)`));
