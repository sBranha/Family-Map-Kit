// Pick which part of a picture to use: drag to move, slide or pinch or scroll to zoom. Only the small finished circle leaves this device.
const make = (t, p = {}, ...k) => { const n = Object.assign(document.createElement(t), p); n.append(...k); return n; };
const BOX = 280, OUT = 160;
async function open(source) {
  try {
    if (typeof source !== 'string') return await createImageBitmap(source, { imageOrientation: 'from-image' });
    const i = new Image(); i.src = source; await i.decode(); return i;
  } catch { throw new Error("That picture couldn't be opened. Try a JPG or a screenshot of it."); }
}
const draw = (img, n, x, y, side) => { const c = make('canvas', { width: n, height: n }), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, n, n); g.drawImage(img, x, y, side, side, 0, 0, n, n); return c; };

/** Resolves to the finished small picture, or null if they backed out. `who` lets this device remember the full picture for later. */
export async function crop(source, who, view) {
  const img = await open(source), w = img.width, h = img.height, small = Math.min(w, h);
  let { cx = w / 2, cy = h > w ? w * .5 + (h - w) * .4 : h / 2, z = 1 } = view ?? {};
  const c = make('canvas', { width: BOX * 2, height: BOX * 2, className: 'cropbox' }), g = c.getContext('2d');
  c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Your picture. Drag to move it.');
  const zoom = make('input', { type: 'range', min: 1, max: 6, step: .01, value: z, id: 'cropZoom' });
  const save = make('button', { type: 'button', className: 'main', textContent: 'Use this' }), cancel = make('button', { type: 'button', textContent: 'Cancel' });
  const box = make('dialog', { className: 'crop' }, make('h2', { textContent: 'Move and zoom' }), make('p', { className: 'small soft', textContent: 'Drag the picture. The circle is what shows on the map.' }), c,
    make('label', { htmlFor: 'cropZoom', textContent: 'Zoom' }), zoom, make('div', { className: 'row' }, save, cancel));
  const paint = () => {
    const side = small / z; cx = Math.min(w - side / 2, Math.max(side / 2, cx)); cy = Math.min(h - side / 2, Math.max(side / 2, cy)); zoom.value = z;
    const n = c.width; g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, n, n); g.drawImage(img, cx - side / 2, cy - side / 2, side, side, 0, 0, n, n);
    g.fillStyle = '#000a'; g.beginPath(); g.rect(0, 0, n, n); g.moveTo(n - 4, n / 2); g.arc(n / 2, n / 2, n / 2 - 4, 0, Math.PI * 2); g.fill('evenodd'); g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(n / 2, n / 2, n / 2 - 4, 0, Math.PI * 2); g.stroke();
  };
  const setZoom = (v) => { z = Math.min(6, Math.max(1, v)); paint(); };
  zoom.oninput = () => setZoom(+zoom.value);
  c.onwheel = (e) => { e.preventDefault(); setZoom(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); };
  const touch = new Map(), gap = () => { const [a, b] = [...touch.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); touch.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
  c.onpointerup = c.onpointercancel = (e) => touch.delete(e.pointerId);
  c.onpointermove = (e) => {
    const p = touch.get(e.pointerId); if (!p) return;
    if (touch.size === 1) { const k = small / z / c.clientWidth; cx -= (e.clientX - p.x) * k; cy -= (e.clientY - p.y) * k; p.x = e.clientX; p.y = e.clientY; paint(); }
    else if (touch.size === 2) { const was = gap(); p.x = e.clientX; p.y = e.clientY; if (was > 10) setZoom(z * gap() / was); }
  };
  document.body.append(box); box.showModal(); paint();
  const ok = await new Promise((r) => { save.onclick = () => r(true); cancel.onclick = () => r(false); box.oncancel = (e) => { e.preventDefault(); r(false); }; });
  box.close(); box.remove(); if (!ok) return null;
  const side = small / z, out = draw(img, OUT, cx - side / 2, cy - side / 2, side);
  let photo; for (const q of [.88, .75, .55, .3]) { photo = out.toDataURL('image/jpeg', q); if (photo.length < 23000) break; }
  if (who) try {
    const k = Math.min(1, 1000 / Math.max(w, h)), f = make('canvas', { width: Math.round(w * k), height: Math.round(h * k) }), t = f.getContext('2d'); t.imageSmoothingQuality = 'high'; t.fillStyle = '#fff'; t.fillRect(0, 0, f.width, f.height); t.drawImage(img, 0, 0, f.width, f.height);
    localStorage.setItem(`pic-${who}`, JSON.stringify({ tag: photo.slice(-40), full: f.toDataURL('image/jpeg', .85), view: { cx: cx * k, cy: cy * k, z } }));
  } catch { /* no room: adjusting later just starts from the small picture */ }
  return photo;
}
/** Change the part shown, from the full picture if it was picked on this device, otherwise from the small one. */
export function adjust(photo, who) {
  let s = null; try { s = JSON.parse(localStorage.getItem(`pic-${who}`)); } catch { /* none */ }
  return s?.tag === photo.slice(-40) ? crop(s.full, who, s.view) : crop(photo, who);
}
