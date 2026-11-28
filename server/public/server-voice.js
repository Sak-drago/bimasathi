'use strict';
// Plays a line with Sarvam's voice (through our server) when the phone has no voice for the
// language. BimaVoice.speak(text, lang) resolves true once playback ends, or false when the
// server has no key, so callers simply fall back to showing text.
(() => {
  let ready = null, current = null, stopped = false;
  const check = () => ready || (ready = fetch('/api/demo-info').then(r => r.json()).then(d => Boolean(d.serverVoice)).catch(() => false));
  check();
  async function speak(text, lang) {
    if (!(await check())) return false;
    stop(); stopped = false;
    const parts = String(text).slice(0, 2000).split(/(?<=[.?!।॥])\s+/).reduce((acc, p) => {
      const last = acc[acc.length - 1];
      if (last && (last + ' ' + p).length <= 480) acc[acc.length - 1] = last + ' ' + p; else acc.push(p.slice(0, 480));
      return acc;
    }, []);
    for (const part of parts) {
      if (stopped) return true;
      let blob;
      try {
        const r = await fetch('/api/farmer-voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: part, language: lang }) });
        if (r.status === 503) { ready = Promise.resolve(false); return false; }
        if (!r.ok) return false;
        blob = await r.blob();
      } catch { return false; }
      if (stopped) return true;
      const url = URL.createObjectURL(blob);
      const ok = await new Promise(resolve => {
        current = new Audio(url);
        current.onended = () => resolve(true);
        current.onerror = () => resolve(false);
        current.play().catch(() => resolve(false));
      });
      URL.revokeObjectURL(url); current = null;
      if (!ok) return false;
    }
    return true;
  }
  function stop() { stopped = true; if (current) { current.pause(); current = null; } }
  window.BimaVoice = { speak, stop, available: check };
})();
