import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createZoomController } from './panZoom.js';

// Renders run straight away instead of on the next frame (0: no frame left pending).
globalThis.requestAnimationFrame = (callback) => {
    callback();
    return 0;
};

function setUp() {
    const changes = [];
    const zoom = createZoomController({
        viewport: { clientWidth: 400, clientHeight: 300 },
        stage: { style: {} },
        // A 1000 x 500 picture (the minimap math is the same for an SVG).
        diagram: { svg: null, img: { naturalWidth: 1000, naturalHeight: 500, style: {} } },
        padding: 0,
        onChange: (state) => changes.push(state),
    });
    return { zoom, last: () => changes.at(-1) };
}

test('onChange reports the part of the diagram on screen, in the diagram\'s own units', () => {
    const { zoom, last } = setUp();
    zoom.fit();
    // Fitted: 400 px wide shows all 1000 units, so the screen covers more than the diagram's height.
    assert.deepEqual(last().natural, { width: 1000, height: 500 });
    assert.equal(last().visible.width, 1000);
    assert.equal(last().visible.x + 0, 0); // + 0: -0 is 0 here
    assert.equal(last().fitMode, true);
});

test('centerOn puts that diagram point in the middle of the screen at the same zoom', () => {
    const { zoom, last } = setUp();
    zoom.zoomTo(2, 0, 0);
    zoom.centerOn(700, 100);
    const { visible, scale, fitMode } = last();
    assert.equal(scale, 2);
    assert.equal(fitMode, false);
    assert.equal(visible.x + visible.width / 2, 700);
    assert.equal(visible.y + visible.height / 2, 100);
});
