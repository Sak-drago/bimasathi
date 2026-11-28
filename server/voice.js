'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

const WISPR_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
const MAX_SECONDS = 180;
const DICTIONARY = ['BimaSathi', 'PMFBY', 'khasra', 'kharif', 'rabi', 'hectare', 'bigha', 'gehun', 'dhan', 'fasal'];
const failure = code => Object.assign(new Error('Voice processing could not be completed'), { code });

function wavDuration(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF'
        || buffer.toString('ascii', 8, 12) !== 'WAVE') throw failure('AUDIO_FORMAT');
    let format;
    let length;
    for (let offset = 12; offset + 8 <= buffer.length;) {
        const size = buffer.readUInt32LE(offset + 4);
        const end = offset + 8 + size;
        if (end > buffer.length) throw failure('AUDIO_FORMAT');
        const type = buffer.toString('ascii', offset, offset + 4);
        if (type === 'fmt ' && size >= 16) format = {
            encoding: buffer.readUInt16LE(offset + 8), channels: buffer.readUInt16LE(offset + 10),
            rate: buffer.readUInt32LE(offset + 12), bits: buffer.readUInt16LE(offset + 22),
        };
        if (type === 'data') length = size;
        offset = end + (size % 2);
    }
    if (format?.encoding !== 1 || format.channels !== 1 || format.rate !== 16000 || format.bits !== 16 || !length) {
        throw failure('AUDIO_FORMAT');
    }
    const duration = length / 32000;
    if (duration > MAX_SECONDS) throw failure('WISPR_AUDIO_TOO_LONG');
    return duration;
}

async function convertAudio(config, audio) {
    if (!Buffer.isBuffer(audio) || !audio.length || audio.length > 25 * 1024 * 1024) throw failure('AUDIO_SIZE');
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'bimasathi-voice-'));
    try {
        const source = path.join(folder, 'source');
        const target = path.join(folder, 'voice.wav');
        await fs.writeFile(source, audio, { mode: 0o600 });
        await run(config.ffmpegPath || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', source,
            '-t', String(MAX_SECONDS + 1), '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-y', target],
        { timeout: 45000, windowsHide: true, maxBuffer: 65536 });
        const wav = await fs.readFile(target);
        wavDuration(wav); // Reject overlong notes rather than silently truncating them.
        return wav;
    } catch (error) {
        const code = typeof error.code === 'string' ? error.code : '';
        throw code.startsWith('WISPR_') || code.startsWith('AUDIO_') ? error : failure('AUDIO_PROCESSING_FAILED');
    } finally {
        // Only remove this process's freshly created temporary leaf directory.
        await fs.rm(folder, { recursive: true, force: true });
    }
}

async function transcribeWav(config, wav, language = 'hi', request = fetch) {
    if (!config.wisprKey?.trim()) throw failure('WISPR_NOT_CONFIGURED');
    wavDuration(wav);
    const languageCodes = /^[a-z]{2}$/.test(language) ? [...new Set([language, 'en'])] : ['hi', 'en'];
    let response;
    try {
        response = await request(WISPR_URL, {
            method: 'POST', headers: { Authorization: `Bearer ${config.wisprKey.trim()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ audio: wav.toString('base64'), language: languageCodes,
                context: { app: { name: 'BimaSathi', type: 'ai' }, dictionary_context: DICTIONARY } }),
            signal: AbortSignal.timeout(60000), redirect: 'error',
        });
    } catch { throw failure('WISPR_UNAVAILABLE'); }
    // Never retain the provider's error body: it may contain sensitive data.
    if (!response.ok) throw failure(`WISPR_${response.status}`);
    const data = await response.json().catch(() => null);
    if (typeof data?.text !== 'string' || !data.text.trim()) throw failure('WISPR_EMPTY_TRANSCRIPT');
    if (data.text.length > 12000) throw failure('WISPR_TRANSCRIPT_SIZE');
    return data.text.trim();
}

async function transcribe(config, audio, language = 'hi') {
    if (!config.wisprKey?.trim()) throw failure('WISPR_NOT_CONFIGURED');
    return transcribeWav(config, await convertAudio(config, audio), language);
}

function retryableVoiceError(code) {
    return code === 'WISPR_UNAVAILABLE' || code === 'WISPR_408' || code === 'WISPR_429' || /^WISPR_5\d\d$/.test(code);
}

function voiceFailureReply(code, language = 'hi') {
    const en = language === 'en';
    if (code === 'WISPR_AUDIO_TOO_LONG') return en
        ? 'Please send a voice note shorter than three minutes. This recording has not changed your case.'
        : 'कृपया तीन मिनट से छोटी आवाज़ रिकॉर्ड करके भेजें। इस रिकॉर्डिंग से आपके केस में कोई बदलाव नहीं हुआ है।';
    if (['WISPR_NOT_CONFIGURED', 'WISPR_401', 'WISPR_403'].includes(code)) return en
        ? 'Wispr voice is temporarily unavailable. Your case is saved. You can send text or try voice again later.'
        : 'अभी Wispr से आवाज़ समझने की सुविधा उपलब्ध नहीं है। आपका केस सुरक्षित है। टेक्स्ट भेजें या बाद में आवाज़ से कोशिश करें।';
    return en
        ? 'I could not understand this recording. No case details were changed. Please retry a short voice note or send text.'
        : 'यह रिकॉर्डिंग समझ नहीं आई। केस की जानकारी नहीं बदली गई है। कृपया छोटी आवाज़ दोबारा रिकॉर्ड करें या टेक्स्ट भेजें।';
}

module.exports = { transcribe, transcribeWav, convertAudio, wavDuration, retryableVoiceError, voiceFailureReply, WISPR_URL };
