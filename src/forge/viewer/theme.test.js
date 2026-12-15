import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { editorTheme } from './theme.js';

const flowchart = 'flowchart LR\n  A --> B';
const withOwnTheme = '---\nconfig:\n  theme: forest\n---\nflowchart LR\n  A --> B';

// The theme Mermaid Chart's editor draws a diagram in (collab util.ts getTheme), which a synced or
// saved diagram must keep.
describe('editorTheme', () => {
    it("uses the user's editor theme when the diagram sets none", () => {
        assert.equal(editorTheme(flowchart, 'neutral', 'flowchart-v2'), 'neutral');
    });

    it("keeps the diagram's own theme over the user's", () => {
        assert.equal(editorTheme(withOwnTheme, 'neutral', 'flowchart-v2'), 'forest');
    });

    it("falls back to the diagram type's default", () => {
        assert.equal(editorTheme(flowchart, '', 'flowchart-v2'), 'redux-color');
        assert.equal(editorTheme('pie\n  "A": 1', '', 'pie'), 'default');
    });
});
