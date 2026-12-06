import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

// Compile application modules in memory. Every server dependency is replaced by
// a local fixture; no Supabase client, credentials, network or production data.
function loader(mocks = {}) {
  const cache = new Map();
  return function load(file) {
    const filename = resolve(file);
    if (cache.has(filename)) return cache.get(filename);
    const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    });
    const loadedModule = { exports: {} };
    cache.set(filename, loadedModule.exports);
    new Function('require', 'module', 'exports', outputText)(id => {
      if (id in mocks) return mocks[id];
      assert.ok(id.startsWith('@/') || id.startsWith('.'), `Unmocked external dependency: ${id}`);
      const target = id.startsWith('@/') ? resolve('src', id.slice(2)) : resolve(dirname(filename), id);
      return load(existsSync(`${target}.ts`) ? `${target}.ts` : `${target}.tsx`);
    }, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  };
}

const loadPure = loader();
const dates = loadPure('src/lib/korea-date.ts');
const { calculateDonationSettlement: settle, groupProgressRecords } = loadPure('src/lib/donation-settlement.ts');
const { getSubmissionWindows } = loadPure('src/lib/submission-windows.ts');
const PAST = { id: 'past', label: '8월', start_date: '2026-08-03', end_date: '2026-08-21', is_active: false };
const CURRENT = { id: 'current', label: '11월', start_date: '2026-11-02', end_date: '2026-11-20', is_active: true };

function routineDates(start, end) {
  const result = [];
  for (let day = start; day <= end; day = dates.addDaysToDateKey(day, 1)) {
    if (![0, 6].includes(dates.getDateKeyDayOfWeek(day)) && !dates.isExcludedRoutineDate(day)) result.push(day);
  }
  return result;
}

function settlement(overrides = {}) {
  const {
    rangeStart = PAST.start_date, periodEnd = PAST.end_date,
    period = { start_date: rangeStart, end_date: periodEnd },
    hasDeclaration = true, hasMidReview = true, hasFinalReview = true,
    ...rest
  } = overrides;
  const windows = getSubmissionWindows(period);
  return settle({
    dateMap: new Map(), registeredTypes: new Set(['morning']),
    rangeStart, period, today: '2026-08-22',
    declarations: hasDeclaration ? [{ routine_type: 'morning', created_at: `${period.start_date}T00:00:00+09:00` }] : [],
    midReviews: hasMidReview ? [{ created_at: `${windows.midReview.startDate}T00:00:00+09:00` }] : [],
    finalReviews: hasFinalReview ? [{ created_at: `${windows.finalReview.startDate}T00:00:00+09:00` }] : [],
    ...rest,
  });
}

function completedMap(count, period = PAST) {
  return new Map(routineDates(period.start_date, period.end_date).slice(0, count).map(date => [date, new Set(['morning'])]));
}

for (const [achieved, donation] of [[16, 1000], [15, 2000], [13, 4000], [10, 7000], [5, 12000], [3, 14000]]) {
  test(`${achieved}/18 settles to ${donation} won with one shared happy chance`, () => {
    const result = settlement({ dateMap: completedMap(achieved - 3) });
    assert.equal(result.totalRoutineDays, 15);
    assert.equal(result.totalDays, 18);
    assert.equal(result.totalAchieved, achieved);
    assert.equal(result.missedDays, 18 - achieved);
    assert.equal(result.happyChanceUsed, true);
    assert.equal(result.penaltyAmount, donation);
    assert.equal(result.refundAmount, 15000 - donation);
    assert.equal(result.isFinal, true);
  });
}

test('declaration, mid review and final review each fail once and share the routine happy chance', () => {
  for (const missing of ['hasDeclaration', 'hasMidReview', 'hasFinalReview']) {
    const oneMiss = settlement({ dateMap: completedMap(15), [missing]: false });
    assert.equal(oneMiss.missedBonusSlots, 1, missing);
    assert.equal(oneMiss.missedDays, 1, missing);
    assert.equal(oneMiss.totalAchieved, 17, missing);
    assert.equal(oneMiss.penaltyAmount, 0, missing);
    assert.equal(oneMiss.happyChanceUsed, true, missing);
    const twoMisses = settlement({ dateMap: completedMap(14), [missing]: false });
    assert.equal(twoMisses.missedDays, 2, missing);
    assert.equal(twoMisses.penaltyAmount, 1000, missing);
  }
  const onlyRoutine = settlement({ dateMap: completedMap(15), hasDeclaration: false, hasMidReview: false, hasFinalReview: false });
  assert.equal(onlyRoutine.totalAchieved, 15);
  assert.equal(onlyRoutine.missedBonusSlots, 3);
  assert.equal(onlyRoutine.penaltyAmount, 2000);
});

test('deductions stop at the deposit, refunds stay nonnegative and complete participation refunds all', () => {
  const empty = settlement({ hasDeclaration: false, hasMidReview: false, hasFinalReview: false });
  assert.equal(empty.missedDays, 18);
  assert.equal(empty.depositAmount, 15000);
  assert.equal(empty.penaltyAmount, 15000);
  assert.equal(empty.refundAmount, 0);
  const complete = settlement({ dateMap: completedMap(15) });
  assert.equal(complete.totalAchieved, 18);
  assert.equal(complete.penaltyAmount, 0);
  assert.equal(complete.refundAmount, 15000);
  assert.equal(complete.happyChanceUsed, false);
});

test('a challenge with no registrations has no failures or bonus achievements', () => {
  const result = settlement({ registeredTypes: new Set(), dateMap: completedMap(15) });
  assert.equal(result.completedDays, 0);
  assert.equal(result.totalAchieved, 0);
  assert.equal(result.missedDays, 0);
  assert.equal(result.penaltyAmount, 0);
  assert.equal(result.hasDeclaration, false);
  assert.equal(result.hasMidReview, false);
  assert.equal(result.hasFinalReview, false);
});

test('period-end failures start at Korea midnight and unfinished today is not a failure', () => {
  const input = { rangeStart: '2026-08-21', periodEnd: '2026-08-21', hasDeclaration: false, hasMidReview: false, hasFinalReview: false };
  const beforeMidnight = dates.formatKoreaDateKey(new Date('2026-08-21T14:59:59.999Z'));
  const atMidnight = dates.formatKoreaDateKey(new Date('2026-08-21T15:00:00.000Z'));
  assert.equal(beforeMidnight, '2026-08-21');
  assert.equal(atMidnight, '2026-08-22');
  const ongoing = settlement({ ...input, today: beforeMidnight });
  assert.equal(ongoing.isFinal, false);
  assert.equal(ongoing.weekdayMissed, 0);
  assert.equal(ongoing.missedBonusSlots, 0);
  assert.equal(ongoing.penaltyAmount, 0);
  const final = settlement({ ...input, today: atMidnight });
  assert.equal(final.isFinal, true);
  assert.equal(final.weekdayMissed, 1);
  assert.equal(final.missedBonusSlots, 3);
  assert.equal(final.penaltyAmount, 3000);
  assert.equal(final.asOfDate, atMidnight);
  const beforeStart = settlement({ ...input, today: '2026-08-20' });
  assert.equal(beforeStart.missedDays, 0);
});

test('missing declarations become failures at the first Sunday-to-Monday Korea boundary', () => {
  const input = { dateMap: completedMap(15), hasDeclaration: false };
  const sunday = settlement({ ...input, today: dates.formatKoreaDateKey(new Date('2026-08-09T14:59:59.999Z')) });
  const monday = settlement({ ...input, today: dates.formatKoreaDateKey(new Date('2026-08-09T15:00:00.000Z')) });
  assert.equal(sunday.declarationDeadline, '2026-08-09');
  assert.equal(sunday.missedBonusSlots, 0);
  assert.equal(sunday.happyChanceUsed, false);
  assert.equal(monday.isFinal, false);
  assert.equal(monday.missedBonusSlots, 1);
  assert.equal(monday.happyChanceUsed, true);
  assert.equal(monday.penaltyAmount, 0);
});

test('declaration deadline follows the first routine week, including weekend starts and short periods', () => {
  for (const [start, end, deadline] of [
    ['2026-08-01', '2026-08-21', '2026-08-09'],
    ['2026-08-02', '2026-08-21', '2026-08-09'],
    ['2026-08-05', '2026-08-21', '2026-08-09'],
    ['2026-08-05', '2026-08-07', '2026-08-07'],
    ['2026-08-01', '2026-08-02', '2026-08-02'],
  ]) {
    assert.equal(getSubmissionWindows({ start_date: start, end_date: end }).declaration.endDate, deadline, `${start} to ${end}`);
  }
});

test('unset review windows preserve the existing Home defaults rather than requiring week two', () => {
  for (const period of [PAST, { ...PAST, mid_review_start_date: null, mid_review_end_date: null, final_review_start_date: null, final_review_end_date: null }]) {
    assert.deepEqual(getSubmissionWindows(period), {
      declaration: { startDate: null, endDate: '2026-08-09' },
      midReview: { startDate: '2026-08-11', endDate: '2026-08-21' },
      finalReview: { startDate: '2026-08-20', endDate: '2026-08-21' },
    });
  }
});

test('custom milestone deadlines charge separately during the period with one total happy chance', () => {
  const period = {
    ...PAST, mid_review_start_date: '2026-08-03', mid_review_end_date: '2026-08-05',
    final_review_start_date: '2026-08-17', final_review_end_date: '2026-08-19',
  };
  for (const [today, failures, donation] of [
    ['2026-08-05', 0, 0], ['2026-08-06', 1, 0],
    ['2026-08-10', 2, 1000], ['2026-08-19', 2, 1000], ['2026-08-20', 3, 2000],
  ]) {
    const result = settlement({ period, today, dateMap: completedMap(15), hasDeclaration: false, hasMidReview: false, hasFinalReview: false });
    assert.equal(result.weekdayMissed, 0, today);
    assert.equal(result.missedBonusSlots, failures, today);
    assert.equal(result.penaltyAmount, donation, today);
    assert.equal(result.isFinal, false, today);
    assert.equal(result.midReviewDeadline, '2026-08-05');
    assert.equal(result.finalReviewDeadline, '2026-08-19');
  }
});

for (const [property, achievedField, startDate, endDate] of [
  ['midReviews', 'hasMidReview', '2026-08-06', '2026-08-07'],
  ['finalReviews', 'hasFinalReview', '2026-08-18', '2026-08-19'],
]) {
  test(`${property} includes both Korea date boundaries and rejects early, late and invalid submissions`, () => {
    const period = {
      ...PAST, mid_review_start_date: '2026-08-06', mid_review_end_date: '2026-08-07',
      final_review_start_date: '2026-08-18', final_review_end_date: '2026-08-19',
    };
    const windowStart = new Date(`${startDate}T00:00:00+09:00`).getTime();
    const nextDayStart = new Date(`${endDate}T00:00:00+09:00`).getTime() + 86_400_000;
    for (const [createdAt, accepted] of [
      [new Date(windowStart - 1).toISOString(), false],
      [new Date(windowStart).toISOString(), true],
      [new Date(nextDayStart - 1).toISOString(), true],
      [new Date(nextDayStart).toISOString(), false],
      ['invalid timestamp', false],
    ]) {
      const result = settlement({ period, dateMap: completedMap(14), [property]: [{ created_at: createdAt }] });
      assert.equal(result[achievedField], accepted, createdAt);
      assert.equal(result.missedBonusSlots, accepted ? 0 : 1, createdAt);
      assert.equal(result.penaltyAmount, accepted ? 0 : 1000, createdAt);
    }
    const missing = settlement({ period, dateMap: completedMap(14), [property]: [] });
    const late = settlement({ period, dateMap: completedMap(14), [property]: [{ created_at: new Date(nextDayStart).toISOString() }] });
    assert.equal(late.penaltyAmount, missing.penaltyAmount);
    assert.equal(late.totalAchieved, missing.totalAchieved);
  });
}

test('early declarations are allowed but every registered routine must be declared before the deadline', () => {
  const dateMap = new Map(routineDates(PAST.start_date, PAST.end_date).map(date => [date, new Set(['morning', 'exercise'])]));
  const early = { routine_type: 'morning', created_at: '2026-08-01T00:00:00+09:00' };
  const onTime = { routine_type: 'exercise', created_at: '2026-08-09T14:59:59.999Z' };
  const late = { ...onTime, created_at: '2026-08-09T15:00:00.000Z' };
  const input = { dateMap, registeredTypes: new Set(['morning', 'exercise']) };
  const complete = settlement({ ...input, declarations: [early, onTime] });
  assert.equal(complete.hasDeclaration, true);
  assert.equal(complete.missedBonusSlots, 0);
  const partialLate = settlement({ ...input, declarations: [early, late] });
  assert.equal(partialLate.hasDeclaration, false);
  assert.equal(partialLate.missedBonusSlots, 1);
  assert.equal(partialLate.totalAchieved, 17);
  const duplicateEarly = settlement({ ...input, declarations: [early, { ...early }, late] });
  assert.equal(duplicateEarly.hasDeclaration, false);
});

test('a configured final-review window after routine end postpones finality and allows valid submissions', () => {
  const period = { ...PAST, final_review_start_date: '2026-08-22', final_review_end_date: '2026-08-25' };
  const input = { period, dateMap: completedMap(15), hasFinalReview: false };
  for (const today of ['2026-08-22', '2026-08-25']) {
    const result = settlement({ ...input, today });
    assert.equal(result.isFinal, false, today);
    assert.equal(result.missedBonusSlots, 0, today);
    assert.equal(result.totalRoutineDays, 15);
    assert.equal(result.completedDays, 15);
    assert.equal(result.finalReviewDeadline, '2026-08-25');
  }
  const futureSubmission = settlement({ ...input, today: '2026-08-22', finalReviews: [{ created_at: '2026-08-24T00:00:00+09:00' }] });
  assert.equal(futureSubmission.hasFinalReview, false);
  const valid = settlement({ ...input, today: '2026-08-26', finalReviews: [{ created_at: '2026-08-25T14:59:59.999Z' }] });
  assert.equal(valid.isFinal, true);
  assert.equal(valid.totalAchieved, 18);
  assert.equal(valid.missedBonusSlots, 0);
  const missed = settlement({ ...input, today: '2026-08-26' });
  assert.equal(missed.isFinal, true);
  assert.equal(missed.missedBonusSlots, 1);
  const late = settlement({ ...input, today: '2026-08-26', finalReviews: [{ created_at: '2026-08-25T15:00:00.000Z' }] });
  assert.equal(late.hasFinalReview, false);
  assert.equal(late.missedBonusSlots, 1);
});

test('reset changes routine accounting but does not postpone declaration or review deadlines', () => {
  const period = { ...PAST, mid_review_start_date: '2026-08-03', mid_review_end_date: '2026-08-05' };
  const result = settlement({
    period, rangeStart: '2026-08-17', today: '2026-08-18', dateMap: completedMap(15),
    declarations: [{ routine_type: 'morning', created_at: '2026-08-17T00:00:00+09:00' }],
    midReviews: [{ created_at: '2026-08-17T00:00:00+09:00' }], finalReviews: [],
  });
  assert.equal(result.totalRoutineDays, 5);
  assert.equal(result.weekdayMissed, 0);
  assert.equal(result.declarationDeadline, '2026-08-09');
  assert.equal(result.midReviewDeadline, '2026-08-05');
  assert.equal(result.missedBonusSlots, 2);
  assert.equal(result.penaltyAmount, 1000);
});

test('weekly completion pools each registered routine across dates and uses the minimum', () => {
  const result = settlement({
    rangeStart: '2026-08-03', periodEnd: '2026-08-05', today: '2026-08-06',
    registeredTypes: new Set(['morning', 'exercise']),
    dateMap: new Map([
      ['2026-08-03', new Set(['morning'])],
      ['2026-08-04', new Set(['exercise', 'unknown'])],
      ['2026-08-05', new Set(['morning', 'exercise'])],
    ]),
  });
  assert.equal(result.completedDays, 2);
  assert.equal(result.weekdayMissed, 1);
});

test('weekend makeup covers only its own Monday-Sunday week and cannot exceed its target', () => {
  const period = { start_date: '2026-08-03', end_date: '2026-08-16' };
  const dateMap = completedMap(10, period);
  dateMap.delete('2026-08-07');
  dateMap.set('2026-08-15', new Set(['morning']));
  const input = { rangeStart: period.start_date, periodEnd: period.end_date, today: '2026-08-17', dateMap };
  const nextWeek = settlement(input);
  assert.equal(nextWeek.completedDays, 9);
  assert.equal(nextWeek.weekdayMissed, 1);
  dateMap.set('2026-08-08', new Set(['morning']));
  dateMap.set('2026-08-09', new Set(['morning']));
  const sameWeek = settlement(input);
  assert.equal(sameWeek.completedDays, 10);
  assert.equal(sameWeek.weekdayMissed, 0);
  assert.equal(sameWeek.happyChanceUsed, false);
});

test('September 24 and 25 are optional makeup dates without increasing the target', () => {
  const input = { rangeStart: '2026-09-21', periodEnd: '2026-09-27', today: '2026-09-28' };
  const empty = settlement(input);
  assert.equal(empty.totalRoutineDays, 3);
  assert.equal(empty.weekdayMissed, 3);
  const result = settlement({ ...input, dateMap: new Map(['2026-09-21', '2026-09-24', '2026-09-25'].map(date => [date, new Set(['morning'])])) });
  assert.equal(result.completedDays, 3);
  assert.equal(result.weekdayMissed, 0);
  assert.equal(result.penaltyAmount, 0);
});

function record(challengeId, date, type = 'morning', overrides = {}) {
  return { id: `${challengeId}-${date}-${type}`, user_id: 'user', challenge_id: challengeId, routine_type: type, record_date: date, record_data: {}, ...overrides };
}

test('duplicate, unknown, excluded and foreign-challenge records do not inflate completion', () => {
  const records = [
    record('a', '2026-08-03'), record('a', '2026-08-03', 'morning', { id: 'duplicate' }),
    record('a', '2026-08-04', 'unknown'),
    record('a', '2026-08-04', 'morning', { record_data: { progressExcluded: true } }),
    record('b', '2026-08-04'),
  ];
  const grouped = groupProgressRecords(records);
  assert.equal(grouped.get('a').get('2026-08-03').size, 1);
  assert.deepEqual([...grouped.get('a').get('2026-08-04')], ['unknown']);
  const result = settlement({ rangeStart: '2026-08-03', periodEnd: '2026-08-04', today: '2026-08-05', dateMap: grouped.get('a') });
  assert.equal(result.completedDays, 1);
  assert.equal(result.weekdayMissed, 1);
});

function declaration(challengeId, userId = 'user', routineType = 'morning') {
  const date = challengeId === 'c-current' ? CURRENT.start_date : PAST.start_date;
  return { id: `decl-${challengeId}-${routineType}`, challenge_id: challengeId, user_id: userId, routine_type: routineType, answers: [], created_at: `${date}T00:00:00+09:00` };
}

function review(challengeId, userId = 'user', kind = 'mid') {
  const period = challengeId === 'c-current' ? CURRENT : PAST;
  const window = getSubmissionWindows(period)[kind === 'mid' ? 'midReview' : 'finalReview'];
  return {
    id: `review-${challengeId}`, challenge_id: challengeId, user_id: userId,
    good_conditions: [], hard_conditions: [], good_condition_details: {}, hard_condition_details: {},
    why_started: '', keep_doing: '', will_change: '', results: '', life_changes: '',
    continuation_choice: 'keep', adjustment_note: '', feedback: '', created_at: `${window.startDate}T00:00:00+09:00`,
  };
}

function registration(challengeId, userId = 'user', type = 'morning') {
  return { id: `reg-${challengeId}-${type}`, user_id: userId, challenge_id: challengeId, routine_type: type, routine_start_time: '08:00:00', routine_end_time: '09:00:00' };
}

function fixtures() {
  const periods = [CURRENT, PAST];
  return {
    challenge_periods: periods,
    profiles: [{ id: 'user', name: '참여자', username: 'tester', email: 'user@example.test', avatar_url: null, emoji: null }],
    challenges: periods.map(period => ({ id: `c-${period.id}`, user_id: 'user', period_id: period.id, reset_at: null })),
    challenge_registrations: periods.map(period => registration(`c-${period.id}`)),
    declarations: periods.map(period => declaration(`c-${period.id}`)),
    mid_reviews: periods.map(period => review(`c-${period.id}`)),
    final_reviews: periods.map(period => review(`c-${period.id}`, 'user', 'final')),
    ritual_records: [
      ...routineDates(PAST.start_date, PAST.end_date).slice(0, 10).map(date => record('c-past', date)),
      ...routineDates(CURRENT.start_date, CURRENT.end_date).slice(0, 3).map(date => record('c-current', date)),
    ],
    admin_deactivated_users: [], admin_review_questions: [], admin_error_logs: [], todos: [],
  };
}

// Simulate PostgREST filtering and the default 1,000-row server ceiling.
// Implement ordering too, so pagination is tested on deterministic result sets.
function api({ tables = fixtures(), today = '2026-11-10', user = { id: 'user', email: 'admin@example.test' }, queryError = () => null, activePeriodError = null } = {}) {
  const calls = [];
  const errors = [];
  const client = { from(table) {
    assert.ok(table in tables, `Unexpected table: ${table}`);
    let bounds;
    let limit;
    let selection = '';
    let selectOptions = {};
    let single = false;
    const filters = [];
    const ordering = [];
    const query = {
      select(value, options = {}) { selection = value; selectOptions = options; calls.push({ table, method: 'select', args: [value] }); return query; },
      eq(field, value) { filters.push(row => row[field] === value); return query; },
      in(field, values) { filters.push(row => values.includes(row[field])); return query; },
      gte(field, value) { filters.push(row => row[field] >= value); return query; },
      lte(field, value) { filters.push(row => row[field] <= value); return query; },
      is(field, value) { filters.push(row => (row[field] ?? null) === value); return query; },
      order(field, options = {}) { ordering.push([field, options.ascending !== false]); return query; },
      limit(value) { limit = value; return query; },
      single() { single = true; return query; },
      maybeSingle() { single = true; return query; },
      range(from, to) { bounds = [from, to]; calls.push({ table, method: 'range', args: [...bounds] }); return query; },
      then(resolveResult, rejectResult) {
        const error = queryError(table, bounds);
        let rows = tables[table].filter(row => filters.every(filter => filter(row)));
        if (selection.includes('profiles!inner')) {
          rows = rows.flatMap(row => {
            const profile = tables.profiles.find(profile => profile.id === row.user_id);
            return profile ? [{ ...row, profiles: profile }] : [];
          });
        }
        const count = selectOptions.count === 'exact' ? rows.length : undefined;
        rows.sort((a, b) => {
          for (const [field, ascending] of ordering) {
            if (a[field] < b[field]) return ascending ? -1 : 1;
            if (a[field] > b[field]) return ascending ? 1 : -1;
          }
          return 0;
        });
        if (limit !== undefined) rows = rows.slice(0, limit);
        rows = bounds ? rows.slice(bounds[0], Math.min(bounds[1] + 1, bounds[0] + 1000)) : rows.slice(0, 1000);
        if (selection !== '*' && !selection.includes('profiles!inner')) {
          const fields = selection.split(',').map(field => field.trim());
          rows = rows.map(row => Object.fromEntries(fields.map(field => [field, row[field]])));
        }
        const data = error || selectOptions.head ? null : single ? rows[0] ?? null : rows;
        return Promise.resolve({ data, error, count }).then(resolveResult, rejectResult);
      },
    };
    return query;
  } };
  const load = loader({
    'next/cache': {}, '@/api/auth': {},
    '@/lib/admin-auth': { getAdminEmails: () => ['admin@example.test'], isAdminEmail: email => email === 'admin@example.test' },
    '@/lib/admin-error-log': { logAdminError: async (...args) => errors.push(args) },
    '@/lib/supabase/server': { getCurrentUser: async () => user, createClient: async () => client },
    '@/lib/supabase/admin': { createAdminClient: () => client },
    '@/lib/current-challenge': {
      getActivePeriod: async () => {
        if (activePeriodError) return { period: null, error: activePeriodError };
        const period = tables.challenge_periods.find(period => period.is_active);
        return period ? { period } : { period: null, error: '활성 챌린지 기간이 없습니다.' };
      },
      getCurrentChallengeId: async () => {
        const period = tables.challenge_periods.find(period => period.is_active);
        const challenge = tables.challenges.find(row => row.user_id === user?.id && row.period_id === period?.id);
        return { challengeId: challenge?.id ?? null, resetAt: challenge?.reset_at ?? null };
      },
      getEffectiveStart: (start, reset) => reset && reset > start ? reset : start,
    },
    '@/lib/korea-date': { ...dates, formatKoreaDateKey: date => date ? dates.formatKoreaDateKey(date) : today, getKoreaTodayWithinRange: end => today < end ? today : end },
    '@/lib/engagement-points': { getEngagementPointSummariesByUser: async () => new Map(), getEngagementPoints: async () => 0 },
    '@/lib/profile-ritual-start': { getProfileRitualStart: async () => ({ ritual_start_year: 2026, ritual_start_month: 8 }) },
  });
  return {
    ...load('src/api/admin.ts'), ...load('src/api/progress.ts'), calls, errors,
    getCompletionRate: () => load('src/api/ritual-stats.ts').getCompletionRate(),
    getHomeStats: () => load('src/api/ritual-stats.ts').getHomeStats(),
  };
}

const settlementFields = [
  'completedDays', 'totalRoutineDays', 'totalAchieved', 'totalDays', 'hasDeclaration', 'hasMidReview', 'hasFinalReview',
  'weekdayMissed', 'missedBonusSlots', 'missedDays', 'happyChanceUsed', 'depositAmount', 'penaltyAmount', 'refundAmount', 'isFinal', 'asOfDate',
  'declarationDeadline', 'midReviewStart', 'midReviewDeadline', 'finalReviewStart', 'finalReviewDeadline',
];
function assertSameSettlement(adminRow, progressRow) {
  assert.ok(adminRow);
  assert.ok(progressRow);
  for (const field of settlementFields) assert.equal(adminRow[field], progressRow[field], field);
}

test('admin and progress agree for current and selected historical periods without record leakage', async () => {
  const tables = fixtures();
  tables.ritual_records.push(
    record('c-past', '2026-08-02'), record('c-past', '2026-08-22'),
    record('c-current', '2026-08-17'), record('c-current', '2026-11-01'),
    record('c-current', '2026-11-11'), record('c-current', '2026-11-21'),
  );
  const app = api({ tables });
  const admin = await app.getAdminDashboardData();
  assert.equal(admin.error, undefined);
  const current = await app.getProgressPageData();
  const past = await app.getProgressPageData('past');
  assert.equal(current.data.periodId, 'current');
  assert.equal(past.data.periodId, 'past');
  assert.equal(past.data.periodLabel, '8월');
  assert.equal(past.data.totalDays, 18);
  assert.equal(past.data.me.totalAchieved, 13);
  assert.equal(past.data.me.penaltyAmount, 4000);
  assert.equal(past.data.me.isFinal, true);
  assert.equal(current.data.me.penaltyAmount, 2000);
  assert.equal(current.data.me.isFinal, false);
  assert.equal(past.data.today, PAST.end_date);
  assert.equal(current.data.today, '2026-11-10');
  assert.equal(past.data.me.dailyCompletedRoutineCounts['2026-08-02'], undefined);
  assert.equal(past.data.me.dailyCompletedRoutineCounts['2026-08-22'], undefined);
  assert.equal(current.data.me.dailyCompletedRoutineCounts['2026-11-11'], undefined);
  assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'past'), past.data.me);
  assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'current'), current.data.me);
  const unknown = await app.getProgressPageData('missing');
  assert.ok(unknown.error);
  assert.equal(unknown.data, undefined);
});

test('selected historical settings and dated submissions produce the same detailed admin and progress settlement', async () => {
  const tables = fixtures();
  tables.challenge_periods = tables.challenge_periods.map(period => period.id === 'past' ? {
    ...period, mid_review_start_date: '2026-08-04', mid_review_end_date: '2026-08-05',
    final_review_start_date: '2026-08-22', final_review_end_date: '2026-08-24',
  } : period);
  tables.mid_reviews.find(row => row.challenge_id === 'c-past').created_at = '2026-08-05T15:00:00.000Z';
  tables.final_reviews.find(row => row.challenge_id === 'c-past').created_at = '2026-08-21T15:00:00.000Z';
  const app = api({ tables, today: '2026-08-25' });
  const admin = await app.getAdminDashboardData();
  const historical = await app.getProgressPageData('past');
  const row = historical.data.me;
  assert.equal(row.hasDeclaration, true);
  assert.equal(row.hasMidReview, false);
  assert.equal(row.hasFinalReview, true);
  assert.equal(row.totalAchieved, 12);
  assert.equal(row.missedBonusSlots, 1);
  assert.equal(row.penaltyAmount, 5000);
  assert.equal(row.isFinal, true);
  assert.equal(row.declarationDeadline, '2026-08-09');
  assert.equal(row.midReviewStart, '2026-08-04');
  assert.equal(row.midReviewDeadline, '2026-08-05');
  assert.equal(row.finalReviewStart, '2026-08-22');
  assert.equal(row.finalReviewDeadline, '2026-08-24');
  assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'past'), row);
});

test('active-period APIs charge a missed custom review deadline before the ritual ends', async () => {
  const tables = fixtures();
  tables.challenge_periods = tables.challenge_periods.map(period => period.id === 'current' ? {
    ...period, mid_review_start_date: '2026-11-03', mid_review_end_date: '2026-11-05',
    final_review_start_date: '2026-11-22', final_review_end_date: '2026-11-24',
  } : period);
  tables.mid_reviews.find(row => row.challenge_id === 'c-current').created_at = '2026-11-05T15:00:00.000Z';
  // This submission is earlier than the configured final window and must remain ineligible later too.
  tables.final_reviews.find(row => row.challenge_id === 'c-current').created_at = '2026-11-09T00:00:00+09:00';
  const app = api({ tables, today: '2026-11-10' });
  const admin = await app.getAdminDashboardData();
  const progress = await app.getProgressPageData();
  const row = progress.data.me;
  assert.equal(row.hasDeclaration, true);
  assert.equal(row.hasMidReview, false);
  assert.equal(row.hasFinalReview, false);
  assert.equal(row.weekdayMissed, 3);
  assert.equal(row.missedBonusSlots, 1);
  assert.equal(row.penaltyAmount, 3000);
  assert.equal(row.isFinal, false);
  assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'current'), row);

  const afterDeadline = api({ tables, today: '2026-11-25' });
  const finalAdmin = await afterDeadline.getAdminDashboardData();
  const finalProgress = await afterDeadline.getProgressPageData('current');
  assert.equal(finalProgress.data.me.hasFinalReview, false);
  assert.equal(finalProgress.data.me.missedBonusSlots, 2);
  assert.equal(finalProgress.data.me.penaltyAmount, 13000);
  assert.equal(finalProgress.data.me.isFinal, true);
  assertSameSettlement(finalAdmin.data.donationExportRows.find(row => row.periodId === 'current'), finalProgress.data.me);
});

function assertCompletionMatches(completion, settlement) {
  assert.ok(completion);
  for (const field of ['completedDays', 'totalAchieved', 'totalDays', 'hasDeclaration', 'hasMidReview', 'hasFinalReview']) {
    assert.equal(completion[field], settlement[field], field);
  }
  assert.equal(completion.rate, Math.round(settlement.totalAchieved / settlement.totalDays * 100));
}

function homeWindowFixtures() {
  const tables = fixtures();
  tables.challenge_periods = tables.challenge_periods.map(period => period.id === 'current' ? {
    ...period, mid_review_start_date: '2026-11-10', mid_review_end_date: '2026-11-12',
    final_review_start_date: '2026-11-17', final_review_end_date: '2026-11-20',
  } : period);
  return tables;
}

for (const scenario of [
  { name: 'early reviews and a late declaration', declaration: '2026-11-09', mid: '2026-11-09', final: '2026-11-16', flags: [false, false, false], achieved: 3 },
  { name: 'late reviews and a late declaration', declaration: '2026-11-09', mid: '2026-11-13', final: '2026-11-21', flags: [false, false, false], achieved: 3 },
  { name: 'eligible reviews with a late declaration', declaration: '2026-11-09', mid: '2026-11-10', final: '2026-11-20', flags: [false, true, true], achieved: 5 },
  { name: 'eligible reviews and an early declaration', declaration: '2026-11-01', mid: '2026-11-10', final: '2026-11-20', flags: [true, true, true], achieved: 6 },
]) {
  test(`Home and completion APIs agree with progress and exports for ${scenario.name}`, async () => {
    const tables = homeWindowFixtures();
    tables.declarations.find(row => row.challenge_id === 'c-current').created_at = `${scenario.declaration}T00:00:00+09:00`;
    tables.mid_reviews.find(row => row.challenge_id === 'c-current').created_at = `${scenario.mid}T00:00:00+09:00`;
    tables.final_reviews.find(row => row.challenge_id === 'c-current').created_at = `${scenario.final}T00:00:00+09:00`;
    const app = api({ tables, today: '2026-11-21' });
    const [admin, progress, rate, home] = await Promise.all([
      app.getAdminDashboardData(), app.getProgressPageData(), app.getCompletionRate(), app.getHomeStats(),
    ]);
    assert.equal(rate.error, undefined);
    assert.equal(home.error, undefined);
    const row = progress.data.me;
    assert.deepEqual([row.hasDeclaration, row.hasMidReview, row.hasFinalReview], scenario.flags);
    assert.equal(row.totalAchieved, scenario.achieved);
    assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'current'), row);
    assertCompletionMatches(rate.data, row);
    assertCompletionMatches(home.completion, row);
    assert.equal(home.routineCompletionMap.morning, scenario.achieved);
  });
}

test('Home keeps an early mid review incomplete while its banner window is open', async () => {
  const tables = homeWindowFixtures();
  tables.mid_reviews.find(row => row.challenge_id === 'c-current').created_at = '2026-11-09T14:59:59.999Z';
  const app = api({ tables, today: '2026-11-11' });
  const [home, rate, progress] = await Promise.all([app.getHomeStats(), app.getCompletionRate(), app.getProgressPageData()]);
  assert.equal(home.completion.hasMidReview, false);
  assert.equal(rate.data.hasMidReview, false);
  assert.equal(progress.data.me.hasMidReview, false);
  assertCompletionMatches(home.completion, progress.data.me);

  tables.mid_reviews.find(row => row.challenge_id === 'c-current').created_at = '2026-11-09T15:00:00.000Z';
  const eligible = await app.getHomeStats();
  assert.equal(eligible.completion.hasMidReview, true);
  assert.equal(eligible.completion.totalAchieved, home.completion.totalAchieved + 1);
});

test('Home per-routine bonus counts include only eligible declarations for each registered routine', async () => {
  const tables = homeWindowFixtures();
  tables.challenge_registrations.push(registration('c-current', 'user', 'exercise'));
  tables.declarations.find(row => row.challenge_id === 'c-current').created_at = '2026-11-08T14:59:59.999Z';
  tables.declarations.push({ ...declaration('c-current', 'user', 'exercise'), created_at: '2026-11-08T15:00:00.000Z' });
  tables.ritual_records.push(...routineDates(CURRENT.start_date, CURRENT.end_date).slice(0, 3).map(date => record('c-current', date, 'exercise')));
  const app = api({ tables, today: '2026-11-21' });
  const [home, rate, progress, admin] = await Promise.all([
    app.getHomeStats(), app.getCompletionRate(), app.getProgressPageData(), app.getAdminDashboardData(),
  ]);
  assert.equal(home.completion.hasDeclaration, false);
  assert.equal(home.completion.totalAchieved, 5);
  assert.deepEqual(home.routineCompletionMap, { morning: 6, exercise: 5 });
  assertCompletionMatches(rate.data, progress.data.me);
  assertCompletionMatches(home.completion, progress.data.me);
  assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'current'), progress.data.me);
});

test('without an active period, progress defaults to the latest begun period before future periods', async () => {
  const tables = fixtures();
  const future = { id: 'future', label: '12월', start_date: '2026-12-07', end_date: '2026-12-25', is_active: false };
  // Deliberately unsorted: selection must follow the API's descending start date order.
  tables.challenge_periods = [{ ...PAST, is_active: false }, future, { ...CURRENT, is_active: false }];
  const app = api({ tables, today: '2026-11-21' });
  const result = await app.getProgressPageData();
  assert.equal(result.error, undefined);
  assert.equal(result.data.periodId, 'current');
  assert.deepEqual(result.data.periods.map(period => period.id), ['future', 'current', 'past']);
  assert.equal(result.data.me.isFinal, true);
  assert.equal(result.data.me.totalAchieved, 6);
  assert.equal(result.data.me.penaltyAmount, 11000);
  const historical = await app.getProgressPageData('past');
  assert.equal(historical.data.periodId, 'past');
  assert.equal(historical.data.me.penaltyAmount, 4000);
  assert.deepEqual(await app.getProgressPageData('missing'), { error: '선택한 리추얼 기간을 찾을 수 없습니다.' });
});

test('when no period has begun, progress falls back to the first available period', async () => {
  const tables = fixtures();
  tables.challenge_periods = [{ ...PAST, is_active: false }, { ...CURRENT, is_active: false }];
  const result = await api({ tables, today: '2026-07-01' }).getProgressPageData();
  assert.equal(result.error, undefined);
  assert.equal(result.data.periodId, 'current');
  assert.equal(result.data.me.isFinal, false);
  assert.equal(result.data.me.missedDays, 0);
});

test('an active-period query failure is preserved instead of silently selecting history', async () => {
  const message = 'active period query unavailable';
  const app = api({ activePeriodError: message });
  assert.deepEqual(await app.getProgressPageData(), { error: message });
  assert.equal(app.calls.some(call => call.table === 'challenges'), false);
  const selected = await app.getProgressPageData('past');
  assert.equal(selected.data.periodId, 'past');
  assert.deepEqual(await app.getProgressPageData('missing'), { error: '선택한 리추얼 기간을 찾을 수 없습니다.' });
});

test('reset boundaries, all-routine declarations and registered-only daily counts agree across APIs', async () => {
  const tables = fixtures();
  tables.challenges.find(row => row.id === 'c-current').reset_at = '2026-11-09';
  tables.challenge_registrations.push(registration('c-current', 'user', 'exercise'));
  tables.declarations.push(declaration('c-current', 'user', 'unknown'));
  tables.declarations.push({ ...declaration('c-current', 'user', 'exercise'), created_at: '2026-11-09T00:00:00+09:00' });
  tables.ritual_records.push(
    record('c-current', '2026-11-09'), record('c-current', '2026-11-09', 'morning', { id: 'duplicate' }),
    record('c-current', '2026-11-09', 'exercise'), record('c-current', '2026-11-09', 'unknown'),
    record('c-current', '2026-11-10', 'morning', { record_data: { progressExcluded: true } }),
    record('c-current', '2026-11-10', 'exercise'),
  );
  const app = api({ tables, today: '2026-11-21' });
  const admin = await app.getAdminDashboardData();
  const progress = await app.getProgressPageData();
  const me = progress.data.me;
  assert.equal(me.effectiveStart, '2026-11-09');
  assert.equal(me.totalDays, 13);
  assert.equal(me.completedDays, 1);
  assert.equal(me.hasDeclaration, false);
  assert.equal(me.declarationDeadline, '2026-11-08');
  assert.equal(me.missedBonusSlots, 1);
  assert.equal(me.penaltyAmount, 9000);
  assert.deepEqual(me.dailyCompletedRoutineCounts, { '2026-11-09': 2, '2026-11-10': 1 });
  assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'current'), me);
});

test('historical review submissions do not fulfill current-period bonus slots', async () => {
  const tables = fixtures();
  tables.declarations = tables.declarations.filter(row => row.challenge_id === 'c-past');
  tables.mid_reviews = tables.mid_reviews.filter(row => row.challenge_id === 'c-past');
  tables.final_reviews = tables.final_reviews.filter(row => row.challenge_id === 'c-past');
  const app = api({ tables, today: '2026-11-21' });
  const admin = await app.getAdminDashboardData();
  const progress = await app.getProgressPageData();
  assert.equal(progress.data.me.totalAchieved, 3);
  assert.equal(progress.data.me.missedBonusSlots, 3);
  assert.equal(progress.data.me.penaltyAmount, 14000);
  assertSameSettlement(admin.data.donationExportRows.find(row => row.periodId === 'current'), progress.data.me);
});

test('unregistered challenges remain point members without appearing in settlement or challenger rows', async () => {
  const tables = fixtures();
  tables.challenge_registrations = [];
  const app = api({ tables, today: '2026-11-21' });
  const admin = await app.getAdminDashboardData();
  const progress = await app.getProgressPageData();
  assert.deepEqual(admin.data.donationExportRows, []);
  assert.equal(progress.data.me, null);
  assert.deepEqual(progress.data.challengers, []);
  assert.equal(progress.data.pointMembers.length, 1);
  assert.equal(progress.data.pointMembers[0].penaltyAmount, 0);
  assert.equal(progress.data.pointMembers[0].totalAchieved, 0);
});

function largeFixtures() {
  const tables = fixtures();
  for (const table of ['profiles', 'challenges', 'challenge_registrations', 'declarations', 'mid_reviews', 'final_reviews', 'ritual_records']) tables[table] = [];
  tables.challenge_periods = [{ ...PAST, is_active: true }];
  for (let i = 0; i < 1001; i++) {
    const suffix = String(i).padStart(4, '0');
    const userId = `user-${suffix}`;
    const challengeId = `c-${suffix}`;
    tables.profiles.push({ id: userId, name: suffix, username: suffix, email: `${suffix}@example.test` });
    tables.challenges.push({ id: challengeId, user_id: userId, period_id: PAST.id, reset_at: null });
    tables.challenge_registrations.push(registration(challengeId, userId));
    tables.declarations.push(declaration(challengeId, userId));
    tables.mid_reviews.push(review(challengeId, userId));
    tables.final_reviews.push(review(challengeId, userId, 'final'));
    tables.ritual_records.push(record(challengeId, PAST.start_date, 'morning', { user_id: userId }));
  }
  return tables;
}

test('both APIs retain records, registrations and reviews beyond the 1,000-row server ceiling', async () => {
  const tables = largeFixtures();
  const app = api({ tables, today: '2026-08-22', user: { id: 'user-1000', email: 'admin@example.test' } });
  const admin = await app.getAdminDashboardData();
  const progress = await app.getProgressPageData('past');
  assert.equal(admin.data.donationExportRows.length, 1001);
  assert.equal(admin.data.declarationExportRows.length, 1001);
  assert.equal(admin.data.midReviewExportRows.length, 1001);
  assert.equal(admin.data.finalReviewExportRows.length, 1001);
  assert.equal(progress.data.challengers.length, 1000);
  assert.equal(progress.data.pointMembers.length, 1001);
  assert.equal(progress.data.me.totalAchieved, 4);
  assert.equal(progress.data.me.penaltyAmount, 13000);
  assertSameSettlement(admin.data.donationExportRows.find(row => row.userId === 'user-1000'), progress.data.me);
  for (const table of ['challenges', 'challenge_registrations', 'ritual_records', 'declarations', 'mid_reviews', 'final_reviews']) {
    assert.equal(app.calls.filter(call => call.table === table && call.method === 'range' && call.args[0] === 1000).length, 2, table);
  }
});

for (const table of ['ritual_records', 'mid_reviews', 'final_reviews', 'declarations', 'challenge_registrations']) {
  test(`a failed second ${table} page returns an error without partial settlements`, async () => {
    const tables = fixtures();
    const example = tables[table].find(row => row.challenge_id === 'c-current');
    tables[table] = Array.from({ length: 1001 }, (_, index) => ({ ...example, id: String(index).padStart(4, '0') }));
    const message = `${table} page 2 unavailable`;
    const app = api({ tables, queryError: (name, bounds) => name === table && bounds?.[0] === 1000 ? { message } : null });
    assert.deepEqual(await app.getAdminDashboardData(), { error: message });
    assert.deepEqual(await app.getProgressPageData(), { error: message });
    assert.equal(app.errors.length, 2);
    assert.ok(app.errors.every(([, error]) => error === message));
  });
}

test('authentication and admin authorization run before data queries', async () => {
  for (const user of [null, { id: 'user', email: 'user@example.test' }]) {
    const app = api({ user });
    assert.ok((await app.getAdminDashboardData()).error);
    assert.equal(app.calls.length, 0);
  }
  const anonymous = api({ user: null });
  assert.ok((await anonymous.getProgressPageData()).error);
  assert.equal(anonymous.calls.length, 0);
  const member = api({ user: { id: 'user', email: 'user@example.test' } });
  assert.ok((await member.getProgressPageData()).data);
});

test('custom excluded dates propagate consistently to home, completion, progress and admin settlement', async () => {
  const tables = fixtures();
  tables.challenge_periods.find(p => p.id === 'current').excluded_dates = ['2026-11-09', '2026-11-10'];
  tables.challenge_periods.find(p => p.id === 'past').excluded_dates = ['2026-08-21'];
  const app = api({ tables });
  const progress = (await app.getProgressPageData()).data;
  assert.equal(progress.totalDays, 16);
  assert.equal(progress.me.totalRoutineDays, 13);
  assert.equal(progress.me.weekdayMissed, 2);
  const admin = (await app.getAdminDashboardData()).data;
  assertSameSettlement(admin.donationExportRows.find(r => r.periodId === 'current'), progress.me);
  assertCompletionMatches((await app.getCompletionRate()).data, progress.me);
  assertCompletionMatches((await app.getHomeStats()).completion, progress.me);
  const past = (await app.getProgressPageData('past')).data;
  assert.equal(past.totalDays, 17);
  assertSameSettlement(admin.donationExportRows.find(r => r.periodId === 'past'), past.me);
});
