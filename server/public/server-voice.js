'use strict';
// One cancellable Sarvam player/recorder shared by all pages. Keys stay on the server.
(() => {
  let ready, playback = null, activeRecorder = null, generation = 0, speed = 1;
  const available = () => ready || (ready = fetch('/api/demo-info').then(r => r.json()).then(d => Boolean(d.serverVoice)).catch(() => false));
  function chunks(text, limit = 480) {
    const result = []; let rest = String(text || '').trim();
    while (rest.length) {
      let end = Math.min(limit, rest.length);
      if (end < rest.length) { const space = rest.lastIndexOf(' ', end); if (space > limit / 2) end = space; }
      result.push(rest.slice(0, end)); rest = rest.slice(end).trimStart();
    }
    return result;
  }
  function stop() {
    generation++;
    if (playback) { playback.abort.abort(); playback.audio?.pause(); playback.finish?.(false); playback = null; }
  }
  async function speak(text, lang, { endpoint = '/api/farmer-voice', translate = false } = {}) {
    stop(); const run = generation;
    if (!(await available()) || run !== generation) return false;
    const state = { abort:new AbortController() }; playback = state;
    try {
      // Gapless: while one piece plays, the next one is already downloading.
      const parts = chunks(text);
      const load = part => fetch(endpoint, { method:'POST', headers:{'Content-Type':'application/json','X-Bimasathi-Actor':document.body.dataset.mode || ''},
        body:JSON.stringify({ text:part, language:lang, translate }), signal:state.abort.signal }).then(r => r.ok ? r.blob() : null).catch(() => null);
      let next = parts.length ? load(parts[0]) : null;
      for (let i = 0; i < parts.length; i++) {
        const blob = await next; if (run !== generation) return true;
        if (!blob) return false;
        next = i + 1 < parts.length ? load(parts[i + 1]) : null;
        const part = parts[i], url = URL.createObjectURL(blob);
        try {
          const ok = await new Promise(resolve => {
            let done = false,timer; const finish = ok => { if (!done) { done = true;clearTimeout(timer); state.finish = null; resolve(ok); } };
            timer=setTimeout(()=>finish(false),10000+part.length*250);
            state.finish = finish; state.audio = new Audio(url); state.audio.playbackRate = speed;
            state.audio.onended = () => finish(true); state.audio.onerror = () => finish(false);
            Promise.resolve(state.audio.play()).catch(() => finish(false));
          });
          if (!ok) return run !== generation;
        } finally { state.audio?.pause(); URL.revokeObjectURL(url); }
      }
      return true;
    } catch { return run !== generation; }
    finally { if (playback === state) playback = null; }
  }
  class Recognition {
    constructor() { this.lang = 'unknown'; this.endpoint = '/api/farmer-transcribe'; this.cancelled = false; }
    async start() {
      activeRecorder?.abort(); stop(); activeRecorder = this; this.cancelled = false; this.parts = [];
      window.dispatchEvent(new CustomEvent('bimasathi:recording', {detail:{controller:this}}));
      try {
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('MIC_UNAVAILABLE');
        this.stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
        if (this.cancelled) { this.release(); return; }
        const type = ['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported(t));
        this.recorder = new MediaRecorder(this.stream, type ? {mimeType:type} : {});
        this.recorder.ondataavailable = e => { if (e.data.size) this.parts.push(e.data); };
        this.recorder.onerror = () => this.fail('RECORDING_FAILED');
        this.recorder.onstop = () => this.transcribe();
        this.recorder.start(250); this.onstart?.(); this.startedAt = Date.now();
        this.timer = setTimeout(() => this.stop(), 170000);
        try {
          const Context = window.AudioContext || window.webkitAudioContext;
          this.context = new Context(); this.analyser = this.context.createAnalyser();
          this.context.createMediaStreamSource(this.stream).connect(this.analyser);
          const values = new Uint8Array(this.analyser.fftSize); let lastSpeech = 0;
          this.vad = setInterval(() => {
            this.analyser.getByteTimeDomainData(values);
            const rms = Math.sqrt(values.reduce((sum,n) => sum + ((n-128)/128)**2,0)/values.length);
            if (rms > .018) lastSpeech = Date.now();
            if (lastSpeech && Date.now()-lastSpeech > 1600 && Date.now()-this.startedAt > 1200) this.stop();
          },150);
        } catch { /* Manual finish and the duration limit remain available. */ }
      } catch (e) { this.fail(e.name === 'NotAllowedError' ? 'not-allowed' : e.message); }
    }
    release() { clearTimeout(this.timer); clearInterval(this.vad); this.context?.close().catch(()=>{}); this.context=null; this.stream?.getTracks().forEach(t=>t.stop()); this.stream=null; }
    stop() { if (this.recorder?.state === 'recording') { this.recorder.stop(); this.release(); } }
    abort() { this.cancelled=true; this.abortRequest?.abort(); if(this.recorder?.state==='recording')this.recorder.stop(); this.release(); this.end(); }
    end() { if(this.ended)return;this.ended=true;if(activeRecorder===this)activeRecorder=null;this.onend?.(); }
    fail(error) { if(this.cancelled)return;this.cancelled=true;this.abortRequest?.abort();this.release();this.onerror?.({error});this.end(); }
    async transcribe() {
      this.release(); if (this.cancelled) return;
      this.abortRequest = new AbortController();
      try {
        const blob = new Blob(this.parts,{type:this.recorder.mimeType}); if(!blob.size)throw new Error('EMPTY_AUDIO');
        const r = await fetch(this.endpoint, { method:'POST', headers:{'Content-Type':blob.type || 'application/octet-stream','X-Bimasathi-Actor':document.body.dataset.mode || ''}, body:blob, signal:this.abortRequest.signal });
        const data = await r.json(); if(!r.ok)throw new Error(data.error || 'VOICE_UNAVAILABLE');
        if(this.cancelled)return;
        if(typeof data.text!=='string'||!data.text.trim())throw new Error('EMPTY_TRANSCRIPT');
        const result=[{transcript:data.text.trim(),confidence:1}]; result.isFinal=true;
        this.onresult?.({results:[result],language:data.language});
      } catch(e) { if(!this.cancelled)this.onerror?.({error:e.message}); }
      finally { this.end(); }
    }
  }
  window.BimaVoice = { speak,stop,available,chunks,Recognition,stopRecording:()=>activeRecorder?.abort(),
    get recording(){return Boolean(activeRecorder);},
    setSpeed(value){ speed=Math.max(.6,Math.min(1.25,value));if(playback?.audio)playback.audio.playbackRate=speed; } };
  window.addEventListener('pagehide',()=>{stop();activeRecorder?.abort();});
  window.addEventListener('online',()=>{ready=null;});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){stop();activeRecorder?.abort();}});
})();
