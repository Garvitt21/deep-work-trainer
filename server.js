// Local-only server: serves public/ and keeps everything in one JSON file.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newData } from './public/training.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'log.json');
const PORT = Number(process.env.PORT) || 4870;
const URL_HOME = `http://localhost:${PORT}`;
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const MAX_BODY = 10 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

async function readData() {
  let raw;
  try {
    raw = await fs.readFile(DATA_FILE, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return newData();
    throw err;
  }
  return JSON.parse(raw);
}

// Write to a temp file and rename, so a crash can't leave a half-written log.
async function writeData(data) {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, DATA_FILE);
}

function send(res, status, body, headers = {}) {
  const isJson = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
    ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

let writeQueue = Promise.resolve();

async function saveRequest(req, res) {
  const origin = req.headers.origin;
  if (origin && !HOSTS.has(origin.replace(/^http:\/\//, ''))) return send(res, 403, { error: 'Wrong origin' });
  if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON only' });

  let next;
  try {
    next = JSON.parse(await readBody(req));
  } catch (err) {
    return send(res, err.status || 400, { error: 'Unreadable body' });
  }
  if (!next || !Array.isArray(next.sessions) || !Array.isArray(next.parked) || !next.program || !next.settings) {
    return send(res, 400, { error: 'Not a training log' });
  }

  // One write at a time, and only on top of the version the page last saw.
  const job = writeQueue.then(async () => {
    const current = await readData();
    if (current.rev !== next.rev) return send(res, 409, { error: 'Changed in another tab' });
    next.rev += 1;
    await writeData(next);
    send(res, 200, { rev: next.rev });
  });
  writeQueue = job.catch(() => {});
  return job;
}

async function serveFile(pathname, res) {
  const file = path.join(PUBLIC, pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, 'Not found');
  try {
    const body = await fs.readFile(file);
    send(res, 200, body, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  } catch {
    send(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (!HOSTS.has(req.headers.host)) return send(res, 403, 'Forbidden');
    const { pathname } = new URL(req.url, URL_HOME);
    if (pathname === '/api/data') {
      if (req.method === 'GET') return send(res, 200, await readData());
      if (req.method === 'PUT') return await saveRequest(req, res);
      return send(res, 405, { error: 'Method not allowed' });
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
    await serveFile(pathname, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: `Could not read or write ${DATA_FILE}: ${err.message}` });
  }
});

function openBrowser() {
  if (process.argv.includes('--open') && process.platform === 'darwin') {
    spawn('open', [URL_HOME], { stdio: 'ignore', detached: true }).unref();
  }
}

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`Port ${PORT} is already in use. If that's the trainer, it's at ${URL_HOME}`);
  openBrowser();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Deep Work Trainer: ${URL_HOME}`);
  console.log(`Your log: ${DATA_FILE}`);
  console.log('Press Ctrl+C to stop.');
  openBrowser();
});
