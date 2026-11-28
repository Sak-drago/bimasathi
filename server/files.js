'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const sharp=require('sharp');
const {authorize,actorId}=require('./access');
const {audit}=require('./workspace');
const {fail,date}=require('./validation');
const run=promisify(execFile);
const evidencePolicy=require('./evidence-policy');

async function inspect(buffer,mime) {
    if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>25*1024*1024) throw fail('Use a non-empty file under 25 MB.');
    if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(mime)) throw fail('Use JPEG, PNG, WebP or PDF.');
    if(mime==='application/pdf') {
        if(buffer.toString('ascii',0,5)!=='%PDF-') throw fail('The file is not a valid PDF.');
        return {kind:'document',flags:[],assessment:'Compare AI or human transcription with the original. Scanned pages require visual reading; extracted details are unconfirmed candidates.'};
    }
    try {
        const image=sharp(buffer,{limitInputPixels:30000000,failOn:'error'});
        const meta=await image.metadata();
        const expected={'image/jpeg':'jpeg','image/png':'png','image/webp':'webp'}[mime];
        if(meta.format!==expected) throw fail('File contents do not match its image type.');
        const {data,info}=await image.rotate().resize({width:256,height:256,fit:'inside',withoutEnlargement:true}).greyscale().raw().toBuffer({resolveWithObject:true});
        let total=0,edges=0,comparisons=0;
        for(let i=0;i<data.length;i++) {total+=data[i];if(i%info.width){edges+=Math.abs(data[i]-data[i-1]);comparisons++;}}
        const brightness=total/data.length;
        const flags=[];
        if(Math.min(meta.width,meta.height)<480) flags.push('Low resolution: send a larger original or request manual review.');
        if(brightness<35) flags.push('Very dark: if safe, retake in better light so the subject is clear.');
        if(brightness>235) flags.push('Very bright: reduce glare and retake if safe.');
        if(comparisons && edges/comparisons<2) flags.push('Little visible detail: check focus/framing or request manual review.');
        return {kind:'image',width:meta.width,height:meta.height,brightness:Math.round(brightness),flags,
            assessment:'Basic image-quality indicators only. Crop, damage severity, authenticity and insurance eligibility have not been assessed.'};
    } catch(error) {if(error.public) throw error; throw fail('Image could not be decoded safely. Try another original image.');}
}
async function saveEvidence(client,config,claim,actor,buffer,mime,metadata={},sourceId=null) {
    await authorize(client,actor,claim,'evidence');
    if(metadata.view && !['wide','close','boundary','document','other'].includes(metadata.view)) throw fail('Choose a supported evidence view.');
    if(metadata.capturedAt) metadata.capturedAt=date(metadata.capturedAt,'Reported capture date');
    const selectedPurpose=evidencePolicy.purpose(metadata.purpose,metadata.view);
    if(selectedPurpose==='identity'&&!(actor.kind==='farmer'&&actor.id===claim.farmer_phone))await authorize(client,actor,claim,'identity');
    const analysis=await inspect(buffer,mime);
    const sha256=createHash('sha256').update(buffer).digest('hex');
    const duplicate=(await client.query('SELECT id FROM evidence WHERE case_id=$1 AND sha256=$2 LIMIT 1',[claim.id,sha256])).rows[0];
    if(duplicate) {analysis.duplicateOf=duplicate.id;analysis.flags.push('Identical to an earlier upload in this case. Original history is preserved.');}
    const id=randomUUID();const relativePath=`evidence/${id}`;
    await fs.mkdir(path.join(config.dataDir,'evidence'),{recursive:true});
    await fs.writeFile(path.join(config.dataDir,relativePath),buffer,{flag:'wx',mode:0o600});
    let extractedText='';
    if(mime==='application/pdf'&&selectedPurpose!=='identity') {
        try {const output=await run('pdftotext',['-layout','-enc','UTF-8',path.join(config.dataDir,relativePath),'-'],{timeout:15000,maxBuffer:1024*1024,windowsHide:true});extractedText=output.stdout.trim().slice(0,30000);}
        catch {analysis.flags.push('Text extraction unavailable; review the original document manually.');}
    }
    const meta={filename:String(metadata.filename || 'Upload').slice(0,150),purpose:selectedPurpose,classificationPending:!metadata.purpose&&!['wide','close','boundary'].includes(metadata.view),reviewState:'unreviewed',view:!['crop_photo','other'].includes(selectedPurpose)?'document':metadata.view || (mime==='application/pdf'?'document':'other'),
        capturedBy:actorId(actor),uploadedAt:new Date().toISOString(),reportedCaptureTime:metadata.capturedAt || null,
        deviceCapture:metadata.deviceCapture===true,captureProvenance:'Client/farmer-supplied capture information; not independently verified',notes:[],extractedText,extractionMethod:extractedText?'PDF text layer; unverified':'manual review needed'};
    if(metadata.caption) meta.notes.push({text:String(metadata.caption).slice(0,2000),actor:actorId(actor),at:new Date().toISOString(),kind:'Upload caption; farmer/helper statement'});
    await client.query(`INSERT INTO evidence(id,case_id,source_id,mime_type,relative_path,sha256,metadata,analysis,uploaded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id,claim.id,sourceId,mime,relativePath,sha256,meta,analysis,actorId(actor)]);
    await client.query('UPDATE cases SET version=version+1,updated_at=now() WHERE id=$1',[claim.id]);
    await audit(client,claim,actor,'evidence_uploaded',{id,mime,sha256,qualityFlags:analysis.flags},sourceId);
    return {id,relativePath,mimeType:mime,sha256,analysis,metadata:meta};
}
module.exports={inspect,saveEvidence};
