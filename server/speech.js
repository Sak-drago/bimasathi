'use strict';
const { convertAudio, wavDuration } = require('./voice');
const { language, LANGUAGES } = require('./languages');
const { providerJson, failure } = require('./provider-http');
const STT_URL = 'https://api.sarvam.ai/speech-to-text';
const TTS_URL = 'https://api.sarvam.ai/text-to-speech';
const TERMS = ['BimaSathi', 'PMFBY', 'khasra', 'kharif', 'rabi', 'hectare', 'bigha', 'fasal', 'बीमा', 'फसल'];

function pcmData(wav) {
    wavDuration(wav);
    for (let offset = 12; offset + 8 <= wav.length;) {
        const size = wav.readUInt32LE(offset + 4);
        if (wav.toString('ascii', offset, offset + 4) === 'data') return wav.subarray(offset + 8, offset + 8 + size);
        offset += 8 + size + size % 2;
    }
    throw failure('AUDIO_FORMAT');
}
function wave(data) {
    const out = Buffer.alloc(44 + data.length);
    out.write('RIFF'); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8);
    out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
    out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
    out.write('data', 36); out.writeUInt32LE(data.length, 40); data.copy(out, 44); return out;
}
function splitWav(wav) {
    const data = pcmData(wav), pieces = []; let start = 0;
    while (start < data.length) {
        let end = Math.min(data.length, start + 28 * 32000);
        const hardEnd=end;
        if (end < data.length) {
            // Prefer a quiet 100 ms boundary in the last four seconds. Every sample
            // is retained exactly once, including recordings with no detected silence.
            let best = Infinity;
            for (let pos = start + 24 * 32000; pos <= hardEnd - 3200; pos += 1600) {
                let energy = 0;
                for (let j = pos; j < pos + 3200; j += 2) energy += Math.abs(data.readInt16LE(j));
                if (energy < best) { best = energy; end = pos + 1600; }
            }
        }
        pieces.push(wave(data.subarray(start, end))); start = end;
    }
    return pieces;
}
async function transcribeWav(config, wav, lang = 'hi', request = fetch, hints = []) {
    if (!config.voiceEnabled || !config.sarvamKey?.trim()) throw failure('SARVAM_NOT_CONFIGURED');
    const selected = language(lang); if (!selected) throw failure('VOICE_LANGUAGE_UNSUPPORTED');
    const parts = splitWav(wav), transcripts = [], detected=[];
    for (const part of parts) {
        const body = new FormData(); body.set('file', new Blob([part], { type: 'audio/wav' }), 'voice.wav');
        body.set('model', 'saaras:v4'); body.set('mode', 'codemix'); body.set('language_code', config.autoDetectVoiceLanguage?'unknown':selected.code);
        body.set('keyterms', JSON.stringify([...new Set([...TERMS, ...hints])].filter(x => typeof x === 'string' && x.length <= 64).slice(0, 50)));
        const data = await providerJson(request, STT_URL, { method: 'POST', headers: { 'api-subscription-key': config.sarvamKey.trim() }, body }, 'SARVAM');
        if (typeof data.transcript !== 'string' || !data.transcript.trim()) throw failure('SARVAM_EMPTY_TRANSCRIPT');
        transcripts.push(data.transcript.trim());
        if(data.language_code)detected.push(data.language_code);
    }
    const text = transcripts.join(' ');
    if (text.length > 12000) throw failure('SARVAM_TRANSCRIPT_SIZE');
    if(config.autoDetectVoiceLanguage&&detected.length){
        const counts=new Map();for(const code of detected)counts.set(code,(counts.get(code)||0)+1);
        const chosen=language([...counts].sort((a,b)=>b[1]-a[1])[0][0]);
        if(!chosen)throw failure('VOICE_LANGUAGE_UNSUPPORTED');
        config.onVoiceLanguage?.(chosen.id);
    }
    return text;
}
async function transcribe(config, audio, lang = 'hi', hints = [], request = fetch) {
    try { return await transcribeWav(config, await convertAudio(config, audio), lang, request, hints); }
    catch (error) { if (error.code === 'WISPR_AUDIO_TOO_LONG') throw failure('AUDIO_TOO_LONG'); throw error; }
}
function speechParts(text) {
    const value = String(text || '').trim();
    if (!value || value.length > 12000) throw failure('SPEECH_TEXT_SIZE');
    const parts = []; let remaining = value;
    while (remaining.length > 2300) {
        const boundary = Math.max(remaining.lastIndexOf('\n', 2300), remaining.lastIndexOf('।', 2300), remaining.lastIndexOf('. ', 2300), remaining.lastIndexOf(' ', 2300));
        const cut = boundary > 1000 ? boundary + 1 : 2300;
        parts.push(remaining.slice(0, cut)); remaining = remaining.slice(cut);
    }
    if (remaining.trim()) parts.push(remaining); return parts;
}
async function synthesize(config, text, lang = 'hi', request = fetch) {
    if (!config.speechOutputEnabled || !config.sarvamKey?.trim()) throw failure('SARVAM_NOT_CONFIGURED');
    const selected = language(lang); if (!selected) throw failure('VOICE_LANGUAGE_UNSUPPORTED');
    const chunks = [];
    for (const part of speechParts(text)) {
        const data = await providerJson(request, TTS_URL, { method: 'POST', headers: { 'api-subscription-key': config.sarvamKey.trim(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: part, language_code: selected.code, model: 'bulbul:v4-flash',
                speaker: config.sarvamSpeakers?.[selected.id] || selected.speaker, pace: 0.9, temperature: 0.2,
                enable_preprocessing: true, speech_sample_rate: 24000, output_audio_codec: 'mp3',
                ...(config.sarvamDictionaryId ? { dict_id: config.sarvamDictionaryId } : {}) }) }, 'SARVAM', 12 * 1024 * 1024);
        if (!Array.isArray(data.audios) || !data.audios.length) throw failure('SARVAM_EMPTY_AUDIO');
        for (const item of data.audios) {
            if (typeof item !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(item)) throw failure('SARVAM_INVALID_AUDIO');
            const bytes = Buffer.from(item, 'base64'); if (!bytes.length) throw failure('SARVAM_EMPTY_AUDIO'); chunks.push(bytes);
        }
    }
    const audio = Buffer.concat(chunks);
    if (audio.length > 15 * 1024 * 1024) throw failure('SPEECH_AUDIO_SIZE');
    return audio;
}
function retryableVoiceError(code = '') { return /^(SARVAM|WISPR)_(UNAVAILABLE|408|429|5\d\d)$/.test(code); }
function voiceFailureReply(code, lang = 'hi') {
    if (['AUDIO_TOO_LONG', 'WISPR_AUDIO_TOO_LONG'].includes(code)) return lang === 'en'
        ? 'Please send a voice note shorter than three minutes. No case details were changed.'
        : 'कृपया तीन मिनट से छोटी आवाज़ भेजें। केस की जानकारी नहीं बदली गई है।';
    return lang === 'en' ? 'Voice is temporarily unavailable or the recording was unclear. No case details were changed. Please retry or send text.'
        : 'अभी आवाज़ समझ नहीं आई या सुविधा उपलब्ध नहीं है। केस की जानकारी नहीं बदली गई है। फिर बोलें या लिखकर भेजें।';
}
function capabilities(config) { return { transcription: Boolean(config.voiceEnabled && config.sarvamKey), speechOutput: Boolean(config.speechOutputEnabled && config.sarvamKey),
    ai: Boolean(config.aiEnabled && config.sarvamKey), languages: LANGUAGES.map(({ id, name, english }) => ({ id, name, english })),
    models: { transcription: 'saaras:v4', speechOutput: 'bulbul:v4-flash', reasoning: config.sarvamChatModel || 'sarvam-105b',fallback:'' } }; }
module.exports = { transcribe, transcribeWav, synthesize, splitWav, speechParts, retryableVoiceError, voiceFailureReply, capabilities, STT_URL, TTS_URL };
