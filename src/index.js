import { invokeRemote } from '@forge/api';
import { chat } from '@forge/llm';
import resolverModule from '@forge/resolver';
import { buildDiagramMessages, parseDiagramReply } from '../utils/aiPrompt.js';

// @forge/resolver is CommonJS; under "type": "module" the default import is its exports object.
const Resolver = resolverModule.default ?? resolverModule;
const resolver = new Resolver();

// Haiku answers well inside the 25 s limit on calls from the UI and costs the least per token.
const DIAGRAM_MODEL = 'claude-haiku-5-5';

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

// "Create Mermaid diagram" on selected page text: Atlassian-hosted Claude writes the source.
// payload: { text, prompt, current?, previous? } (see buildDiagramMessages).
resolver.define('generateDiagram', async ({ payload }) => {
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  const prompt = typeof payload?.prompt === 'string' ? payload.prompt.trim() : '';
  if (!text && !prompt) {
    return { error: 'Select some text on the page or describe the diagram.' };
  }
  try {
    const response = await chat({
      model: DIAGRAM_MODEL,
      max_completion_tokens: 2000,
      messages: buildDiagramMessages({
        text,
        prompt,
        current: typeof payload.current === 'string' ? payload.current : '',
        previous: payload.previous,
      }),
    });
    const { code, title } = parseDiagramReply(response?.choices?.[0]?.message?.content);
    if (!code) {
      return { error: 'The AI returned an empty diagram.' };
    }
    return { code, title };
  } catch (err) {
    console.error({ err: err.message, detail: err.context?.responseText }, 'generateDiagram failed');
    return { error: 'The AI could not generate a diagram right now.' };
  }
});

export const handler = resolver.getDefinitions();
