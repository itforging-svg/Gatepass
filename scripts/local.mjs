import {connect,database,workerDb} from './gatepass-db.mjs';
import { createHrms } from './hrms.mjs';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import worker from '../dist/server/index.js';

const host = '127.0.0.1';
const port = 8174;
const origin = 'http://' + host + ':' + port;
const owner = 'admin@gatepass.test';
const pool=await connect();
const sql=database(pool);
const DB=workerDb(sql);
const derive = promisify(scrypt);
const sessions = new Map();
const failures = new Map();
const sessionLifetime = 8 * 60 * 60 * 1000;
const newToken = () => randomBytes(32).toString('hex');
const dummySalt = newToken();
async function passwordKey(password, salt) {
  return derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
}
async function hashPassword(password) {
  const salt = newToken();
  const key = await passwordKey(password, salt);
  return salt + ':' + key.toString('hex');
}

const defaultPassword = '123456';
// Upgrade only existing staff without a credential. Roster-only workers have no login.
const legacy = await sql.prepare("SELECT email FROM members WHERE email LIKE '%@%' AND password_hash IS NULL").all();
for (const {email} of legacy) {
  const hash = await hashPassword(defaultPassword);
  await sql.prepare('UPDATE members SET password_hash=? WHERE email=? AND password_hash IS NULL').run(hash,email);
}

function forgetSessions(email) {
  for (const [token, session] of sessions) {
    if (session.email === email) sessions.delete(token);
  }
}

async function staffAccount(token) {
  const session = sessions.get(token);
  if (!session) return null;
  const row = await sql.prepare('SELECT password_hash FROM members WHERE email=? AND enabled=1').get(session.email);
  if (Date.now() >= session.expires || row?.password_hash !== session.hash) {
    sessions.delete(token);
    return null;
  }
  return session.email;
}

async function signIn(body, res) {
  res.setHeader('Content-Type', 'application/json');
  const deny = () => res.writeHead(401).end(JSON.stringify({error:'Incorrect employee ID or password, or access is disabled.'}));
  let data;
  try { data = JSON.parse(body.toString()); } catch { return deny(); }
  const code = typeof data?.code === 'string' ? data.code.trim().toUpperCase() : '';
  const password = data?.password;
  if (!code || code.length > 40 || typeof password !== 'string' || password.length > 128) return deny();
  const now = Date.now();
  for (const [key, value] of failures) if (value.until <= now) failures.delete(key);
  for (const [key, value] of sessions) if (value.expires <= now) sessions.delete(key);
  const attempt = failures.get(code) || {count:0, until:now + 60000};
  if (attempt.count >= 6) {
    return res.writeHead(429).end(JSON.stringify({error:'Too many attempts. Try again in a minute.'}));
  }
  attempt.count++;
  failures.set(code, attempt);
  const row = await sql.prepare(`SELECT email, password_hash FROM members
    WHERE employee_code=? COLLATE NOCASE AND enabled=1 AND password_hash IS NOT NULL
    AND email LIKE '%@%'`).get(code);
  const [salt, expected] = row ? row.password_hash.split(':') : [dummySalt, ''];
  const actual = await passwordKey(password, salt);
  if (!row || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) return deny();
  failures.delete(code);
  if (password === defaultPassword) {
    if (data.newPassword === undefined) return res.end(JSON.stringify({mustChange:true}));
    if (typeof data.newPassword !== 'string' || data.newPassword.trim().length < 12 || data.newPassword.length > 128) {
      return res.writeHead(400).end(JSON.stringify({error:'Choose a personal password of 12 to 128 characters.'}));
    }
    const replacement = await hashPassword(data.newPassword);
    const result = await sql.prepare('UPDATE members SET password_hash=? WHERE email=? AND enabled=1 AND password_hash=?')
      .run(replacement,row.email,row.password_hash);
    if (!result.changes) return deny();
    forgetSessions(row.email);
    row.password_hash = replacement;
  }
  const token = newToken();
  sessions.set(token, {email:row.email,hash:row.password_hash,expires:Date.now()+sessionLifetime});
  res.end(JSON.stringify({token}));
}

const hrms=createHrms(sql,{hashPassword,defaultPassword,forgetSessions});
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  try {
    const url = new URL(req.url, origin);
    if (req.headers.host !== url.host || url.origin !== origin ||
        (req.method !== 'GET' && req.headers.origin !== origin)) {
      res.writeHead(403).end('Open the local preview at ' + origin);
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      const limit = url.pathname === '/api/manage/import' ? 600000 : 65536;
      if (size > limit) return res.writeHead(413,{'Content-Type':'application/json'}).end(JSON.stringify({error:'File too large. Split the CSV into smaller files.'}));
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    if (url.pathname === '/api/local/sign-in' && req.method === 'POST') {
      await signIn(body, res);
      return;
    }
    const token = req.headers['x-gate-session'];
    if (url.pathname === '/api/local/sign-out' && req.method === 'POST') {
      sessions.delete(token);
      res.writeHead(200, {'Content-Type':'application/json'}).end('{}');
      return;
    }
    const headers = new Headers(req.headers);
    headers.delete('oai-authenticated-user-id');
    headers.delete('oai-authenticated-user-email');
    const mode = headers.get('X-Gate-Mode');
    // The admin route also requires the existing admin proof in the worker.
    const localEntry = url.pathname === '/api/login' || mode === 'admin' || mode === 'trial';
    const email = localEntry ? owner : await staffAccount(token);
    if (url.pathname.startsWith('/api/') && email) {
      headers.set('oai-authenticated-user-id', 'local:' + email);
      headers.set('oai-authenticated-user-email', email);
    }
    const request = new Request(url, { method: req.method, headers, body: size ? body : undefined });
    const response = await worker.fetch(request, { DB, hrms, ACCESS_MANAGER_EMAIL: owner, localAuth: {hashPassword,forgetSessions,defaultPassword} });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end('Local preview failed.');
  }
});
server.listen(port, host, () => {
  console.log('Gatepass SQL Server · ' + origin + '/login');
  const check=()=>hrms.tick().catch(()=>console.error('HRMS sync failed. Check Admin > HRMS integration.'));
  const timer=setInterval(check,30000);
  server.once('close',()=>clearInterval(timer));
  check();
});