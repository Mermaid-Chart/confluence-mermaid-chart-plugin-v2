import { invokeRemote } from '@forge/api';
import resolverModule from '@forge/resolver';

// @forge/resolver is CommonJS; under "type": "module" the default import is its exports object.
const Resolver = resolverModule.default ?? resolverModule;
const resolver = new Resolver();

// Calls from the browser carry the macro config (with the diagram image) in their token header,
// which Vercel refuses as too large (494). Calls from a function carry only the cloud id.
resolver.define('remote', async ({ payload: { path, method, body }, context }) => {
  const headers = {
    // ngrok free serves an HTML warning to browser-like calls unless this is set.
    'ngrok-skip-browser-warning': 'true',
  };
  // Forge names the user in the token only for browser calls.
  if (context.accountId) {
    headers['x-forge-account-id'] = context.accountId;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await invokeRemote('connect', {
    path,
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.text() };
});

export const handler = resolver.getDefinitions();
