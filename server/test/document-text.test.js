'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const PDFDocument=require('pdfkit');
const sharp=require('sharp');
const {extractDocument,MAX_PAGES}=require('../document-text');
const {assist}=require('../ai');
function pdf(pages=1){return new Promise(resolve=>{const doc=new PDFDocument({autoFirstPage:false}),chunks=[];doc.on('data',b=>chunks.push(b));doc.on('end',()=>resolve(Buffer.concat(chunks)));for(let i=1;i<=pages;i++){doc.addPage();doc.fontSize(18).text(`SYNTHETIC POLICY PAGE ${i}\nCrop: Wheat\nAffected area: 1.5 acres\nLoss date: 2026-11-26\nThese are fictional test details.`);}doc.end();});}
test('invalid or oversized document inputs are rejected before local processing',async()=>{
    await assert.rejects(extractDocument({}, {buffer:Buffer.from('bad'),mimeType:'text/html'}),{code:'AI_DOCUMENT_SIZE'});
    await assert.rejects(extractDocument({}, {buffer:Buffer.alloc(10*1024*1024+1),mimeType:'application/pdf'}),{code:'AI_DOCUMENT_SIZE'});
});
test('local PDF extraction quotes exact text, flags partial reading, and sends only text to Sarvam', {skip:process.env.RUN_DOCUMENT_TESTS!=='1'},async()=>{
    const attachment={buffer:await pdf(),mimeType:'application/pdf'};
    const text=await extractDocument({},attachment,'en');assert.match(text.text,/Crop: Wheat/);assert.match(text.text,/1\.5 acres/);
    const partial=await extractDocument({}, {buffer:await pdf(MAX_PAGES+1),mimeType:'application/pdf'},'en');
    assert.match(partial.warnings.join(' '),/Only the first/);assert.doesNotMatch(partial.text,new RegExp(`POLICY PAGE ${MAX_PAGES+1}`));
    const r=await assist({aiEnabled:true,sarvamKey:'synthetic',sarvamChatModel:'sarvam-105b'},{text:'Read this synthetic policy.',lang:'en',attachment},async(url,options)=>{
        assert.equal(url,'https://api.sarvam.ai/v1/chat/completions');const body=JSON.parse(options.body);
        assert.match(body.messages[1].content,/Crop: Wheat/);assert.ok(!options.body.includes(attachment.buffer.toString('base64')));
        return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({reply:'Please compare the original.',command:'NONE',navigation:'NONE',fields:[{key:'crop',value:'Wheat',quote:'Wheat'}],citations:[],uncertainties:[]})}}]}));
    });assert.equal(r.fields.crop,'Wheat');assert.match(r.sourceVerification,/Local document text/);
});
test('local scan OCR reads a printed document and rejects images without readable text', {skip:process.env.RUN_DOCUMENT_TESTS!=='1'},async()=>{
    const svg=Buffer.from('<svg width="1500" height="600"><rect width="1500" height="600" fill="white"/><text x="60" y="100" font-family="DejaVu Sans" font-size="55">SYNTHETIC POLICY</text><text x="60" y="210" font-family="DejaVu Sans" font-size="55">Crop: Wheat</text><text x="60" y="320" font-family="DejaVu Sans" font-size="55">Area: 1.5 acres</text></svg>');
    const buffer=await sharp(svg).png().toBuffer();const text=await extractDocument({}, {buffer,mimeType:'image/png'},'en');assert.match(text.text,/Wheat/);assert.match(text.text,/1\.5 acres/);assert.match(text.warnings.join(' '),/OCR/);
    const blank=await sharp({create:{width:600,height:600,channels:3,background:'white'}}).png().toBuffer();let called=false;
    await assert.rejects(assist({aiEnabled:true,sarvamKey:'synthetic'},{text:'Read this.',lang:'en',attachment:{buffer:blank,mimeType:'image/png'}},async()=>{called=true;}),{code:'DOCUMENT_TEXT_UNAVAILABLE'});assert.equal(called,false);
});
