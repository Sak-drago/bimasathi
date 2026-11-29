'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {LANGUAGES}=require('./languages');
const ws=require('./workspace');
const dictionaries=new Map();
const labelAliases={'Crop photos':'Crop photograph','Choose proof type':'Choose file purpose','Repeat question':'Repeat','Download claim form':'Download PDF','Choose option':'Choose an action'};
function label(text,lang){if(lang==='en')return text;if(!dictionaries.has(lang)){try{dictionaries.set(lang,JSON.parse(fs.readFileSync(path.join(__dirname,'public/locales',`${lang}.json`),'utf8')));}catch{return text;}}return dictionaries.get(lang)[text] || dictionaries.get(lang)[labelAliases[text]] || text;}
function fit(text,maximum){let result='';for(const item of new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(String(text))){if((result+item.segment).length>maximum-1)return result+'…';result+=item.segment;}return result;}
async function interaction(client,{actor,claim,input,reply,aiSuggestionId,uploadedEvidenceNumber}){
    const command=String(input||'').trim().toUpperCase();
    if(command==='STOP')return;
    const rows=items=>({kind:'list',prompt:'Choose an action',button:'Open menu',rows:items.map(([id,title])=>({id,title}))});
    if(uploadedEvidenceNumber)return rows([['crop_photo','Crop photograph'],['identity','Identity proof'],['crop_proof','Crop proof'],['land_record','Land record'],['policy','Policy document'],['receipt','Receipt'],['other','Other document']].map(([purpose,title])=>[`CLASSIFY ${uploadedEvidenceNumber} ${purpose}`,title]));
    if(/^LANGUAGES(?: 2)?$/.test(command)){
        const page=command.endsWith(' 2')?LANGUAGES.slice(9):LANGUAGES.slice(0,9);
        return rows([...page.map(l=>[`LANGUAGE ${l.id}`,l.name]),command.endsWith(' 2')?['LANGUAGES','Back']:['LANGUAGES 2','More languages']]);
    }
    if(aiSuggestionId&&/ACCEPT AI/.test(reply))return {kind:'buttons',prompt:'Review details',buttons:[{id:`ACCEPT AI ${aiSuggestionId}`,title:'Accept details'},{id:`REJECT AI ${aiSuggestionId}`,title:'Discard'},{id:'FORM',title:'Fill details'}]};
    if(command==='MENU'||command==='HELP'||command==='BIMASATHI'||command==='LOSS')return rows([
        ['FORM','Start or resume form'],['PROOFS','Photos and proof'],['CLAIM DOWNLOAD','Download claim form'],...(claim.farmer_phone===actor.id?[['PORTAL','Open website']]:[]),['LANGUAGES','Change language'],['HUMAN','Get human help'],['MENU 2','More actions']]);
    if(command==='MENU 2')return rows([['CHECKLIST','Preparation checklist'],['DOCUMENTS','Documents'],['TASKS','Tasks'],['PREFERENCES','Privacy and notifications'],['CASES','Your cases'],['NEW','New case'],['STATUS','Case status'],['APPEAL','Appeals'],['MENU 3','Help and settings'],['MENU','Back']]);
    if(command==='MENU 3')return rows([['PERMISSIONS','Permissions'],['CAPTURE','Camera task'],['SURVEY','Survey'],['PAYMENT','Payment'],['REPEAT','Repeat'],['SIMPLER','Simpler explanation'],['STOP','Stop replies'],['MENU','Back']]);
    if(command==='EDIT')return rows([['EDIT crop','Crop'],['EDIT village','Village'],['EDIT date','Loss date'],['EDIT area','Affected area'],['EDIT policy','Policy document'],['REVIEW','Review details'],['MENU','Back']]);
    if(command==='DOCUMENTS')return rows([['CLAIM DOWNLOAD','Download claim form'],['PREPARATION PACK','Preparation pack'],['POLICY','Policy document'],['EVIDENCE','Photos and proof'],['MENU','Back']]);
    if(command==='PROOFS')return rows([['UPLOAD crop_photo','Upload crop photo'],['UPLOAD identity','Identity proof'],['UPLOAD crop_proof','Crop proof'],['UPLOAD land_record','Land record'],['UPLOAD policy','Policy document'],['UPLOAD receipt','Receipt'],['EVIDENCE','Photos and proof'],['MENU','Back']]);
    if(claim?.step==='review'&&claim.farmer_phone===actor.id&&['REVIEW','FORM','ACCEPT AI','UNKNOWN'].some(v=>command.startsWith(v))){
        const proposal=await ws.preview(client,actor,claim.id,'confirm',{});
        return {kind:'buttons',prompt:'Review details',buttons:[{id:`APPROVE ACTION ${proposal.id}`,title:'Confirm details'},{id:'EDIT',title:'Keep editing'},{id:'MENU',title:'Open menu'}]};
    }
    if(claim?.step==='policy')return {kind:'buttons',prompt:'Your next step',buttons:[{id:'UNKNOWN',title:'Policy unknown'},{id:'PROOFS',title:'Photos and proof'},{id:'MENU',title:'Open menu'}]};
    return {kind:'buttons',prompt:'Your next step',buttons:[{id:'FORM',title:'Fill details'},{id:'PROOFS',title:'Photos and proof'},{id:'MENU',title:'Open menu'}]};
}
function payload(interactive,text,lang){
    const translate=text=>label(text,lang);
    if(!interactive)return;
    const body={text:fit(text || translate(interactive.prompt),1024)};
    if(interactive.kind==='buttons')return {type:'button',body,action:{buttons:interactive.buttons.slice(0,3).map(b=>({type:'reply',reply:{id:b.id,title:fit(translate(b.title),20)}}))}};
    return {type:'list',body,action:{button:fit(translate(interactive.button),20),sections:[{title:fit(translate(interactive.prompt),24),rows:interactive.rows.slice(0,10).map(r=>({id:r.id,title:fit(translate(r.title),24)}))}]}};
}
module.exports={interaction,payload,label,fit};
