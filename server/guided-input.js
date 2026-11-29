'use strict';
// Shared literal parser, isolated from browser globals. Questions never become field values.
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const sandbox={window:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'public/lang.js'),'utf8'),sandbox);
const lex=sandbox.window.BIMA_LANG.lexicon,U=require('./public/understand');
const {parseArea,normalizeDate}=require('./conversation');
function guidedInput(text,claim,lang='hi'){
    if(claim.chat_state?.flow!=='intake')return {text};
    const en=lang==='en',value=String(text || '').trim();const say=(a,b)=>en?a:b;
    if(U.unknown(value))return claim.step==='policy'?{text:'UNKNOWN'}:{reply:say('That detail remains unknown. It was not guessed. Say HELP, MENU, or provide it later; your draft is saved.','यह जानकारी अज्ञात रहेगी। अनुमान नहीं लगाया गया। HELP या MENU कहें या बाद में जानकारी दें। ड्राफ्ट सुरक्षित है।')};
    const named=U.fieldNamed(value,lex),found=U.parse(value,{lex,lang});
    const correction=/\b(?:change|correct|instead|actually|no|yes)\b|बदलो|सुधार|नहीं/u.test(value.toLowerCase()) || ['review','complete'].includes(claim.step) || claim.chat_state.editField===claim.step;
    if(correction){
        if(found.area?.acres!=null)return {text:`AREA ${found.area.n} ${found.area.unit==='hectare'?'hectares':'acres'}`};
        if(found.crop)return {text:`CROP ${found.crop}`};
        if(found.date?.exactDate)return {text:`DATE ${new Intl.DateTimeFormat('en-CA').format(new Date(found.date.ms))}`};
        if(named==='village'){const village=U.parse(value,{lex,lang,field:'village'}).village;if(village)return {text:`VILLAGE ${village}`};}
        if(claim.chat_state.editField==='village'&&claim.step==='village'&&!/[?？]/u.test(value)){const village=U.parse(value,{lex,lang,field:'village'}).village;if(village)return {text:`VILLAGE ${village}`};}
    }
    if(found.area?.needsUnit)return {reply:say('Please give a verified area in acres or hectares. Local units are not converted.','कृपया सत्यापित क्षेत्र एकड़ या हेक्टेयर में दें। स्थानीय इकाई नहीं बदली जाएगी।')};
    const question=/[?？]|^(?:why|how|what|where|when|can |could |do |does |is |क्या|क्यों|कैसे|कहाँ|कब|எப்படி|ಏಕೆ|ఎలా|എങ്ങനെ|কীভাবে|কেন)/iu.test(value);
    if(question)return {needsAI:true};
    if(claim.step==='area'&&parseArea(value))return {text:value};
    if(claim.step==='date'&&normalizeDate(value))return {text:value};
    if(claim.step==='date'&&!question)return {reply:say('Please give the exact loss date including the year: YYYY-MM-DD. Relative dates remain unconfirmed.','साल सहित नुकसान की सही तारीख YYYY-MM-DD में बताइए। अधूरी तारीख की पुष्टि नहीं हुई है।')};
    if(claim.step==='crop'&&found.crop)return {text:found.crop};
    if(claim.step==='village'&&U.tokens(value).length<=6&&!Object.keys(found).some(k=>k!=='village')&&U.parse(value,{lex,lang,field:'village'}).village)return {text:value};
    if(claim.step==='policy'||claim.step==='story')return {text:value};
    if(/^(?:AREA|DATE|CROP|VILLAGE)\s/iu.test(value))return {text:value};
    if(['review','complete'].includes(claim.step)&&U.tokens(value).length<=3)return {text:value};
    return {needsAI:true};
}
module.exports={guidedInput};
