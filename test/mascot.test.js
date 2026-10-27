const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { mascot } = load(['src/shared/mascot.js']).TM;

test('the mascot draws every mood, and falls back to calm', () => {
  for (const mood of ['calm', 'sleepy', 'happy', 'hmm', 'alarm']) {
    const svg = mascot(mood, { size: 50 });
    assert.match(svg, new RegExp(`class="mascot mood-${mood}"`));
    assert.match(svg, /width="50" height="50"/);
  }
  assert.match(mascot('nope'), /<ellipse cx="40" cy="52"/);
});

test('the mascot has no text, so the card reads the same to tests and screen readers', () => {
  for (const mood of ['calm', 'sleepy', 'happy', 'hmm', 'alarm']) {
    const svg = mascot(mood);
    assert.equal(svg.replace(/<[^>]+>/g, '').trim(), '');
    assert.match(svg, /aria-hidden="true"/);
  }
  assert.match(mascot('calm', { label: 'Till Morning "Mo"' }), /role="img" aria-label="Till Morning &quot;Mo&quot;"/);
});

test('each drawing gets its own gradient id', () => {
  const a = mascot().match(/id="(tmm\d+)"/)[1];
  const b = mascot().match(/id="(tmm\d+)"/)[1];
  assert.notEqual(a, b);
});
