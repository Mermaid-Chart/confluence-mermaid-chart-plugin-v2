import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minimapRatio } from './minimap.js';

const size = (natural) => {
    const ratio = minimapRatio(natural);
    return { width: Math.round(natural.width * ratio), height: Math.round(natural.height * ratio) };
};

test('a wide diagram fits the 160 x 100 minimap', () => {
    assert.deepEqual(size({ width: 1600, height: 500 }), { width: 160, height: 50 });
});

test('a tall, narrow diagram gets a wider minimap, growing up to 200 px tall', () => {
    // At the 100 px height cap these would be 30 and 10 px wide.
    assert.deepEqual(size({ width: 300, height: 1000 }), { width: 40, height: 133 });
    assert.deepEqual(size({ width: 100, height: 1000 }), { width: 20, height: 200 });
});
