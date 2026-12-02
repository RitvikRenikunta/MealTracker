import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeFood } from './normalize.mjs';
import { createFoodProxy } from './proxy.mjs';

const fetchedAt = '2026-12-01T12:00:00.000Z';
const key = 'mock-usda-key';
const nutrient = (id, amount, unitName = 'g') => ({ nutrient: { id, unitName }, amount });

function foundation(fdcId = 101) {
  return {
    fdcId, description: 'Rice, cooked', dataType: 'Foundation',
    foodNutrients: [
      nutrient(1008, 300, 'kcal'), nutrient(2048, 140, 'kcal'), nutrient(2047, 130, 'KCAL'),
      nutrient(1003, 4), nutrient(1004, 0), nutrient(1005, 29, 'mg'), nutrient(1079, -1),
    ],
    foodPortions: [
      { amount: 1, measureUnit: { name: 'cup' }, gramWeight: 160, modifier: 'packed' },
      { amount: 1, measureUnit: { name: 'slice' }, gramWeight: 0 },
    ],
  };
}

test('normalizes Foundation energy preferences, explicit zero, unknown nutrients and a compatible portion', () => {
  const food = normalizeFood(foundation(), fetchedAt);
  assert.equal(food.fetchedAt, fetchedAt);
  assert.deepEqual(food.basis, { amount: 100, unit: 'g', kind: 'per100' });
  assert.deepEqual(food.nutrients, { kcal: 130, protein_g: 4, fat_g: 0, carbs_g: null, fiber_g: null });
  assert.deepEqual(food.portions, [
    { label: '1 cup packed', amount: 1, measure: 'cup', modifier: 'packed', equivalent: 160, unit: 'g' },
  ]);
  const fallback = { ...foundation(), foodNutrients: [nutrient(2047, 550, 'kJ'), nutrient(2048, 140, 'kcal')] };
  assert.equal(normalizeFood(fallback, fetchedAt).nutrients.kcal, 140);
  assert.equal(normalizeFood({
    ...foundation(), dataType: 'SR Legacy', foodNutrients: [nutrient(1008, 0, 'kcal')],
  }, fetchedAt).nutrients.kcal, 0);
});

test('distinguishes branded mass, volume, label-servings, and ambiguous basis without mixing nutrient sets', () => {
  const branded = {
    fdcId: 222, description: 'Yogurt', dataType: 'Branded', brandName: 'Example',
    servingSize: 150, servingSizeUnit: 'g', householdServingFullText: '1 tub',
    foodNutrients: [nutrient(1008, 100, 'kcal'), nutrient(1003, 10)],
    labelNutrients: { calories: { value: 150 }, fiber: { value: 2 } },
  };
  const mass = normalizeFood(branded, fetchedAt);
  assert.deepEqual(mass.basis, { amount: 100, unit: 'g', kind: 'per100' });
  assert.equal(mass.nutrients.fiber_g, null);
  assert.equal(mass.nutrients.kcal, 100);
  assert.equal(mass.portions[0].equivalent, 150);

  const liquid = normalizeFood({ ...branded, servingSize: 240, servingSizeUnit: 'MLT',
    foodPortions: [{ amount: 1, measureUnit: { name: 'cup' }, gramWeight: 244 }] }, fetchedAt);
  assert.deepEqual(liquid.basis, { amount: 100, unit: 'mL', kind: 'per100' });
  assert.deepEqual(liquid.portions.map(({ equivalent, unit }) => [equivalent, unit]), [[240, 'mL']]);

  const label = normalizeFood({ ...branded, foodNutrients: [nutrient(1003, 10)] }, fetchedAt);
  assert.deepEqual(label.basis, { amount: 150, unit: 'g', kind: 'labelServing' });
  assert.equal(label.nutrients.kcal, 150);
  assert.equal(label.nutrients.protein_g, null);
  assert.equal(label.nutrients.fiber_g, 2);

  const ambiguous = normalizeFood({ ...branded, servingSizeUnit: 'piece' }, fetchedAt);
  assert.equal(ambiguous.basis, null);
  assert.equal(ambiguous.nutrients.kcal, null);
  assert.deepEqual(ambiguous.portions, []);
});

function requestProxy(fetchImpl, options = {}) {
  const server = createFoodProxy({ apiKey: key, fetchImpl, ...options });
  const [handleRequest] = server.listeners('request');
  return async (path, { method = 'GET' } = {}) => {
    const headers = new Headers();
    let body;
    const response = {
      statusCode: 200,
      setHeader: (name, value) => headers.set(name, value),
      end: text => { body = JSON.parse(text); },
    };
    await handleRequest({ method, url: path, headers: {}, socket: { remoteAddress: '127.0.0.1' } }, response);
    return { status: response.statusCode, body, headers };
  };
}

test('validates input, sends only allowlisted USDA parameters, maps search results and paginates', async () => {
  const calls = [];
  const request = requestProxy(async (url, options) => {
    calls.push([url, options]);
    return Response.json({ foods: [
      foundation(), { fdcId: 66, description: 'Branded rice', dataType: 'Branded' },
      { fdcId: 77, description: 'Bad type', dataType: 'Experimental' },
    ], totalPages: 25 });
  });
  for (const path of [
    '/v1/foods/search?q=x', '/v1/foods/search?q=rice&page=11',
    '/v1/foods/search?q=rice&kind=unknown', '/v1/foods/0', '/v1/foods/9007199254740992',
  ]) assert.equal((await request(path)).status, 400);
  assert.equal((await request('/v1/foods/search', { method: 'POST' })).headers.get('allow'), 'GET');
  assert.equal(calls.length, 0);

  const result = await request('/v1/foods/search?q=%20cooked%20%20rice%20&kind=generic&page=9');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { results: [
    { fdcId: 101, description: 'Rice, cooked', dataType: 'Foundation', brand: null, preparation: null },
  ], nextPage: 10 });
  const [url, options] = calls[0];
  assert.equal(url.origin + url.pathname, 'https://api.nal.usda.gov/fdc/v1/foods/search');
  assert.equal(url.searchParams.get('api_key'), key);
  assert.equal(options.redirect, 'error');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), {
    query: 'cooked rice', dataType: ['Foundation', 'SR Legacy'], pageNumber: 9, pageSize: 20,
  });
  assert.equal((await request('/v1/foods/search?q=rice&page=10')).body.nextPage, null);
});

test('scopes a brand search to branded foods before pagination and separates brand caches', async () => {
  const upstream = [];
  const request = requestProxy(async (_url, options) => {
    upstream.push(JSON.parse(options.body));
    return Response.json({ foods: [
      { fdcId: 42, description: 'Plain yogurt', dataType: 'Branded', brandName: 'Oikos', brandOwner: 'Danone' },
    ], totalPages: 3 });
  });

  const first = await request('/v1/foods/search?q=yogurt&brand=%20Oikos%20&page=2');
  assert.equal(first.body.results[0].brand, 'Oikos');
  assert.equal(first.body.nextPage, 3);
  assert.deepEqual(upstream[0], {
    query: '+(yogurt) +(brandName:"Oikos" brandOwner:"Oikos")',
    dataType: ['Branded'], pageNumber: 2, pageSize: 20,
  });
  await request('/v1/foods/search?q=yogurt&brand=oikos&page=2');
  assert.equal(upstream.length, 1);
  await request('/v1/foods/search?q=yogurt&brand=Danone&page=2');
  assert.match(upstream[1].query, /brandOwner:"Danone"/);
  await request('/v1/foods/search?q=yogurt&kind=branded&page=2');
  assert.equal(upstream[2].query, 'yogurt');
  await request('/v1/foods/search?q=yogurt&brand=Farmer%22s');
  assert.ok(upstream[3].query.includes('brandName:"Farmer\\"s"'));
  assert.equal((await request(`/v1/foods/search?q=yogurt&brand=${'x'.repeat(101)}`)).status, 400);
  assert.equal(upstream.length, 4);
});

test('coalesces identical requests and caches search and full details for their respective TTLs', async () => {
  let now = Date.parse(fetchedAt);
  let details = 0;
  let searches = 0;
  let release;
  const inFlight = new Promise(resolve => { release = resolve; });
  const request = requestProxy(async (url, options) => {
    if (url.pathname.endsWith('/search')) {
      searches += 1;
      return Response.json({ foods: [foundation()], totalPages: 1 });
    }
    details += 1;
    assert.equal(url.pathname, '/fdc/v1/food/101');
    assert.equal(url.searchParams.get('format'), 'full');
    assert.equal(options.method, 'GET');
    await inFlight;
    return Response.json(foundation());
  }, { clock: () => now });
  const one = request('/v1/foods/101');
  const two = request('/v1/foods/101');
  assert.equal(details, 1);
  release();
  const [first, second] = await Promise.all([one, two]);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, second.body);
  assert.equal(first.body.fetchedAt, fetchedAt);
  assert.equal(details, 1);

  await request('/v1/foods/search?q=rice');
  await request('/v1/foods/search?q=Rice');
  assert.equal(searches, 1);
  now += 11 * 60_000;
  await request('/v1/foods/search?q=rice');
  await request('/v1/foods/101');
  assert.equal(searches, 2);
  assert.equal(details, 1);
  now += 24 * 60 * 60_000;
  assert.notEqual((await request('/v1/foods/101')).body.fetchedAt, fetchedAt);
  assert.equal(details, 2);
});

test('handles timeout, safely hides upstream errors, and permits a fresh retry after failure', async () => {
  let calls = 0;
  const request = requestProxy(async (_url, { signal }) => {
    calls += 1;
    if (calls === 1) {
      await new Promise(resolve => setTimeout(resolve, 40));
      signal.throwIfAborted();
    }
    if (calls === 2) return new Response(`secret=${key}; term=private rice`, { status: 500 });
    return Response.json(foundation());
  }, { timeoutMs: 20 });
  assert.equal((await request('/v1/foods/101')).body.error.code, 'upstream_timeout');
  const error = await request('/v1/foods/101');
  assert.equal(error.status, 503);
  assert.equal(error.body.error.code, 'upstream_unavailable');
  assert.doesNotMatch(JSON.stringify(error.body), /mock-usda-key|private rice/);
  assert.equal((await request('/v1/foods/101')).status, 200);
  assert.equal(calls, 3);
});

test('respects USDA remaining quota and Retry-After while serving cached results', async () => {
  let now = Date.parse(fetchedAt);
  let calls = 0;
  const request = requestProxy(async url => {
    calls += 1;
    if (calls === 1) return Response.json(foundation(), { headers: { 'x-ratelimit-remaining': '0' } });
    if (calls === 2) return new Response(null, { status: 429, headers: { 'retry-after': '45' } });
    return Response.json(foundation(Number(url.pathname.split('/').at(-1))));
  }, { clock: () => now });
  assert.equal((await request('/v1/foods/101')).status, 200);
  assert.equal((await request('/v1/foods/102')).headers.get('retry-after'), '3600');
  assert.equal(calls, 1);
  now += 3600_000;
  assert.equal((await request('/v1/foods/102')).headers.get('retry-after'), '45');
  assert.equal((await request('/v1/foods/101')).status, 200);
  assert.equal((await request('/v1/foods/103')).status, 429);
  assert.equal(calls, 2);
  now += 45_000;
  assert.equal((await request('/v1/foods/103')).status, 200);
});

test('enforces independent client and service-wide budgets', async () => {
  let now = Date.parse(fetchedAt);
  let calls = 0;
  const request = requestProxy(async () => {
    calls += 1;
    return Response.json(foundation());
  }, { clock: () => now, clientLimit: 1, upstreamBudget: 1 });
  assert.equal((await request('/v1/foods/101')).status, 200);
  assert.equal((await request('/v1/foods/101')).headers.get('retry-after'), '60');
  now += 60_000;
  assert.equal((await request('/v1/foods/102')).headers.get('retry-after'), '3540');
  assert.equal(calls, 1);
});
