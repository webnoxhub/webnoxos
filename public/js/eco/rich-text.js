// A small word processor for notes: a toolbar, and a cleaner that never lets anything run.
//
// Notes can be shared, so text written by one person is shown to others. Everything saved or shown goes
// through `cleanHtml` first: it rebuilds the content from a fresh parse and keeps only the tags, styles
// and links on the lists below. Anything else is dropped, so a note cannot carry a script or an event.

const TAGS = new Set(['p', 'div', 'br', 'hr', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del',
  'h1', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'a', 'code', 'pre', 'sub', 'sup', 'mark']);
const STYLES = new Set(['color', 'background-color', 'font-size', 'font-weight', 'font-style',
  'text-decoration', 'text-decoration-line', 'text-align', 'line-height', 'margin-left', 'padding-left']);
const SAFE_LINK = /^(https?:\/\/|mailto:|tel:|#)/i;
// these are thrown away whole, contents and all
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'link', 'meta', 'form', 'input', 'button', 'textarea', 'select']);
// a style value may only be plain words, numbers, #hex, rgb()/rgba(); never url(), expression() and so on
const SAFE_VALUE = /^[a-z0-9 .,%#()/-]*$/i;

export function cleanHtml(html) {
  const doc = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html');
  walk(doc.body);
  return doc.body.innerHTML;
}

function walk(root) {
  for (const node of [...root.childNodes]) {
    if (node.nodeType === 3) continue;                       // plain text is always fine
    if (node.nodeType !== 1) { node.remove(); continue; }    // comments and the rest go
    const tag = node.tagName.toLowerCase();
    if (DROP.has(tag)) { node.remove(); continue; }
    if (!TAGS.has(tag)) {                                    // keep what was written, drop the tag itself
      const text = doc_text(node);
      node.replaceWith(...(text ? [node.ownerDocument.createTextNode(text)] : []));
      continue;
    }
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      if (name === 'style') { node.setAttribute('style', cleanStyle(attr.value)); if (!node.getAttribute('style')) node.removeAttribute('style'); continue; }
      if (tag === 'a' && name === 'href' && SAFE_LINK.test(attr.value.trim())) continue;
      node.removeAttribute(attr.name);
    }
    if (tag === 'a') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
    walk(node);
  }
}
const doc_text = (node) => node.textContent || '';

function cleanStyle(value) {
  return String(value).split(';').map((bit) => {
    const i = bit.indexOf(':');
    if (i < 0) return '';
    const prop = bit.slice(0, i).trim().toLowerCase(), val = bit.slice(i + 1).trim();
    if (!STYLES.has(prop) || !val || !SAFE_VALUE.test(val)) return '';
    return `${prop}: ${val}`;
  }).filter(Boolean).join('; ');
}

// Plain writing from the old notepad, shown as formatted text without losing its line breaks.
export const textToHtml = (text) => String(text || '').split(/\n{2,}/)
  .map((para) => '<p>' + para.split('\n').map(esc).join('<br>') + '</p>').join('') || '<p><br></p>';
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------- the toolbar ----------
const BLOCKS = [['p', 'Normal text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['blockquote', 'Quote'], ['pre', 'Code']];
const SIZES = [['2', 'Small'], ['3', 'Normal'], ['5', 'Large'], ['6', 'Bigger'], ['7', 'Huge']];
const SPACING = [['', 'Spacing'], ['1.3', 'Tight'], ['1.75', 'Normal'], ['2.2', 'Roomy'], ['2.8', 'Double']];
const INK = ['#E8EDF5', '#0F172A', '#DC2626', '#EA580C', '#CA8A04', '#16A34A', '#2563EB', '#7C3AED', '#DB2777'];
const MARK = ['', '#FEF08A', '#BBF7D0', '#BFDBFE', '#FBCFE8', '#E9D5FF'];

const btn = (cmd, label, svg, extra = '') =>
  `<button type="button" class="rt-b" data-cmd="${cmd}" title="${label}" aria-label="${label}" ${extra}>${svg}</button>`;
const ic = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}${extra}</svg>`;

export function toolbarHTML() {
  return `<div class="rt-bar" role="toolbar" aria-label="Formatting">
    ${btn('undo', 'Undo', ic('<path d="M3 10h11a5 5 0 0 1 0 10h-3"/><path d="M7 6l-4 4 4 4"/>'))}
    ${btn('redo', 'Redo', ic('<path d="M21 10H10a5 5 0 0 0 0 10h3"/><path d="M17 6l4 4-4 4"/>'))}
    <span class="rt-sep"></span>
    <select class="rt-sel" data-block aria-label="Paragraph style">${BLOCKS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
    <select class="rt-sel" data-size aria-label="Text size">${SIZES.map(([v, t]) => `<option value="${v}" ${v === '3' ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <span class="rt-sep"></span>
    ${btn('bold', 'Bold', ic('<path d="M7 5h6.5a3.5 3.5 0 0 1 0 7H7zM7 12h7.5a3.5 3.5 0 0 1 0 7H7z"/>'))}
    ${btn('italic', 'Italic', ic('<path d="M15 5h-5M14 19H9M14.5 5l-4 14"/>'))}
    ${btn('underline', 'Underline', ic('<path d="M7 4v6a5 5 0 0 0 10 0V4M6 20h12"/>'))}
    ${btn('strikeThrough', 'Strikethrough', ic('<path d="M5 12h14M16 8c-.6-1.8-2.3-3-4.5-3C8.9 5 7.5 6.3 7.5 8c0 1.2.8 2 2 2.6M8 16c.6 1.8 2.3 3 4.7 3 2.6 0 4-1.3 4-3 0-.7-.2-1.3-.7-1.8"/>'))}
    <span class="rt-pop-wrap">
      ${btn('ink', 'Text colour', ic('<path d="M5 19h14"/><path d="M8 15l4-10 4 10M9.4 12h5.2"/>'))}
      <span class="rt-pop" data-pop="ink" hidden>${INK.map((c) => `<button type="button" class="rt-sw" data-ink="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</span>
    </span>
    <span class="rt-pop-wrap">
      ${btn('mark', 'Highlight', ic('<path d="M4 20h16"/><path d="M6.5 16.5l8-8 3 3-8 8H6.5z"/><path d="M13 6l3 3"/>'))}
      <span class="rt-pop" data-pop="mark" hidden>${MARK.map((c) => `<button type="button" class="rt-sw ${c ? '' : 'none'}" data-mark="${c}" style="background:${c || 'transparent'}" aria-label="${c ? 'Highlight ' + c : 'No highlight'}"></button>`).join('')}</span>
    </span>
    <span class="rt-sep"></span>
    ${btn('justifyLeft', 'Align left', ic('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>'))}
    ${btn('justifyCenter', 'Centre', ic('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>'))}
    ${btn('justifyRight', 'Align right', ic('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>'))}
    ${btn('justifyFull', 'Justify', ic('<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>'))}
    <span class="rt-sep"></span>
    ${btn('insertUnorderedList', 'Bullet list', ic('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.3" fill="currentColor"/><circle cx="4.5" cy="12" r="1.3" fill="currentColor"/><circle cx="4.5" cy="18" r="1.3" fill="currentColor"/>'))}
    ${btn('insertOrderedList', 'Numbered list', ic('<path d="M9 6h11M9 12h11M9 18h11M4 5h1v4M3.5 15.5h2M3.5 15.5a1 1 0 1 1 1.6 1.2L3.5 19h2"/>'))}
    ${btn('outdent', 'Less indent', ic('<path d="M20 6H9M20 12h-8M20 18H9M7 9l-3 3 3 3"/>'))}
    ${btn('indent', 'More indent', ic('<path d="M20 6H9M20 12h-8M20 18H9M4 9l3 3-3 3"/>'))}
    <select class="rt-sel" data-space aria-label="Line spacing">${SPACING.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
    <span class="rt-sep"></span>
    ${btn('createLink', 'Add a link', ic('<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>'))}
    ${btn('insertHorizontalRule', 'Divider', ic('<path d="M4 12h16"/>'))}
    ${btn('removeFormat', 'Clear formatting', ic('<path d="M7 7h10M12 7v10M8 19h8"/><path d="M4 4l16 16"/>'))}
  </div>`;
}

// Wires the toolbar to an editable area. Returns a function that refreshes which buttons look active.
export function bindToolbar(bar, editor, onChange) {
  const run = (cmd, value = null) => {
    editor.focus();
    try { document.execCommand('styleWithCSS', false, true); } catch { /* older browser */ }
    document.execCommand(cmd, false, value);
    onChange?.();
    sync();
  };

  bar.addEventListener('mousedown', (e) => { if (e.target.closest('.rt-b, .rt-sw')) e.preventDefault(); });

  bar.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-ink], [data-mark]');
    if (sw) {
      closePops();
      if (sw.dataset.ink !== undefined) run('foreColor', sw.dataset.ink);
      else run('hiliteColor', sw.dataset.mark || 'transparent');
      return;
    }
    const b = e.target.closest('.rt-b'); if (!b) return;
    const cmd = b.dataset.cmd;
    if (cmd === 'ink' || cmd === 'mark') { togglePop(cmd); return; }
    closePops();
    if (cmd === 'createLink') {
      const url = prompt('Link address', 'https://');
      if (url && SAFE_LINK.test(url.trim())) run('createLink', url.trim());
      return;
    }
    run(cmd);
  });

  bar.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.block !== undefined) run('formatBlock', '<' + t.value + '>');
    else if (t.dataset.size !== undefined) run('fontSize', t.value);
    else if (t.dataset.space !== undefined) { setSpacing(editor, t.value); onChange?.(); }
  });

  const pops = () => [...bar.querySelectorAll('.rt-pop')];
  const closePops = () => pops().forEach((p) => { p.hidden = true; });
  const togglePop = (name) => pops().forEach((p) => { p.hidden = p.dataset.pop !== name ? true : !p.hidden; });
  document.addEventListener('pointerdown', (e) => { if (!bar.contains(e.target)) closePops(); });

  function sync() {
    for (const b of bar.querySelectorAll('.rt-b[data-cmd]')) {
      const c = b.dataset.cmd;
      if (['bold', 'italic', 'underline', 'strikeThrough', 'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull', 'insertUnorderedList', 'insertOrderedList'].includes(c)) {
        let on = false;
        try { on = document.queryCommandState(c); } catch { /* not supported */ }
        b.classList.toggle('is-on', on);
      }
    }
    let block = '';
    try { block = (document.queryCommandValue('formatBlock') || '').toLowerCase(); } catch { /* ignore */ }
    const sel = bar.querySelector('[data-block]');
    if (sel) sel.value = BLOCKS.some(([v]) => v === block) ? block : 'p';
  }
  document.addEventListener('selectionchange', () => { if (editor.contains(document.getSelection()?.anchorNode)) sync(); });
  return sync;
}

// Line spacing: execCommand has no command for it, so set it on the blocks the cursor covers.
function setSpacing(editor, value) {
  const sel = document.getSelection();
  if (!sel || !sel.rangeCount || !editor.contains(sel.anchorNode)) { editor.style.lineHeight = value || ''; return; }
  const range = sel.getRangeAt(0);
  const blocks = [...editor.querySelectorAll('p, div, li, h1, h2, h3, h4, blockquote, pre')]
    .filter((b) => range.intersectsNode(b));
  if (!blocks.length) { editor.style.lineHeight = value || ''; return; }
  blocks.forEach((b) => { b.style.lineHeight = value || ''; });
}
