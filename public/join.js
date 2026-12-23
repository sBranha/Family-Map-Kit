import { adjust, crop } from '/crop.js';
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
$('open').href = `familymap://join?site=${encodeURIComponent(location.origin)}&key=${encodeURIComponent(key)}`;
const who = key.slice(3, 11); let now = null;
const mine = (photo) => {
  now = photo; $('picFix').hidden = !photo;
  $('picAdd').textContent = photo ? 'New photo' : 'Add my photo'; $('picOff').hidden = !photo;
  $('picNow').replaceChildren(photo ? Object.assign(new Image(), { src: photo, alt: 'Your photo', className: 'me' }) : 'It shows on the map in place of your first letter.');
};
const savePhoto = async (get) => {
  $('picMsg').textContent = ''; $('picAdd').disabled = $('picOff').disabled = $('picFix').disabled = true;
  try { const photo = await get(); if (photo != null) { $('picMsg').textContent = 'Saving…'; $('picMsg').textContent = (await call('PUT', { photo })).message; mine(photo); } } catch (e) { $('picMsg').textContent = e.message; }
  $('picAdd').disabled = $('picOff').disabled = $('picFix').disabled = false; $('pic').value = '';
};
$('picAdd').onclick = () => $('pic').click(); $('pic').onchange = () => $('pic').files[0] && savePhoto(() => crop($('pic').files[0], who)); $('picFix').onclick = () => savePhoto(() => adjust(now, who)); $('picOff').onclick = () => savePhoto(async () => '');
const photoOnly = new URLSearchParams(location.search).has('photo');   // opened from the app's My photo button
(async () => {
  if (!key) { $('msg').textContent = 'This link is missing its key. Ask for your invite link again.'; return; }
  try {
    const me = await call('GET'); $('hi').textContent = `Hi, ${me.name}`; mine(me.photo); $('msg').textContent = photoOnly ? '' : "Let's put you on the family map."; $('ok').hidden = false; show();
    if (photoOnly) { for (const x of document.querySelectorAll('.setup, #iphone, #android')) x.hidden = true; return; }
    const has = await fetch('/family-check-in.shortcut', { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
    $(has ? 'quick' : 'hand').hidden = false;
  } catch (e) { $('msg').textContent = e.message; }
})();
