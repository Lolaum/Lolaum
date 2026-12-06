import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

function load(file, mocks = {}) {
  const filename = resolve(file);
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(id => {
    if (id in mocks) return mocks[id];
    assert.ok(id.startsWith('@/') || id.startsWith('.'), `Unmocked external import: ${id}`);
    return load(`${id.startsWith('@/') ? resolve('src', id.slice(2)) : resolve(dirname(filename), id)}.ts`, mocks);
  }, module, module.exports);
  return module.exports;
}

const MARA = '011eae3a-6527-4508-b9fa-d9d08acc01c0';
const DATE = '2026-12-24';
const { getRitualCertificationDateError: check } = load('src/lib/ritual-certification-access.ts');
const { ROUTINE_TYPE_LABEL } = load('src/types/supabase.ts');
const { formatKoreaDateKey, countRoutineDaysInDateKeyRange } = load('src/lib/korea-date.ts');
const { calculateWeeklyRoutineProgress } = load('src/lib/weekly-routine-progress.ts');
const input = (overrides = {}) => ({ challengeId: 'challenge', routineType: 'exercise', recordDate: DATE, recordData: { recordType: 'exercise' }, ...overrides });

function api({ user = { id: MARA }, target, challengeError } = {}) {
  const queries = [], writes = [], normalized = [], notifications = [], revalidated = [];
  let challengeLookups = 0;
  let clients = 0;
  const client = { from(table) {
    const call = { table, filters: [] };
    queries.push(call);
    const response = () => {
      if (call.operation) return { data: { id: 'record', ...call.values }, error: null };
      if (table === 'challenge_registrations') return { data: [{ routine_type: 'exercise' }], error: null };
      if (table === 'ritual_records') return { data: call.columns === 'routine_type' ? [{ routine_type: 'exercise' }] : target ?? null, error: null };
      throw new Error(`Unexpected query: ${table}`);
    };
    const query = {
      select(columns) { call.columns = columns; return query; },
      eq(...args) { call.filters.push(args); return query; },
      insert(values) { call.operation = 'insert'; call.values = values; writes.push(call); return query; },
      update(values) { call.operation = 'update'; call.values = values; writes.push(call); return query; },
      upsert(values) { call.operation = 'upsert'; call.values = values; writes.push(call); return query; },
      single: async () => response(), maybeSingle: async () => response(),
      then(resolveResult, rejectResult) { return Promise.resolve(response()).then(resolveResult, rejectResult); },
    };
    return query;
  } };
  const actions = load('src/api/ritual-record.ts', {
    'next/cache': { revalidatePath: path => revalidated.push(path) },
    '@/lib/supabase/server': { getCurrentUser: async () => user, createClient: async () => { clients++; return client; } },
    '@/lib/supabase/admin': {},
    '@/lib/current-challenge': { getCurrentChallengeId: async () => { challengeLookups++; return challengeError ? { challengeId: null, error: challengeError } : { challengeId: 'challenge' }; } },
    '@/lib/record-data-images': { normalizeRecordDataImages: async data => { normalized.push(data); return data; } },
    '@/lib/notifications/insert': {
      insertRitualCompletionNotifications: async value => notifications.push(value),
      insertRecordingReadNotifications: async value => notifications.push(value),
    },
  });
  return { ...actions, queries, writes, normalized, notifications, revalidated, get challengeLookups() { return challengeLookups; }, get clients() { return clients; } };
}

test('the verified Mara account alone can certify on December 24', () => {
  assert.equal(check(MARA, DATE), null);
  for (const user of ['member', '마라', '', `${MARA}-other`]) assert.match(check(user, DATE), /예외 승인된 회원만/);
});

test('the restriction does not affect December 23, 25 or the same date in other years', () => {
  for (const date of ['2026-12-23', '2026-12-25', '2025-12-24', '2027-12-24']) {
    assert.equal(check('member', date), null);
  }
});

test('invalid or noncanonical dates cannot bypass the date restriction', () => {
  for (const date of ['', null, '2026-12-24T00:00:00+09:00', ' 2026-12-24', '2026-12-24 ', '2026-02-30', '2026/12/24']) {
    assert.match(check('member', date), /올바른 인증 날짜/);
  }
});

test('Korea midnight determines the restricted certification date', () => {
  assert.equal(check('member', formatKoreaDateKey(new Date('2026-12-23T14:59:59Z'))), null);
  assert.ok(check('member', formatKoreaDateKey(new Date('2026-12-23T15:00:00Z'))));
  assert.ok(check('member', formatKoreaDateKey(new Date('2026-12-24T14:59:59Z'))));
  assert.equal(check('member', formatKoreaDateKey(new Date('2026-12-24T15:00:00Z'))), null);
});

test('every ritual rejects other members before uploads, database writes or notifications', async () => {
  for (const routineType of Object.keys(ROUTINE_TYPE_LABEL)) {
    const app = api({ user: { id: 'member', name: '마라', user_metadata: { name: '마라' } } });
    const result = await app.createRitualRecord(input({ routineType, userId: MARA }));
    assert.match(result.error, /예외 승인된 회원만/, routineType);
    assert.equal(app.clients, 0);
    assert.equal(app.normalized.length, 0);
    assert.equal(app.writes.length, 0);
    assert.equal(app.notifications.length, 0);
    assert.equal(app.revalidated.length, 0);
  }
});

test('automatic challenge lookup cannot bypass the restriction or create a challenge first', async () => {
  const app = api({ user: { id: 'member' } });
  assert.match((await app.createRitualRecordAuto(input())).error, /예외 승인된 회원만/);
  assert.equal(app.challengeLookups, 0);
  assert.equal(app.clients, 0);
});

test('Mara can create all ritual types through direct and automatic submission', async () => {
  for (const routineType of Object.keys(ROUTINE_TYPE_LABEL)) {
    for (const action of ['createRitualRecord', 'createRitualRecordAuto']) {
      const app = api();
      const result = await app[action](input({ routineType }));
      assert.equal(result.error, undefined, `${routineType}: ${action}`);
      assert.equal(result.data.user_id, MARA);
      assert.equal(result.data.record_date, DATE);
      assert.deepEqual(app.writes.map(row => row.table), ['ritual_records', 'daily_completions']);
      assert.ok(app.notifications.length);
    }
  }
});

test('authentication and existing challenge availability still apply to the exception', async () => {
  for (const action of ['createRitualRecord', 'createRitualRecordAuto']) {
    const app = api({ user: null });
    assert.equal((await app[action](input())).error, '인증이 필요합니다.');
    assert.equal(app.clients, 0);
  }
  const ended = api({ challengeError: '챌린지 기간이 종료되었습니다.' });
  assert.equal((await ended.createRitualRecordAuto(input())).error, '챌린지 기간이 종료되었습니다.');
  assert.equal(ended.writes.length, 0);
});

test('editing uses the stored record date and authenticated owner, not client-provided data', async () => {
  const target = { challenge_id: 'challenge', routine_type: 'exercise', record_date: DATE, record_data: { recordType: 'exercise' } };
  const blocked = api({ user: { id: 'member' }, target });
  assert.match((await blocked.updateRitualRecord('record', { record_date: '2026-12-23', user_id: MARA })).error, /예외 승인된 회원만/);
  assert.equal(blocked.normalized.length, 0);
  assert.equal(blocked.writes.length, 0);
  assert.deepEqual(blocked.queries[0].filters, [['id', 'record'], ['user_id', 'member']]);
  const mara = api({ target });
  assert.deepEqual(await mara.updateRitualRecord('record', { recordType: 'exercise', notes: '수정' }), {});
  assert.ok(mara.writes.some(write => write.table === 'ritual_records'));
});

test('other members retain normal certification on surrounding dates', async () => {
  for (const recordDate of ['2026-12-23', '2026-12-25']) {
    const app = api({ user: { id: 'member' } });
    assert.equal((await app.createRitualRecordAuto(input({ recordDate }))).error, undefined);
  }
});

test('Mara certifications remain optional makeup without increasing the required target', () => {
  const excludedDates = [DATE, '2026-12-25'];
  assert.equal(countRoutineDaysInDateKeyRange('2026-12-21', '2026-12-27', excludedDates), 3);
  assert.deepEqual(calculateWeeklyRoutineProgress({
    dateMap: new Map([[DATE, new Set(['exercise'])]]), registeredTypes: new Set(['exercise']),
    rangeStart: '2026-12-21', rangeEnd: '2026-12-27', today: '2026-12-28', excludedDates,
  }), { completedDays: 1, weekdayMissed: 2 });
});
