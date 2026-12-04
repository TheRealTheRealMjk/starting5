// Self-check of syncNews (index.ts) with an in-memory fake of the few supabase-js calls it makes. No Gemini key: fixed texts.
// Run: node supabase/functions/sync/test.mjs (Node 23.6+, which runs TypeScript as is)
import assert from 'node:assert';
import { registerHooks } from 'node:module';

const T = {}; // table name → rows
let rpcs = {};
const db = {
  rpc: async (name, args) => ({ data: rpcs[name](args), error: null }),
  from: table => {
    const where = [];
    let order;
    const b = {
      select: () => b,
      in: (c, v) => (where.push(r => v.includes(r[c])), b),
      gt: (c, v) => (where.push(r => r[c] > v), b),
      lte: (c, v) => (where.push(r => r[c] <= v), b),
      order: (c, o) => (order = [c, o?.ascending === false ? -1 : 1], b),
      upsert: async rows => { // onConflict 'key', ignoreDuplicates: the only upsert syncNews makes
        for (const r of rows) if (!T[table].some(x => x.key === r.key)) T[table].push({ id: T[table].length + 1, ...r });
        return { data: null, error: null };
      },
      then: (ok, ko) => {
        let rows = T[table].filter(r => where.every(f => f(r)));
        if (order) rows = rows.toSorted((a, z) => (a[order[0]] > z[order[0]] ? 1 : a[order[0]] < z[order[0]] ? -1 : 0) * order[1]);
        return Promise.resolve({ data: rows, error: null }).then(ok, ko);
      },
    };
    return b;
  },
};

globalThis.Deno = { env: { get: k => ({ SUPABASE_URL: 'http://fake', SUPABASE_SERVICE_ROLE_KEY: 'fake' })[k] }, serve() {} };
globalThis.fakeDb = db;
registerHooks({
  resolve: (spec, ctx, next) => spec.startsWith('npm:@supabase/')
    ? { url: 'data:text/javascript,export const createClient = () => globalThis.fakeDb', shortCircuit: true } : next(spec, ctx),
});
const { syncNews } = await import('./index.ts');

const ago = h => new Date(Date.now() - h * 3600e3).toISOString();
const keys = () => T.news.map(n => n.key);
const box = minutes => Array.from({ length: 10 }, (_, i) => ({ match_id: 1, player_id: i + 1, val: 20 - i, min: minutes }));
function reset(minutes) {
  Object.assign(T, {
    teams: [{ id: 1, name: 'Casa' }, { id: 2, name: 'Ospite' }],
    players: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `P${i + 1}`, team_id: i % 2 + 1 })),
    matches: [{ id: 1, day: 1, starts_at: ago(5), home_id: 1, away_id: 2, status: 2, home_score: 80, away_score: 70 }],
    ratings: box(minutes), news: [],
  });
}
const standings = (...rows) => rpcs = {
  standings: () => rows.map(([username, points]) => ({ username, points })),
  most_picked: () => [{ name: 'P1', picks: 2 }],
  day_lineup: () => [{ name: 'P1', team: 'Casa', points: 20 }],
};

// partial box score (LBA marks the game over too early): nothing yet
reset(20);
standings(['anna', 50], ['bob', 30]);
assert.equal(await syncNews(), 0);

// full box score, day over for 5h: game news, day recap and fanta winner, once
reset(40);
assert.equal(await syncNews(), 3);
assert.deepEqual(keys(), ['match:1', 'day:1', 'fanta:1']);
assert.match(T.news[2].body, /anna vince la 1ª giornata con 50 punti/);
assert.deepEqual(T.news[2].facts, { vincitore: 'anna', punti: 50 });
assert.equal(await syncNews(), 0);

// the winner renames (or the name changes for any non-LBA reason): no correction news
standings(['anna2', 50], ['bob', 30]);
assert.equal(await syncNews(), 0);

// LBA fixes a rating and the points change: one correction, then quiet again
standings(['anna2', 54], ['bob', 30]);
assert.equal(await syncNews(), 1);
assert.equal(keys().at(-1), 'fix:1:1');
assert.match(T.news.at(-1).body, /anna2 vince con 54 punti \(prima anna con 50\)/);
assert.equal(await syncNews(), 0);
console.log('ok');
