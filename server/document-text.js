'use strict';
// Documents are decoded locally. The text-only chat model never receives image
// bytes, and no additional hosted OCR/vision service or credential is required.
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const sharp=require('sharp');
const {failure}=require('./provider-http');
const run=promisify(execFile);
const OCR_LANGUAGES={hi:'hin',en:'eng',bn:'ben',gu:'guj',kn:'kan',mr:'mar',pa:'pan',ta:'tam',te:'tel',ml:'mal',od:'ori'};
const MAX_PAGES=6,MAX_TEXT=30000;
async function extractDocument(config,{buffer,mimeType},lang='hi') {
    if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>10*1024*1024||!['application/pdf','image/jpeg','image/png','image/webp'].includes(mimeType))throw failure('AI_DOCUMENT_SIZE');
    if(!OCR_LANGUAGES[lang])throw failure('VOICE_LANGUAGE_UNSUPPORTED');
    const folder=await fs.mkdtemp(path.join(os.tmpdir(),'bimasathi-document-'));
    const signal=AbortSignal.timeout(90000),warnings=[],pages=[];
    const options={windowsHide:true,maxBuffer:1024*1024,timeout:25000,signal,env:{...process.env,OMP_THREAD_LIMIT:'1'}};
    const ocr=async file=>{
        const langs=lang==='en'?'eng':`${OCR_LANGUAGES[lang]}+eng`;
        const result=await run(config.ocrPath || 'tesseract',[file,'stdout','-l',langs,'--psm','3'],options);
        return result.stdout.trim();
    };
    try {
        if(mimeType==='application/pdf') {
            if(buffer.toString('ascii',0,5)!=='%PDF-')throw failure('DOCUMENT_INVALID_PDF');
            const file=path.join(folder,'document.pdf');await fs.writeFile(file,buffer,{mode:0o600});
            const info=await run('pdfinfo',[file],options);const count=Number(info.stdout.match(/^Pages:\s+(\d+)\s*$/m)?.[1]);
            if(!Number.isInteger(count)||count<1)throw failure('DOCUMENT_INVALID_PDF');
            if(count>MAX_PAGES)warnings.push(`Only the first ${MAX_PAGES} of ${count} pages were read. Upload the relevant remaining pages separately; this is not a complete document review.`);
            for(let page=1;page<=Math.min(count,MAX_PAGES);page++) {
                const extracted=await run('pdftotext',['-f',String(page),'-l',String(page),'-layout','-enc','UTF-8',file,'-'],options);
                let text=extracted.stdout.trim();
                if(text.replace(/\s/g,'').length<30) {
                    const prefix=path.join(folder,`page-${page}`);
                    await run('pdftoppm',['-f',String(page),'-l',String(page),'-singlefile','-r','120','-scale-to','2400','-png',file,prefix],options);
                    text=await ocr(`${prefix}.png`);
                    warnings.push(`Page ${page} uses local OCR. Names, numerals, handwriting and layout may be misread; compare the original.`);
                }
                pages.push(`[Page ${page}]\n${text || '[No readable text on this page]'}`);
            }
        } else {
            const file=path.join(folder,'document.png');
            await sharp(buffer,{limitInputPixels:30000000,failOn:'error'}).rotate().resize({width:2400,height:3200,fit:'inside',withoutEnlargement:true}).flatten({background:'#ffffff'}).greyscale().normalize().png().toFile(file);
            const text=await ocr(file);if(text.replace(/\s/g,'').length<20)throw failure('DOCUMENT_TEXT_UNAVAILABLE');
            pages.push(`[Uploaded image — local OCR]\n${text}`);
            warnings.push('Local OCR is unverified. Compare names, dates, numbers and wording with the original; handwriting may need human transcription.');
        }
        const full=pages.join('\n\n');
        if(full.replace(/\[.*?\]/g,'').replace(/\s/g,'').length<20)throw failure('DOCUMENT_TEXT_UNAVAILABLE');
        if(full.length>MAX_TEXT)warnings.push(`Extracted text exceeds ${MAX_TEXT} characters and is incomplete. Review the rest separately.`);
        return {text:full.slice(0,MAX_TEXT),method:'Local Poppler PDF extraction / Tesseract OCR',warnings};
    } catch(error) {
        if(/^(DOCUMENT_|AI_DOCUMENT_SIZE|VOICE_LANGUAGE)/.test(error.code || ''))throw error;
        throw failure(error.code==='ENOENT'?'DOCUMENT_READER_UNAVAILABLE':'DOCUMENT_TEXT_UNAVAILABLE');
    } finally {
        // Only this freshly created temporary leaf is removed. Original evidence
        // files and the user's database/evidence volumes are never altered.
        await fs.rm(folder,{recursive:true,force:true});
    }
}
module.exports={extractDocument,MAX_PAGES,OCR_LANGUAGES};
