import {fetchToken, saveToken} from '../utils/index.js';
import {MermaidChart} from '../utils/MermaidChart.js';
import {createLoginDataHandler, trackingParams} from './loginData.js';

const MC_BASE_URL = process.env.MC_BASE_URL || "https://test.mermaidchart.com";

export default function routes(app, addon) {


  const mermaidAPI = new MermaidChart({
    baseURL: MC_BASE_URL,
    clientID: process.env.MC_CLIENT_ID || "839d35ba-cfee-4c98-8cee-88f2d2caa0c4",
    redirectURI: `${addon.config.localBaseUrl()}/callback`,
    addon,
  })

  app.post('/installed', addon.authenticateInstall(), (req, res) => {
    try {
      if (!addon.settings && !addon.store) {
        console.error('No store available - neither addon.settings nor addon.store exists');
        return res.status(500).json({ 
          error: 'Store not initialized', 
          details: 'Neither addon.settings nor addon.store is available' 
        });
      }
      if (!req.body.clientKey) {
        console.error('Missing clientKey in installation payload');
        return res.status(400).json({ error: 'Missing clientKey' });
      }

      if (!req.body.sharedSecret) {
        console.error('Missing sharedSecret in installation payload');
        return res.status(400).json({ error: 'Missing sharedSecret' });
      }

      const installationData = {
        clientKey: req.body.clientKey,
        publicKey: req.body.publicKey,
        sharedSecret: req.body.sharedSecret,
        serverVersion: req.body.serverVersion,
        pluginsVersion: req.body.pluginsVersion,
        baseUrl: req.body.baseUrl,
        productType: req.body.productType,
        description: req.body.description,
        eventType: req.body.eventType,
        oauthClientId: req.body.oauthClientId,
        installedAt: new Date().toISOString()
      };
      const store = addon.settings || addon.store;
      if (store.saveInstallation) {
        store.saveInstallation(installationData, req.body.clientKey)
          .then(() => {
            res.status(204).end();
          })
          .catch(storeError => {
            console.error('Error storing installation data via saveInstallation:', storeError);
            console.error('Store error stack:', storeError.stack);
            res.status(500).json({ 
              error: 'Failed to store installation data', 
              details: storeError.message 
            });
          });
      } else if (store.set) {
        store.set('clientInfo', installationData, req.body.clientKey)
          .then(() => {
            res.status(204).end();
          })
          .catch(storeError => {
            console.error('Error storing installation data via set:', storeError);
            console.error('Store error stack:', storeError.stack);
            res.status(500).json({ 
              error: 'Failed to store installation data', 
              details: storeError.message 
            });
          });
      } else {
        console.error('Store has no saveInstallation or set method');
        res.status(500).json({ 
          error: 'Store has no available methods', 
          details: 'Neither saveInstallation nor set method found' 
        });
      }

    } catch (error) {
      console.error('Installation handler exception:', error);
      console.error('Exception stack:', error.stack);
      res.status(500).json({ error: 'Installation exception', details: error.message });
    }
  });
  app.get("/", (req, res) => {
    res.redirect("/atlassian-connect.json");
  });

  app.get("/viewer", addon.authenticate(), (req, res) => {
    // Prevent browser/CDN caching of macro preview after diagram switch
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.set("Pragma", "no-cache");
    res.render("viewer.hbs");
  });

  app.get("/editor", addon.authenticate(), async (req, res) => {
    let access_token, user;
    try {
      access_token = await fetchToken(req.context.http, req.context.userAccountId)
      user = access_token ? await mermaidAPI.getUser(access_token) : undefined
    } catch (e) {}

    const auth = user ? {} : await mermaidAPI.getAuthorizationData({ trackingParams })

    res.render("editor.hbs", {
      MC_BASE_URL: MC_BASE_URL,
      mcAccessToken: user ? access_token : '',
      loginURL: auth.url,
      loginState: auth.state,
      user: user ? JSON.stringify(user) : 'null'
    });
  });

  app.get("/login_data", addon.checkValidToken(), createLoginDataHandler(mermaidAPI));

  app.get("/check_token", addon.checkValidToken(), async (req, res) => {
    if (!req.query.state) {
      return res.status(404).end();
    }
    const token = await mermaidAPI.getToken(req.query.state);
    if (!token) {
      return res.status(404).end();
    }
    await mermaidAPI.delToken(req.query.state);

    const user = await mermaidAPI.getUser(token)

    try {
      await saveToken(req.context.http, req.context.userAccountId, token)
      return res.json({ token, user }).end();
    } catch (e) {
      console.error(e)
      res.status(503).end();
    }
  })

  app.post("/logout", addon.checkValidToken(), async (req, res) => {
    await saveToken(req.context.http, req.context.userAccountId, '')
    res.end();
  })

  app.get("/callback", async (req, res) => {
    let errorMessage;
    try {
      await mermaidAPI.handleAuthorizationResponse(req.query)
    } catch (e) {
      errorMessage = e.message;
    }

    res.render("authCallback.hbs", {
      errorMessage,
    })

  })
}
