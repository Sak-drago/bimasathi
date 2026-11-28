'use strict';
const fs = require('node:fs');
const PDFDocument = require('pdfkit');
const { fail, MATERIAL } = require('./validation');

const KINDS={pack:'Claim preparation pack',intimation:'Claim intimation draft',evidence:'Evidence report',survey:'Survey request',appeal:'Grievance / reconsideration request',request:'Missing-document request',handover:'Case handover',shift:'Pending-action handover'};
function buildDocument(kind,bundle,options={}) {
    if(!KINDS[kind]) throw fail('Choose a supported document type.');
    const {claim,events,tasks}=bundle;
    const evidence=bundle.evidence.filter(e=>e.metadata?.purpose!=='identity'&&!e.metadata?.classificationPending);
    const confirmed=claim.fields.confirmedAt;
    const entries=MATERIAL.filter(key=>Object.hasOwn(claim.fields,key)).map(key=>`${key}: ${confirmed?typeof claim.fields[key]==='object'?JSON.stringify(claim.fields[key]):claim.fields[key]??'Unknown':'Unconfirmed — left blank in this draft'}`);
    const timeline=events.map(e=>`${new Date(e.source_at).toISOString()} | ${e.kind} | ${e.verified?'Human-verified source':'Unverified report'} | ${e.description}\nSource: ${e.source}${e.details.reference?`; reference: ${e.details.reference}`:''}`).join('\n\n') || 'No official events recorded.';
    const images=evidence.map((e,i)=>`Item ${i+1}: ${e.id}\n${e.mime_type}; uploaded ${new Date(e.created_at).toISOString()}; ${e.withdrawn_at?'withdrawn; original retained':'available'}\nSHA256: ${e.sha256}\nAttribution: ${e.uploaded_by || 'original WhatsApp uploader'}\nView: ${e.metadata.view || 'not labelled'}; farmer-reported capture time: ${e.metadata.reportedCaptureTime || 'unknown'}\nNotes: ${(e.metadata.notes || []).map(n=>`${n.text} (${n.actor}, ${n.at})`).join('; ') || 'none'}\nQuality indicators: ${JSON.stringify(e.analysis)}\nThese indicators do not establish insured loss or entitlement.`).join('\n\n') || 'No supporting files recorded.';
    const todo=tasks.filter(t=>t.state==='open').map(t=>`${t.title}; due ${t.due_at?new Date(t.due_at).toISOString():'not specified'}; basis: ${t.basis}`).join('\n') || 'No open tasks recorded.';
    const disclaimer='BIMASATHI DRAFT — NOT SUBMITTED / NOT AN OFFICIAL ACKNOWLEDGEMENT\nThis is a preparation document, not an insurer-issued form or coverage decision. Official form/version and reporting route must be checked. Unconfirmed material values are omitted. No payout or acceptance is promised.';
    const base=`${disclaimer}\n\nInternal case: ${claim.id}\nPrepared: ${new Date().toISOString()}\nRecorded status: ${claim.status}\n\nCONFIRMED MATERIAL DETAILS\n${entries.join('\n')}\n\n`;
    let content=base;
    if(kind==='appeal') {
        const reason=options.reason || events.find(e=>e.kind==='rejection')?.description;
        if(!reason) throw fail('Record the actual rejection reason or grievance account first.');
        content+=`TO: ${options.recipient || 'Appropriate official grievance authority — verify recipient'}\n\nI request a review of the recorded issue below. Please examine the available records and advise the applicable next steps.\n\nReported issue: ${reason}\n\nRequested resolution: ${options.resolution || 'A reasoned review and clarification of any missing requirements.'}\n\nRECORD CHRONOLOGY\n${timeline}\n\nAttachments available for review:\n${images}\n\nRoute and appeal deadline: not verified. Farmer must review and approve before assisted sharing.`;
    } else if(kind==='request') content+=`TO: ${options.recipient || 'Authorized bank / CSC / insurer / record office — verify source'}\n\nPlease provide or clarify: ${options.items || 'The requirements listed in the recorded query notice.'}\n\nBasis: ${options.reason || 'Farmer request; requirement needs official confirmation.'}\n\n${todo}`;
    else if(kind==='survey') content+=`Please advise the authorized survey or assessment process and any appointment details. This request does not confirm an official appointment.\n\nFarmer availability / observations:\n${events.filter(e=>e.kind.startsWith('survey')).map(e=>e.description).join('\n') || 'Not recorded.'}\n\n${todo}`;
    else if(kind==='evidence') content+=`EVIDENCE INVENTORY\n${images}`;
    else if(['handover','shift'].includes(kind)) content+=`HISTORY\n${timeline}\n\nOPEN QUESTIONS AND TASKS\n${todo}\n\nShare only with a consented authorized recipient.`;
    else content+=`FARMER ACCOUNT (as reported; not a verified determination)\n${confirmed?claim.fields.story || 'Not recorded':'Unconfirmed narrative is retained in the case, not populated here.'}\n\nREPORTING PATHWAY\n${claim.fields.reportingRule?JSON.stringify(claim.fields.reportingRule,null,2):'Applicable pathway/deadline not verified. Contact the official channel promptly; do not wait for a complete evidence bundle.'}\n\nEVIDENCE INVENTORY\n${images}\n\nPERSONALIZED PREPARATION CHECKLIST\n${bundle.checklist}\n\nOFFICIAL EVENT CHRONOLOGY\n${timeline}\n\nNEXT ACTIONS\n${todo}`;
    if(options.content) content+=`\n\nADDITIONAL REVIEWED WORDING\n${String(options.content).slice(0,12000)}`;
    return {title:KINDS[kind],content};
}
async function renderPdf(document) {
    return new Promise((resolve,reject)=>{
        const doc=new PDFDocument({size:'A4',margin:45,bufferPages:true,info:{Title:`BimaSathi draft · ${document.title}`,Author:'BimaSathi',Subject:'Preparation draft; no official submission'}});
        const chunks=[];doc.on('data',chunk=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
        const font=process.env.REPORT_FONT || '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf';
        const latin='/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf';
        if(fs.existsSync(font)) doc.registerFont('Devanagari',font);
        if(fs.existsSync(latin)) doc.registerFont('Latin',latin);
        doc.font(fs.existsSync(latin)?'Latin':'Helvetica').fontSize(21).fillColor('#174c39').text('BimaSathi');
        doc.fontSize(14).fillColor('#151c18').text(document.title);doc.moveDown();
        for(const line of document.content.split('\n')) {
            const devanagari=/[\u0900-\u097f]/u.test(line);
            doc.font(devanagari && fs.existsSync(font)?'Devanagari':fs.existsSync(latin)?'Latin':'Helvetica').fontSize(10).text(line || ' ',{lineGap:3});
        }
        const range=doc.bufferedPageRange();
        for(let i=range.start;i<range.start+range.count;i++) {
            doc.switchToPage(i);doc.font(fs.existsSync(latin)?'Latin':'Helvetica').fontSize(8).fillColor('#59665e')
                .text(`DRAFT · ${document.case_id || ''} · ${i+1}/${range.count}`,45,doc.page.height-35,{lineBreak:false});
        }
        doc.end();
    });
}
module.exports={buildDocument,renderPdf,KINDS};
