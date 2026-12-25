// Spoken command vocabulary and parser.  Text in → {type, ...} out.

export const WAKE = 'ember';

const UNITS = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

const TOPIC_WORDS = {
  songs: 'songs', song: 'songs',
  technique: 'technique',
  fretboard: 'fretboard',
  chords: 'chords', chord: 'chords',
  ear: 'ear', singing: 'ear',
  improvisation: 'improv',
};

const GRADES = { a: 'A', b: 'B', c: 'C', f: 'F', fail: 'F' };

const OTHER_WORDS = [
  'next', 'previous', 'back', 'home', 'menu', 'open', 'close', 'training', 'triads', 'triad',
  'settings', 'history', 'log', 'grade', 'fingers', 'finger', 'pick', 'metronome', 'start', 'stop',
  'faster', 'slower', 'tempo', 'show', 'hide', 'random', 'walk', 'window', 'fret', 'item', 'number',
  'undo', 'cancel', 'never', 'mind', 'roll', 'key', 'interval', 'position', 'progression', 'first',
  'last', 'sync', 'hundred', 'and', 'notes', 'roles', 'string', 'strings', 'set', 'up', 'down', 'by',
  'video', 'watch', 'tabs', 'tab', 'link', 'lesson', 'play', 'pause', 'resume',
  'tuner', 'tune', 'tuning', 'chromatic', 'standard', 'record', 'recording', 'recordings', 'listen',
  'time', 'beat', 'beats', 'accent', 'accents', 'regular', 'silent',
  'help', 'commands', 'louder', 'quieter', 'backup', 'reference', 'higher', 'lower', 'auto', 'move', 'to',
  'edit', 'save', 'add', 'new', 'active', 'repertoire', 'setlist', 'delete',
];

/** Words for a restricted-vocabulary recogniser (plus "[unk]" for everything else). */
export const VOCABULARY = [
  WAKE, ...Object.keys(UNITS), ...Object.keys(TEENS), ...Object.keys(TENS),
  ...Object.keys(TOPIC_WORDS), ...Object.keys(GRADES), ...OTHER_WORDS,
];

const isNum = (w) => w in UNITS || w in TEENS || w in TENS || w === 'hundred' || /^\d+$/.test(w);

/** "one forty five" → 145, "one hundred and twenty" → 120, "two twenty" → 220, "ninety" → 90. */
export function parseNumber(words) {
  let total = 0, cur = 0, seen = false, unitOnly = false;
  for (const w of words) {
    if (/^\d+$/.test(w)) { cur += Number(w); seen = true; continue; }
    if (w === 'and') continue;
    if (w === 'hundred') { total += (cur || 1) * 100; cur = 0; unitOnly = false; seen = true; continue; }
    if (w in TENS || w in TEENS) {
      const v = TENS[w] ?? TEENS[w];
      // "one forty" / "two twenty": a lone leading unit means hundreds
      if (unitOnly && total === 0) { cur = cur * 100 + v; } else cur += v;
      unitOnly = false; seen = true; continue;
    }
    if (w in UNITS) {
      // "one oh five" → 105
      if (UNITS[w] === 0 && unitOnly && total === 0) { cur *= 100; unitOnly = false; seen = true; continue; }
      unitOnly = cur === 0 && total === 0;
      cur += UNITS[w]; seen = true; continue;
    }
  }
  return seen ? total + cur : null;
}

function numberAfter(words, i) {
  const run = [];
  for (let j = i; j < words.length && (isNum(words[j]) || (words[j] === 'and' && run.length)); j++) run.push(words[j]);
  return run.length ? parseNumber(run) : null;
}

const firstNumber = (words) => {
  const i = words.findIndex(isNum);
  return i < 0 ? null : numberAfter(words, i);
};

/** Parse the words after the wake word. */
export function parseCommand(text) {
  let words = String(text).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  // "to" and "two" sound the same: outside "move … to …" it is the number
  if (!words.includes('move')) words = words.map((w) => (w === 'to' ? 'two' : w));
  const has = (...ws) => ws.some((w) => words.includes(w));
  if (!words.length) return null;

  if (has('cancel') || (has('never') && has('mind'))) return { type: 'cancel' };
  if (has('undo')) return { type: 'undo' };
  if (has('sync')) return { type: 'sync' };
  // metronome bar: "three four time", "beat two accent", "accents two one zero one"
  if (has('accents')) {
    const levels = words.slice(words.indexOf('accents') + 1).join(' ').replace(/\d+/g, (d) => [...d].join(' ')).split(' ')
      .filter(isNum).map((w) => (w in UNITS ? UNITS[w] : Number(w)));
    return levels.length && levels.every((v) => v <= 2) ? { type: 'accents', levels } : null;
  }
  if (has('beat')) {
    const [n, lv] = words.slice(words.indexOf('beat') + 1).filter(isNum).map((w) => (w in UNITS ? UNITS[w] : Number(w)));
    const level = has('accent') ? 2 : has('regular') ? 1 : has('silent') ? 0 : lv;
    return n >= 1 && level >= 0 && level <= 2 ? { type: 'accent', beat: n, level } : null;
  }
  const bar = words.join(' ').match(/^(?:metronome )?(three|four|3|4) (?:(?:four|4)(?: time)?|beats)$/);
  if (bar) return { type: 'meter', beats: /three|3/.test(bar[1]) ? 3 : 4 };
  if (has('help', 'commands')) return { type: 'help' };
  if (has('louder', 'quieter')) return { type: 'volume', delta: has('louder') ? 0.1 : -0.1 };
  if (has('backup')) return { type: 'backup' };
  if (has('reference')) {
    const n = firstNumber(words);
    return n ? { type: 'a4', hz: n } : { type: 'a4', delta: has('down', 'lower') ? -1 : 1 };
  }
  if (has('higher', 'lower')) return { type: 'a4', delta: has('higher') ? 1 : -1 };
  if (has('auto')) return { type: 'auto' };
  if (has('move')) { // "move five to two", "move five up/down/first/last"
    const rest = words.slice(words.indexOf('move') + 1);
    let t = rest.indexOf('to');
    if (t < 0) t = rest.indexOf('two', 1); // heard "move five two two"
    const from = firstNumber(t >= 0 ? rest.slice(0, t) : rest);
    let to = t >= 0 ? firstNumber(rest.slice(t + 1)) : null;
    if (has('first')) to = 1;
    if (has('last')) to = -1;
    if (has('up')) to = 'up';
    if (has('down')) to = 'down';
    return from ? { type: 'move', from, to } : null;
  }

  // recorder: "record" toggles, "stop recording", "listen" / "play recording" = last take
  if (has('recordings')) return { type: 'nav', to: 'recordings' };
  if (has('record', 'recording')) {
    const n = firstNumber(words) || 1;
    if (has('delete')) return { type: 'clip', action: 'delete', n };
    if (has('save')) return { type: 'clip', action: 'save', n };
    if (has('stop')) return { type: 'record', on: false };
    if (has('play', 'listen')) return { type: 'playback', n };
    return { type: 'record', on: has('start') ? true : null };
  }
  if (has('listen')) return { type: 'playback', n: firstNumber(words) || 1 };
  if (has('edit')) return { type: 'edit' };
  if (has('save')) return { type: 'save' };
  if (has('add', 'new')) return { type: 'add' };
  if (has('active', 'repertoire')) return { type: 'active', on: has('active') };
  if (has('setlist')) return { type: 'setlist' };

  // links on the open item: "video", "video two", "tabs", "link", "lesson"
  if (has('video', 'watch')) return { type: 'link', kind: 'video', n: firstNumber(words) || 1 };
  if (has('lesson')) return { type: 'link', kind: 'lesson', n: firstNumber(words) || 1 };
  if (has('tabs', 'tab', 'link')) return { type: 'link', kind: 'tabs', n: firstNumber(words) || 1 };
  if (has('play', 'resume')) return { type: 'media', action: 'play' };
  if (has('pause')) return { type: 'media', action: 'pause' };

  if (has('log', 'grade')) {
    const i = words.findIndex((w) => w === 'log' || w === 'grade');
    const rest = words.slice(i + 1);
    const g = rest.find((w) => w in GRADES);
    return {
      type: 'log',
      grade: g ? GRADES[g] : null,
      bpm: firstNumber(rest),
      mode: rest.includes('pick') ? 'P' : (rest.includes('fingers') || rest.includes('finger')) ? 'F' : null,
    };
  }
  if (has('fingers', 'finger')) return { type: 'mode', mode: 'F' };
  if (has('pick') && !has('random')) return { type: 'mode', mode: 'P' };

  if (has('metronome')) {
    const n = firstNumber(words);
    if (n) return { type: 'tempo', bpm: n, start: true };
    if (has('stop')) return { type: 'metronome', on: false };
    if (has('start')) return { type: 'metronome', on: true };
    return { type: 'metronome', on: null };
  }
  if (has('tempo')) {
    const n = firstNumber(words);
    return n ? { type: 'tempo', bpm: n } : null;
  }
  if (has('faster', 'slower')) {
    const n = firstNumber(words) || 5;
    return { type: 'tempoStep', delta: has('faster') ? n : -n };
  }
  if (has('start')) return { type: 'metronome', on: true };
  if (has('stop')) return { type: 'metronome', on: false };

  if (has('random') || has('roll')) {
    if (has('key')) return { type: 'roll', what: 'key' };
    if (has('interval')) return { type: 'roll', what: 'interval' };
    if (has('position')) return { type: 'roll', what: 'position' };
    if (has('progression')) return { type: 'roll', what: 'progression' };
    if (has('triad', 'triads')) return { type: 'nav', to: 'triads', random: true };
    if (has('roll') && !has('random')) return { type: 'nav', to: 'roll' };
    return { type: 'random' };
  }

  if (has('window', 'fret')) {
    const n = firstNumber(words);
    if (n != null) return { type: 'window', start: n };
    if (has('up', 'down')) return { type: 'windowStep', d: has('up') ? 1 : -1 };
    return { type: 'method', method: 'window' };
  }
  if (has('walk')) return { type: 'walk' };
  if (has('show')) return { type: 'show', on: true };
  if (has('hide')) return { type: 'show', on: false };
  if (has('notes')) return { type: 'labels', labels: 'notes' };
  if (has('roles')) return { type: 'labels', labels: 'roles' };
  if (has('string', 'strings')) { // "string set two" (triads) or "string six" (tuner)
    const n = firstNumber(words);
    return { type: 'stringSet', top: n };
  }

  if (has('next')) return { type: 'next' };
  if (has('previous')) return { type: 'prev' };
  if (has('first')) return { type: 'index', n: 1 };
  if (has('last')) return { type: 'index', n: -1 };
  if (has('up')) return { type: 'prev' };
  if (has('down')) return { type: 'next' };

  if (has('home')) return { type: 'nav', to: 'home' };
  if (has('menu')) return { type: 'nav', to: 'menu' };
  if (has('back', 'close')) return { type: 'back' };
  if (has('settings')) return { type: 'nav', to: 'settings' };
  if (has('history')) return { type: 'nav', to: 'history' };
  if (has('chromatic')) return { type: 'tunerMode', mode: 'chromatic' };
  if (has('standard')) return { type: 'tunerMode', mode: 'standard' };
  if (has('tuner', 'tune', 'tuning')) return { type: 'nav', to: 'tuner' };
  if (has('triads', 'triad')) return { type: 'nav', to: 'triads' };
  const topic = words.find((w) => w in TOPIC_WORDS);
  if (topic) {
    const n = firstNumber(words);
    return { type: 'nav', to: 'topic', topic: TOPIC_WORDS[topic], n };
  }

  if (has('open', 'item', 'number')) {
    const n = firstNumber(words);
    return n != null ? { type: 'index', n } : { type: 'open' };
  }
  const n = firstNumber(words);
  if (n != null && words.every((w) => isNum(w) || w === 'and')) return { type: 'index', n };
  return null;
}
