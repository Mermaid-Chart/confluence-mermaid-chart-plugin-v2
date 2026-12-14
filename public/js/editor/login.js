import {h} from 'https://esm.sh/preact';
import htm from 'https://esm.sh/htm';
import {useEffect, useState} from 'https://esm.sh/preact/hooks';
import analytics from '../lib/analytics.js';
import {getContextJWT, getLoginData} from './loginData.js';

const html = htm.bind(h);
let timeout;

export function Login({onLogin, onCancel}) {
  const [login, setLogin] = useState(null);
  const [loginError, setLoginError] = useState(false);

  // The page has no sign-in link when someone was signed in at load, as after the
  // Mermaid Chart frame asks to sign in again. Get one before Sign in can be clicked.
  useEffect(() => {
    const fetchLoginData = async () => {
      const res = await fetch('/login_data', {
        headers: {
          Authorization: `JWT ${await getContextJWT(window.AP, JWTToken)}`,
        },
      });
      if (!res.ok) {
        throw new Error(`login_data ${res.status}`);
      }
      return res.json();
    };
    getLoginData({loginURL, loginState}, fetchLoginData)
      .then(setLogin)
      .catch((e) => {
        console.error('Could not get a sign-in link', e);
        setLoginError(true);
      });
  }, []);

  const onLoginClick = () => {
    if (!login) {
      return false;
    }
    analytics.trackConnectToMermaidChart();
    const width = 500;
    const height = 650;
        const left = (screen.width / 2) - (width / 2);
        const top = (screen.height / 2) - (height / 2);
        let options = 'width=' + width;
        options += ',height=' + height;
        options += ',top=' + top;
        options += ',left=' + left;
        const windowObjectReference = window.open(login.loginURL, 'loginWindow',
            options);
    windowObjectReference.focus();

    const callback = async () => {
      const res = await fetch(`/check_token?state=${login.loginState}`, {
        headers: {
          Authorization: `JWT ${await getContextJWT(window.AP, JWTToken)}`,
        },
      });
      if (res.ok) {
        const body = await res.json();
        onLogin(body.token, body.user);
      } else {
        timeout = setTimeout(callback, 500);
      }
        }
    if (timeout) {
      clearTimeout(timeout);
      timeout = null;
    }
    timeout = setTimeout(callback, 500);

    return false;
  };

  const onCancelClick = () => {
    if (timeout) {
      clearTimeout(timeout);
      timeout = null;
    }
    if (onCancel && typeof onCancel === "function") {
      onCancel();
    }
    return false;
  };

  return html`
    <div class="iframe-container">
      <div class="confluence-mermaid-chart-container">
        <div class="chart-selection-container">
          <h2>Sign in to edit Mermaid diagrams in Confluence</h2>
          <p class="description">The Mermaid plugin now requires a Mermaid Chart account to create or edit diagrams. Existing local diagrams remain unchanged and continue to display on the page.</p>
          
          <div class="chart-options chart-options-single">
            <div class="chart-option-column">
              <h3>Continue with Mermaid Chart</h3>
              <p>Sign in to access your diagrams, version history, and team collaboration. Local diagrams stay unchanged until you sign in and import them. Free accounts can save up to 3 diagrams.</p>
              <button id="login-button" class="primary-button" onClick=${onLoginClick} disabled=${!login}>
                Sign in to Mermaid Chart
              </button>
              ${loginError && html`<p class="error">Couldn't start sign-in. Close this window and open it again.</p>`}
              <button type="button" class="cancel-button login-cancel" onClick=${onCancelClick}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}
