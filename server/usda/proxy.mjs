import { createServer } from 'node:http';

import { foodTypes, normalizeFood, normalizeIdentity } from './normalize.mjs';

const minute = 60_000;
const hour = 60 * minute;
const pageSize = 20;
const maxPage = 10;
const filters = new Map([
  ['all', foodTypes],
  ['generic', ['Foundation', 'SR Legacy']],
  ['branded', ['Branded']],
]);

class ProxyError extends Error {
  constructor(status, code, message, retryAt) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAt = retryAt;
  }
}

const rateLimited = until => new ProxyError(
  429, 'rate_limited', 'Food lookup is temporarily rate limited. Try again later or enter nutrition manually.', until,
);
const unavailable = until => new ProxyError(
  503, 'upstream_unavailable', 'USDA lookup is unavailable. Try again later or enter nutrition manually.', until,
);
const notFound = () => new ProxyError(404, 'not_found', 'Food or endpoint not found.');
const invalidRequest = message => new ProxyError(400, 'invalid_request', message);

function retryTime(header, now) {
  if (!header) return undefined;
  const date = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isFinite(date) ? Math.max(now, date) : undefined;
}

function positiveInteger(value) {
  if (!/^\d+$/.test(value ?? '')) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function parseRequest(method, requestUrl) {
  if (!requestUrl?.startsWith('/') || requestUrl.startsWith('//')) throw invalidRequest('Invalid request URL.');
  const url = new URL(requestUrl, 'http://localhost');
  const detail = /^\/v1\/foods\/([^/]+)$/.exec(url.pathname);
  const search = url.pathname === '/v1/foods/search';
  if (!search && !detail) throw notFound();
  if (method !== 'GET') throw new ProxyError(405, 'method_not_allowed', 'Use GET for food lookup.');

  if (search) {
    const query = url.searchParams.get('q')?.trim().replace(/\s+/g, ' ') ?? '';
    const brand = url.searchParams.get('brand')?.trim().replace(/\s+/g, ' ') ?? '';
    const requestedTypes = filters.get(url.searchParams.get('kind') ?? 'all');
    const page = positiveInteger(url.searchParams.get('page') ?? '1');
    if (query.length < 2 || query.length > 100) throw invalidRequest('Search terms must contain 2 to 100 characters.');
    if (brand.length > 100) throw invalidRequest('Brand must contain no more than 100 characters.');
    if (!requestedTypes) throw invalidRequest('Choose all, generic, or branded as the food kind.');
    if (page === null || page > maxPage) throw invalidRequest('Page must be between 1 and 10.');
    return { kind: 'search', query, brand, dataType: brand ? filters.get('branded') : requestedTypes, page };
  }

  const fdcId = positiveInteger(detail[1]);
  if (fdcId === null) throw invalidRequest('FDC ID must be a positive integer.');
  return { kind: 'detail', fdcId };
}

function normalizeSearch(data, request) {
  if (!Array.isArray(data?.foods)) throw unavailable();

  const results = data.foods
    .map(normalizeIdentity)
    .filter(food => food && request.dataType.includes(food.dataType))
    .slice(0, pageSize);
  const pages = Number.isSafeInteger(data.totalPages) ? data.totalPages :
    Number.isSafeInteger(data.totalHits) ? Math.ceil(data.totalHits / pageSize) : request.page;
  return { results, nextPage: request.page < Math.min(pages, maxPage) ? request.page + 1 : null };
}

export function createFoodProxy({
  apiKey, fetchImpl = fetch, clock = Date.now, timeoutMs = 5000,
  clientLimit = 30, upstreamBudget = 800, trustedProxyAddress,
}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('USDA_API_KEY is required.');
  for (const value of [timeoutMs, clientLimit, upstreamBudget]) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Expected positive integer proxy limits.');
  }

  const cache = new Map();
  const pending = new Map();
  const clients = new Map();
  const upstreamRequests = [];
  let clientWindowStart = clock();
  let reportedLimit = Infinity;
  let remaining = Infinity;
  let quotaExpires = 0;
  let cooldown;

  function rememberCooldown(error) {
    if (!cooldown || error.retryAt > cooldown.retryAt) cooldown = error;
  }

  function checkClient(req) {
    const now = clock();
    if (now >= clientWindowStart + minute) {
      clientWindowStart = now;
      clients.clear();
    }
    const remoteAddress = req.socket.remoteAddress;
    // Trust the ingress peer only when explicitly configured. That peer must append or overwrite the client IP.
    const forwarded = trustedProxyAddress && remoteAddress === trustedProxyAddress &&
      req.headers['x-forwarded-for']?.split(',').at(-1)?.trim();
    const client = forwarded || remoteAddress;
    const count = clients.get(client) ?? 0;
    if (count >= clientLimit || (!count && clients.size >= 4096)) throw rateLimited(clientWindowStart + minute);
    clients.set(client, count + 1);
  }

  async function fetchUsda(path, options) {
    const now = clock();
    if (cooldown?.retryAt > now) throw cooldown;
    if (now >= quotaExpires) {
      remaining = Infinity;
      quotaExpires = now + hour;
    }
    while (upstreamRequests.length && upstreamRequests[0] <= now - hour) upstreamRequests.shift();
    if (remaining <= 0) throw rateLimited(quotaExpires);
    if (upstreamRequests.length >= Math.min(upstreamBudget, reportedLimit)) {
      throw rateLimited(upstreamRequests[0] + hour);
    }
    upstreamRequests.push(now);
    remaining -= 1;

    const url = new URL(path, 'https://api.nal.usda.gov');
    url.searchParams.set('api_key', apiKey.trim());
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetchImpl(url, { ...options, redirect: 'error', signal });
      const receivedAt = clock();
      const retryAt = retryTime(response.headers.get('retry-after'), receivedAt);
      const limit = positiveInteger(response.headers.get('x-ratelimit-limit'));
      if (limit !== null) reportedLimit = limit;
      if (response.status === 429) {
        const error = rateLimited(retryAt ?? receivedAt + hour);
        rememberCooldown(error);
        remaining = Infinity;
        quotaExpires = 0;
        throw error;
      }

      const reportedRemaining = response.headers.get('x-ratelimit-remaining');
      if (reportedRemaining !== null && /^\d+$/.test(reportedRemaining)) {
        const count = Number(reportedRemaining);
        if (Number.isSafeInteger(count)) {
          remaining = Math.min(remaining, count);
          if (count === 0) quotaExpires = retryAt ?? receivedAt + hour;
        }
      }
      if (!response.ok) {
        // Discard the upstream response without relaying its body or URL.
        if (retryAt !== undefined) rememberCooldown(unavailable(retryAt));
        if (response.status === 404) throw notFound();
        throw unavailable(retryAt);
      }
      return await response.json();
    } catch (error) {
      if (error instanceof ProxyError) throw error;
      if (signal.aborted) {
        throw new ProxyError(504, 'upstream_timeout', 'USDA lookup timed out. Retry or enter nutrition manually.');
      }
      throw unavailable();
    }
  }

  async function lookup(request) {
    if (request.kind === 'search') {
      const { query, brand, dataType, page } = request;
      // The name on a package can differ from the company listed as its owner.
      const brandPhrase = brand.replace(/[\\"]/g, character => `\\${character}`);
      const foodQuery = brand ? `+(${query}) +(brandName:"${brandPhrase}" brandOwner:"${brandPhrase}")` : query;
      const data = await fetchUsda('/fdc/v1/foods/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: foodQuery, dataType, pageNumber: page, pageSize }),
      });
      return normalizeSearch(data, request);
    }
    const data = await fetchUsda(`/fdc/v1/food/${request.fdcId}?format=full`, { method: 'GET' });
    const food = normalizeFood(data, new Date(clock()).toISOString());
    if (!food || food.fdcId !== request.fdcId) throw unavailable();
    return food;
  }

  async function cachedLookup(request) {
    const key = request.kind === 'search' ?
      JSON.stringify([request.query.toLowerCase(), request.brand.toLowerCase(), request.dataType, request.page]) :
      `food:${request.fdcId}`;
    const saved = cache.get(key);
    if (saved?.expires > clock()) return saved.data;
    if (pending.has(key)) return pending.get(key);

    const task = lookup(request).then(data => {
      const ttl = request.kind === 'search' ? 10 * minute : 24 * hour;
      cache.delete(key);
      if (cache.size >= 1024) cache.delete(cache.keys().next().value);
      cache.set(key, { data, expires: clock() + ttl });
      return data;
    }).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }

  return createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    try {
      const request = parseRequest(req.method, req.url);
      checkClient(req);
      const data = await cachedLookup(request);
      res.end(JSON.stringify(data));
    } catch (error) {
      const failure = error instanceof ProxyError ? error :
        new ProxyError(500, 'internal_error', 'Food lookup failed. Try again or enter nutrition manually.');
      res.statusCode = failure.status;
      if (failure.status === 405) res.setHeader('allow', 'GET');
      if (failure.retryAt !== undefined) {
        res.setHeader('retry-after', String(Math.max(0, Math.ceil((failure.retryAt - clock()) / 1000))));
      }
      res.end(JSON.stringify({ error: { code: failure.code, message: failure.message } }));
    }
  });
}
