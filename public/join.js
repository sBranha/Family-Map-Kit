const $ = (id) => document.getElementById(id);
const key = location.hash.slice(1), auth = { authorization: `Bearer ${key}` };
const call = async (method, body) => {
  let r; try { r = await fetch('/api/checkin', { method, cache: 'no-store', headers: { ...auth, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); } catch { throw new Error('No connection. Try again when you have a signal.'); }
  const d = await r.json().catch(() => ({ message: 'The server did not answer right. Try again.' })); if (!r.ok) throw new Error(d.message); return d;
};
let android = /android/i.test(navigator.userAgent);
const show = () => { $('android').hidden = !android; $('iphone').hidden = android; $('other').textContent = android ? 'I have an iPhone' : 'I have an Android phone'; };
$('other').onclick = () => { android = !android; show(); scrollTo(0, 0); };
for (const b of document.querySelectorAll('.copy')) b.onclick = async () => {
  const text = b.dataset.what === 'key' ? key : `${location.origin}/api/checkin`;
  try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { prompt('Copy this:', text); }
};
$('now').onclick = () => {
  if (!navigator.geolocation) { $('sent').textContent = "This browser can't share location."; return; }
  $('sent').textContent = 'Finding you…'; $('now').disabled = true;
  const done = (t) => { $('sent').textContent = t; $('now').disabled = false; };
  navigator.geolocation.getCurrentPosition(async (p) => { try { done((await call('POST', { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, via: 'web' })).message); } catch (e) { done(e.message); } },
    (e) => done(e.code === 1 ? "Location is turned off for this browser. Allow it in your phone's settings, then try again." : "Couldn't get your location. Try again outside or near a window."), { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
};
$('clear').onclick = async () => { try { $('sent').textContent = (await call('DELETE')).message; } catch (e) { $('sent').textContent = e.message; } };
$('open').href = `familymap://join?site=${encodeURIComponent(location.origin)}&key=${encodeURIComponent(key)}`;
(async () => {
  if (!key) { $('msg').textContent = 'This link is missing its key. Ask for your invite link again.'; return; }
  try {
    const me = await call('GET'); $('hi').textContent = `Hi, ${me.name}`; $('msg').textContent = "Let's put you on the family map."; $('ok').hidden = false; show();
    const has = await fetch('/family-check-in.shortcut', { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
    $(has ? 'quick' : 'hand').hidden = false;
  } catch (e) { $('msg').textContent = e.message; }
})();
