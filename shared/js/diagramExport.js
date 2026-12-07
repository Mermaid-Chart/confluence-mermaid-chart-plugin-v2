/**
 * Download helpers for the diagram toolbar: SVG and PNG export of a mounted diagram.
 * Export always uses the diagram's own size (its viewBox), never the size it is zoomed to
 * on screen, so a large diagram is not cropped or blurred.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Longest PNG side and largest PNG area browsers draw reliably (Safari caps a canvas near 16k px / 268M px). */
const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 100_000_000;
const DEFAULT_PNG_SCALE = 2;

export const EXPORT_FALLBACK_NAME = 'mermaid-diagram';

/** Diagram name -> a safe file name (no extension). The first candidate that is not empty wins. */
export function exportFileName(...candidates) {
    for (const candidate of candidates) {
        const name = String(candidate ?? '')
            // Characters that no common file system accepts, and control characters.
            // eslint-disable-next-line no-control-regex
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/^\.+/, '')
            .slice(0, 100)
            .trim();
        if (name) {
            return name;
        }
    }
    return EXPORT_FALLBACK_NAME;
}

/** Natural size of a mounted <svg> in CSS px: its viewBox, else its width/height attributes. */
export function svgNaturalSize(svg) {
    const vb = svg.viewBox?.baseVal;
    if (vb && vb.width > 0 && vb.height > 0) {
        return { width: vb.width, height: vb.height };
    }
    const width = parseFloat(svg.getAttribute('width'));
    const height = parseFloat(svg.getAttribute('height'));
    if (width > 0 && height > 0) {
        return { width, height };
    }
    const box = svg.getBoundingClientRect();
    return { width: box.width || 800, height: box.height || 600 };
}

/**
 * Standalone SVG file content for a mounted diagram.
 * The copy gets the natural size and a background, and loses the layout styles the viewer
 * and the zoom view put on the live element (percent width, max-width, zoomed px size).
 * @param {SVGSVGElement} svg
 * @param {{ background?: string }} [options]
 * @returns {{ markup: string, width: number, height: number }}
 */
export function buildSvgExport(svg, { background = '#ffffff' } = {}) {
    const { width, height } = svgNaturalSize(svg);
    const copy = svg.cloneNode(true);
    copy.setAttribute('xmlns', SVG_NS);
    if (!copy.getAttribute('viewBox')) {
        copy.setAttribute('viewBox', `0 0 ${width} ${height}`);
    }
    copy.setAttribute('width', String(width));
    copy.setAttribute('height', String(height));
    for (const property of ['width', 'height', 'max-width', 'max-height', 'transform']) {
        copy.style.removeProperty(property);
    }
    if (background) {
        copy.style.setProperty('background-color', background);
    }
    // Serializing an SVG DOM adds the xlink namespace wherever xlink:href is used.
    const markup = new XMLSerializer().serializeToString(copy);
    return { markup: `<?xml version="1.0" encoding="UTF-8"?>\n${markup}`, width, height };
}

/** Scale that keeps the PNG inside the canvas limits. */
export function pngScaleFor(width, height, wanted = DEFAULT_PNG_SCALE) {
    const bySide = MAX_CANVAS_SIDE / Math.max(width, height);
    const byArea = Math.sqrt(MAX_CANVAS_AREA / (width * height));
    return Math.max(Math.min(wanted, bySide, byArea), 0.1);
}

function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('The browser could not encode the PNG.'))),
            'image/png',
        );
    });
}

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        const timer = setTimeout(() => reject(new Error('Timed out while drawing the diagram.')), 20_000);
        image.onload = () => {
            clearTimeout(timer);
            resolve(image);
        };
        image.onerror = () => {
            clearTimeout(timer);
            reject(new Error('The browser could not draw the diagram.'));
        };
        image.src = url;
    });
}

async function drawToPng(source, width, height, background) {
    const scale = pngScaleFor(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (background) {
        context.fillStyle = background;
        context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvasToBlob(canvas);
}

/**
 * PNG of a standalone SVG (see buildSvgExport), at 2x for sharp text, within canvas limits.
 * The SVG is loaded from a data: URL, not a blob: URL: Chrome marks the canvas as tainted (and
 * refuses to export it) when a blob: SVG contains <foreignObject>, which Mermaid labels use.
 */
export async function svgToPngBlob({ markup, width, height }, { background = '#ffffff' } = {}) {
    const bytes = new TextEncoder().encode(markup);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const image = await loadImage(`data:image/svg+xml;base64,${btoa(binary)}`);
    return drawToPng(image, width, height, background);
}

/** PNG of a raster diagram (older macros saved as PNG) at its own size. */
export function imageToPngBlob(img, { background = '#ffffff' } = {}) {
    const width = img.naturalWidth || 800;
    const height = img.naturalHeight || 600;
    return drawToPng(img, width, height, background);
}

/** Saves a blob as a file. The object URL is released once the browser has started the download. */
export function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function svgBlob(markup) {
    return new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
}
