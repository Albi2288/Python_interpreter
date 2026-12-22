/* Zeichnet das "Turtle-Fenster" und meldet Maus und Tastatur zurück. */
function createTurtleView({ panel, stage, canvas, title, sendEvent }) {
  const ctx = canvas.getContext('2d');
  const items = new Map();           // Reihenfolge = Zeichenreihenfolge
  const images = new Map();
  let win = [640, 600];
  let view = [0, 0];                 // Mittelpunkt des sichtbaren Ausschnitts
  let background = '#ffffff';
  let scale = 1;
  let queued = false;

  function redraw() {
    if (!queued) { queued = true; requestAnimationFrame(draw); }
  }

  function image(url) {
    if (!images.has(url)) {
      const img = new Image();
      img.onload = redraw;
      img.src = url;
      images.set(url, img);
    }
    return images.get(url);
  }

  function path(item) {
    const p = new Path2D();
    const c = item.coords;
    for (let i = 0; i + 1 < c.length; i += 2) {
      if (i === 0) p.moveTo(c[0], c[1]); else p.lineTo(c[i], c[i + 1]);
    }
    if (item.kind === 'polygon') p.closePath();
    return p;
  }

  function fontOf([family, size, style]) {
    const px = size < 0 ? -size : size * 4 / 3;
    return `${style.includes('italic') ? 'italic ' : ''}${style.includes('bold') ? 'bold ' : ''}${px}px "${family}", sans-serif`;
  }

  function draw() {
    queued = false;
    const boxW = stage.clientWidth, boxH = stage.clientHeight;
    if (!boxW || !boxH) return;
    scale = Math.min(boxW / win[0], boxH / win[1], 1.5);
    const w = Math.round(win[0] * scale), h = Math.round(win[1] * scale);
    const ratio = window.devicePixelRatio || 1;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    canvas.style.left = (boxW - w) / 2 + 'px';
    canvas.style.top = (boxH - h) / 2 + 'px';
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const k = scale * ratio;
    ctx.setTransform(k, 0, 0, k, canvas.width / 2 - view[0] * k, canvas.height / 2 - view[1] * k);

    for (const item of items.values()) {
      const o = item.opts, c = item.coords;
      if (item.kind === 'line') {
        if (!o.fill) continue;
        ctx.strokeStyle = o.fill;
        ctx.lineWidth = o.width || 1;
        ctx.lineCap = ctx.lineJoin = 'round';
        if (c.every((v, i) => v === c[i % 2])) {     // dot(): Linie der Länge 0
          ctx.fillStyle = o.fill;
          ctx.beginPath();
          ctx.arc(c[0], c[1], ctx.lineWidth / 2, 0, 2 * Math.PI);
          ctx.fill();
        } else ctx.stroke(path(item));
      } else if (item.kind === 'polygon') {
        const p = path(item);
        if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(p, 'evenodd'); }
        if (o.outline) {
          ctx.strokeStyle = o.outline;
          ctx.lineWidth = o.width ?? 1;
          ctx.lineJoin = 'round';
          ctx.stroke(p);
        }
      } else if (item.kind === 'text') {
        const lines = (o.text || '').split('\n');
        const font = o.font || ['Arial', 8, ''];
        ctx.font = fontOf(font);
        ctx.fillStyle = o.fill || '#000';
        ctx.textAlign = o.anchor === 'sw' ? 'left' : o.anchor === 'se' ? 'right' : 'center';
        ctx.textBaseline = 'bottom';
        const step = Math.abs(font[1]) * 1.6;
        lines.forEach((line, i) => ctx.fillText(line, c[0], c[1] - (lines.length - 1 - i) * step));
      } else if (item.kind === 'image' && o.image) {
        const img = image(o.image);
        if (img.complete && img.naturalWidth) ctx.drawImage(img, c[0] - img.naturalWidth / 2, c[1] - img.naturalHeight / 2);
      }
    }
  }

  function apply(ops) {
    for (const [op, a, b, c] of ops) {
      if (op === 'c') items.set(a, { kind: b, coords: c, opts: {} });
      else if (op === 'k') { if (items.has(a)) items.get(a).coords = b; }
      else if (op === 'o') { if (items.has(a)) Object.assign(items.get(a).opts, b); }
      else if (op === 'd') { if (a === 'all') items.clear(); else items.delete(a); }
      else if (op === 'r') { const it = items.get(a); if (it) { items.delete(a); items.set(a, it); } }
      else if (op === 'l') {
        const it = items.get(a);
        if (it) {
          const rest = [...items].filter(([id]) => id !== a);
          items.clear();
          items.set(a, it);
          rest.forEach(([id, value]) => items.set(id, value));
        }
      }
      else if (op === 'bg') background = a;
      else if (op === 'view') view = [a, b];
      else if (op === 'title') title.textContent = a;
      else if (op === 'win') {
        win = [Math.max(50, a), Math.max(50, b)];
        if (panel.hidden) { panel.hidden = false; canvas.focus({ preventScroll: true }); }
      }
      else if (op === 'bye') { reset(); return; }
    }
    redraw();
  }

  function reset() {
    items.clear();
    view = [0, 0];
    background = '#ffffff';
    title.textContent = 'Python Turtle Graphics';
    panel.hidden = true;
  }

  /* ---- Maus und Tastatur ---- */
  function position(e) {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left - r.width / 2) / scale + view[0], (e.clientY - r.top - r.height / 2) / scale + view[1]];
  }

  function hit(x, y) {
    const found = [];
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const [id, item] of items) {
      if (item.kind === 'polygon' && ctx.isPointInPath(path(item), x, y)) found.push(id);
      else if (item.kind === 'image') {
        const img = image(item.opts.image || '');
        if (Math.abs(x - item.coords[0]) <= img.naturalWidth / 2 && Math.abs(y - item.coords[1]) <= img.naturalHeight / 2) found.push(id);
      }
    }
    ctx.restore();
    return found.slice(-1);
  }

  let pressed = null;                // { button, items }
  function mouse(type, e) {
    const [x, y] = position(e);
    sendEvent({ type, x, y, button: pressed.button, items: pressed.items });
  }
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    pressed = { button: e.button + 1, items: hit(...position(e)) };
    mouse('down', e);
  });
  canvas.addEventListener('pointermove', (e) => { if (pressed) mouse('drag', e); });
  canvas.addEventListener('pointerup', (e) => { if (pressed) mouse('up', e); pressed = null; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  const names = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ' ': 'space', Enter: 'Return',
    Escape: 'Escape', Backspace: 'BackSpace', Tab: 'Tab', Delete: 'Delete', Shift: 'Shift_L', Control: 'Control_L',
    '+': 'plus', '-': 'minus', '.': 'period', ',': 'comma' };
  for (const type of ['keydown', 'keyup']) {
    canvas.addEventListener(type, (e) => {
      if (/^F\d+$/.test(e.key) || e.ctrlKey && e.key !== 'Control' || e.metaKey) return;
      e.preventDefault();
      sendEvent({ type, key: names[e.key] || e.key });
    });
  }

  new ResizeObserver(redraw).observe(stage);
  return { apply, reset };
}
