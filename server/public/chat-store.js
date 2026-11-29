'use strict';
// IndexedDB retains original Blob attachments and retry IDs across reloads.
(() => {
  let opened,session,initializing,flushing;
  const db=()=>opened || (opened=new Promise((resolve,reject)=>{const r=indexedDB.open('bimasathi-cases',1);r.onupgradeneeded=()=>r.result.createObjectStore('items',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(new Error('LOCAL_STORAGE_UNAVAILABLE'));}));
  async function operation(mode,fn){const database=await db();return new Promise((resolve,reject)=>{const tx=database.transaction('items',mode);let value;const r=fn(tx.objectStore('items'));if(r)r.onsuccess=()=>{value=r.result;};tx.oncomplete=()=>resolve(value);tx.onerror=tx.onabort=()=>reject(new Error('LOCAL_SAVE_FAILED'));});}
  const put=value=>operation('readwrite',s=>s.put(value)),get=id=>operation('readonly',s=>s.get(id)),remove=id=>operation('readwrite',s=>s.delete(id));
  async function request(url,body,options={}){const r=await fetch(url,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),...options});const data=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(data.error || 'SAVE_FAILED'),{status:r.status});return data;}
  async function init(){if(initializing)return initializing;initializing=request('/api/chat/session',{}).then(data=>{session=data;try{localStorage.setItem('bimasathi-browser-session',JSON.stringify(data));}catch{}return data;}).catch(error=>{if(!error.status){let cached;try{cached=JSON.parse(localStorage.getItem('bimasathi-browser-session'));}catch{}if(cached?.owner){session={...cached,offline:true};return session;}}throw error;}).finally(()=>{initializing=null;});return initializing;}
  async function photos(draftId){return (await get(`photos:${draftId}`))?.photos || [];}
  async function savePhotos(draftId,list){const old=await photos(draftId);const added=list.map(p=>({id:crypto.randomUUID(),blob:p.blob,kind:p.kind,origin:p.origin,at:p.at,purpose:p.purpose || 'crop_photo'}));const result=[...old,...added];if(result.length>10)throw new Error('TOO_MANY_FILES');await put({id:`photos:${draftId}`,photos:result});return result;}
  function progress(item,state,detail){window.dispatchEvent(new CustomEvent('bimasathi:receipt',{detail:{requestId:item.body.requestId,caseId:item.receipt?.caseId,state,...detail}}));}
  async function deliver(item){
    const actor=await init();if(item.owner!==actor.owner && item.body.caseId!==actor.caseId)throw Object.assign(new Error('SESSION_CHANGED'),{status:401});
    if(actor.offline)throw new Error('OFFLINE');
    if(!item.receipt){progress(item,'sending');item.receipt=await request('/api/chat-reports',item.body);await put(item);}
    for(const photo of item.photos){
      if(photo.evidenceId)continue;progress(item,'uploading',{remaining:item.photos.filter(p=>!p.evidenceId).length});
      const q=new URLSearchParams({requestId:photo.id,purpose:photo.purpose,view:['wide','close','boundary'].includes(photo.kind)?photo.kind:'other',origin:photo.origin || 'gallery',filename:photo.name || 'Farmer evidence'});
      if(photo.origin==='camera')q.set('capturedAt',new Date(photo.at).toISOString());
      const saved=await request(`/api/chat-reports/${item.receipt.caseId}/evidence?${q}`,undefined,{method:'POST',headers:{'Content-Type':photo.blob.type || 'application/octet-stream'},body:photo.blob});
      photo.evidenceId=saved.id;await put(item);
    }
    item.state='received';item.error=null;await put(item);progress(item,'received');
    // Keep receipt + attachment IDs; only discard bytes after a persisted server acknowledgement.
    const receipt={...item.receipt,evidenceIds:item.photos.map(p=>p.evidenceId)};
    item.photos=item.photos.map(({blob,...p})=>p);await put(item);await remove(`photos:${item.draftId}`);return receipt;
  }
  async function send(body,draftId){
    if(!session)await init();let item=await get(`request:${body.requestId}`);
    if(!item){item={id:`request:${body.requestId}`,owner:session.owner,draftId,body,photos:await photos(draftId),state:'queued'};await put(item);}
    try{return await deliver(item);}catch(error){item.error=error.message;item.state=error.status && error.status<500 && error.status!==429?'needs_attention':'queued';await put(item);progress(item,item.receipt?'attachments_pending':item.state,{error:item.error});return {state:item.receipt?'attachments_pending':item.state,caseId:item.receipt?.caseId,error:item.error};}
  }
  async function supersede(requestId){const item=await get(`request:${requestId}`);if(item&&item.state!=='received'){item.state='needs_attention';item.error='DRAFT_CHANGED';await put(item);}}
  async function sendAttachments(caseId,draftId){if(!session)await init();const item={id:'request:'+crypto.randomUUID(),owner:session.owner,draftId,body:{requestId:crypto.randomUUID(),caseId},receipt:{caseId,ref:caseId,state:'received'},photos:await photos(draftId),state:'queued'};item.id='request:'+item.body.requestId;await put(item);try{return await deliver(item);}catch(error){item.error=error.message;await put(item);progress(item,'attachments_pending');return {caseId,state:'attachments_pending'};}}
  async function flush(){if(flushing)return flushing;flushing=(async()=>{if(!navigator.onLine)return;const items=await operation('readonly',s=>s.getAll());if(!items.some(i=>i.id.startsWith('request:')&&!['received','needs_attention'].includes(i.state)))return;try{await init();}catch{return;}for(const item of items){if(!item.id.startsWith('request:')||item.state==='received'||item.state==='needs_attention')continue;try{await deliver(item);}catch(error){item.error=error.message;if(error.status&&error.status<500&&error.status!==429)item.state='needs_attention';await put(item);progress(item,item.receipt?'attachments_pending':item.state,{error:item.error});}}})().finally(()=>{flushing=null;});return flushing;}
  window.BimaChat={init,request,get,put,photos,savePhotos,send,sendAttachments,flush,supersede,get session(){return session;}};
})();
