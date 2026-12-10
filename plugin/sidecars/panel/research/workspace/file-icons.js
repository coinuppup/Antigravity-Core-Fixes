/* Workspace Files — Seti / VS Code-inspired crisp 16px SVG file-type icons.
 * Exposed on globalThis.WorkspaceFileIcons (safe classic IIFE, zero ESM/CDN deps). */
(function (root) {
  'use strict';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function svgWrap(size, inner, cls) {
    const s = Number(size) || 16;
    const classAttr = cls ? ` class="${esc(cls)}"` : '';
    return `<svg${classAttr} width="${s}" height="${s}" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="display:block;flex-shrink:0">${inner}</svg>`;
  }

  function extOf(nameOrExt) {
    const raw = String(nameOrExt || '').trim();
    if (!raw) return '';
    const base = raw.split(/[\\/]/).pop().toLowerCase();
    const dot = base.lastIndexOf('.');
    if (dot >= 0) return base.slice(dot);
    return base.startsWith('.') ? base : `.${base}`;
  }

  function baseOf(nameOrPath) {
    return String(nameOrPath || '').trim().split(/[\\/]/).pop().toLowerCase();
  }

  // Distinct Seti / VS Code Light+ friendly saturated palette
  const ICON_SPECS = {
    // Python — dual interlocking snake curves (cyan-teal & amber-gold)
    python: () =>
      '<path d="M7.9 2C5.9 2 6.1 2.9 6.1 2.9V4.2H8.4V4.7H4.9C3.6 4.7 3 5.7 3 7.2C3 8.7 3.5 9.6 4.7 9.6H5.7V8.2C5.7 7.1 6.6 6.3 7.7 6.3H9.7C10.5 6.3 11.1 5.7 11.1 4.9V3.2C11.1 2.4 10.2 2 7.9 2ZM6.6 2.8A.55.55 0 1 1 6.6 3.9A.55.55 0 0 1 6.6 2.8Z" fill="#2B7BB9"/>' +
      '<path d="M8.1 14C10.1 14 9.9 13.1 9.9 13.1V11.8H7.6V11.3H11.1C12.4 11.3 13 10.3 13 8.8C13 7.3 12.5 6.4 11.3 6.4H10.3V7.8C10.3 8.9 9.4 9.7 8.3 9.7H6.3C5.5 9.7 4.9 10.3 4.9 11.1V12.8C4.9 13.6 5.8 14 8.1 14ZM9.4 13.2A.55.55 0 1 1 9.4 12.1A.55.55 0 0 1 9.4 13.2Z" fill="#E2A425"/>',

    // JavaScript — bold JS letters in gold
    js: () =>
      '<text x="8" y="11.8" text-anchor="middle" font-family="ui-sans-serif,system-ui,-apple-system,sans-serif" font-size="8.6" font-weight="800" letter-spacing="-0.4" fill="#D49A14">JS</text>',

    // TypeScript — bold TS letters in blue
    ts: () =>
      '<text x="8" y="11.8" text-anchor="middle" font-family="ui-sans-serif,system-ui,-apple-system,sans-serif" font-size="8.6" font-weight="800" letter-spacing="-0.4" fill="#2B74B9">TS</text>',

    // React JSX / TSX — crisp atom rings
    react: (color) =>
      `<circle cx="8" cy="8" r="1.35" fill="${color}"/>` +
      `<ellipse cx="8" cy="8" rx="6" ry="2.3" stroke="${color}" stroke-width="1.1"/>` +
      `<ellipse cx="8" cy="8" rx="6" ry="2.3" transform="rotate(60 8 8)" stroke="${color}" stroke-width="1.1"/>` +
      `<ellipse cx="8" cy="8" rx="6" ry="2.3" transform="rotate(120 8 8)" stroke="${color}" stroke-width="1.1"/>`,

    // JSON — amber curly braces { }
    json: () =>
      '<path d="M5.6 3.1C4.5 3.1 4.1 3.7 4.1 4.7V6.3C4.1 7 3.7 7.5 3 7.7V8.3C3.7 8.5 4.1 9 4.1 9.7V11.3C4.1 12.3 4.5 12.9 5.6 12.9" stroke="#D18F18" stroke-width="1.45" stroke-linecap="round"/>' +
      '<path d="M10.4 3.1C11.5 3.1 11.9 3.7 11.9 4.7V6.3C11.9 7 12.3 7.5 13 7.7V8.3C12.3 8.5 11.9 9 11.9 9.7V11.3C11.9 12.3 11.5 12.9 10.4 12.9" stroke="#D18F18" stroke-width="1.45" stroke-linecap="round"/>',

    // HTML — orange < > chevrons
    html: () =>
      '<path d="M5.6 4.4L2.2 8L5.6 11.6" stroke="#DF5A2B" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M10.4 4.4L13.8 8L10.4 11.6" stroke="#DF5A2B" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M9 3.8L7 12.2" stroke="#DF5A2B" stroke-width="1.35" stroke-linecap="round"/>',

    // CSS / SCSS — sky blue #
    css: () =>
      '<path d="M6.3 3.2L4.9 12.8M10.8 3.2L9.4 12.8M3.3 6.2H12.7M2.8 9.8H12.2" stroke="#2D7DD2" stroke-width="1.45" stroke-linecap="round"/>',

    // Markdown — rounded outline M + down arrow
    markdown: () =>
      '<rect x="1.5" y="3.2" width="13" height="9.6" rx="1.6" stroke="#3678B8" stroke-width="1.2"/>' +
      '<path d="M3.6 10.3V5.8L5.3 7.9L7 5.8V10.3" stroke="#3678B8" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M10.6 5.6V10.1M10.6 10.1L8.9 8.4M10.6 10.1L12.3 8.4" stroke="#3678B8" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',

    // LaTeX / BibTeX — serif T / TeX blue
    tex: () =>
      '<path d="M3.2 4.2H12.8M8 4.2V12.2M6 12.2H10" stroke="#2874B5" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M4.2 4.2V5.3M11.8 4.2V5.3" stroke="#2874B5" stroke-width="1.4" stroke-linecap="round"/>',

    // PDF — crimson document badge
    pdf: () =>
      '<path d="M3.4 2.2H9.6L12.6 5.2V13.8H3.4V2.2Z" stroke="#C93531" stroke-width="1.25" stroke-linejoin="round" fill="#FCEAEA"/>' +
      '<path d="M9.4 2.2V5.4H12.6" stroke="#C93531" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<rect x="4.6" y="7.6" width="6.8" height="4.2" rx="0.8" fill="#C93531"/>' +
      '<text x="8" y="10.7" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-size="3.9" font-weight="800" fill="#FFFFFF">PDF</text>',

    // Word DOCX / DOC — royal blue W card
    word: () =>
      '<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.9" fill="#2364B7"/>' +
      '<path d="M4.4 5.1L5.9 10.9L8 6.4L10.1 10.9L11.6 5.1" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',

    // Excel / CSV — emerald grid X card
    excel: () =>
      '<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.9" fill="#1D7A47"/>' +
      '<path d="M5.2 5.2L10.8 10.8M10.8 5.2L5.2 10.8" stroke="#FFFFFF" stroke-width="1.55" stroke-linecap="round"/>',

    // PowerPoint PPTX / PPT — warm vermilion P card
    ppt: () =>
      '<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.9" fill="#C64B2C"/>' +
      '<path d="M5.6 11.1V4.9H8.3C9.6 4.9 10.5 5.6 10.5 6.8C10.5 8 9.6 8.7 8.3 8.7H5.6" stroke="#FFFFFF" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>',

    // Terminal / Shell / Bat / Cmd / Ps1 — dark slate prompt >_
    shell: () =>
      '<rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.7" fill="#374151"/>' +
      '<path d="M4.3 5.8L6.8 8L4.3 10.2" stroke="#4ADE80" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M8.1 10.3H11.5" stroke="#E5E7EB" stroke-width="1.45" stroke-linecap="round"/>',

    // Image (PNG/JPG/WEBP/GIF/BMP/ICO) — teal mountain & sun frame
    image: () =>
      '<rect x="2" y="2.6" width="12" height="10.8" rx="1.6" stroke="#248B73" stroke-width="1.25" fill="#EAF7F4"/>' +
      '<circle cx="5.4" cy="5.8" r="1.15" fill="#248B73"/>' +
      '<path d="M3.2 11.8L6.4 8.2L8.7 10.5L10.6 8.6L12.8 11.8H3.2Z" fill="#248B73"/>',

    // SVG vector — amber nodes & curve
    svg: () =>
      '<path d="M3.2 11.8C3.2 7 12.8 9 12.8 4.2" stroke="#D97706" stroke-width="1.45" stroke-linecap="round"/>' +
      '<circle cx="3.2" cy="11.8" r="1.4" fill="#D97706"/>' +
      '<circle cx="12.8" cy="4.2" r="1.4" fill="#D97706"/>' +
      '<rect x="6.8" y="6.8" width="2.4" height="2.4" rx="0.5" fill="#F59E0B"/>',

    // YAML / TOML / INI / ENV / Config — muted violet gear/sliders
    config: () =>
      '<path d="M3 4.8H13M3 8H13M3 11.2H13" stroke="#6B7280" stroke-width="1.3" stroke-linecap="round"/>' +
      '<circle cx="6" cy="4.8" r="1.35" fill="#7C5CBF"/>' +
      '<circle cx="10.4" cy="8" r="1.35" fill="#7C5CBF"/>' +
      '<circle cx="5.2" cy="11.2" r="1.35" fill="#7C5CBF"/>',

    // SQL / DB — indigo database cylinder
    db: () =>
      '<ellipse cx="8" cy="4.3" rx="4.8" ry="1.8" stroke="#4F63AC" stroke-width="1.25" fill="#EEF1FA"/>' +
      '<path d="M3.2 4.3V11.7C3.2 12.7 5.3 13.5 8 13.5C10.7 13.5 12.8 12.7 12.8 11.7V4.3" stroke="#4F63AC" stroke-width="1.25"/>' +
      '<path d="M3.2 8C3.2 9 5.3 9.8 8 9.8C10.7 9.8 12.8 9 12.8 8" stroke="#4F63AC" stroke-width="1.15"/>',

    // Git files — orange-red branch mark
    git: () =>
      '<circle cx="5" cy="4.2" r="1.4" stroke="#E05336" stroke-width="1.3"/>' +
      '<circle cx="5" cy="11.8" r="1.4" stroke="#E05336" stroke-width="1.3"/>' +
      '<circle cx="11.2" cy="6.2" r="1.4" stroke="#E05336" stroke-width="1.3"/>' +
      '<path d="M5 5.6V10.4M6.3 6.2H9.8" stroke="#E05336" stroke-width="1.3" stroke-linecap="round"/>',

    // Generic plain text / log — clean lined document
    text: () =>
      '<path d="M3.4 2.2H9.6L12.6 5.2V13.8H3.4V2.2Z" stroke="#6E7781" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M9.4 2.2V5.4H12.6" stroke="#6E7781" stroke-width="1.15" stroke-linejoin="round"/>' +
      '<path d="M5.4 7.8H10.6M5.4 10H10.6M5.4 12H8.6" stroke="#8C959F" stroke-width="1.15" stroke-linecap="round"/>',

    // Default unknown file — subtle neutral document outline
    file: () =>
      '<path d="M3.6 2.2H9.5L12.4 5.1V13.8H3.6V2.2Z" stroke="#7A828E" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M9.3 2.2V5.3H12.4" stroke="#7A828E" stroke-width="1.15" stroke-linejoin="round"/>',
  };

  function resolveIconKey(ext, name) {
    const base = baseOf(name);
    if (base.startsWith('.git') || base === '.gitattributes') return 'git';
    if (base === 'dockerfile' || base.endsWith('.dockerfile') || base === 'makefile') return 'config';
    if (base.startsWith('.env')) return 'config';
    switch (ext) {
      case '.py': case '.pyw': case '.ipynb': return 'python';
      case '.js': case '.mjs': case '.cjs': return 'js';
      case '.ts': case '.mts': case '.cts': return 'ts';
      case '.jsx': return 'react_js';
      case '.tsx': return 'react_ts';
      case '.json': case '.jsonc': case '.json5': case '.jsonl': return 'json';
      case '.html': case '.htm': case '.xhtml': return 'html';
      case '.css': case '.scss': case '.sass': case '.less': return 'css';
      case '.md': case '.mdx': case '.markdown': return 'markdown';
      case '.tex': case '.ltx': case '.sty': case '.cls': case '.bib': return 'tex';
      case '.pdf': return 'pdf';
      case '.docx': case '.doc': case '.rtf': return 'word';
      case '.xlsx': case '.xls': case '.csv': case '.tsv': return 'excel';
      case '.pptx': case '.ppt': return 'ppt';
      case '.bat': case '.cmd': case '.sh': case '.bash': case '.zsh': case '.ps1': case '.psm1': return 'shell';
      case '.png': case '.jpg': case '.jpeg': case '.webp': case '.gif': case '.bmp': case '.ico': return 'image';
      case '.svg': return 'svg';
      case '.yml': case '.yaml': case '.toml': case '.ini': case '.cfg': case '.conf': case '.xml': case '.properties': return 'config';
      case '.sql': case '.db': case '.sqlite': case '.sqlite3': return 'db';
      case '.txt': case '.log': return 'text';
      default: return 'file';
    }
  }

  function getFileIconSvg(nameOrExt, size, extraClass) {
    const ext = extOf(nameOrExt);
    const key = resolveIconKey(ext, nameOrExt);
    let inner = '';
    if (key === 'react_js') inner = ICON_SPECS.react('#0EA5E9');
    else if (key === 'react_ts') inner = ICON_SPECS.react('#2B74B9');
    else inner = (ICON_SPECS[key] || ICON_SPECS.file)();
    return svgWrap(size || 16, inner, extraClass);
  }

  function getFolderIconSvg(isOpen, isArtifact, size) {
    const s = Number(size) || 16;
    if (isArtifact) {
      const inner = isOpen
        ? '<path d="M1.8 4.2C1.8 3.5 2.3 3 3 3H6.1L7.4 4.4H13C13.7 4.4 14.2 4.9 14.2 5.6V6.3H3.4L1.8 12.2V4.2Z" stroke="#5A7294" stroke-width="1.2" stroke-linejoin="round"/><path d="M3.3 6.3H14.5L13 12.5C12.9 12.9 12.5 13.2 12 13.2H2.2L3.3 6.3Z" stroke="#5A7294" stroke-width="1.2" stroke-linejoin="round" fill="rgba(90,114,148,0.12)"/>'
        : '<path d="M1.8 4.1C1.8 3.4 2.3 2.9 3 2.9H6.1L7.4 4.3H13C13.7 4.3 14.2 4.8 14.2 5.5V12C14.2 12.7 13.7 13.2 13 13.2H3C2.3 13.2 1.8 12.7 1.8 12V4.1Z" stroke="#5A7294" stroke-width="1.2" stroke-linejoin="round" fill="rgba(90,114,148,0.08)"/><circle cx="8" cy="8.9" r="1.4" fill="#5A7294"/>';
      return svgWrap(s, inner);
    }
    const inner = isOpen
      ? '<path d="M1.8 4.2C1.8 3.5 2.3 3 3 3H6.1L7.4 4.4H13C13.7 4.4 14.2 4.9 14.2 5.6V6.3H3.4L1.8 12.2V4.2Z" stroke="#6B7280" stroke-width="1.2" stroke-linejoin="round"/><path d="M3.3 6.3H14.5L13 12.5C12.9 12.9 12.5 13.2 12 13.2H2.2L3.3 6.3Z" stroke="#6B7280" stroke-width="1.2" stroke-linejoin="round" fill="rgba(107,114,128,0.09)"/>'
      : '<path d="M1.8 4.1C1.8 3.4 2.3 2.9 3 2.9H6.1L7.4 4.3H13C13.7 4.3 14.2 4.8 14.2 5.5V12C14.2 12.7 13.7 13.2 13 13.2H3C2.3 13.2 1.8 12.7 1.8 12V4.1Z" stroke="#6B7280" stroke-width="1.2" stroke-linejoin="round"/>';
    return svgWrap(s, inner);
  }

  function getChevronSvg(isExpanded, size) {
    const s = Number(size) || 12;
    const cls = isExpanded ? 'wf-chev-svg open' : 'wf-chev-svg';
    return `<svg class="${cls}" width="${s}" height="${s}" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M4.2 2.6L7.8 6L4.2 9.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  root.WorkspaceFileIcons = {
    getFileIconSvg,
    getFolderIconSvg,
    getChevronSvg,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
