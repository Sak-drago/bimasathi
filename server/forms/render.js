'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const PDFKit = require('pdfkit');
const { PDFDocument, StandardFonts, rgb } = require('./pdf-lib');
const maps = require('./coordinates');

const scripts = [
    [/\p{Script=Devanagari}/u, 'Devanagari'], [/\p{Script=Bengali}/u, 'Bengali'],
    [/\p{Script=Gujarati}/u, 'Gujarati'], [/\p{Script=Gurmukhi}/u, 'Gurmukhi'],
    [/\p{Script=Kannada}/u, 'Kannada'], [/\p{Script=Malayalam}/u, 'Malayalam'],
    [/\p{Script=Oriya}/u, 'Oriya'], [/\p{Script=Tamil}/u, 'Tamil'], [/\p{Script=Telugu}/u, 'Telugu'],
];
const fontDirectory = '/usr/share/fonts/truetype/noto';
const privateFields = new Set(['aadhaar_number', 'bank_account_number']);

function textRuns(value) {
    return String(value).split(/\s+/u).filter(Boolean).map((word, i) => ({
        text: (i ? ' ' : '') + word,
        script: scripts.find(([pattern]) => pattern.test(word))?.[1],
    }));
}

async function overlay(width, height, placements) {
    const fonts = new Map();
    for (const { value } of placements) {
        for (const { script } of textRuns(value)) {
            if (script && !fonts.has(script)) {
                const font = await fs.readFile(path.join(fontDirectory, `NotoSans${script}-Regular.ttf`));
                fonts.set(script, font);
            }
        }
    }
    return new Promise((resolve, reject) => {
        const doc = new PDFKit({ size: [width, height], margin: 0 });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        for (const [script, font] of fonts) doc.registerFont(script, font);
        for (const { value, x, y, size, width: limit } of placements) {
            const runs = textRuns(value);
            const measure = point => runs.reduce((sum, run) => sum + doc.font(run.script || 'Helvetica').fontSize(point).widthOfString(run.text), 0);
            const measured = measure(size);
            const scale = measured > limit ? limit / measured : 1;
            // Horizontal scaling keeps long addresses on their own line without
            // writing into the next field or truncating the farmer's statement.
            doc.save().translate(x, height - y).scale(scale, 1).fillColor('#14264a');
            const shaped=runs.some(run=>run.script);
            if(shaped) {
                const logicalText=Buffer.from('\uFEFF'+String(value),'utf16le').swap16().toString('hex');
                doc.addContent(`/Span << /ActualText <${logicalText}> >> BDC`);
            }
            let offset = 0;
            for (const run of runs) {
                doc.font(run.script || 'Helvetica').fontSize(size).text(run.text, offset, 0, { baseline: 'alphabetic', lineBreak: false });
                offset += doc.widthOfString(run.text);
            }
            if(shaped)doc.addContent('EMC');
            doc.restore();
        }
        doc.end();
    });
}

async function renderClaimForm(template, fields, caseId) {
    const map = maps[template];
    if (!map) throw new Error('Unsupported insurer PDF');
    const document = await PDFDocument.load(await fs.readFile(path.join(__dirname, `${template}.pdf`)));
    document.setTitle(`BimaSathi · ${caseId} · Draft claim form`);
    const pages = document.getPages();
    const standard = await document.embedFont(StandardFonts.Helvetica);
    const values = {
        ...fields,
        social_category_gender_display: [fields.social_category, fields.gender].filter(Boolean).join(' / '),
        account_type_display: { saving_account: 'Saving Account', crop_loan: 'Crop Loan' }[fields.account_type],
        has_crop_loan_or_kcc_display: fields.has_crop_loan_or_kcc?.toUpperCase(),
        loanee_status: { loanee: 'Loanee', non_loanee: 'Non-Loanee' }[fields.loanee_status],
    };
    for (const [index, page] of pages.entries()) {
        const { width, height } = page.getSize();
        const placements = map.text.filter(f => f.page === index && !privateFields.has(f.key) && values[f.key] != null && values[f.key] !== '')
            .map(f => ({ ...f, value: values[f.key] }));
        for (const box of map.checkboxes.filter(b => b.page === index && values[b.key] === b.value)) placements.push({ ...box, value: 'X', width: 10, size: 10 });
        placements.push({ x: 32, y: height - 18, width: 380, size: 8, value: `BimaSathi · ${caseId} · DRAFT · Review and sign before filing` });
        const [layer] = await document.embedPdf(await overlay(width, height, placements));
        page.drawPage(layer);
        // These entries are filled in the downloaded PDF itself. Their values
        // never pass through WhatsApp, the application, or speech providers.
        for (const f of map.text.filter(item => item.page === index && privateFields.has(item.key))) {
            const input = document.getForm().createTextField(f.key);
            input.setMaxLength(f.key === 'aadhaar_number' ? 12 : 20);
            input.addToPage(page, { x: f.x, y: f.y - 6, width: f.width, height: 12, borderWidth: 0, font: standard, textColor: rgb(.08, .15, .29) });
            input.setFontSize(f.size);
        }
    }
    return Buffer.from(await document.save());
}
module.exports = { renderClaimForm, privateFields };
