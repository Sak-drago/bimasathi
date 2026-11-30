'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {LANGUAGES}=require('./languages');
const {cleanDictation,requestWords}=require('./commands');
const ws=require('./workspace');
const dictionaries=new Map();
const labelAliases={'Crop photos':'Crop photograph','Choose proof type':'Choose file purpose','Repeat question':'Repeat','Download claim form':'Download PDF','Choose option':'Choose an action'};
function label(text,lang){if(lang==='en')return text;if(!dictionaries.has(lang)){try{dictionaries.set(lang,JSON.parse(fs.readFileSync(path.join(__dirname,'public/locales',`${lang}.json`),'utf8')));}catch{return text;}}return dictionaries.get(lang)[text] || dictionaries.get(lang)[labelAliases[text]] || text;}
function fit(text,maximum){const value=String(text);if(value.length<=maximum)return value;let result='';for(const item of new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value)){if((result+item.segment).length>maximum-1)return result+'…';result+=item.segment;}return result;}
function stepAction(id){
    return /^(?:CLAIM (?:TEMPLATE|INSURER|PROFILE|ANSWER|SKIP|EDIT|FIELD|COPY|PROOF|PROOFS|REVIEW|NEXT|BACK|CONFIRM)\b|UPLOAD\s|CLASSIFY\s|NEW$)/iu.test(id);
}
const selectedStep=input=>input.match(/^STEP ([a-f0-9]{64}) (.+)$/u);
const rows=(items,{prompt='Choose an action',button='Open menu'}={})=>({kind:'list',prompt,button,rows:items.map(([id,title])=>({id,title}))});
const navigation=[
    ['MENU','Main menu','Open menu'],['MENU 2','More actions','Back to more actions'],['MENU 3','More settings'],
    ['NEW','New claim'],['CONTINUE CLAIM','Continue claim','Continue my claim','Continue this claim','Resume my claim'],
    ['CLAIM RESUME','Continue form','Start claim form','Resume claim form'],['CLAIM REPEAT','Repeat current step','Repeat question'],
    ['STATUS','Case status'],['CASES','Your cases'],['LANGUAGES','Change language'],['HUMAN','Get human help'],
    ['CAPTURE','Camera task'],['PORTAL','Open website','Open case website'],['EVIDENCE','Saved evidence'],
    ['POLICY','Policy information'],['APPEAL','Appeals'],['CHECKLIST','Preparation checklist'],['STOP','Stop replies'],
];
function navigationAction(input,lang){
    const spoken=requestWords(input).toLowerCase();
    return navigation.find(([, ...titles])=>titles.some(title=>spoken===title.toLowerCase()||
        spoken===cleanDictation(label(title,lang)).toLowerCase()))?.[0];
}
async function interaction(client,{actor,claim,input,reply,aiSuggestionId,uploadedEvidenceNumber}){
    const command=cleanDictation(input).toUpperCase();
    if(command==='STOP')return;
    if(uploadedEvidenceNumber)return rows([['crop_photo','Crop photograph'],['identity','Identity proof'],['crop_proof','Crop proof'],['land_record','Land record'],['policy','Policy document'],['receipt','Receipt'],['other','Other document']].map(([purpose,title])=>[`CLASSIFY ${uploadedEvidenceNumber} ${purpose}`,title]));
    if(/^LANGUAGES(?: 2)?$/.test(command)){
        const page=command.endsWith(' 2')?LANGUAGES.slice(9):LANGUAGES.slice(0,9);
        return rows([...page.map(l=>[`LANGUAGE ${l.id}`,l.name]),command.endsWith(' 2')?['LANGUAGES','Back']:['LANGUAGES 2','More languages']]);
    }
    if(aiSuggestionId&&/ACCEPT AI/.test(reply))return {kind:'buttons',prompt:'Review details',buttons:[{id:`ACCEPT AI ${aiSuggestionId}`,title:'Accept details'},{id:`REJECT AI ${aiSuggestionId}`,title:'Discard'},{id:'FORM',title:'Fill details'}]};
    if(['MENU','MAIN MENU','HELP','BIMASATHI','LOSS'].includes(command)){
        const owns=claim.farmer_phone===actor.id;
        return rows([
            ['NEW','New claim'],['CONTINUE CLAIM','Continue claim'],
            ...(owns&&claim.status!=='Closed'?[['PROOFS','Photos and proof']]:[]),
            ['DOCUMENTS','Documents'],['STATUS','Case status'],['CASES','Your cases'],['LANGUAGES','Change language'],
            ['HUMAN','Get human help'],['MENU 2','More actions']
        ],{prompt:'Main menu',button:'Main menu'});
    }
    if(command==='MENU 2')return rows([['CHECKLIST','Preparation checklist'],['TASKS','Tasks'],['CAPTURE','Camera task'],['PREFERENCES','Privacy and notifications'],['NEW','New claim'],['APPEAL','Appeals'],['MENU 3','More settings'],['MENU','Main menu']],{prompt:'More actions',button:'More actions'});
    if(command==='MENU 3')return rows([['PERMISSIONS','Permissions'],['SURVEY','Survey'],['PAYMENT','Payment'],['SIMPLER','Simpler explanation'],['STOP','Stop replies'],['MENU 2','Back to more actions'],['MENU','Main menu']],{prompt:'More settings',button:'More settings'});
    if(command==='EDIT')return rows([['EDIT crop','Crop'],['EDIT village','Village'],['EDIT date','Loss date'],['EDIT area','Affected area'],['EDIT policy','Policy document'],['REVIEW','Review details'],['MENU','Back']]);
    if(command==='DOCUMENTS')return rows([['CLAIM DOWNLOAD','Download claim form'],['PREPARATION PACK','Preparation pack'],['POLICY','Policy information'],['EVIDENCE','Saved evidence'],['MENU','Main menu']],{prompt:'Documents',button:'Choose document'});
    if(command==='PROOFS')return rows([['UPLOAD crop_photo','Upload crop photo'],['UPLOAD identity','Identity proof'],['UPLOAD crop_proof','Crop proof'],['UPLOAD land_record','Land record'],['UPLOAD policy','Policy document'],['UPLOAD receipt','Receipt'],['EVIDENCE','Photos and proof'],['MENU','Back']]);
    if(claim?.step==='review'&&claim.farmer_phone===actor.id&&['REVIEW','FORM','ACCEPT AI','UNKNOWN'].some(v=>command.startsWith(v))){
        const proposal=await ws.preview(client,actor,claim.id,'confirm',{});
        return {kind:'buttons',prompt:'Review details',buttons:[{id:`APPROVE ACTION ${proposal.id}`,title:'Confirm details'},{id:'EDIT',title:'Keep editing'},{id:'MENU',title:'Open menu'}]};
    }
    if(claim?.step==='policy')return {kind:'buttons',prompt:'Your next step',buttons:[{id:'UNKNOWN',title:'Policy unknown'},{id:'PROOFS',title:'Photos and proof'},{id:'MENU',title:'Open menu'}]};
    if(await require('./claim-form').getForm(client,claim.id))return {kind:'buttons',prompt:'Choose a next step',
        buttons:[{id:'CLAIM RESUME',title:'Continue form'},{id:'MENU',title:'Main menu'}]};
    return {kind:'buttons',prompt:'Your next step',buttons:[{id:'FORM',title:'Fill details'},{id:'PROOFS',title:'Photos and proof'},{id:'MENU',title:'Main menu'}]};
}
function payload(interactive,text,lang,revision){
    const translate=text=>label(text,lang);
    if(!interactive)return;
    const body={text:fit(text || translate(interactive.prompt),1024)};
    const ids=id=>revision&&stepAction(id)?`STEP ${revision} ${id}`:id;
    const titles=(items,limit)=>{
        const labels=items.map(item=>fit(translate(item.title),limit));
        return items.map(({id},i)=>({id:ids(id),title:labels.indexOf(labels[i])===labels.lastIndexOf(labels[i])
            ?labels[i]:fit(`${i+1}. ${labels[i]}`,limit)}));
    };
    if(interactive.kind==='buttons')return {type:'button',body,action:{buttons:titles(interactive.buttons.slice(0,3),20).map(reply=>({type:'reply',reply}))}};
    return {type:'list',body,action:{button:fit(translate(interactive.button),20),sections:[{title:fit(translate(interactive.prompt),24),rows:titles(interactive.rows.slice(0,10),24)}]}};
}
module.exports={interaction,payload,label,fit,rows,stepAction,selectedStep,navigationAction};
