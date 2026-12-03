// The whiteboard inside a note: draw with the mouse, a finger or a pen.
// A drawing is kept as the strokes that made it, not as a picture, so it stays sharp on any screen and
// can still be undone later. Coordinates are stored on a fixed 1600 by 1000 board and scaled to fit.
export const BOARD = { w: 1600, h: 1000 };
export const PENS = ['#E8EDF5', '#0F172A', '#F87171', '#FB923C', '#FACC15', '#4ADE80', '#60A5FA', '#C084FC', '#F472B6'];
const WIDTHS = [3, 6, 12, 22];
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const emptyDrawing = () => JSON.stringify({ v: 1, strokes: [] });
export function readDrawing(body) {
  try {
    const d = JSON.parse(body || '');
    return Array.isArray(d?.strokes) ? d.strokes : [];
  } catch { return []; }
}

export function mountSketch(el, { strokes = [], readOnly = false, onChange } = {}) {
  el.innerHTML = `${readOnly ? '' : `<div class="sk-bar" role="toolbar" aria-label="Drawing tools">
      <button type="button" class="sk-t sk-ico is-on" data-tool="pen" title="Pen" aria-label="Pen">${svg('<path d="M4 20l4-1 9.5-9.5a2.1 2.1 0 0 0-3-3L5 16z"/><path d="M14 6.5l3 3"/>')}</button>
      <button type="button" class="sk-t sk-ico" data-tool="erase" title="Rubber" aria-label="Rubber">${svg('<path d="M8 19h11"/><path d="M16.5 5.5l2 2a2 2 0 0 1 0 2.8L11.8 17a2 2 0 0 1-2.8 0l-2-2a2 2 0 0 1 0-2.8l6.7-6.7a2 2 0 0 1 2.8 0z"/>')}</button>
      <span class="rt-sep"></span>
      <span class="sk-inks">${PENS.map((c, i) => `<button type="button" class="sk-ink${i === 0 ? ' is-on' : ''}" data-ink="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</span>
      <span class="rt-sep"></span>
      <span class="sk-widths">${WIDTHS.map((w, i) => `<button type="button" class="sk-w${i === 1 ? ' is-on' : ''}" data-w="${w}" aria-label="Line ${w}"><i style="width:${Math.min(w, 16)}px;height:${Math.min(w, 16)}px"></i></button>`).join('')}</span>
      <span class="rt-sep"></span>
      <button type="button" class="sk-t" data-undo title="Undo the last stroke">Undo</button>
      <button type="button" class="sk-t" data-clear title="Clear the whole board">Clear</button>
    </div>`}
    <div class="sk-wrap"><canvas class="sk-canvas" width="${BOARD.w}" height="${BOARD.h}"></canvas></div>`;

  const canvas = el.querySelector('.sk-canvas');
  const ctx = canvas.getContext('2d');
  let tool = 'pen', ink = PENS[0], width = WIDTHS[1], drawing = null;
  let list = strokes.map((s) => ({ ...s }));

  function redraw() {
    ctx.clearRect(0, 0, BOARD.w, BOARD.h);
    for (const s of list) line(s);
    if (drawing) line(drawing);
  }
  function line(s) {
    const p = s.p;
    if (!p || p.length < 2) return;
    ctx.globalCompositeOperation = s.e ? 'destination-out' : 'source-over';
    ctx.strokeStyle = s.c || '#fff';
    ctx.lineWidth = s.w || 6;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    if (p.length === 2) ctx.lineTo(p[0] + 0.1, p[1] + 0.1);        // a single tap still leaves a dot
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) / r.width * BOARD.w), Math.round((e.clientY - r.top) / r.height * BOARD.h)];
  };

  if (!readOnly) {
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      canvas.setPointerCapture(e.pointerId);
      drawing = { c: ink, w: tool === 'erase' ? width * 2.5 : width, p: at(e), ...(tool === 'erase' ? { e: 1 } : {}) };
      redraw();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const [x, y] = at(e);
      const n = drawing.p.length;
      if (Math.abs(x - drawing.p[n - 2]) + Math.abs(y - drawing.p[n - 1]) < 2) return;   // skip the jitter
      drawing.p.push(x, y);
      redraw();
    });
    const finish = () => { if (!drawing) return; list.push(drawing); drawing = null; redraw(); onChange?.(save()); };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('pointerleave', finish);

    el.querySelector('.sk-bar').addEventListener('click', (e) => {
      const t = e.target.closest('[data-tool]');
      if (t) { tool = t.dataset.tool; el.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('is-on', b === t)); return; }
      const c = e.target.closest('[data-ink]');
      if (c) { ink = c.dataset.ink; tool = 'pen'; el.querySelectorAll('[data-ink]').forEach((b) => b.classList.toggle('is-on', b === c)); el.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('is-on', b.dataset.tool === 'pen')); return; }
      const w = e.target.closest('[data-w]');
      if (w) { width = Number(w.dataset.w); el.querySelectorAll('[data-w]').forEach((b) => b.classList.toggle('is-on', b === w)); return; }
      if (e.target.closest('[data-undo]')) { if (list.length) { list.pop(); redraw(); onChange?.(save()); } return; }
      if (e.target.closest('[data-clear]')) { if (list.length && confirm('Clear the whole board?')) { list = []; redraw(); onChange?.(save()); } }
    });
  }

  const save = () => JSON.stringify({ v: 1, strokes: list });
  redraw();
  return { save, strokes: () => list };
}
