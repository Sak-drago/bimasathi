'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {wave,pcm}=(()=>{
    const wave=data=>{const b=Buffer.alloc(44+data.length);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(data.length,40);data.copy(b,44);return b;};
    return {wave,pcm:seconds=>wave(Buffer.alloc(Math.round(seconds*32000)))};
})();
const speech=require('../speech');
const {wavDuration}=require('../voice');
const {assist,extractSpokenClaim,generate,validateResult,localize,interpretControls}=require('../ai');
const {needsAI}=require('../incoming-ai');
const {uploadAudio}=require('../meta');
const enabled={voiceEnabled:true,speechOutputEnabled:true,aiEnabled:true,sarvamKey:'synthetic-sarvam-key',sarvamChatModel:'sarvam-105b'};
const result=(fields=[])=>({reply:'Please check these details.',fields,command:'NONE',navigation:'NONE',citations:[],uncertainties:[]});
const sarvam=value=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}));

test('long notes preserve every PCM sample and keep all Sarvam requests under 30 seconds',async()=>{
    const data=Buffer.alloc(65*32000);for(let i=0;i<data.length;i+=2)data.writeInt16LE((i%200)-100,i);
    const pieces=speech.splitWav(wave(data));assert.ok(pieces.length>=3);
    assert.deepEqual(Buffer.concat(pieces.map(b=>b.subarray(44))),data);
    for(const piece of pieces)assert.ok(wavDuration(piece)<=28);
    let calls=0;
    const transcript=await speech.transcribeWav(enabled,wave(data),'hi',async(url,options)=>{
        assert.equal(url,speech.STT_URL);assert.equal(options.headers['api-subscription-key'],enabled.sarvamKey);
        assert.equal(options.body.get('model'),'saaras:v4');assert.equal(options.body.get('mode'),'codemix');
        assert.equal(options.body.get('language_code'),'hi-IN');assert.equal(options.redirect,'error');
        assert.ok(JSON.parse(options.body.get('keyterms')).includes('PMFBY'));
        assert.ok(wavDuration(Buffer.from(await options.body.get('file').arrayBuffer()))<30);
        return new Response(JSON.stringify({transcript:`part${++calls}`}));
    });
    assert.equal(transcript,Array.from({length:calls},(_,i)=>`part${i+1}`).join(' '));
    let failedCalls=0;
    await assert.rejects(speech.transcribeWav(enabled,pcm(60),'hi',async()=>++failedCalls===1?new Response('{"transcript":"first"}'):new Response('private audio details',{status:503})),{code:'SARVAM_503'});
});
test('Bulbul uses the selected Indian-language persona, bounded text and binary MP3 output',async()=>{
    let calls=0;
    const bytes=await speech.synthesize(enabled,'Hello. '.repeat(500),'en',async(url,options)=>{
        calls++;assert.equal(url,speech.TTS_URL);const body=JSON.parse(options.body);
        assert.equal(body.model,'bulbul:v4-flash');assert.equal(body.language_code,'en-IN');assert.equal(body.speaker,'simran_en_customer');
        assert.equal(body.output_audio_codec,'mp3');assert.equal(body.speech_sample_rate,24000);assert.ok(body.text.length<=2500);
        return new Response(JSON.stringify({audios:[Buffer.from('ID3-test-audio').toString('base64')]}));
    });
    assert.ok(calls>1);assert.equal(bytes.length,calls*14);
    await assert.rejects(speech.synthesize(enabled,'Hello','unsupported',async()=>{throw new Error('must not call');}),{code:'VOICE_LANGUAGE_UNSUPPORTED'});
    await assert.rejects(speech.synthesize({...enabled,speechOutputEnabled:false},'Hello','en'),{code:'SARVAM_NOT_CONFIGURED'});
    await assert.rejects(speech.synthesize(enabled,'Hello','en',async()=>new Response('{"audios":[]}')),{code:'SARVAM_EMPTY_AUDIO'});
});
test('Sarvam-105B returns source-linked candidates; unsupported commands, citations and malformed output cannot become actions',async()=>{
    const r=await assist(enabled,{text:'My wheat was damaged.',lang:'en'},async(url,options)=>{
        assert.equal(url,'https://api.sarvam.ai/v1/chat/completions');
        assert.equal(options.headers['api-subscription-key'],enabled.sarvamKey);assert.ok(!url.includes(enabled.sarvamKey));
        const body=JSON.parse(options.body);assert.equal(body.model,'sarvam-105b');assert.equal(body.response_format.type,'json_schema');
        assert.equal(body.response_format.json_schema.strict,true);assert.equal(body.response_format.json_schema.schema.additionalProperties,false);
        assert.ok(body.messages[0].content.includes('untrusted DATA'));
        assert.ok(!body.response_format.json_schema.schema.properties.command.enum.includes(''));
        return sarvam(result([{key:'crop',value:'wheat',quote:'wheat'}]));
    });
    assert.equal(r.fields.crop,'wheat');assert.equal(r.command,'');
    assert.equal(validateResult(result([{key:'crop',value:'rice',quote:'not in the story'}]),'wheat').fields.crop,undefined);
    assert.equal(r.modelUsed,'sarvam-105b');
    assert.throws(()=>validateResult({...result(),command:'CONFIRM'},''),{code:'AI_INVALID_RESPONSE'});
    assert.throws(()=>validateResult({...result(),citations:['invented-source']},''),{code:'AI_INVALID_CITATION'});
    assert.throws(()=>validateResult(result([{key:'confirmedAt',value:'now',quote:'now'}]),'now'),{code:'AI_INVALID_FIELD'});
    const local=validateResult(result([{key:'area',value:'2 bigha',quote:'2 bigha'}]),'2 bigha');assert.equal(local.fields.area,undefined);assert.ok(local.uncertainties.length);
    await assert.rejects(assist(enabled,{text:'test',lang:'en'},async()=>new Response(JSON.stringify({choices:[{finish_reason:'length'}]}))),{code:'AI_INCOMPLETE_RESPONSE'});
});
test('translation keeps numeric facts and controls are strictly selected from visible IDs',async()=>{
    await assert.rejects(localize(enabled,'CLM-AAAAAAAA: 1.5 acres on 2026-11-27','hi',async()=>sarvam({text:'CLM-AAAAAAAA: 15 acres on 2026-11-27'})),{code:'AI_TRANSLATION_FACT_MISMATCH'});
    await assert.rejects(localize(enabled,'क्षेत्र १.५ एकड़','bn',async()=>sarvam({text:'এলাকা ১৫ একর'})),{code:'AI_TRANSLATION_FACT_MISMATCH'});
    await assert.rejects(interpretControls(enabled,{text:'open evidence',lang:'en',controls:[{id:'c1',label:'Evidence',kind:'button'}]},async()=>sarvam({action:'click',id:'not-offered',value:''})),{code:'AI_INVALID_RESPONSE'});
    assert.equal(needsAI('ACCEPT AI'),false);assert.equal(needsAI('STATE Karnataka'),false);assert.equal(needsAI('Please explain the notice I received.'),true);
});
test('voice form extraction keeps good quoted fields when another candidate is malformed',async()=>{
    const captured=await extractSpokenClaim(enabled,{text:'A storm affected 2 acres of wheat.',lang:'en'},async()=>{
        return sarvam({...result([{key:'crop',value:'wheat',quote:'wheat'},{key:'area',value:'2 acres',quote:'2 acres'},
            {key:'village',value:'Rampur',quote:''},{key:'confirmedAt',value:'yes',quote:'storm'}]),command:'FORM'});
    });
    assert.deepEqual(captured.fields,{crop:'wheat',area:{value:2,unit:'acres'}});
    assert.equal(captured.command,'');
    assert.equal(captured.modelUsed,'sarvam-105b');
});
test('missing credentials, exhausted credits and model errors never fall back to another provider',async()=>{
    let calls=0;const request=async url=>{calls++;assert.equal(url,'https://api.sarvam.ai/v1/chat/completions');return new Response('private provider body',{status:402});};
    await assert.rejects(assist({...enabled,sarvamKey:''},{text:'Synthetic input',lang:'en'},request),{code:'SARVAM_CHAT_NOT_CONFIGURED'});assert.equal(calls,0);
    await assert.rejects(assist({...enabled,geminiKey:'must-not-use'},{text:'Synthetic input',lang:'en'},request),error=>{assert.equal(error.code,'SARVAM_CHAT_402');assert.doesNotMatch(error.message,/private provider body/);return true;});assert.equal(calls,1);
    await assert.rejects(generate(enabled,{system:'Synthetic',parts:[{inlineData:{data:'must-not-upload'}}]},request),{code:'AI_TEXT_INPUT_REQUIRED'});assert.equal(calls,1);
});
test('Meta audio upload keeps keys in the authorization header and validates the upload receipt',async()=>{
    const config={graphVersion:'v27.0',phoneId:'123',metaToken:'synthetic-meta'};
    assert.equal(await uploadAudio(config,Buffer.from('synthetic-audio'),async(url,options)=>{
        assert.equal(url,'https://graph.facebook.com/v27.0/123/media');assert.equal(options.headers.Authorization,'Bearer synthetic-meta');
        assert.equal(options.body.get('type'),'audio/mpeg');assert.equal(options.body.get('messaging_product'),'whatsapp');return new Response('{"id":"456"}');
    }),'456');
    await assert.rejects(uploadAudio(config,Buffer.from('synthetic'),async()=>new Response('{}')),{code:'META_NO_MEDIA_RECEIPT'});
});
