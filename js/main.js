// Ember — shell: router, header, home logo, voice wiring and global commands.

import * as store from './store.js';
import { audioCtx, cue, metronome } from './audio.js';
import { parseCommand } from './commands.js';
import { configureVoice, startVoice, stopVoice, handleText, voiceState } from './voice.js';
import { sync, scheduleSync } from './sync.js';
import { toast, go, esc } from './ui.js';
import { menuView, topicView, itemView, historyView, recordingsView, settingsView, editView } from './views.js';
import { triadsView, rollView } from './triads.js';
import { tunerView } from './tuner.js';
import * as rec from './recorder.js';

const app = document.getElementById('app');
const view = document.getElementById('view');
const header = document.getElementById('hdr');
const home = document.getElementById('home');
const logo = document.getElementById('logo');

let current = null;   // active view controller
let ignited = false;  // audio + voice started (needs one tap on phones)

// ---- routing --------------------------------------------------------------------

const ROUTES = [
  [/^#?\/?$/, () => null],
  [/^#\/menu$/, () => menuView],
  [/^#\/topic\/([^/]+)(?:\/(\d+))?$/, (m) => [topicView, { id: m[1], n: m[2] && Number(m[2]) }]],
  [/^#\/item\/(.+)$/, (m) => [itemView, { id: decodeURIComponent(m[1]) }]],
  [/^#\/edit\/(.+)$/, (m) => [editView, { id: decodeURIComponent(m[1]) }]],
  [/^#\/new\/(.+)$/, (m) => [editView, { topic: m[1] }]],
  [/^#\/triads(?:\/([^?]+))?(?:\?.*)?$/, (m) => [triadsView, { id: m[1] && decodeURIComponent(m[1]) }]],
  [/^#\/roll(?:\/(\w+))?$/, (m) => [rollView, { what: m[1] }]],
  [/^#\/tuner(?:\/(\w+))?$/, (m) => [tunerView, { mode: m[1] }]],
  [/^#\/history$/, () => historyView],
  [/^#\/recordings$/, () => recordingsView],
  [/^#\/settings$/, () => settingsView],
];

function route() {
  current?.cleanup?.();
  current = null;
  view.innerHTML = '';
  const hash = location.hash || '#/';
  let found = null;
  for (const [re, fn] of ROUTES) {
    const m = hash.match(re);
    if (m) { found = fn(m); break; }
  }
  const isHome = !found && /^#?\/?$/.test(hash);
  app.classList.toggle('at-home', isHome);
  if (isHome) return paintHeader();
  if (!found) return go('#/menu');
  const [fn, params] = Array.isArray(found) ? found : [found, {}];
  current = fn(view, params, { restartVoice }) || null;
  paintHeader();
  window.scrollTo(0, 0);
}

function paintHeader() {
  header.querySelector('.title').textContent = current?.title || '';
  header.querySelector('.title').dir = 'auto';
  paintMetroPill();
  paintRecPill();
}

function paintRecPill() {
  const p = header.querySelector('.rpill');
  p.hidden = !rec.recording();
  p.textContent = `● ${rec.fmtDur(rec.elapsed())}`;
}

function paintMetroPill() {
  const p = header.querySelector('.mpill');
  p.hidden = !metronome.running;
  p.textContent = `♩ ${metronome.bpm}`;
}

// ---- home logo ----------------------------------------------------------------------

function setLogoState(st) {
  logo.dataset.state = st;
  document.querySelector('.mic').dataset.state = st;
}

logo.addEventListener('click', () => {
  if (!ignited) return ignite();
  go('#/menu');
});

async function ignite() {
  ignited = true;
  audioCtx();
  cue('wake');
  keepAwake();
  if (store.settings().voice) await restartVoice();
  else setLogoState('lit');
}

async function restartVoice() {
  if (!ignited) return;
  if (!store.settings().voice) { await stopVoice(); setLogoState('lit'); return; }
  await startVoice(store.settings().engine);
}

configureVoice({
  onState(st, detail) {
    setLogoState(st);
    if (st === 'error') toast(`Voice off: ${detail}. Tap the ember for the menu.`, 'err', 5000);
    if (st === 'loading') toast('Lighting up… (first time downloads the speech model)', '', 4000);
  },
  onWake() { cue('wake'); setLogoState('awake'); },
  onHearing() { setLogoState('awake'); },
  onCommand: runCommand,
});

// keep the screen on while Ember is open
let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed / unsupported */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (ignited && (!wakeLock || wakeLock.released)) keepAwake();
    scheduleSync(500);
  }
});

// ---- commands ----------------------------------------------------------------------

let lastLogId = null;
store.onChange(() => scheduleSync());

function runCommand(text) {
  const cmd = parseCommand(text);
  if (!cmd) { cue('error'); toast(`Didn't catch: “${text}”`, 'err'); return false; }
  const ok = execute(cmd);
  if (ok) { cue(cmd.type === 'log' ? 'logged' : 'ok'); if (cmd.type !== 'log') toast(`› ${text}`, 'heard', 1600); }
  else { cue('error'); toast(`Can't do “${text}” here`, 'err'); }
  return ok;
}

// ---- help sheet: "Ember, help" lists what works on this screen ----------------------

const ANYWHERE = [
  'menu · back · home · history · recordings · settings · tuner · triads · roll',
  'songs · technique · fretboard · chords · ear · improvisation — “songs three” opens item 3',
  'metronome · metronome ninety · start · stop · faster · slower · faster ten · tempo 120 · louder · quieter',
  'three four time · four four time · beat two accent / regular / silent · accents two one zero one',
  'record · stop recording · listen',
  'undo · sync · backup · cancel · help',
];
let helpEl = null;
function closeHelp() { helpEl?.remove(); helpEl = null; }
function showHelp() {
  closeHelp();
  const here = current?.voice || ['Say “Ember, menu” to begin'];
  helpEl = document.createElement('div');
  helpEl.className = 'vhelp';
  helpEl.innerHTML = `<div class="sheet"><h3>Say “Ember, …”</h3>
    <h4>${esc(current?.title || 'Here')}</h4><ul>${here.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    <h4>Anywhere</h4><ul>${ANYWHERE.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    <p class="hint">Tap anywhere or say “Ember, close”.</p></div>`;
  helpEl.onclick = closeHelp;
  document.body.append(helpEl);
}

let lastAction = null; // 'log' | 'clip' — what "undo" reverses

function execute(cmd) {
  if (helpEl) {
    closeHelp();
    if (cmd.type === 'back' || cmd.type === 'cancel' || cmd.type === 'help') return true;
  }
  if (cmd.type === 'clip' && cmd.action === 'delete') lastAction = 'clip';
  // the open view gets first say (next/previous/log/show… mean different things per screen)
  if (cmd.type === 'log') {
    if (!current?.itemId || !current.handle(cmd)) return false;
    lastLogId = store.logEntries(current.itemId)[0]?.id;
    lastAction = 'log';
    return true;
  }
  if (current?.handle?.(cmd)) return true;

  switch (cmd.type) {
    case 'cancel': rec.stopPlayback(); return true;
    case 'help': showHelp(); return true;
    case 'volume': {
      const v = Math.round(Math.max(0, Math.min(1, store.settings().clickVolume + cmd.delta)) * 100) / 100;
      store.setSettings({ clickVolume: v });
      current?.refresh?.();
      toast(`Metronome volume ${Math.round(v * 100)}%`, 'ok');
      return true;
    }
    case 'backup': {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([store.exportJSON()], { type: 'application/json' }));
      a.download = `ember-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      return true;
    }
    case 'clip': rec.clipAction(current?.itemId ?? null, cmd.action, cmd.n); return true;
    case 'record':
      rec.toggleRecording({ itemId: current?.itemId ?? null, item: current?.itemId ? current.title : 'Practice session' }, cmd.on);
      return true;
    case 'playback':
      rec.playNth(current?.itemId, cmd.n).then((c) => (c ? toast(`Playing ${c.item} · ${rec.fmtDur(c.ms)}`, 'ok') : toast('No recordings yet', 'err')));
      return true;
    case 'media': return rec.playerCommand(cmd.action);
    case 'nav':
      if (cmd.to === 'home') go('#/');
      else if (cmd.to === 'topic') go(`#/topic/${cmd.topic}${cmd.n ? '/' + cmd.n : ''}`);
      else if (cmd.to === 'triads') go(cmd.random ? `#/triads?r=${Date.now()}` : '#/triads');
      else go(`#/${cmd.to}`);
      return true;
    case 'back': history.back(); return true;
    case 'undo': {
      if (rec.hasDeleted() && lastAction === 'clip') { rec.restoreDeleted(); toast('Recording restored', 'ok'); lastAction = null; return true; }
      const id = lastLogId || store.logEntries()[0]?.id;
      if (!id) return false;
      store.deleteLog(id);
      lastLogId = null;
      toast('Removed the last log entry', 'ok');
      route();
      return true;
    }
    case 'sync': sync().then((r) => toast(r.ok ? 'Synced' : r.error, r.ok ? 'ok' : 'err')); return true;
    case 'roll': go(`#/roll/${cmd.what}`); return true;
    case 'tunerMode': go(`#/tuner/${cmd.mode}`); return true;
    case 'metronome':
      // a plain "stop" with the metronome off stops recording / playback instead
      if (cmd.on === false && !metronome.running) {
        if (rec.recording()) { rec.toggleRecording(null, false); return true; }
        if (rec.stopPlayback()) return true;
      }
      if (cmd.on === null) metronome.toggle(); else if (cmd.on) metronome.start(); else metronome.stop();
      break;
    case 'meter': metronome.setBeats(cmd.beats); break;
    case 'accent':
      if (cmd.beat > metronome.beats) return false;
      metronome.setAccent(cmd.beat - 1, cmd.level);
      break;
    case 'accents':
      if (cmd.levels.length !== metronome.beats) return false;
      metronome.setAccents(cmd.levels);
      break;
    case 'tempo':
      metronome.setBpm(cmd.bpm);
      if (cmd.start) metronome.start();
      break;
    case 'tempoStep':
      metronome.setBpm(metronome.bpm + cmd.delta);
      break;
    case 'random':
      go(`#/topic/${store.TOPICS[Math.floor(Math.random() * 4)].id}`);
      return true;
    default:
      return false;
  }
  // metronome commands land here
  current?.refresh?.();
  paintMetroPill();
  return true;
}

// ---- boot ----------------------------------------------------------------------

header.querySelector('.homebtn').onclick = () => go('#/');
header.querySelector('.mic').onclick = () => { if (!ignited) ignite(); else toast(`Voice: ${voiceState()}`); };
header.querySelector('.mpill').onclick = () => { metronome.stop(); paintMetroPill(); current?.refresh?.(); };
header.querySelector('.rpill').onclick = () => rec.toggleRecording(null, false);
rec.onRecChange(paintRecPill);
window.addEventListener('hashchange', () => { closeHelp(); route(); });
setInterval(() => { paintMetroPill(); paintRecPill(); }, 1000);
setLogoState('cold');
route();
scheduleSync(1500);

// tapping anywhere first also lights Ember (phones need a gesture for audio)
document.addEventListener('pointerdown', () => { if (!ignited && !app.classList.contains('at-home')) ignite(); }, { once: true });

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// test hook: window.ember.say("ember log b one forty")
window.ember = { say: handleText, run: runCommand, store, metronome, esc, rec };
