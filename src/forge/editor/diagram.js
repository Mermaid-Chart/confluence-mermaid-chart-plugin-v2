import { h } from 'preact';
import htm from 'htm';
import { useEffect, useRef } from 'preact/hooks';
import { buildFrameUrl, pickerPath } from '../../../utils/frameUrl.js';
import DOMPurify from '../../../shared/vendor/dompurify/purify.es.mjs';
import {
  getImageDataURI,
  getSvgMarkupForPreview,
  installSvgSanitizer,
  sanitizeSvgRoot,
} from '../../../shared/js/imageUtils.js';

installSvgSanitizer(DOMPurify);

const html = htm.bind(h);

export function SvgInlinePreview({ svgMarkup }) {
  const ref = useRef();
  useEffect(() => {
    if (!ref.current) {
      return;
    }
    ref.current.replaceChildren();
    if (!svgMarkup) {
      return;
    }
    const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
    if (doc.querySelector('parsererror')) {
      return;
    }
    const root = doc.documentElement;
    if (!root || String(root.localName).toLowerCase() !== 'svg') {
      return;
    }
    const safeRoot = sanitizeSvgRoot(root);
    if (!safeRoot) {
      return;
    }
    ref.current.appendChild(document.importNode(safeRoot, true));
  }, [svgMarkup]);
  return html`<div class="image svg-inline" ref=${ref} />`;
}

export function Diagram({ document, onOpenFrame, mcAccessToken, moduleKey }) {
  let image = '';
  if (document.documentID) {
    const svgMarkup = document.diagramImage
      ? getSvgMarkupForPreview(document.diagramImage)
      : null;
    if (svgMarkup) {
      image = html`<${SvgInlinePreview} svgMarkup=${svgMarkup} />`;
    } else if (document.diagramImage) {
      const previewUri = getImageDataURI(document.diagramImage);
      image = html`
        <div class="image">
          <img src="${previewUri}" alt="${document.title}" />
        </div>
      `;
    } else {
      image = html`<div class="image"></div>`;
    }
  }

  const onSelect = () => {
    onOpenFrame(buildFrameUrl(window.MC_BASE_URL, mcAccessToken, pickerPath(moduleKey)));
    return false;
  };

  useEffect(() => {
    if (!document.documentID) {
      onSelect();
    }
  }, [document.documentID]);

  return html`
    <div id="diagram-container">
      <div class="diagram">${image}</div>
    </div>
  `;
}
