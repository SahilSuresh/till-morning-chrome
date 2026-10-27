// A note from calm you (as in the iPhone app): up to 20 seconds of your own voice, recorded here and
// kept on this computer only (chrome.storage.local). The checkout card shows it with a play button.
const $ = (id) => document.getElementById(id);
const MAX = 20;
// Words to steady you at checkout. Short enough to say in one breath, firm, and never a telling-off.
const IDEAS = [
  'Stay strong. You don’t need this tonight.',
  'You said you’d sleep on it. So sleep on it.',
  'Remember what you’re saving for. Is this it?',
  'You’ve said no before. You can say it again.',
  'If you still want it tomorrow, it’ll still be there.',
  'Future you is the one who pays for this.',
];
const RING = 2 * Math.PI * 64;
const BARS = Array.from({ length: 32 }, (_, i) => 0.3 + 0.7 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)));

let saved = null; // the note in storage
let draft = null; // what the player plays: { blob } for a new recording, or { data } for the saved one
let text = '';
let rec = null; // { recorder, started } while recording
let audio = null;

for (const h of BARS) {
  const bar = document.createElement('i');
  bar.style.height = `${Math.round(h * 26)}px`;
  $('wave').append(bar);
}
const progress = (p) => [...$('wave').children].forEach((bar, i) => bar.classList.toggle('played', i < Math.round(p * BARS.length)));

function renderIdeas() {
  $('ideas').replaceChildren(...IDEAS.map((idea) => {
    const b = document.createElement('button');
    b.className = 'idea';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(text === idea));
    b.textContent = idea;
    b.addEventListener('click', () => {
      text = text === idea ? '' : idea;
      $('own').value = '';
      $('saved').textContent = '';
      renderIdeas();
      render();
    });
    return b;
  }));
}

// Your own words instead of one of the ideas.
$('own').addEventListener('input', () => {
  text = $('own').value.replace(/\s+/g, ' ').trim();
  $('saved').textContent = '';
  renderIdeas();
  render();
});

const changed = () => !!draft && (!saved || !!draft.blob || text !== (saved.text || ''));
function render() {
  const on = !!rec;
  $('rec').classList.toggle('on', on);
  $('rec').setAttribute('aria-label', on ? 'Stop recording' : 'Record');
  if (!on) $('state').textContent = draft ? 'Recorded. Tap to record again.' : 'Tap to record';
  $('hint').textContent = on ? 'Tap again to stop' : `Up to ${MAX} seconds`;
  $('player').hidden = !draft || on;
  if (draft) {
    $('ptext').textContent = text ? `“${text}”` : 'Your note';
    $('psecs').textContent = `0:${String(draft.secs).padStart(2, '0')}`;
  }
  $('say').hidden = !text;
  $('say').innerHTML = text ? `<small>Say</small>“${text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])}”` : '';
  $('save').disabled = on || !changed();
  $('delete').hidden = !saved;
}

// ---- Record -------------------------------------------------------------------------------------
function micOff(e) {
  $('micoff').hidden = false;
  $('micoff').textContent = e && e.name === 'NotFoundError'
    ? 'No microphone found. Plug one in, or use a headset, then try again.'
    : 'The microphone is off for Till Morning. Click the icon at the left of the address bar, turn on Microphone, then try again.';
}

function tick() {
  if (!rec) return;
  const ms = Date.now() - rec.started;
  if (ms >= MAX * 1000) return stop(); // notes stay short: recording stops by itself after 20 seconds
  $('used').style.strokeDashoffset = String(RING * (1 - ms / (MAX * 1000)));
  $('state').textContent = `Recording… ${Math.max(0, MAX - Math.floor(ms / 1000))} s left`;
  setTimeout(tick, 200);
}

async function start() {
  $('micoff').hidden = true;
  $('saved').textContent = '';
  stopPlaying();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    return micOff(e);
  }
  const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
  const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 });
  const chunks = [];
  const started = Date.now();
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    draft = { blob, mime: blob.type, secs: Math.min(MAX, Math.max(1, Math.round((Date.now() - started) / 1000))) };
    rec = null;
    render();
  };
  recorder.start(250);
  rec = { recorder, started };
  $('used').style.strokeDashoffset = String(RING);
  render();
  tick();
}

function stop() {
  if (rec && rec.recorder.state !== 'inactive') rec.recorder.stop();
}

$('rec').addEventListener('click', () => (rec ? stop() : start()));

// ---- Play ---------------------------------------------------------------------------------------
function stopPlaying() {
  if (!audio) return;
  audio.pause();
  if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
  audio = null;
  $('play').classList.remove('playing');
  $('play').setAttribute('aria-label', 'Play your note');
  progress(0);
}

$('play').addEventListener('click', () => {
  if (audio) return stopPlaying();
  audio = new Audio(draft.blob ? URL.createObjectURL(draft.blob) : `data:${draft.mime};base64,${draft.data}`);
  audio.addEventListener('timeupdate', () => audio && progress(Math.min(1, audio.currentTime / draft.secs)));
  audio.addEventListener('ended', stopPlaying);
  $('play').classList.add('playing');
  $('play').setAttribute('aria-label', 'Pause your note');
  audio.play().catch(stopPlaying);
});

// ---- Save and delete ----------------------------------------------------------------------------
const base64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });

$('save').addEventListener('click', async () => {
  if (!draft || rec) return;
  const data = draft.blob ? await base64(draft.blob) : draft.data;
  const note = { data, mime: draft.mime, secs: draft.secs, text, at: Date.now() };
  await chrome.storage.local.set({ note });
  stopPlaying();
  saved = note;
  draft = { data, mime: note.mime, secs: note.secs };
  $('saved').textContent = 'Saved. Your note is on the checkout card now.';
  render();
});

$('delete').addEventListener('click', async () => {
  if (!confirm('Delete your note? It won’t be on the checkout card any more.')) return;
  stopPlaying();
  await chrome.storage.local.remove('note');
  saved = null;
  draft = null;
  text = '';
  $('own').value = '';
  $('saved').textContent = 'Deleted.';
  renderIdeas();
  render();
});

chrome.storage.local.get('note').then(({ note }) => {
  if (note && note.data) {
    saved = note;
    draft = { data: note.data, mime: note.mime, secs: note.secs };
    text = note.text || '';
    if (text && !IDEAS.includes(text)) $('own').value = text;
  }
  renderIdeas();
  render();
});
