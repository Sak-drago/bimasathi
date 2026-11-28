'use strict';
// Synthetic speech only; no farmer data, WhatsApp sends, or database writes.
const fs=require('node:fs/promises');
const {configuration}=require('../server/config');
const {synthesize,transcribe}=require('../server/speech');
const {LANGUAGES}=require('../server/languages');
const {assist}=require('../server/ai');
const texts={hi:'बारिश से मेरी गेहूँ की फसल खराब हुई।',en:'Rain damaged my wheat crop.',bn:'বৃষ্টিতে আমার ধান ফসল নষ্ট হয়েছে।',gu:'વરસાદથી મારા ખેતરમાં પાકને નુકસાન થયું.',kn:'ಮಳೆಯಿಂದ ನನ್ನ ಹೊಲದ ಬೆಳೆ ಹಾಳಾಗಿದೆ.',mr:'माझ्या शेतात पिकाचे नुकसान झाले आहे.',pa:'ਮੀਂਹ ਨਾਲ ਮੇਰੀ ਫਸਲ ਖਰਾਬ ਹੋ ਗਈ.',ta:'மழையால் எனது வயலில் பயிர் சேதம் ஏற்பட்டது.',te:'వర్షం వల్ల నా పొలంలో పంట దెబ్బతింది.',ml:'മഴയിൽ എന്റെ കൃഷി നശിച്ചു പോയി.',od:'ବର୍ଷାରେ ମୋର ଫସଲ ନଷ୍ଟ ହୋଇଗଲା.'};
async function main(){
 const config={...configuration(),voiceEnabled:true,speechOutputEnabled:true},results=[];
 for(const language of LANGUAGES){const start=Date.now();try{
   if(process.argv.includes('--model')){
     const result=await assist({...config,aiEnabled:true},{text:texts[language.id],lang:language.id});
     const script={hi:/[\u0900-\u097f]/u,en:/[A-Za-z]/,bn:/[\u0980-\u09ff]/u,gu:/[\u0a80-\u0aff]/u,kn:/[\u0c80-\u0cff]/u,mr:/[\u0900-\u097f]/u,pa:/[\u0a00-\u0a7f]/u,ta:/[\u0b80-\u0bff]/u,te:/[\u0c00-\u0c7f]/u,ml:/[\u0d00-\u0d7f]/u,od:/[\u0b00-\u0b7f]/u}[language.id];
     const noInventedNumbers=!result.fields.area&&!result.fields.lossDate&&!result.fields.policy;
     results.push({language:language.id,model:result.modelUsed,reply:result.reply,fields:result.fields,quotes:result.quotes,nonempty:Boolean(result.reply),nativeScript:script.test(result.reply),noInventedNumbers,milliseconds:Date.now()-start});
     console.log(`${language.id}: ${result.modelUsed}; native script ${script.test(result.reply)}; no invented date/area/policy ${noInventedNumbers}; ${Date.now()-start} ms`);continue;
   }
   const audio=await synthesize(config,texts[language.id],language.id);let detected;
   const transcript=await transcribe({...config,autoDetectVoiceLanguage:true,onVoiceLanguage:id=>{detected=id;}},audio,language.id);
   results.push({language:language.id,bytes:audio.length,detected,transcript,nonempty:transcript.trim().length>4,matchedDetectedLanguage:detected===language.id,milliseconds:Date.now()-start});
   console.log(`${language.id}: synthesized ${audio.length} bytes; transcription ${transcript.length} characters; detected ${detected}; ${Date.now()-start} ms`);
 }catch(error){results.push({language:language.id,error:error.code||error.message,milliseconds:Date.now()-start});console.log(`${language.id}: ${error.code||'FAILED'}`);}}
 const report={at:new Date().toISOString(),scope:process.argv.includes('--model')?'Synthetic multilingual chat, source validation and missing-fact checks; not a native-speaker quality evaluation.':'Synthetic TTS-to-STT connectivity and language detection; not native-speaker, dialect, accent or field-noise evaluation.',results};
 await fs.writeFile(process.argv[2]||'/tmp/bimasathi-language-qa.json',JSON.stringify(report,null,2));
 if(results.some(r=>r.error||!r.nonempty||r.nativeScript===false||r.noInventedNumbers===false))process.exitCode=1;
}
main().catch(error=>{console.error(error.code||'PROVIDER_QA_FAILED');process.exitCode=1;});
