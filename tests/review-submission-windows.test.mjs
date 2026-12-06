import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

function load(file, mocks = {}) {
  const filename = resolve(file);
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(id => {
    if (id in mocks) return mocks[id];
    const target = id.startsWith('@/') ? resolve('src', id.slice(2)) : resolve(dirname(filename), id);
    return load(`${target}.ts`, mocks);
  }, mod, mod.exports);
  return mod.exports;
}

for (const [kind, file, action, table] of [
  ['mid', 'mid-review', 'createMidReview', 'mid_reviews'],
  ['final', 'final-review', 'createFinalReview', 'final_reviews'],
]) {
  function app({ today = '2026-12-05', user = { id: 'user' } } = {}) {
    const writes = [];
    const lookups = [];
    const period = {
      id: 'period', start_date: '2026-11-09', end_date: '2026-11-29',
      [`${kind}_review_start_date`]: '2026-12-05',
      [`${kind}_review_end_date`]: '2026-12-06',
    };
    const api = load(`src/api/${file}.ts`, {
      '@/lib/supabase/server': {
        getCurrentUser: async () => user,
        createClient: async () => ({ from(name) {
          assert.equal(name, table);
          return { insert: async value => { writes.push(value); return { error: null }; } };
        } }),
      },
      '@/lib/supabase/admin': {},
      '@/lib/current-challenge': {
        getActivePeriod: async () => ({ period }),
        getCurrentChallengeId: async options => {
          lookups.push(options);
          return options?.allowEnded || today <= period.end_date
            ? { challengeId: 'challenge' }
            : { challengeId: null, error: '챌린지 기간이 종료되었습니다.' };
        },
      },
      '@/lib/korea-date': { ...load('src/lib/korea-date.ts'), formatKoreaDateKey: () => today },
    });
    return { save: () => api[action]({ goodConditions: [], hardConditions: [], results: '회고' }), writes, lookups };
  }

  test(`${kind} review can be submitted during an admin window after the ritual ends`, async () => {
    for (const today of ['2026-12-05', '2026-12-06']) {
      const current = app({ today });
      assert.deepEqual(await current.save(), {});
      assert.deepEqual(current.lookups, [{ allowEnded: true }]);
      assert.equal(current.writes.length, 1);
      assert.equal(current.writes[0].challenge_id, 'challenge');
      assert.equal(current.writes[0].user_id, 'user');
    }
  });

  test(`${kind} review does not extend an ended challenge outside its configured window`, async () => {
    for (const today of ['2026-12-04', '2026-12-07']) {
      const current = app({ today });
      assert.ok((await current.save()).error);
      assert.deepEqual(current.lookups, [{ allowEnded: false }]);
      assert.equal(current.writes.length, 0);
    }
  });

  test(`${kind} review still requires authentication`, async () => {
    const current = app({ user: null });
    assert.ok((await current.save()).error);
    assert.equal(current.writes.length, 0);
    assert.equal(current.lookups.length, 0);
  });
}
