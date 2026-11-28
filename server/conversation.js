'use strict';

const { normalizeInput, cleanDictation } = require('./commands');

function isStart(text) {
    return /^(?:\/?bimasathi|बीमासाथी|बीमा साथी|loss|report loss|नुकसान रिपोर्ट)$/iu.test(cleanDictation(text));
}

function normalizeDate(text, today = new Date()) {
    let value = require('./locale-values').digits(text).trim();
    const alternative = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (alternative) value = `${alternative[3]}-${alternative[2].padStart(2, '0')}-${alternative[1].padStart(2, '0')}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    const indiaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(today);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= indiaToday ? value : null;
}

function parseArea(text) {
    return require('./locale-values').area(text);
}

function reduceConversation(current, text, language = 'hi', now = new Date()) {
    const state = { ...current, fields: { ...current.fields } };
    const value = normalizeInput(text).slice(0, 6000);
    const english = language === 'en';
    const say = (en, hi) => english ? en : hi;
    const summary = () => say(
        `Draft ${state.id}\nCrop: ${state.fields.crop}\nVillage: ${state.fields.village}\nLoss date: ${state.fields.lossDate}\nAffected area: ${state.fields.area?.value} ${state.fields.area?.unit}\nPolicy: ${state.fields.policy || 'Unknown'}\nSeason: ${state.fields.season || 'Not recorded'}\nParcel: ${state.fields.parcel || 'Not recorded'}\nFarmer: ${state.fields.farmerName || 'Not recorded'}\nDistrict: ${state.fields.district || 'Not recorded'}\nScheme: ${state.fields.scheme || 'Not recorded'}\nSowing date: ${state.fields.sowingDate || 'Not recorded'}\nInsured area: ${state.fields.insuredArea ? state.fields.insuredArea.value+' '+state.fields.insuredArea.unit : 'Not recorded'}\nState: ${state.fields.state || 'Not recorded'}\nCause: ${state.fields.peril || 'Not recorded'}\nStage: ${state.fields.stage || 'Not recorded'}\nReply CONFIRM, or correct a value using AREA 1.5 acres / DATE YYYY-MM-DD / CROP name / VILLAGE name.`,
        `ड्राफ्ट ${state.id}\nफसल: ${state.fields.crop}\nगाँव: ${state.fields.village}\nनुकसान की तारीख: ${state.fields.lossDate}\nप्रभावित क्षेत्र: ${state.fields.area?.value} ${state.fields.area?.unit}\nपॉलिसी: ${state.fields.policy || 'अज्ञात'}\nमौसम: ${state.fields.season || 'दर्ज नहीं'}\nखेत: ${state.fields.parcel || 'दर्ज नहीं'}\nकिसान: ${state.fields.farmerName || '-'}\nजिला: ${state.fields.district || '-'}\nयोजना: ${state.fields.scheme || '-'}\nबुवाई: ${state.fields.sowingDate || '-'}\nबीमित क्षेत्र: ${state.fields.insuredArea ? state.fields.insuredArea.value+' '+state.fields.insuredArea.unit : '-'}\nराज्य: ${state.fields.state || '-'}\nकारण: ${state.fields.peril || 'दर्ज नहीं'}\nचरण: ${state.fields.stage || 'दर्ज नहीं'}\nसही है तो CONFIRM या हाँ कहें। सुधार: AREA 1.5 acres / DATE YYYY-MM-DD / CROP नाम / VILLAGE नाम।`);
    const correction = value.match(/^(AREA|DATE|CROP|VILLAGE)\s+(.+)$/iu);
    if (correction && ['crop', 'village', 'date', 'area', 'policy', 'review', 'complete'].includes(state.step)) {
        const field = correction[1].toUpperCase();
        const proposed = field === 'AREA' ? parseArea(correction[2]) : field === 'DATE' ? normalizeDate(correction[2], now) : correction[2];
        if (!proposed) return { state, reply: say('Please include a valid date or area with its unit.', 'सही तारीख या क्षेत्र और इकाई बताइए।') };
        state.fields[{ AREA: 'area', DATE: 'lossDate', CROP: 'crop', VILLAGE: 'village' }[field]] = proposed;
        state.fields.confirmedAt = null;
        const missing = [['crop', 'crop'], ['village', 'village'], ['lossDate', 'date'], ['area', 'area']].find(([key]) => !state.fields[key]);
        state.step = missing ? missing[1] : Object.hasOwn(state.fields, 'policy') ? 'review' : 'policy';
        state.status = 'Draft';
        const pending={crop:say('Which crop was damaged?','कौन सी फसल खराब हुई?'),village:say('What is the village and district?','गाँव और जिला बताएं।'),date:say('What is the exact loss date? Use YYYY-MM-DD.','नुकसान की सही तारीख YYYY-MM-DD में बताएं।'),area:say('What area was affected? Include acres or hectares.','प्रभावित क्षेत्र acres या hectares में बताएं।'),policy:say('What is the policy/insurer reference? UNKNOWN is allowed.','पॉलिसी / बीमा संदर्भ बताएं। नहीं पता तो UNKNOWN कहें।')};
        return { state, reply: state.step === 'review' ? summary() : say('Correction saved. ','सुधार सुरक्षित है। ')+(pending[state.step] || '') };
    }
    if (/^(status|claim|स्थिति|मेरा क्लेम)$/iu.test(value)) {
        return { state, reply: say(`Case ${state.id}: ${state.status}. This is a BimaSathi draft. No official submission or acknowledgement is recorded.`,
            `केस ${state.id}: ${state.status}। यह बीमासाथी का ड्राफ्ट है। आधिकारिक जमा या पावती दर्ज नहीं है।`) };
    }
    switch (state.step) {
        case 'story':
            if (!value || isStart(value)) return { state, reply: say('Welcome to BimaSathi. Describe your crop loss in your own words. Send ENGLISH to change language; STOP to end.',
                'बीमासाथी में आपका स्वागत है। अपनी फसल के नुकसान के बारे में बताइए। भाषा बदलने के लिए ENGLISH, बंद करने के लिए STOP भेजें।') };
            state.fields.story = value;
            state.step = 'crop';
            return { state, reply: say('Your account is saved as a draft, not an official report. Which crop was damaged? If reporting may be urgent, contact your authorized insurer/reporting channel now; do not wait for this draft.',
                'आपकी बात ड्राफ्ट में सुरक्षित है, आधिकारिक रिपोर्ट नहीं हुई है। कौन सी फसल खराब हुई? रिपोर्ट जरूरी हो सकती है तो अभी अधिकृत बीमा/रिपोर्टिंग चैनल से संपर्क करें; ड्राफ्ट पूरा होने का इंतजार न करें।') };
        case 'crop':
            if (!value) break;
            if(require('./crop-names').genericCrop(value))return {state,reply:say('Please name the crop, such as wheat or rice.','फसल का नाम बताइए, जैसे गेहूँ या धान।')};
            state.fields.crop = value; state.step = 'village';
            return { state, reply: say('What is the village and district?', 'गाँव और जिले का नाम बताइए।') };
        case 'village':
            if (!value) break;
            state.fields.village = value; state.step = 'date';
            return { state, reply: say('On which date did the loss occur? Use YYYY-MM-DD or DD/MM/YYYY. Do not guess if uncertain.', 'नुकसान किस तारीख को हुआ? YYYY-MM-DD या DD/MM/YYYY में बताइए। अनिश्चित हो तो अनुमान न लगाएँ।') };
        case 'date': {
            const date = normalizeDate(value, now);
            if (!date) return { state, reply: say('Please give a valid, non-future date, e.g. 2026-11-27. Relative dates need clarification.', 'सही तारीख बताइए, जैसे 2026-11-27। भविष्य की तारीख नहीं हो सकती।') };
            state.fields.lossDate = date; state.step = 'area';
            return { state, reply: say('How much area was affected? Include the unit, e.g. 1.5 acres or 0.6 hectares. We cannot infer acreage from “half the crop”.', 'कितना क्षेत्र प्रभावित हुआ? इकाई सहित बताइए: 1.5 acres या 0.6 hectares। “आधी फसल” से क्षेत्र नहीं निकाल सकते।') };
        }
        case 'area': {
            const area = parseArea(value);
            if (!area) return { state, reply: say('Please give a positive area and unit: acres or hectares. Local bigha conversions need verification.', 'क्षेत्र और इकाई बताइए: acres या hectares। बीघा का स्थानीय माप सत्यापित करना होगा।') };
            state.fields.area = area; state.step = 'policy';
            return { state, reply: say('What is the policy/insurer reference? Say UNKNOWN if you cannot find it. Never send a bank OTP or password.', 'पॉलिसी/बीमा कंपनी का संदर्भ बताइए। नहीं पता तो UNKNOWN कहें। बैंक OTP या पासवर्ड न भेजें।') };
        }
        case 'policy':
            state.fields.policy = require('./locale-values').unknownPolicy(value) ? null : value;
            state.step = 'review';
            return { state, reply: summary() };
        case 'review':
            if (!/^(confirm|yes|हाँ|हां|सही है)$/iu.test(value)) return { state, reply: summary() };
            state.fields.confirmedAt = now.toISOString(); state.step = 'complete'; state.status = 'Draft';
            return { state, reply: say(`Details confirmed for ${state.id}. You can send photos or a policy document. Official reporting is separate; the applicable pathway and deadline still need verification. Send STATUS, NEW, or STOP.`,
                `${state.id} की जानकारी पुष्ट है। फोटो या पॉलिसी दस्तावेज भेज सकते हैं। आधिकारिक रिपोर्ट अलग है; लागू प्रक्रिया और समयसीमा सत्यापित करनी है। STATUS, NEW या STOP कहें।`) };
        case 'complete':
            return { state, reply: say('Send photos/documents, STATUS, NEW for a new draft, or STOP. Corrections: AREA, DATE, CROP, VILLAGE.', 'फोटो/दस्तावेज भेजें, STATUS, नए ड्राफ्ट के लिए NEW या STOP कहें। सुधार: AREA, DATE, CROP, VILLAGE।') };
        default:
            throw new Error('Unknown conversation step');
    }
    return { state, reply: say('Please send a short answer or STATUS.', 'छोटा जवाब या STATUS भेजें।') };
}

module.exports = { isStart, normalizeDate, parseArea, reduceConversation };
