'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { transcribeWav, convertAudio, wavDuration, retryableVoiceError, voiceFailureReply, WISPR_URL } = require('../voice');

function pcm(seconds = 0.1, rate = 16000, channels = 1) {
    const samples = Math.floor(seconds * rate);
    const wav = Buffer.alloc(44 + samples * channels * 2);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(channels, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * channels * 2, 28);
    wav.writeUInt16LE(channels * 2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    return wav;
}

test('Wispr receives PCM WAV, Bearer auth and mixed Hindi/English domain context only at its official endpoint', async () => {
    const wav = pcm();
    const transcript = await transcribeWav({ wisprKey: 'synthetic-test-key', wisprUrl: 'https://attacker.test' }, wav, 'hi', async (url, options) => {
        assert.equal(url, WISPR_URL);
        assert.equal(options.headers.Authorization, 'Bearer synthetic-test-key');
        assert.equal(options.redirect, 'error');
        const body = JSON.parse(options.body);
        assert.deepEqual(body.language, ['hi', 'en']);
        assert.ok(body.context.dictionary_context.includes('PMFBY'));
        assert.deepEqual(Buffer.from(body.audio, 'base64'), wav);
        assert.equal(body.context.user_identifier, undefined);
        return new Response(JSON.stringify({ text: '  मेरा क्लेम दिखाओ।  ', detected_language: 'hi' }));
    });
    assert.equal(transcript, 'मेरा क्लेम दिखाओ।');
});

test('invalid/overlong recordings and empty transcripts cannot turn into successful dictation', async () => {
    assert.throws(() => wavDuration(Buffer.from('not a wav')), { code: 'AUDIO_FORMAT' });
    assert.throws(() => wavDuration(pcm(181)), { code: 'WISPR_AUDIO_TOO_LONG' });
    assert.throws(() => wavDuration(pcm(0.1, 48000, 2)), { code: 'AUDIO_FORMAT' });
    let called = false;
    await assert.rejects(transcribeWav({ wisprKey: '' }, pcm(), 'hi', async () => { called = true; }), { code: 'WISPR_NOT_CONFIGURED' });
    assert.equal(called, false);
    await assert.rejects(transcribeWav({ wisprKey: 'synthetic' }, pcm(), 'hi', async () => new Response('{"text":"  "}')), { code: 'WISPR_EMPTY_TRANSCRIPT' });
});

test('Wispr failures expose safe codes and only temporary failures are retried', async () => {
    await assert.rejects(transcribeWav({ wisprKey: 'synthetic' }, pcm(), 'en', async () => new Response('secret-provider-error', { status: 401 })), error => {
        assert.equal(error.code, 'WISPR_401'); assert.doesNotMatch(error.message, /secret-provider/); return true;
    });
    for (const code of ['WISPR_429', 'WISPR_503', 'WISPR_UNAVAILABLE']) assert.equal(retryableVoiceError(code), true);
    for (const code of ['WISPR_401', 'WISPR_403', 'WISPR_AUDIO_TOO_LONG', 'WISPR_EMPTY_TRANSCRIPT']) assert.equal(retryableVoiceError(code), false);
    assert.match(voiceFailureReply('WISPR_AUDIO_TOO_LONG', 'en'), /not changed/);
});

test('real FFmpeg conversion produces valid mono 16kHz WAV', { skip: process.env.RUN_AUDIO_TESTS !== '1' }, async () => {
    const wav = await convertAudio({ ffmpegPath: 'ffmpeg' }, pcm(0.25, 48000, 2));
    assert.equal(wavDuration(wav), 0.25);
    await assert.rejects(convertAudio({ ffmpegPath: 'ffmpeg' }, Buffer.from('corrupt-media')), { code: 'AUDIO_PROCESSING_FAILED' });
});
