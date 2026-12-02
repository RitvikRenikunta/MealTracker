import process from 'node:process';

import { createFoodProxy } from './proxy.mjs';

function envInteger(name, raw, fallback) {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}

const host = process.env.USDA_HOST ?? '127.0.0.1';
const port = envInteger('USDA_PORT', process.env.USDA_PORT, 8787);
if (port > 65535) throw new Error('USDA_PORT must be between 1 and 65535.');
const server = createFoodProxy({
  apiKey: process.env.USDA_API_KEY,
  clientLimit: envInteger('USDA_CLIENT_LIMIT_PER_MINUTE', process.env.USDA_CLIENT_LIMIT_PER_MINUTE, 30),
  upstreamBudget: envInteger('USDA_UPSTREAM_BUDGET_PER_HOUR', process.env.USDA_UPSTREAM_BUDGET_PER_HOUR, 800),
  trustedProxyAddress: process.env.USDA_TRUSTED_PROXY_ADDRESS,
});

server.on('error', error => {
  console.error(`Could not start the USDA proxy (${error.code ?? 'unknown error'}).`);
  process.exitCode = 1;
});
server.listen(port, host, () => console.log(`USDA proxy listening on http://${host}:${port}`));
