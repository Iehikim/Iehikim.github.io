/**
 * Visitor counter for https://iehikim.github.io
 *
 *   POST /hit    count this visit (once per visitor per day) and return the statistics
 *   GET  /stats  return the statistics without counting
 *
 * A visitor is recognised within one day by a hash of their IP address and browser,
 * salted with a random value that is created each day and deleted the next. Only the
 * hashes of the current day are kept, so nobody can be followed from one day to the
 * next, and no IP address, cookie or other identifier is ever stored. What remains is
 * the number of visitors per day and per country.
 */
import { DurableObject } from 'cloudflare:workers';

const DAYS = 30;          // days shown in the daily chart
const TOP = 8;            // countries returned, largest first
const BOT = /bot|crawl|spider|slurp|preview|scan|monitor|lighthouse|headless|phantom|python|curl|wget|httpclient|okhttp|go-http|java\/|axios|node-fetch/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const headers = cors(origin, env);

    if (request.method === 'OPTIONS') { return new Response(null, { status: 204, headers }); }

    const counter = env.COUNTER.get(env.COUNTER.idFromName('site'));
    const zone = env.TIME_ZONE || 'Europe/Stockholm';

    if (url.pathname === '/hit' && request.method === 'POST') {
      const ua = request.headers.get('User-Agent') || '';
      const ip = request.headers.get('CF-Connecting-IP') || '';
      const country = String((request.cf && request.cf.country) || 'XX').toUpperCase();
      const countable = origin === env.SITE_ORIGIN && ip && ua && !BOT.test(ua);
      const stats = await counter.hit(zone, countable ? { ip, ua, country } : null);
      return json(stats, headers, 'no-store');
    }
    if (url.pathname === '/stats' && request.method === 'GET') {
      return json(await counter.stats(zone), headers, 'public, max-age=60');
    }
    if (url.pathname === '/') {
      return new Response('Visitor counter for ' + env.SITE_ORIGIN + '\n', { headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return new Response('Not found\n', { status: 404, headers });
  },
};

export class VisitorCounter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS days      (day TEXT PRIMARY KEY, visitors INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS countries (code TEXT PRIMARY KEY, visitors INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS daily     (day TEXT NOT NULL, code TEXT NOT NULL, visitors INTEGER NOT NULL, PRIMARY KEY (day, code));
      CREATE TABLE IF NOT EXISTS seen      (day TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (day, id));
      CREATE TABLE IF NOT EXISTS salts     (day TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
  }

  /** Count one visit (null: count nothing) and return the statistics. */
  async hit(zone, visit) {
    const today = dayIn(zone);
    if (visit) {
      // Forget earlier days' visitor hashes and salts first.
      this.sql.exec('DELETE FROM seen WHERE day < ?', today);
      this.sql.exec('DELETE FROM salts WHERE day < ?', today);
      const id = await sha256(this.salt(today) + '\n' + visit.ip + '\n' + visit.ua);
      const added = this.sql.exec('INSERT OR IGNORE INTO seen (day, id) VALUES (?, ?)', today, id.slice(0, 32)).rowsWritten;
      if (added > 0) {
        this.sql.exec('INSERT INTO days (day, visitors) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET visitors = visitors + 1', today);
        this.sql.exec('INSERT INTO countries (code, visitors) VALUES (?, 1) ON CONFLICT (code) DO UPDATE SET visitors = visitors + 1', visit.country);
        this.sql.exec('INSERT INTO daily (day, code, visitors) VALUES (?, ?, 1) ON CONFLICT (day, code) DO UPDATE SET visitors = visitors + 1', today, visit.country);
      }
    }
    return this.stats(zone, today);
  }

  /** Today's and total visitors, the last DAYS days, and the countries, largest first. */
  stats(zone, today = dayIn(zone)) {
    const window = lastDays(today, DAYS);
    const perDay = new Map(this.sql.exec('SELECT day, visitors FROM days WHERE day >= ?', window[0]).toArray().map((r) => [r.day, r.visitors]));
    const first = this.sql.exec('SELECT MIN(day) AS day FROM days').toArray()[0];
    const since = (first && first.day) || today;
    const all = this.sql.exec("SELECT code, visitors FROM countries ORDER BY visitors DESC, code").toArray();
    const known = all.filter((r) => /^[A-Z]{2}$/.test(r.code) && r.code !== 'XX' && r.code !== 'T1');
    return {
      timeZone: zone,
      since,
      today: perDay.get(today) || 0,
      total: all.reduce((sum, r) => sum + r.visitors, 0),
      days: window.map((d) => ({ d, v: d < since ? null : perDay.get(d) || 0 })),
      countries: known.slice(0, TOP).map((r) => ({ c: r.code, v: r.visitors })),
      countryCount: known.length,
    };
  }

  /** The salt of the given day, made the first time it is needed. */
  salt(day) {
    const row = this.sql.exec('SELECT value FROM salts WHERE day = ?', day).toArray()[0];
    if (row) { return row.value; }
    const value = crypto.randomUUID() + crypto.randomUUID();
    this.sql.exec('INSERT INTO salts (day, value) VALUES (?, ?)', day, value);
    return value;
  }
}

function cors(origin, env) {
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': origin === env.SITE_ORIGIN || local ? origin : env.SITE_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(data, headers, cache) {
  return new Response(JSON.stringify(data), {
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}

/** The calendar date (YYYY-MM-DD) in the given time zone. */
function dayIn(zone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** The n dates ending with the given one, oldest first. */
function lastDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const out = [];
  for (let k = n - 1; k >= 0; k--) { out.push(new Date(Date.UTC(y, m - 1, d - k)).toISOString().slice(0, 10)); }
  return out;
}

async function sha256(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
