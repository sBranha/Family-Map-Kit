// The street map in day or night colors. Night isn't just the day map turned inside out: roads have to stay brighter than the ground.
const URL_ = 'https://tiles.openfreemap.org/styles/liberty';
let day = null;
const fetchDay = async () => day ??= await (await fetch(URL_)).json();
export function nightStyle(style) {
  const s = structuredClone(style);
  for (const l of s.layers) {
    const p = l.paint ??= {}, src = l['source-layer'] ?? '', id = l.id;
    if (l.type === 'background') p['background-color'] = '#1f272b';
    else if (l.type === 'raster') { p['raster-brightness-max'] = .25; p['raster-saturation'] = -.4; }
    else if (l.type === 'fill') {
      if (p['fill-pattern']) { p['fill-opacity'] = .12; continue; }
      p['fill-color'] = src === 'water' ? '#16374d' : src === 'building' ? '#5a4a3b' : src === 'transportation' ? '#4b565d' : /park|landcover|wood|grass|cemetery|pitch|golf/.test(src + id) ? '#25382c' : '#2a3338';
      delete p['fill-outline-color']; if (src === 'building') p['fill-outline-color'] = '#7b6650';
    } else if (l.type === 'fill-extrusion') p['fill-extrusion-color'] = '#5a4a3b';
    else if (l.type === 'line') {
      if (p['line-pattern']) continue;
      p['line-color'] = src === 'waterway' || src === 'water' ? '#1f4c69' : src !== 'transportation' ? '#6d7a81' : /casing/.test(id) ? '#11171a' : /motorway/.test(id) ? '#c4913f' : /trunk|primary/.test(id) ? '#a08d58' : /secondary|tertiary/.test(id) ? '#8d979c' : /rail|path|pedestrian/.test(id) ? '#59656b' : '#6f7b82';
    } else if (l.type === 'symbol') { p['text-color'] = src.startsWith('water') ? '#9cc7e4' : '#e6ebed'; p['text-halo-color'] = '#141a1d'; p['text-halo-width'] = 1.4; }
  }
  return s;
}
/** Switches a map layer over; the plain picture map can only be darkened. */
export async function paint(layer, dark) {
  const gl = layer?.getMaplibreMap?.(); if (!gl || layer.night === dark) return; layer.night = dark;
  try { const d = await fetchDay(); if (layer.night === dark) gl.setStyle(dark ? nightStyle(d) : d, { diff: false }); } catch { layer.night = null; }
}
export const DAY = URL_;
