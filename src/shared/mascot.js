// The Till Morning mascot, drawn as inline SVG so it shows on any shop page (a shop's image rules
// can't block it) and needs no files. A lime blob with a white sticker edge, as in the iPhone app.
// Moods: calm, sleepy, happy, hmm (over budget), alarm (scam check). No text inside, so screen
// readers and the browser tests read nothing from it.
(function (root) {
  const TM = (root.TM = root.TM || {});
  let n = 0;

  const INK = '#1B2266';
  const eyes = {
    calm: `<ellipse cx="40" cy="52" rx="4.6" ry="6.2" fill="${INK}"/><ellipse cx="60" cy="52" rx="4.6" ry="6.2" fill="${INK}"/>
      <circle cx="41.6" cy="49.6" r="1.6" fill="#fff"/><circle cx="61.6" cy="49.6" r="1.6" fill="#fff"/>
      <path d="M45 62 q5 4 10 0" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`,
    sleepy: `<path d="M34 53 q6 5 12 0 M54 53 q6 5 12 0" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <path d="M46.5 63 q3.5 2.6 7 0" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`,
    happy: `<path d="M34 54 q6 -7 12 0 M54 54 q6 -7 12 0" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M42 61 q8 9 16 0 z" fill="${INK}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
      <path d="M46 64.6 q4 2.6 8 0" fill="none" stroke="#FF8F9E" stroke-width="2.4" stroke-linecap="round"/>`,
    hmm: `<ellipse cx="40" cy="53" rx="4.4" ry="5.6" fill="${INK}"/><ellipse cx="60" cy="53" rx="4.4" ry="5.6" fill="${INK}"/>
      <circle cx="41.4" cy="51" r="1.5" fill="#fff"/><circle cx="61.4" cy="51" r="1.5" fill="#fff"/>
      <path d="M34 45.5 l10 -3.2 M66 45.5 l-10 -3.2" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M44 64 q3 -3 6 0 t6 0" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`,
    alarm: `<circle cx="40" cy="51" r="6.6" fill="#fff" stroke="${INK}" stroke-width="2.4"/><circle cx="60" cy="51" r="6.6" fill="#fff" stroke="${INK}" stroke-width="2.4"/>
      <circle cx="40.6" cy="52" r="3" fill="${INK}"/><circle cx="60.6" cy="52" r="3" fill="${INK}"/>
      <ellipse cx="50" cy="65" rx="3.6" ry="4.4" fill="${INK}"/>
      <path d="M77 30 q4 6 0 9 q-4 -3 0 -9z" fill="#9FD8FF" stroke="#fff" stroke-width="1.2"/>`,
  };
  // Extras around the blob: z's for sleepy, a little stop sign for the scam warning, sparkles when happy.
  const extras = {
    sleepy: `<path d="M70 14 h9 l-9 9.4 h9" fill="none" stroke="#C9D3FF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M83 4 h5 l-5 5.2 h5" fill="none" stroke="#C9D3FF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity=".75"/>`,
    happy: `<path d="M84 18 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill="#FFD46E"/><path d="M12 26 l1.4 3.4 3.4 1.4 -3.4 1.4 -1.4 3.4 -1.4 -3.4 -3.4 -1.4 3.4 -1.4z" fill="#C4B5FD"/>`,
    alarm: `<path d="M88 50 v26" stroke="#fff" stroke-width="5" stroke-linecap="round"/><path d="M88 50 v26" stroke="#9AA0C8" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M81.4 30 h13.2 l9.4 9.4 v13.2 l-9.4 9.4 h-13.2 l-9.4 -9.4 v-13.2z" fill="#FF5A4E" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M88 37 v12" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/><circle cx="88" cy="54.6" r="2.1" fill="#fff"/>`,
    hmm: '<path d="M83 22 q0 -7 6 -7 q6 0 6 6 q0 4 -5 6 v3" fill="none" stroke="#FFD46E" stroke-width="3" stroke-linecap="round"/><circle cx="90" cy="36" r="1.9" fill="#FFD46E"/>',
  };

  function mascot(mood = 'calm', { size = 64, label = '' } = {}) {
    const id = `tmm${(n += 1)}`;
    const face = eyes[mood] || eyes.calm;
    const a11y = label ? `role="img" aria-label="${label.replace(/"/g, '&quot;')}"` : 'aria-hidden="true"';
    return `<svg class="mascot mood-${mood}" viewBox="0 0 100 100" overflow="visible" width="${size}" height="${size}" ${a11y} focusable="false">
      <defs><radialGradient id="${id}" cx="38%" cy="30%" r="75%"><stop offset="0" stop-color="#DDFB86"/><stop offset=".5" stop-color="#A9E83C"/><stop offset="1" stop-color="#78BF1F"/></radialGradient></defs>
      <ellipse cx="50" cy="94" rx="26" ry="4" fill="#020312" opacity=".35"/>
      <g stroke="#fff" stroke-width="6" stroke-linejoin="round">
        <ellipse cx="17" cy="64" rx="7" ry="9.5" transform="rotate(-28 17 64)"/><ellipse cx="83" cy="64" rx="7" ry="9.5" transform="rotate(28 83 64)"/>
        <ellipse cx="39" cy="88" rx="8" ry="5.4"/><ellipse cx="61" cy="88" rx="8" ry="5.4"/>
        <path d="M50 16 C73 16 84 35 84 58 C84 79 70 89 50 89 C30 89 16 79 16 58 C16 35 27 16 50 16 Z"/>
      </g>
      <g fill="url(#${id})" stroke="#5E9B14" stroke-width="1.6">
        <ellipse cx="17" cy="64" rx="7" ry="9.5" transform="rotate(-28 17 64)"/><ellipse cx="83" cy="64" rx="7" ry="9.5" transform="rotate(28 83 64)"/>
        <ellipse cx="39" cy="88" rx="8" ry="5.4"/><ellipse cx="61" cy="88" rx="8" ry="5.4"/>
        <path d="M50 16 C73 16 84 35 84 58 C84 79 70 89 50 89 C30 89 16 79 16 58 C16 35 27 16 50 16 Z"/>
      </g>
      <ellipse cx="36" cy="30" rx="10" ry="6" transform="rotate(-24 36 30)" fill="#fff" opacity=".55"/>
      <ellipse cx="31" cy="62" rx="5.4" ry="3.4" fill="#FF8FA3" opacity=".55"/><ellipse cx="69" cy="62" rx="5.4" ry="3.4" fill="#FF8FA3" opacity=".55"/>
      ${face}${extras[mood] || ''}
    </svg>`;
  }

  TM.mascot = mascot;
})(typeof globalThis !== 'undefined' ? globalThis : this);
