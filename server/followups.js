'use strict';
const {randomUUID}=require('node:crypto');
const {transaction}=require('./db');
const {allowedCases,getCase,audit}=require('./workspace');
const {authorize,actorId}=require('./access');
const {fail,text}=require('./validation');

function quietHours(preferences,now=new Date()) {
    const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(now));
    const start=preferences.quietStart??20,end=preferences.quietEnd??8;
    return start<end ? hour>=start && hour<end : hour>=start || hour<end;
}
async function eligibility(client,claim,kind='reminder',now=new Date()) {
    if(claim.status==='Closed') return 'Case is closed';
    if(!claim.preferences.reminders) return 'Reminder consent is off';
    if(kind==='weather' && !claim.preferences.weather) return 'Weather check-in consent is off';
    if(quietHours(claim.preferences,now)) return 'Quiet hours';
    const latest=(await client.query('SELECT payload,created_at FROM inbox WHERE sender=$1 ORDER BY created_at DESC LIMIT 1',[claim.farmer_phone])).rows[0];
    const received=latest?.payload?.timestamp?Number(latest.payload.timestamp)*1000:new Date(latest?.created_at).getTime();
    if(!Number.isFinite(received)||now.getTime()-received>=24*3600000) return 'Outside WhatsApp reply window; an approved message template is required';
    const active=(await client.query('SELECT bot_active_until FROM farmers WHERE phone=$1',[claim.farmer_phone])).rows[0];
    if(!active?.bot_active_until || new Date(active.bot_active_until)<=now) return 'Bot session is stopped or expired';
    return null;
}
function messageFor(claim,task,kind='reminder',eventDescription='') {
    if(claim.preferences.discreet) return claim.language==='en'?'You have a BimaSathi follow-up. Reply TASKS privately to review it. STOP pauses messages.':'बीमासाथी में आपका एक काम बाकी है। निजी तौर पर TASKS भेजकर देखें। STOP से संदेश रुकेंगे।';
    if(kind==='weather') return claim.language==='en'
        ? `BimaSathi check-in: ${eventDescription}\nDid you experience loss? Reply only if you want help. No damage or official report is assumed. Do not visit an unsafe field. STOP ends messages.`
        : `बीमासाथी: ${eventDescription}\nक्या आपको नुकसान हुआ? मदद चाहिए तो जवाब दें। नुकसान या आधिकारिक रिपोर्ट अपने आप नहीं मानी गई है। खतरे वाले खेत में न जाएँ। बंद करो कहने से संदेश रुकेंगे।`;
    return claim.language==='en'
        ? `${claim.id}: ${task.title}\nBasis: ${task.basis}\nReply DONE ${task.id}, SNOOZE ${task.id} 24, or HUMAN for help. This reminder is not an official acknowledgement. STOP ends messages.`
        : `${claim.id}: ${task.title}\nआधार: ${task.basis}\nपूरा हो तो DONE ${task.id}, बाद में याद दिलाने के लिए SNOOZE ${task.id} 24, या HUMAN भेजें। यह आधिकारिक पावती नहीं है। बंद करो कहने से संदेश रुकेंगे।`;
}
async function prepareBatch(client,actor,input) {
    if(actor.kind!=='operator'||actor.role==='readonly') throw fail('A verified operator is required.',403);
    const kind=input.kind==='weather'?'weather':'reminder';
    const ids=Array.isArray(input.caseIds)?input.caseIds.slice(0,100):[];
    let description='';let incident;
    if(kind==='weather') {
        incident=(await client.query('SELECT * FROM incidents WHERE id=$1',[input.incidentId])).rows[0];
        if(!incident) throw fail('Choose a recorded credible weather event.');
        description=`${incident.title} · ${incident.region} · ${incident.source_url}`;
    }
    const cases=(await allowedCases(client,actor)).filter(c=>!ids.length || ids.includes(c.id));
    const items=[];
    for(const claim of cases) {
        await authorize(client,actor,claim,'tasks');
        const task=(await client.query("SELECT * FROM case_tasks WHERE case_id=$1 AND state='open' ORDER BY due_at NULLS LAST LIMIT 1",[claim.id])).rows[0];
        const region=[claim.fields.village,claim.fields.district,claim.fields.state].filter(Boolean).join(' ').toLowerCase();
        const regionMismatch=kind==='weather' && (!region || !region.includes(incident.region.toLowerCase()));
        const exclusion=await eligibility(client,claim,kind) || (regionMismatch?'Case region does not match the recorded event; review location first':null) || (kind==='reminder'&&!task?'No open task':null);
        items.push({caseId:claim.id,recipient:claim.farmer_phone,language:claim.language,kind,
            taskId:task?.id || null,body:kind==='reminder'&&!task?'':messageFor(claim,task,kind,description),exclusion});
    }
    const id=randomUUID();
    await client.query('INSERT INTO message_batches(id,created_by,items) VALUES($1,$2,$3)',[id,actorId(actor),JSON.stringify(items)]);
    return {id,items,eligible:items.filter(i=>!i.exclusion).length,excluded:items.filter(i=>i.exclusion).length};
}
async function approveBatch(pool,actor,id) {
    return transaction(pool,async client=>{
        const batch=(await client.query('SELECT * FROM message_batches WHERE id=$1 FOR UPDATE',[id])).rows[0];
        if(!batch || batch.created_by!==actorId(actor)) throw fail('Batch preview is unavailable.',404);
        if(batch.state!=='preview') return {alreadyApproved:true};
        if(Date.now()-new Date(batch.created_at)>15*60000) throw fail('Batch preview expired. Prepare another preview.',409);
        let queued=0;const excluded=[];
        for(const item of batch.items) {
            if(item.exclusion) {excluded.push({caseId:item.caseId,reason:item.exclusion});continue;}
            const claim=await getCase(client,item.caseId,true);
            try {await authorize(client,actor,claim,'tasks');} catch(error) {if(!error.public)throw error;excluded.push({caseId:item.caseId,reason:'Case permission changed since preview'});continue;}
            const reason=await eligibility(client,claim,item.kind);
            if(reason) {excluded.push({caseId:item.caseId,reason});continue;}
            if(item.taskId && !(await client.query("SELECT id FROM case_tasks WHERE id=$1 AND state='open'",[item.taskId])).rowCount) {excluded.push({caseId:item.caseId,reason:'Task completed since preview'});continue;}
            await client.query(`INSERT INTO outbox(recipient,body,case_id,dedupe_key,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(dedupe_key) DO NOTHING`,
                [claim.farmer_phone,item.body,claim.id,`batch:${id}:${claim.id}`,{notification:true,kind:item.kind,taskId:item.taskId}]);
            await audit(client,claim,actor,'followup_approved',{batchId:id,kind:item.kind,taskId:item.taskId});queued++;
        }
        await client.query("UPDATE message_batches SET state='approved',approved_at=now() WHERE id=$1",[id]);
        return {queued,excluded};
    });
}
async function scheduleTasks(pool) {
    return transaction(pool,async client=>{
        const due=await client.query(`SELECT t.* FROM case_tasks t WHERE t.state='open' AND t.next_reminder_at<=now()
          AND (t.notified_at IS NULL OR t.notified_at<t.next_reminder_at) ORDER BY t.next_reminder_at FOR UPDATE SKIP LOCKED LIMIT 10`);
        for(const task of due.rows) {
            const claim=await getCase(client,task.case_id);
            if(await eligibility(client,claim)) continue;
            const key=`task:${task.id}:${new Date(task.next_reminder_at).toISOString()}`;
            await client.query(`INSERT INTO outbox(recipient,body,case_id,dedupe_key,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(dedupe_key) DO NOTHING`,
                [claim.farmer_phone,messageFor(claim,task),claim.id,key,{notification:true,kind:'reminder',taskId:task.id}]);
            await client.query('UPDATE case_tasks SET notified_at=now() WHERE id=$1',[task.id]);
        }
    });
}
module.exports={quietHours,eligibility,messageFor,prepareBatch,approveBatch,scheduleTasks};
