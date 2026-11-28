'use strict';
const {authorize}=require('./access');
const {fail}=require('./validation');
const PURPOSES=Object.freeze(['crop_photo','identity','crop_proof','land_record','policy','receipt','other']);
const PURPOSE_NAMES={crop_photo:'Crop photograph',identity:'Identity proof',crop_proof:'Crop proof',land_record:'Land record',policy:'Policy document',receipt:'Receipt',other:'Other document'};
function purpose(value,view){const p=value || (['wide','close','boundary'].includes(view)?'crop_photo':'other');if(!PURPOSES.includes(p))throw fail('Choose a supported document purpose.');return p;}
async function authorizeEvidence(client,actor,claim,file,scope='read'){
    await authorize(client,actor,claim,scope);
    if(file.metadata?.classificationPending&&!(actor.kind==='farmer'&&actor.id===claim.farmer_phone))throw fail('The farmer must choose the file purpose before sharing this original.',403);
    if(file.metadata?.purpose==='identity' && !(actor.kind==='farmer'&&actor.id===claim.farmer_phone))await authorize(client,actor,claim,'identity');
    return true;
}
function automaticReadingAllowed(file){return ['policy','receipt','crop_proof','land_record'].includes(file.metadata?.purpose);}
function restrictedRecord(file){return {id:file.id,case_id:file.case_id,mime_type:'application/octet-stream',created_at:file.created_at,withdrawn_at:file.withdrawn_at,restricted:true,metadata:{purpose:file.metadata.purpose,classificationPending:file.metadata.classificationPending,view:'document',filename:file.metadata.classificationPending?'Choose file purpose':'Restricted identity proof',notes:[]},analysis:{flags:[]}};}
module.exports={PURPOSES,PURPOSE_NAMES,purpose,authorizeEvidence,automaticReadingAllowed,restrictedRecord};
