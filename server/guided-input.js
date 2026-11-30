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
function formStory(text,lang){
    const value=String(text || '').trim();
    if(!/(?:\b(?:damage[d]?|destroyed|flattened|flooded|crop loss|loss date|hailstorm|hail)\b|नुकसान|बर्बाद|ओलावृष्टि)/iu.test(value) ||
        U.tokens(value).length<8 || /[?？]|\b(?:not|never|either|or|maybe|instead)\b|नहीं|या तो/iu.test(value))return null;
    const {parseDate,parseField}=require('./forms/fields');
    const named=value.match(/(?:^|[.!।]\s*)(?:my name is|मेरा नाम)\s+([^,.!।;]*?)(?=\s+(?:and|on)\b|[,!.।;]|$)/iu)?.[1];
    const farmer_name=named&&parseField({key:'farmer_name',type:'text'},named);
    const loss=value.replace(/^(?:my name is|मेरा नाम)\s+[^.!।;]+[.!।;]\s*/iu,'');
    const found=U.parse(loss,{lex,lang});
    const amounts=U.tokens(loss).filter(word=>Object.values(lex.units).some(unit=>unit.words.some(alias=>word===alias||word===alias+'s')));
    const area=found.area?.acres!=null&&amounts.length===1
        ? {value:found.area.n,unit:found.area.unit==='acre'?'acres':'hectares'} : null;
    const dateParts=[...loss.matchAll(/\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/\d{4}\b|\d{1,2}(?:st|nd|rd|th)?\s+[\p{L}\p{M}]{3,20}\s*,?\s+\d{4}/gu)];
    const loss_date=dateParts.length===1?parseDate(dateParts[0][0].replace(/,/g,''),'loss_date'):null;
    // Keep the exact phrase before "village". The general parser can pick
    // the following district when both labels occur in the same sentence.
    const village=loss.match(/\b(?:in|at|near)\s+([\p{L}\p{M}][\p{L}\p{M} .'-]{0,42}?)\s+village\b/iu)?.[1];
    const land_district=loss.match(/\bvillage\s*,\s*([\p{L}\p{M}][\p{L}\p{M} .'-]{0,42}?)\s+district\b/iu)?.[1];
    const land_state=loss.match(/\bdistrict\s*,\s*([\p{L}\p{M}][\p{L}\p{M} '-]{0,42})(?=[.!।;]|$)/iu)?.[1];
    const cropMatches=Object.keys(lex.crops).filter(key=>U.parse(loss,{lex:{...lex,crops:{[key]:lex.crops[key]}},lang}).crop);
    const crop_name=cropMatches.length===1?found.crop:null;
    const loss_event_summary=/\b(?:damaged|destroyed|flattened|flooded|loss)\b|नुकसान|बर्बाद/iu.test(loss)?parseField({key:'loss_event_summary',type:'text'},loss):null;
    const values={farmer_name,crop_name,loss_date,affected_area:area,village,land_village:village,land_district,land_state,loss_event_summary};
    if(found.cause==='hail'||found.cause==='flood')values.loss_cause_primary=found.cause==='hail'?'hailstorm':'inundation';
    if([farmer_name,crop_name,loss_date,area,village].filter(Boolean).length<2)return null;
    return Object.fromEntries(Object.entries(values).filter(([,entry])=>entry));
}
function looksLikeFormStory(text,lang){
    if(U.tokens(text).length<7)return false;
    const found=U.parse(text,{lex,lang});
    return Boolean(
        (found.crop&&(found.area||found.cause||found.date||found.village)) ||
        /\b(?:damaged|destroyed|crop loss|loss date|flooded|flattened)\b|नुकसान|बर्बाद|ओलावृष्टि/iu.test(text)
    );
}
module.exports={guidedInput,formStory,looksLikeFormStory};
