// The one place that opens the microphone.
// Speech clean-up (noise suppression, echo cancelling, auto gain) chops up a guitar, and on Android it
// can apply to the whole mic: one processed stream spoils every other stream. So while the recorder
// or tuner needs the mic, the voice listener's processed stream is closed and voice is fed the raw one.

const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: 1 };
const SPEECH = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };

const open = (audio) => navigator.mediaDevices.getUserMedia({ audio });
const close = (stream) => stream?.getTracks().forEach((t) => t.stop());

let raw = null, users = 0;            // shared raw stream and how many hold it
let voice = null, speech = null;      // listener {needsStream, pause(), resume(stream), fail(err)} and its stream

// every change runs one at a time, so a raw and a processed stream never overlap
let queue = Promise.resolve();
function serial(fn) {
  const p = queue.then(fn);
  queue = p.catch(() => {});
  return p;
}

function pauseVoice() {
  voice?.pause();
  close(speech);
  speech = null;
}
async function resumeVoice() {
  if (!voice) return;
  try {
    if (!voice.needsStream) { if (!raw) voice.resume(null); return; } // Chrome's engine needs the mic to itself
    if (!raw) speech = await open(SPEECH);
    voice.resume(raw || speech);
  } catch (err) { voice.fail(err); }
}

/** Unprocessed mic stream for music. Pair every success with releaseMic(); don't stop its tracks. */
export const acquireMic = () => serial(async () => {
  if (raw && raw.getAudioTracks()[0]?.readyState === 'ended') { pauseVoice(); raw = null; }
  if (!raw) {
    pauseVoice();
    try { raw = await open(RAW); } finally { await resumeVoice(); }
  }
  users++;
  return raw;
});

export const releaseMic = () => serial(async () => {
  if (!users || --users) return;
  pauseVoice();
  close(raw);
  raw = null;
  await resumeVoice();
});

/** Register the voice listener; it is paused and resumed as the stream underneath changes. */
export const attachVoice = (v) => serial(async () => { pauseVoice(); voice = v; await resumeVoice(); });
export const detachVoice = () => serial(() => { pauseVoice(); voice = null; });

/** True when voice commands can't run because the mic is in use (Chrome online engine only). */
export const voiceHeld = () => !!raw && !!voice && !voice.needsStream;
