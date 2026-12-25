// Practice recorder: one recording at a time, kept running across screens (a session can span
// several items). Clips are saved in IndexedDB on this device only (too big for the sheet).

import { toast } from './ui.js';
import { acquireMic, releaseMic, voiceHeld } from './mic.js';

const DB = 'ember-rec', ST = 'clips';
let dbp = null;
function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' }).createIndex('itemId', 'itemId');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(ST, mode);
    const req = fn(t.objectStore(ST));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}

/** Clips newest first; only one item's when itemId is given. */
export async function listClips(itemId) {
  const all = await tx('readonly', (s) => (itemId ? s.index('itemId').getAll(itemId) : s.getAll()));
  return (all || []).sort((a, b) => b.date - a.date);
}
export const deleteClip = (id) => tx('readwrite', (s) => s.delete(id));
const saveClip = (clip) => tx('readwrite', (s) => s.put(clip));

// ---- recording --------------------------------------------------------------------

let starting = false;
let rec = null; // { mr, stream, chunks, start, itemId, item, done }
const listeners = new Set();
const notify = (clip) => listeners.forEach((f) => f(clip));
/** f(clipJustSaved?) is called whenever recording starts/stops or a clip is saved/deleted. */
export function onRecChange(f) { listeners.add(f); return () => listeners.delete(f); }

export const recording = () => !!rec;
export const recItemId = () => rec?.itemId ?? null;
export const elapsed = () => (rec ? Date.now() - rec.start : 0);

function pickMime() {
  const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  return types.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
}

/** Start recording, attached to an item (or to the session when itemId is null). */
export async function startRecording({ itemId = null, item = 'Practice session' } = {}) {
  if (rec || starting) return true;
  if (!window.MediaRecorder) throw new Error('Recording is not supported in this browser');
  starting = true;
  let stream;
  try { stream = await acquireMic(); } finally { starting = false; }
  navigator.storage?.persist?.().catch(() => {});
  const mime = pickMime();
  let mr;
  try { mr = new MediaRecorder(stream, { ...(mime && { mimeType: mime }), audioBitsPerSecond: 128000 }); }
  catch (e) { releaseMic(); throw e; }
  const r = { mr, stream, chunks: [], start: Date.now(), itemId, item };
  r.done = new Promise((resolve) => {
    mr.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
    mr.onstop = async () => {
      releaseMic();
      const ms = Date.now() - r.start;
      const blob = new Blob(r.chunks, { type: mr.mimeType || mime || 'audio/webm' });
      let clip = null;
      if (blob.size) {
        clip = { id: `c${r.start.toString(36)}`, itemId, item, date: r.start, ms, mime: blob.type, blob };
        await saveClip(clip);
      }
      rec = null;
      notify(clip);
      resolve(clip);
    };
  });
  mr.start(1000);
  rec = r;
  notify(null);
  return true;
}

/** Stop and save; resolves with the saved clip (null if nothing was recorded). */
export async function stopRecording() {
  if (!rec) return null;
  const r = rec;
  if (r.mr.state !== 'inactive') r.mr.stop();
  return r.done;
}

/** Start (on=true), stop (false) or toggle (null), with toasts. ctx = {itemId, item}. */
export async function toggleRecording(ctx, on = null) {
  const want = on ?? !rec;
  if (!want) {
    if (!rec) return false;
    const c = await stopRecording();
    toast(c ? `Saved recording · ${fmtDur(c.ms)}` : 'Nothing was recorded', c ? 'ok' : 'err');
    return true;
  }
  if (rec) return true;
  try {
    await startRecording(ctx || {});
    toast(voiceHeld() ? 'Recording… voice is paused, tap ■ to stop' : 'Recording…', 'ok');
    return true;
  } catch (e) {
    toast(`Can't record: ${e.message || e.name || e}`, 'err', 5000);
    return false;
  }
}

let lastDeleted = null;
export async function removeClip(id) {
  lastDeleted = (await listClips()).find((c) => c.id === id) || null;
  await deleteClip(id);
  notify(null);
}
/** Put back the clip deleted last (for "Ember, undo"). */
export async function restoreDeleted() {
  if (!lastDeleted) return false;
  await saveClip(lastDeleted);
  lastDeleted = null;
  notify(null);
  return true;
}
export const hasDeleted = () => !!lastDeleted;

/** Voice actions on take n (1 = newest) of an item, or of all clips when itemId is null. */
export async function clipAction(itemId, action, n = 1) {
  const clip = (await listClips(itemId || undefined))[n - 1];
  if (!clip) { toast(n > 1 ? `No recording ${n}` : 'No recordings yet', 'err'); return false; }
  if (action === 'delete') {
    await removeClip(clip.id);
    toast(`Deleted recording ${n} · “Ember, undo” brings it back`, 'ok', 4000);
  } else if (action === 'save') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(clip.blob);
    a.download = clipFileName(clip);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  return true;
}

// ---- playback (for "Ember, listen") -------------------------------------------------

let player = null, playerUrl = null;
export async function playNth(itemId, n = 1) {
  let clip = (await listClips(itemId || undefined))[n - 1];
  if (!clip && itemId && n === 1) clip = (await listClips())[0];
  if (!clip) return null;
  stopPlayback();
  playerUrl = URL.createObjectURL(clip.blob);
  player = new Audio(playerUrl);
  player.onended = stopPlayback;
  await player.play().catch(() => {});
  return clip;
}
export const playing = () => !!player && !player.paused;
export function playerCommand(action) {
  if (!player) return false;
  if (action === 'pause') player.pause(); else player.play();
  return true;
}
export function stopPlayback() {
  if (!player) return false;
  player.pause();
  URL.revokeObjectURL(playerUrl);
  player = null; playerUrl = null;
  return true;
}

// ---- helpers ------------------------------------------------------------------------

export function fmtDur(ms) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function clipFileName(c) {
  const d = new Date(c.date);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const ext = /mp4/.test(c.mime) ? 'm4a' : /ogg/.test(c.mime) ? 'ogg' : 'webm';
  return `${(c.item || 'Ember').replace(/[\\/:*?"<>|]+/g, ' ').trim()} ${stamp}.${ext}`;
}

/** Render a clip list into ul (audio players, save, delete). Returns a cleanup that frees the URLs. */
export function renderClips(ul, clips, { showItem = false, esc }) {
  ul.querySelectorAll('audio').forEach((a) => URL.revokeObjectURL(a.src));
  if (!clips.length) { ul.innerHTML = '<li class="empty">No recordings yet</li>'; return; }
  ul.innerHTML = clips.map((c, i) => {
    const d = new Date(c.date);
    const when = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return `<li data-id="${c.id}">
      <div class="rmeta"><i class="cn">${i + 1}</i>${showItem ? (c.itemId ? `<a href="#/item/${encodeURIComponent(c.itemId)}" dir="auto">${esc(c.item)}</a>` : `<b>${esc(c.item)}</b>`) : ''}<span>${esc(when)} · ${fmtDur(c.ms)}</span>
        <a class="rsave" download="${esc(clipFileName(c))}" aria-label="Save a copy">⤓</a><button class="rdel" aria-label="Delete">×</button></div>
      <audio controls preload="metadata"></audio></li>`;
  }).join('');
  ul.querySelectorAll('li[data-id]').forEach((li) => {
    const c = clips.find((x) => x.id === li.dataset.id);
    const url = URL.createObjectURL(c.blob);
    li.querySelector('audio').src = url;
    li.querySelector('.rsave').href = url;
  });
}
export function freeClips(ul) { ul.querySelectorAll('audio').forEach((a) => URL.revokeObjectURL(a.src)); }
