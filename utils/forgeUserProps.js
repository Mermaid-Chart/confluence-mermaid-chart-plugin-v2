/**
 * Read/write the Mermaid Chart token on the Confluence user property
 * using the Forge app user token (x-forge-oauth-user). With TOKEN_ENCRYPTION_KEY set, the
 * property holds the token encrypted.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ENCRYPTED_PREFIX = 'enc:v1:';

const encryptionKey = () =>
  process.env.TOKEN_ENCRYPTION_KEY
    ? createHash('sha256').update(process.env.TOKEN_ENCRYPTION_KEY).digest()
    : null;

// The account id is authenticated too, so a value copied to another user's property won't decrypt.
function encryptToken(token, accountId) {
  const key = encryptionKey();
  if (!key || !token) {
    return token;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(accountId));
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return ENCRYPTED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

/** '' (signed out) when the value can't be decrypted, e.g. after the key changed. */
function decryptToken(stored, accountId) {
  try {
    const data = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), data.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(accountId))
      .setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  } catch (e) {
    console.error({ err: e.message }, 'Failed to decrypt the stored token; the user must sign in again');
    return '';
  }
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

/** The property's value as stored: encrypted, plain text or ''. */
async function readStoredToken({ apiBaseUrl, accountId, userToken }) {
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

export async function fetchForgeUserToken({ apiBaseUrl, accountId, userToken }) {
  const stored = await readStoredToken({ apiBaseUrl, accountId, userToken });
  return stored.startsWith(ENCRYPTED_PREFIX) ? decryptToken(stored, accountId) : stored;
}

/**
 * Encrypts a token saved as plain text before encryption was on. Reads it again right before
 * writing, so a sign-out or new sign-in meanwhile is not overwritten. Never throws.
 */
export async function encryptStoredToken({ apiBaseUrl, accountId, userToken }) {
  if (!encryptionKey()) {
    return;
  }
  try {
    const stored = await readStoredToken({ apiBaseUrl, accountId, userToken });
    if (stored && !stored.startsWith(ENCRYPTED_PREFIX)) {
      await saveForgeUserToken({ apiBaseUrl, accountId, userToken, token: stored });
    }
  } catch (e) {
    console.error({ err: e.message }, 'Failed to encrypt the stored token');
  }
}

export async function saveForgeUserToken({ apiBaseUrl, accountId, userToken, token }) {
  const body = { value: { token: encryptToken(token, accountId) } };
  const putRes = await requestUserProperty({
    apiBaseUrl,
    accountId,
    userToken,
    method: 'PUT',
    body,
  });
  if (putRes.ok) {
    return token;
  }

  const postRes = await requestUserProperty({
    apiBaseUrl,
    accountId,
    userToken,
    method: 'POST',
    body,
  });
  if (postRes.ok || postRes.status === 201) {
    return token;
  }

  const text = await postRes.text();
  console.error(
    { putStatus: putRes.status, postStatus: postRes.status, body: text },
    'Failed on saving user property "token" via Forge',
  );
  throw new Error(`Failed to save user property token (${postRes.status})`);
}
