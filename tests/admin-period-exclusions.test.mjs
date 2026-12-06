import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

function load(file, mocks = {}) {
  const filename = resolve(file);
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
  });
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(id => {
    if (id in mocks) return mocks[id];
    assert.ok(id.startsWith('@/') || id.startsWith('.'), `Unmocked dependency: ${id}`);
    const target = id.startsWith('@/') ? resolve('src', id.slice(2)) : resolve(dirname(filename), id);
    return load(existsSync(`${target}.ts`) ? `${target}.ts` : `${target}.tsx`, mocks);
  }, loaded, loaded.exports);
  return loaded.exports;
}

const input = { label: '12월 리추얼', startDate: '2026-12-07', endDate: '2026-12-27', excludedDates: ['2026-12-25'], isActive: false };

function api({ user = { email: 'admin@example.test' }, schemaError, saveError } = {}) {
  const requests = [];
  const revalidated = [];
  const errors = [];
  const rows = [{ id: 'existing', excluded_dates: ['2026-12-24'], is_active: true }];
  const client = createClient('https://database.example.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options) => {
      const requestUrl = new URL(url);
      assert.equal(requestUrl.pathname, '/rest/v1/challenge_periods');
      const payload = options.body ? JSON.parse(options.body) : null;
      requests.push({ method: options.method, payload, url: requestUrl });
      if (options.method === 'GET') return schemaError
        ? Response.json(schemaError, { status: 400 }) : Response.json([]);
      if (saveError) return Response.json(saveError, { status: 400 });
      if (options.method === 'POST') rows.push({ id: 'new', ...payload });
      else {
        const id = requestUrl.searchParams.get('id')?.replace('eq.', '');
        for (const row of rows.filter(row => id ? row.id === id : row.is_active)) Object.assign(row, payload);
      }
      return new Response(null, { status: 204 });
    } },
  });
  const { upsertChallengePeriod } = load('src/api/admin.ts', {
    'next/cache': { revalidatePath: path => revalidated.push(path) }, '@/api/auth': {},
    '@/lib/admin-auth': { getAdminEmails: () => ['admin@example.test'], isAdminEmail: email => email === 'admin@example.test' },
    '@/lib/admin-error-log': { logAdminError: async (...args) => errors.push(args) },
    '@/lib/supabase/admin': { createAdminClient: () => client },
    '@/lib/supabase/server': { getCurrentUser: async () => user },
    '@/lib/current-challenge': {},
  });
  return { save: upsertChallengePeriod, requests, revalidated, errors, rows };
}

test('creating a period stores sorted unique exclusion dates and refreshes dependent screens', async () => {
  const app = api();
  assert.deepEqual(await app.save({ ...input, excludedDates: ['2026-12-25', '2026-12-07', '2026-12-25'] }), { success: true });
  assert.deepEqual(app.rows[1].excluded_dates, ['2026-12-07', '2026-12-25']);
  assert.deepEqual(app.revalidated, ['/admin', '/home', '/ritual', '/progress', '/recap/2026']);
});

test('editing replaces and clearing removes dates only from the selected period', async () => {
  const app = api();
  await app.save(input);
  assert.deepEqual(await app.save({ ...input, id: 'existing' }), { success: true });
  assert.deepEqual(app.rows[0].excluded_dates, ['2026-12-25']);
  assert.deepEqual(await app.save({ ...input, id: 'existing', excludedDates: [] }), { success: true });
  assert.deepEqual(app.rows[0].excluded_dates, []);
  assert.deepEqual(app.rows[1].excluded_dates, ['2026-12-25']);
  assert.equal(app.requests.at(-1).url.searchParams.get('id'), 'eq.existing');
});

test('omitting exclusions preserves an existing period setting', async () => {
  const app = api();
  const { excludedDates, ...withoutDates } = input;
  assert.deepEqual(await app.save({ ...withoutDates, id: 'existing' }), { success: true });
  assert.deepEqual(app.rows[0].excluded_dates, ['2026-12-24']);
});

test('invalid, missing, impossible and out-of-period dates cannot change any period', async () => {
  for (const excludedDates of [null, '2026-12-25', [null], [''], ['2026-02-30'], ['2026-12-6'], ['2026-12-06'], ['2026-12-28']]) {
    const app = api();
    assert.ok((await app.save({ ...input, excludedDates, isActive: true })).error, JSON.stringify(excludedDates));
    assert.equal(app.requests.length, 0);
  }
  for (const dates of [{ startDate: '2026-02-30' }, { endDate: '2026-12-01' }]) {
    const app = api();
    assert.ok((await app.save({ ...input, ...dates })).error);
    assert.equal(app.requests.length, 0);
  }
});

test('authorization and missing migration prevent writes, including deactivation', async () => {
  for (const user of [null, { email: 'member@example.test' }]) {
    const app = api({ user });
    assert.ok((await app.save(input)).error);
    assert.equal(app.requests.length, 0);
  }
  const app = api({ schemaError: { code: '42703', message: 'column excluded_dates does not exist' } });
  assert.match((await app.save({ ...input, isActive: true })).error, /데이터베이스 업데이트/);
  assert.deepEqual(app.requests.map(r => r.method), ['GET']);
  assert.equal(app.rows[0].is_active, true);
  assert.equal(app.revalidated.length, 0);
});

test('failed writes report the error without claiming success or refreshing screens', async () => {
  const app = api({ saveError: { message: 'save failed' } });
  assert.deepEqual(await app.save(input), { error: 'save failed' });
  assert.equal(app.errors.length, 1);
  assert.equal(app.revalidated.length, 0);
});

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...nodes(tree.props?.children)];
}
function page({ rejectSave = false, refreshFailure, deferSave } = {}) {
  const data = {
    adminEmail: 'admin@example.test', users: [], reviewQuestions: [], errorLogs: [],
    morningAttendanceUsers: [], morningAttendanceExclusions: [], donationExportRows: [],
    declarationExportRows: [], midReviewExportRows: [], finalReviewExportRows: [], unsupportedTables: [],
    periods: [{ id: 'existing', label: input.label, start_date: input.startDate, end_date: input.endDate, excluded_dates: ['2026-12-25'], is_active: true }],
  };
  const state = [];
  const saves = [];
  let cursor = 0;
  let pending;
  let saveError;
  const { default: Page } = load('src/components/Admin/AdminPageClient.tsx', {
    react: {
      useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial; return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }]; },
      useTransition: () => [false, task => { pending = task(); return pending; }],
    },
    'react/jsx-runtime': jsx,
    '@mui/material': new Proxy({}, { get: (_, name) => name === 'createTheme' ? theme => theme : name }),
    '@/api/admin': {
      getAdminDashboardData: async () => {
        if (refreshFailure === 'throw') throw new Error('Refresh unavailable');
        return refreshFailure ? { error: 'Refresh unavailable' } : { data };
      },
      upsertChallengePeriod: async value => {
        saves.push(value);
        if (deferSave) await deferSave;
        if (rejectSave) throw new Error('Network unavailable');
        return saveError ? { error: saveError } : { success: true };
      },
    },
  });
  const render = () => { cursor = 0; return nodes(Page({ initial: { data } })); };
  const button = text => render().find(n => n.type === 'Button' && n.props.children === text);
  const field = (label, value) => render().find(n => n.type === 'TextField' && n.props.label === label).props.onChange({ target: { value } });
  return { render, button, field, saves, wait: () => pending, fail: value => { saveError = value; } };
}

const { expandExcludedDateRange, groupExcludedDates } = load('src/lib/ritual-exclusions.ts');

test('range expansion includes both endpoints across month, year and leap-day boundaries', () => {
  for (const [startDate, endDate, dates] of [
    ['2026-12-24', '2026-12-26', ['2026-12-24', '2026-12-25', '2026-12-26']],
    ['2026-12-25', '2026-12-25', ['2026-12-25']],
    ['2026-12-31', '2027-01-02', ['2026-12-31', '2027-01-01', '2027-01-02']],
    ['2028-02-28', '2028-03-01', ['2028-02-28', '2028-02-29', '2028-03-01']],
  ]) {
    const range = { startDate, endDate };
    assert.deepEqual(expandExcludedDateRange(range, range), { dates });
  }
});

test('range validation rejects partial, reversed, impossible and out-of-period selections', () => {
  for (const range of [
    { startDate: '2026-12-24', endDate: '' },
    { startDate: '', endDate: '2026-12-25' },
    { startDate: '2026-12-25', endDate: '2026-12-24' },
    { startDate: '2026-12-24', endDate: '2026-12-32' },
    { startDate: '2026-12-06', endDate: '2026-12-25' },
    { startDate: '2026-12-24', endDate: '2026-12-28' },
  ]) {
    const result = expandExcludedDateRange(range, input);
    assert.ok(result.error);
    assert.deepEqual(result.dates, []);
  }
  assert.deepEqual(expandExcludedDateRange({ startDate: '', endDate: '' }, input), { dates: [] });
});

test('saved dates group into ordered, deduplicated ranges with separate gaps', () => {
  assert.deepEqual(groupExcludedDates(['2027-01-01', '2026-12-25', '2026-12-31', '2026-12-24', '2026-12-25']), [
    { startDate: '2026-12-24', endDate: '2026-12-25' },
    { startDate: '2026-12-31', endDate: '2027-01-01' },
  ]);
});

const selectRange = (app, start, end) => {
  app.field('제외 시작일', start);
  app.field('제외 종료일', end);
};
const ranges = app => app.render().filter(n => n.type === 'Chip' && n.props.onDelete);

test('admin adds inclusive ranges, merges overlaps, removes an entire range and resets both inputs', async () => {
  const app = page();
  app.button('수정').props.onClick();
  assert.deepEqual(ranges(app).map(n => n.props.label), ['2026-12-25']);
  selectRange(app, '2026-12-23', '2026-12-25');
  app.button('제외 기간 추가').props.onClick();
  selectRange(app, '2026-12-24', '2026-12-26');
  app.button('제외 기간 추가').props.onClick();
  selectRange(app, '2026-12-21', '2026-12-21');
  app.button('제외 기간 추가').props.onClick();
  assert.deepEqual(ranges(app).map(n => n.props.label), ['2026-12-21', '2026-12-23 ~ 2026-12-26']);
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.deepEqual(app.saves[0].excludedDates, ['2026-12-21', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']);
  ranges(app).find(n => n.props.label.includes(' ~ ')).props.onDelete();
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.deepEqual(app.saves[1].excludedDates, ['2026-12-21']);
  selectRange(app, '2026-12-26', '2026-12-27');
  app.button('새 기간 입력').props.onClick();
  assert.equal(ranges(app).length, 0);
  for (const label of ['제외 시작일', '제외 종료일']) {
    assert.equal(app.render().find(n => n.props?.label === label).props.value, '');
  }
});

test('save includes an unadded range, keeps it on failure, and clears both inputs on success', async () => {
  const app = page();
  app.button('수정').props.onClick();
  selectRange(app, '2026-12-23', '2026-12-24');
  app.fail('저장 실패');
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.deepEqual(app.saves[0].excludedDates, ['2026-12-23', '2026-12-24', '2026-12-25']);
  assert.equal(app.render().find(n => n.props?.label === '제외 시작일').props.value, '2026-12-23');
  assert.equal(app.render().find(n => n.props?.label === '제외 종료일').props.value, '2026-12-24');
  assert.ok(app.render().some(n => n.type === 'Alert' && n.props.children === '저장 실패'));
  app.fail(null);
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.deepEqual(ranges(app).map(n => n.props.label), ['2026-12-23 ~ 2026-12-25']);
  assert.equal(app.render().find(n => n.props?.label === '제외 시작일').props.value, '');
  assert.equal(app.render().find(n => n.props?.label === '제외 종료일').props.value, '');
});

test('invalid and incomplete ranges cannot be added or saved', async () => {
  for (const [start, end] of [['2026-12-24', ''], ['', '2026-12-25'], ['2026-12-26', '2026-12-24'], ['2026-12-24', '2026-12-28']]) {
    const app = page();
    app.button('수정').props.onClick();
    selectRange(app, start, end);
    if (!start || !end) assert.equal(app.button('제외 기간 추가').props.disabled, true);
    else {
      app.button('제외 기간 추가').props.onClick();
      assert.ok(app.render().some(n => n.type === 'Alert' && n.props.severity === 'error'));
    }
    app.button('기간 수정').props.onClick();
    await app.wait();
    assert.equal(app.saves.length, 0);
    assert.deepEqual(ranges(app).map(n => n.props.label), ['2026-12-25']);
  }
});

test('changing ritual bounds rejects an exclusion draft outside the new bounds', async () => {
  const app = page();
  app.button('수정').props.onClick();
  selectRange(app, '2026-12-24', '2026-12-27');
  app.field('종료일', '2026-12-26');
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.equal(app.saves.length, 0);
  assert.ok(app.render().some(n => n.type === 'Alert' && /사이여야/.test(n.props.children)));
});

const resultDialog = app => app.render().find(n => n.type === 'Dialog');
const resultTitle = app => app.render().find(n => n.type === 'DialogTitle').props.children;
const resultMessage = app => app.render().find(n => n.type === 'DialogContentText').props.children;

test('a successful edit opens a completion dialog only after saving, and confirmation closes it', async () => {
  let resolveSave;
  const app = page({ deferSave: new Promise(resolve => { resolveSave = resolve; }) });
  app.button('수정').props.onClick();
  app.field('라벨', '수정한 기간');
  assert.equal(resultDialog(app).props.open, false);
  app.button('기간 수정').props.onClick();
  assert.equal(resultDialog(app).props.open, false);
  resolveSave();
  await app.wait();
  assert.equal(resultDialog(app).props.open, true);
  assert.equal(resultTitle(app), '기간 수정 완료');
  assert.equal(resultMessage(app), '리추얼 기간이 수정되었습니다.');
  assert.equal(resultDialog(app).props['aria-labelledby'], 'period-save-result-title');
  assert.equal(resultDialog(app).props['aria-describedby'], 'period-save-result-description');
  app.button('확인').props.onClick();
  assert.equal(resultDialog(app).props.open, false);
  assert.equal(app.render().find(n => n.props?.label === '라벨').props.value, '수정한 기간');
});

test('a failed edit shows the server reason, preserves inputs and can be retried successfully', async () => {
  const app = page();
  app.button('수정').props.onClick();
  selectRange(app, '2026-12-23', '2026-12-24');
  app.fail('인증 제외 기간을 저장하지 못했습니다.');
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.equal(resultTitle(app), '기간 수정 실패');
  assert.equal(resultMessage(app), '인증 제외 기간을 저장하지 못했습니다.');
  assert.equal(resultDialog(app).props.open, true);
  assert.equal(app.render().find(n => n.props?.label === '제외 시작일').props.value, '2026-12-23');
  assert.equal(app.render().find(n => n.props?.label === '제외 종료일').props.value, '2026-12-24');
  resultDialog(app).props.onClose();
  assert.equal(resultDialog(app).props.open, false);
  app.fail(null);
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.equal(resultTitle(app), '기간 수정 완료');
  assert.equal(resultDialog(app).props.open, true);
});

test('unexpected save errors open a failure dialog without discarding the draft', async () => {
  const app = page({ rejectSave: true });
  app.button('수정').props.onClick();
  app.field('라벨', '유지할 입력');
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.equal(resultDialog(app).props.open, true);
  assert.equal(resultTitle(app), '기간 수정 실패');
  assert.match(resultMessage(app), /잠시 후 다시 시도/);
  assert.equal(app.render().find(n => n.props?.label === '라벨').props.value, '유지할 입력');
});

test('invalid exclusion ranges show a failure dialog before attempting a save', async () => {
  const app = page();
  app.button('수정').props.onClick();
  selectRange(app, '2026-12-25', '2026-12-24');
  app.button('기간 수정').props.onClick();
  await app.wait();
  assert.equal(app.saves.length, 0);
  assert.equal(resultDialog(app).props.open, true);
  assert.equal(resultTitle(app), '기간 수정 실패');
  assert.match(resultMessage(app), /시작일은 종료일보다/);
});

for (const refreshFailure of ['error', 'throw']) {
  test(`a refresh ${refreshFailure} keeps the successful save dialog and the admin screen`, async () => {
    const app = page({ refreshFailure });
    app.button('수정').props.onClick();
    app.button('기간 수정').props.onClick();
    await app.wait();
    assert.equal(resultDialog(app).props.open, true);
    assert.equal(resultTitle(app), '기간 수정 완료');
    assert.match(resultMessage(app), /리추얼 기간이 수정되었습니다/);
    assert.match(resultMessage(app), /목록을 새로 불러오지 못했습니다/);
    assert.ok(app.button('기간 수정'));
  });
}

test('creating a new period uses save-specific success and failure dialog wording', async () => {
  const app = page();
  app.field('시작일', input.startDate);
  app.field('종료일', input.endDate);
  app.fail('기간 저장 실패 사유');
  app.button('기간 저장').props.onClick();
  await app.wait();
  assert.equal(resultTitle(app), '기간 저장 실패');
  assert.equal(resultMessage(app), '기간 저장 실패 사유');
  app.button('확인').props.onClick();
  app.fail(null);
  app.button('기간 저장').props.onClick();
  await app.wait();
  assert.equal(resultTitle(app), '기간 저장 완료');
  assert.equal(resultMessage(app), '리추얼 기간이 저장되었습니다.');
});
