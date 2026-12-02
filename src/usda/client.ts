import { isFoodDetails, isFoodIdentity, isRecord, type FoodDetails, type FoodIdentity, type FoodKind } from './food';

type SearchResult = { results: FoodIdentity[]; nextPage: number | null };

async function request(path: string, signal: AbortSignal): Promise<unknown> {
  const configuredUrl = process.env.EXPO_PUBLIC_USDA_PROXY_URL?.trim();
  if (!configuredUrl) throw new Error('Food lookup is unavailable in this build. Enter nutrition manually.');

  let base: URL;
  try {
    base = new URL(configuredUrl.endsWith('/') ? configuredUrl : `${configuredUrl}/`);
    if ((base.protocol !== 'https:' && !(__DEV__ && base.protocol === 'http:')) || !base.hostname ||
        base.username || base.password || base.search || base.hash) {
      throw new Error('Invalid food lookup URL.');
    }
  } catch {
    throw new Error('Food lookup is unavailable in this build. Enter nutrition manually.');
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, 8000);
  signal.addEventListener('abort', abort);
  if (signal.aborted) abort();

  try {
    let response: Response;
    try {
      response = await fetch(new URL(path, base).toString(), { signal: controller.signal });
    } catch {
      throw new Error('Couldn’t reach food lookup. Retry or enter nutrition manually.');
    }
    if (response.status === 429) throw new Error('Food lookup is rate limited. Try again later or enter nutrition manually.');
    if (response.status === 404) throw new Error('This USDA record is unavailable. Try another food or enter nutrition manually.');
    if (!response.ok) throw new Error('Food lookup is temporarily unavailable. Retry or enter nutrition manually.');
    try {
      return await response.json();
    } catch {
      throw new Error('Couldn’t read the USDA response. Retry or enter nutrition manually.');
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

export async function searchFoods(query: string, kind: FoodKind, brand: string, page: number, signal: AbortSignal): Promise<SearchResult> {
  const params = new URLSearchParams({ q: query, kind, page: String(page) });
  if (brand) params.set('brand', brand);
  const result = await request(`v1/foods/search?${params}`, signal);
  if (isRecord(result) && Array.isArray(result.results) && result.results.every(isFoodIdentity) &&
      (result.nextPage === null || result.nextPage === page + 1 && result.nextPage <= 10)) {
    return { results: result.results, nextPage: result.nextPage };
  }
  throw new Error('Couldn’t read the USDA search results. Retry or enter nutrition manually.');
}

export async function fetchFood(id: number, signal: AbortSignal): Promise<FoodDetails> {
  const result = await request(`v1/foods/${id}`, signal);
  if (isFoodDetails(result) && result.fdcId === id) return result;
  throw new Error('Couldn’t read this USDA record. Retry or enter nutrition manually.');
}
