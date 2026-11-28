'use strict';
// Final script validation of generated interface labels; sends application copy only.
const fs=require('node:fs'),path=require('node:path');
const {LANGUAGES}=require('../server/languages'),{configuration}=require('../server/config'),{localize,generate}=require('../server/ai');
const scripts={hi:/[\u0900-\u097f]/u,mr:/[\u0900-\u097f]/u,bn:/[\u0980-\u09ff]/u,gu:/[\u0a80-\u0aff]/u,kn:/[\u0c80-\u0cff]/u,pa:/[\u0a00-\u0a7f]/u,ta:/[\u0b80-\u0bff]/u,te:/[\u0c00-\u0c7f]/u,ml:/[\u0d00-\u0d7f]/u,od:/[\u0b00-\u0b7f]/u};
const reserved=/^(?:[A-Z_]+|BimaSathi|WhatsApp|English|Ctrl K|Enter|Escape|AbortError|TypeError|use strict|Self-hosted PostgreSQL|2d)$/;
function requiresScript(key){return /^[A-Za-z][A-Za-z ]/u.test(key)&&!/[=\[\]#]/u.test(key)&&!reserved.test(key)&&!/^M\d|^[A-Z]+\d/.test(key);}
async function main(){const config={...configuration(),aiEnabled:true},root=path.resolve(__dirname,'..'),cacheFile=path.join(root,'.tools/locale-build-cache.json'),cache=JSON.parse(fs.readFileSync(cacheFile));let total=0;const failures=[];
 for(const lang of LANGUAGES.filter(l=>l.id!=='en')){
  const file=path.join(root,'server/public/locales',lang.id+'.json'),dictionary=JSON.parse(fs.readFileSync(file));
  const overrides=require('../server/locale-overrides.json')[lang.id]||{};Object.assign(dictionary,overrides);Object.assign(cache[lang.id],overrides);fs.writeFileSync(file,JSON.stringify(dictionary));fs.writeFileSync(cacheFile,JSON.stringify(cache));
  const pending=Object.keys(dictionary).filter(key=>requiresScript(key)&&!scripts[lang.id].test(dictionary[key]));
  console.log(lang.id+': '+pending.length+' labels need native-script repair');
  for(const key of pending){let text;
   for(let attempt=0;attempt<3;attempt++){
    try{if(attempt===0)text=await localize(config,key,lang.id);
    else{const result=await generate(config,{system:'Translate the supplied interface text into '+lang.english+' using the '+lang.name+' writing system. Return the actual translation, never a locale code, English paraphrase or translation-key placeholder. This is a crop-insurance assistance app for farmers. Preserve numeric quantities, URLs and BimaSathi. Return JSON with text only.',parts:[{text:key}],schema:{type:'object',properties:{text:{type:'string'}},required:['text']},maximum:2048});text=result.text;}
    }catch(error){if(!/^AI_|SARVAM_CHAT_(?:408|429|5\d\d|UNAVAILABLE)/u.test(error.code||''))throw error;continue;}
    const numbers=value=>(require('../server/locale-values').digits(value).match(/\d+(?:[.,:/-]\d+)*/g)||[]).sort().join('|');
    if(typeof text==='string'&&scripts[lang.id].test(text)&&numbers(key)===numbers(text))break;text=undefined;
   }
   if(typeof text!=='string'||!scripts[lang.id].test(text)){failures.push({language:lang.id,key});continue;}
   dictionary[key]=text;cache[lang.id][key]=text;fs.writeFileSync(file,JSON.stringify(dictionary));fs.writeFileSync(cacheFile,JSON.stringify(cache));total++;
  }
 }
 console.log('Repaired '+total+' interface labels. Native-speaker meaning review is still required.');
 fs.writeFileSync(path.join(root,'.tools/locale-repair-failures.json'),JSON.stringify(failures,null,2));if(failures.length){console.log('Labels requiring manual correction: '+failures.length);process.exitCode=1;}
}
main().catch(error=>{console.error('Locale repair failed:',error.code||error.message);process.exitCode=1;});
