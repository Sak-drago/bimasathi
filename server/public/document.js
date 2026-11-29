'use strict';
(async()=>{const token=location.hash.slice(1);history.replaceState(null,'',location.pathname);try{
    const response=await fetch(`/api/shared-document/${token}`),result=await response.json();if(!response.ok)throw new Error(result.error);
    const route=`/api/shared-document/${token}/voice`;await window.BimaSathiVoice?.init(route);
    const d=result.document;document.getElementById('title').textContent=`${d.title} · v${d.revision}`;document.getElementById('status').textContent=`${d.case_id} · ${d.state}`;document.getElementById('document-content').textContent=d.content;
    const translated=document.createElement('p');translated.className='prose';translated.dataset.localize='true';translated.dataset.localizeRoute=route;translated.textContent=d.content;
    document.getElementById('document-content').parentElement.before(translated);
    if(d.kind==='claim_form'){
        const step=document.getElementById('document-next-step');
        step.textContent=d.state==='superseded'?'A newer review is needed. Say Download claim form in WhatsApp to get the current draft.':'Download and check every entry, then sign the draft before filing.';
        step.dataset.localize='true';step.dataset.localizeRoute=route;
    }
    const link=document.getElementById('download');link.href=`/api/shared-document/${token}?pdf=true`;link.hidden=false;
}catch(error){document.getElementById('status').textContent=`${error.message} Request a fresh document link in WhatsApp.`;}})();
