/**
 * Read/write the user's Mermaid Chart token in Forge's encrypted secret storage, with the app
 * system token (x-forge-oauth-system). A site whose admin has not approved the app version with
 * the storage permission sends no system token: there the token stays in the Confluence user
 * property, as before.
 */

/** Null when the key has no value. The storage is per site, so the key only names the user. */
async function requestSecret({ storageApiBaseUrl, systemToken, accountId }, operation, body) {
  const res = await fetch(`${storageApiBaseUrl}/kvs/v1/secret/${operation}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${systemToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ key: `mermaid-token:${accountId}`, ...body }),
  });
  if (res.status === 404) {
    return null;
  }
  const text = await res.text();
  if (!res.ok) {
    // Error bodies hold a code and message, never the value.
    console.error({ status: res.status, body: text }, `Forge secret storage: ${operation} failed`);
    throw new Error(`Forge secret storage: ${operation} failed (${res.status})`);
  }
  return text ? JSON.parse(text) : {};
}

async function requestUserProperty({ apiBaseUrl, accountId, userToken, method, body }) {
  const url = `${apiBaseUrl}/wiki/rest/api/user/${encodeURIComponent(accountId)}/property/token${
    method === 'GET' ? '?jsonValue=true' : ''
  }`;
  const res = await fetch(url, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${userToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

async function readUserProperty({ apiBaseUrl, accountId, userToken }) {
  const res = await requestUserProperty({
    apiBaseUrl,
    accountId,
    userToken,
    method: 'GET',
  });
  if (res.status === 404) {
    return '';
  }
  if (!res.ok) {
    const text = await res.text();
    console.error(
      { status: res.status, body: text },
      'Failed on reading user property "token" via Forge',
    );
    throw new Error(`Failed to read user property token (${res.status})`);
  }
  const response = await res.json();
  return (response.value || {}).token || '';
}

async function saveUserProperty({ apiBaseUrl, accountId, userToken, token }) {
  const body = { value: { token } };
  const putRes = await requestUserProperty({
    apiBaseUrl,
    accountId,
    userToken,
    method: 'PUT',
    body,
  });
  if (putRes.ok) {
    return;
  }

  const postRes = await requestUserProperty({
    apiBaseUrl,
    accountId,
    userToken,
    method: 'POST',
    body,
  });
  if (postRes.ok) {
    return;
  }

  const text = await postRes.text();
  console.error(
    { putStatus: putRes.status, postStatus: postRes.status, body: text },
    'Failed on saving user property "token" via Forge',
  );
  throw new Error(`Failed to save user property token (${postRes.status})`);
}

export async function fetchForgeUserToken(forge) {
  const secret = forge.systemToken ? await requestSecret(forge, 'get') : null;
  return secret?.value || readUserProperty(forge);
}

/**
 * Moves a token out of the user property once the site has secret storage, and clears a copy
 * left there. Never throws: until it works, the property is still read.
 */
export async function moveTokenToSecretStorage(forge) {
  if (!forge.systemToken) {
    return;
  }
  try {
    const token = await readUserProperty(forge);
    if (!token) {
      return;
    }
    if (!(await requestSecret(forge, 'get'))) {
      await requestSecret(forge, 'set', { value: token });
    }
    await saveUserProperty({ ...forge, token: '' });
  } catch (e) {
    console.error({ err: e.message }, 'Failed to move the token to Forge secret storage');
  }
}

/** An empty token signs the user out. */
export async function saveForgeUserToken({ token, ...forge }) {
  if (!forge.systemToken) {
    await saveUserProperty({ ...forge, token });
    return;
  }
  if (token) {
    await requestSecret(forge, 'set', { value: token });
    await moveTokenToSecretStorage(forge);
    return;
  }
  // The property first: it is read when there is no secret.
  if (await readUserProperty(forge)) {
    await saveUserProperty({ ...forge, token: '' });
  }
  await requestSecret(forge, 'delete');
}
