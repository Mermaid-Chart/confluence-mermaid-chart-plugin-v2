/**
 * Sign-in link and state for the Login screen.
 * The editor page only includes them when no one was signed in when it loaded. After the
 * Mermaid Chart frame asks to sign in again ("Reset Access Token"), a new link is fetched.
 * @param {{loginURL?: string, loginState?: string}} current Link and state the page has.
 * @param {() => Promise<{url?: string, state?: string}>} fetchLoginData Asks the app for a new link.
 * @returns {Promise<{loginURL: string, loginState: string}>}
 */
export async function getLoginData(current, fetchLoginData) {
  if (current && current.loginURL && current.loginState) {
    return { loginURL: current.loginURL, loginState: current.loginState };
  }
  const data = await fetchLoginData();
  if (!data || !data.url || !data.state) {
    throw new Error('No sign-in link');
  }
  return { loginURL: data.url, loginState: data.state };
}

/**
 * JWT for calls to this app. The one in the page expires after 15 minutes, so ask Confluence
 * for a current one, and use the page's outside Confluence.
 * @param {object | undefined} AP Confluence's AP object.
 * @param {string} fallback The page's JWT.
 * @returns {Promise<string>}
 */
export function getContextJWT(AP, fallback) {
  return new Promise((resolve) => {
    if (!AP || !AP.context || !AP.context.getToken) {
      resolve(fallback);
      return;
    }
    AP.context.getToken((token) => resolve(token || fallback));
  });
}
