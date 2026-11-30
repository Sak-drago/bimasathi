'use strict';

const { _Get_Template: getTemplate } = require('./insurance-templates');
const { cleanDictation } = require('../commands');
const { digits, area, unknownPolicy } = require('../locale-values');
const { normalizeDate } = require('../conversation');
const { privateFields } = require('./render');

const companies = { sbi: 'SBI General', icici_lombard: 'ICICI Lombard' };
const profileKeys = new Set([
    'farmer_name', 'father_name_or_spouse_name', 'farmer_address', 'mailing_address',
    'mailing_village', 'mailing_tehsil', 'mailing_district', 'mailing_state', 'mailing_pin_code',
    'mailing_post_office', 'gender', 'social_category', 'email',
]);
const choices = {
    gender: { M: 'Male', F: 'Female' },
    account_type: { crop_loan: 'Crop loan', saving_account: 'Savings account' },
    has_crop_loan_or_kcc: { yes: 'Yes', no: 'No' },
    loanee_status: { loanee: 'Loanee', non_loanee: 'Non-loanee' },
    harvested: { yes: 'Yes', no: 'No' },
    pep_declaration: { yes: 'Yes', no: 'No' },
    loss_cause_primary: {
        hailstorm: 'Hailstorm', landslide: 'Landslide', inundation: 'Flooding',
        cyclone: 'Cyclone', cyclonic_rain: 'Cyclonic rain', unseasonal_rain: 'Unseasonal rain',
        post_harvest: 'Post-harvest loss', other_loss: 'Other or unsure',
    },
    post_harvest_reason: { storage: 'Storage', drying: 'Drying in the field', other: 'Other reason' },
};
const labels = {
    farmer_name: 'Farmer name', father_name_or_spouse_name: 'Father or spouse name',
    mobile_number: 'Contact number', mailing_pin_code: 'Mailing PIN code', land_pin_code: 'Land PIN code',
    insured_field_admin_area: 'Insured field district, block and gram panchayat',
    mailing_address: 'Mailing address', land_address: 'Insured land address',
    mailing_village: 'Mailing village', land_village: 'Insured land village',
    mailing_district: 'Mailing district', land_district: 'Insured land district',
    mailing_state: 'Mailing state', land_state: 'Insured land state',
    mailing_tehsil: 'Mailing tehsil', land_tehsil: 'Insured land tehsil',
    loss_date: 'Date of loss', affected_area: 'Affected area', insured_area_hectare: 'Insured crop area',
    total_land_hectare: 'Total land area', total_land_insured_hectare: 'Total insured land area',
    policy_number: 'Policy number', village: 'Field village', loss_event_summary: 'Cause of damage', crop_name: 'Crop name',
    loss_cause_primary: 'Loss category', has_crop_loan_or_kcc: 'Do you have a crop loan or KCC?',
    harvested: 'Had you already harvested the crop?', post_harvest_reason: 'Why was the crop kept there?',
    post_harvest_other_reason: 'Other reason for keeping crop there', pep_declaration: 'Are you or a proposed applicant a politically exposed person or a relative or close associate of one?',
    pep_details: 'Relationship and position of the politically exposed person',
    form_sign_date: 'Date for the form', place: 'Place for the declaration', age: 'Farmer age',
};
const custom = {
    policy_number: { type: 'text' }, village: { type: 'text' }, affected_area: { type: 'area' },
    loss_date: { type: 'date' }, loss_event_summary: { type: 'text' },
    loss_cause_primary: {}, harvested: {}, post_harvest_reason: {},
};
const extraOrder = {
    sbi: [['village', 'insured_field_admin_area'], ['affected_area','insured_area_hectare'], ['loss_cause_primary','loss_event_summary'], ['post_harvest_reason','harvesting_date']],
    icici_lombard: [['policy_number','farmer_name'], ['affected_area','insured_area_hectare'], ['loss_date','sowing_date'], ['loss_event_summary','crop_stage'], ['harvested','proposed_harvest_date']],
};
function applicable(key, values) {
    if (['harvesting_date','post_harvest_reason'].includes(key)) return values.loss_cause_primary === 'post_harvest' || values.harvested === 'yes';
    if (key === 'post_harvest_other_reason') return values.post_harvest_reason === 'other';
    if (key === 'proposed_harvest_date') return values.harvested === 'no';
    if (key === 'pep_details') return values.pep_declaration === 'yes';
    return true;
}
function fields(template, values = {}) {
    const registry = getTemplate(template);
    const byKey = Object.fromEntries(registry.fields.map(f => [f.key, f]));
    const derived = new Set(['scheme_name', 'risk_hailstorm', 'risk_landslide', 'risk_inundation', 'risk_cyclone',
        'risk_cyclonic_rain', 'risk_unseasonal_rain', 'post_harvest_loss_flag', 'post_harvest_storage_reason',
        'post_harvest_drying_reason_flag', 'pep_yes_checkbox']);
    const keys = registry.fields.filter(f => f.required_mode !== 'operator_only' && !derived.has(f.key) && !privateFields.has(f.key)).map(f => f.key);
    for (const [key, anchor] of extraOrder[template]) keys.splice(keys.indexOf(anchor), 0, key);
    const definitions = keys.map(key => {
        const entry = byKey[key] || custom[key];
        const box = registry.checkbox_groups.find(group => group.key === key);
        const options = choices[key] || (box && Object.fromEntries(box.options.map(v => [v, v])));
        return { key, label: labels[key] || entry.label, type: entry.type || 'text', options,
            required: entry.required_mode !== 'no', profile: profileKeys.has(key) };
    });
    return [...definitions.filter(f => f.profile || f.key === 'mobile_number'), ...definitions.filter(f => !f.profile && f.key !== 'mobile_number')]
        .filter(f => applicable(f.key, values));
}

const indiaDate = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const monthNames = Array.from({length:12}, (_, i) => new Date(Date.UTC(2024,i,2))).map(date =>
    ['en','hi','bn','gu','kn','mr','pa','ta','te','ml','or'].flatMap(locale => ['long','short'].map(month =>
        new Intl.DateTimeFormat(locale,{month,timeZone:'UTC'}).format(date).toLowerCase().replace(/\.$/u,''))));
const hindiMonths = ['जनवरी','फरवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर'];
hindiMonths.forEach((name,index) => monthNames[index].push(name, name.replace('ं','म्')));

const smallNumbers = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve',
    'thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
const ordinals = ['','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth',
    'thirteenth','fourteenth','fifteenth','sixteenth','seventeenth','eighteenth','nineteenth','twentieth'];
function shortNumber(words) {
    if(words.length===1 && /^\d{1,2}$/u.test(words[0]))return Number(words[0]);
    const direct=words.length===1?smallNumbers.indexOf(words[0]):-1;
    if(direct>=0)return direct;
    const ten=tens.indexOf(words[0]);
    if(ten<2)return;
    if(words.length===1)return ten*10;
    const unit=smallNumbers.indexOf(words[1]);
    if(words.length===2&&unit>0&&unit<10)return ten*10+unit;
}
function spokenDay(words) {
    const ordinal=ordinals.indexOf(words.at(-1));
    if(ordinal>0) {
        if(ordinal===20 && words.length===1)return 20;
        if(ordinal < 20)return shortNumber([...words.slice(0,-1),smallNumbers[ordinal]]);
    }
    if(words.length===1&&words[0]==='thirtieth')return 30;
    return shortNumber(words);
}
function spokenYear(words) {
    if(words.length===1 && /^\d{4}$/u.test(words[0]))return Number(words[0]);
    if(words[0]==='two' && words[1]==='thousand') {
        const rest=words.slice(words[2]==='and'?3:2);
        return rest.length ? (shortNumber(rest) ?? NaN)+2000 : 2000;
    }
    if(words[0]==='twenty'||words[0]==='nineteen') {
        const rest=words.slice(words[1]==='oh'?2:1);
        const end=shortNumber(rest);
        return end!=null?(words[0]==='twenty'?2000:1900)+end:undefined;
    }
}
function spokenEnglishDate(value) {
    const words=value.replace(/-/gu,' ').replace(/^the /u,'').split(/\s+/u);
    const monthIndex=words.findIndex(word=>monthNames.some(names=>names.includes(word)));
    if(monthIndex<0)return;
    const month=monthNames.findIndex(names=>names.includes(words[monthIndex]))+1;
    const after=words.slice(monthIndex+1).filter((word,i)=>i>0||word!=='the');
    const before=words.slice(0,monthIndex).filter(word=>word!=='of');
    if(before.length)return [spokenYear(after),month,spokenDay(before)];
    for(const width of [1,2]){
        const day=spokenDay(after.slice(0,width)),year=spokenYear(after.slice(width));
        if(day && year)return [year,month,day];
    }
}
function parseDate(input, key, now = new Date()) {
    let value = digits(input).replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/giu, '$1')
        .replace(/([\p{L}\p{M}])(?=\d{4}\b)/gu,'$1 ').trim();
    const simple = normalizeDate(value, key === 'proposed_harvest_date' ? new Date('2099-12-31') : now);
    if (simple) return simple;
    value = value.toLowerCase().replace(/[,।]/gu,' ').trim();
    const match = value.match(/^(?:(\d{1,2})\s+(.+?)|(.+?)\s+(\d{1,2}))\s+(\d{4})$/u);
    if (!match) {
        const [year,month,day]=spokenEnglishDate(value) || [];
        return year && month && day ? normalizeDate(`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`,
            key === 'proposed_harvest_date' ? new Date('2099-12-31') : now) : null;
    }
    const name = match[2] || match[3];
    const month = monthNames.findIndex(names => names.includes(name.replace(/\.$/u, '')));
    if (month < 0) return null;
    return normalizeDate(`${match[5]}-${String(month+1).padStart(2,'0')}-${String(match[1]||match[4]).padStart(2,'0')}`,
        key === 'proposed_harvest_date' ? new Date('2099-12-31') : now);
}
const optionAliases = {
    yes: ['हाँ','हां','हां जी','होय','হ্যাঁ','હા','ಹೌದು','ਹਾਂ','ஆம்','అవును','അതെ','ହଁ'],
    no: ['नहीं','नही','नको','না','ના','ಇಲ್ಲ','ਨਹੀਂ','இல்லை','కాదు','ഇല്ല','ନା'],
    M: ['man','पुरुष','मर्द'], F: ['woman','महिला','औरत'],
    hailstorm: ['hail','ओले','ओलावृष्टि'], inundation: ['flood','बाढ़','जलभराव'], landslide: ['भूस्खलन'],
    post_harvest: ['post harvest','कटाई के बाद'], saving_account: ['saving account','बचत खाता'],
    crop_loan: ['kcc','फसल ऋण'], loanee: ['loan','ऋणी'], non_loanee: ['no loan','गैर ऋणी'],
};
function normalize(text) {
    return digits(cleanDictation(text)).toLowerCase().replace(/[-_/]/gu,' ').replace(/\s+/gu,' ').trim();
}
function choice(input, options) {
    const spoken = normalize(input);
    return Object.entries(options).find(([key,label]) => [key,label,...(optionAliases[key] || [])].some(alias => normalize(alias) === spoken))?.[0];
}
const hectare = parsed => Number((parsed.value * (parsed.unit === 'acres' ? .40468564224 : 1)).toFixed(6));
const spokenPrefixes={
    farmer_name:/^(?:my name is|मेरा नाम)(?:\s+|$)/iu,
    father_name_or_spouse_name:/^(?:my )?(?:father['’]?s|spouse['’]?s|husband['’]?s|wife['’]?s) name is(?:\s+|$)/iu,
    farmer_address:/^(?:my )?address is(?:\s+|$)/iu,
    mailing_address:/^(?:my )?(?:mailing )?address is(?:\s+|$)/iu,
};
function parseField(field, input, now) {
    const value = digits(cleanDictation(input));
    if (!value || /[?？]|^(?:why|how|where|what|can you|क्या है|कैसे|क्यों)(?:\s|$)/iu.test(String(input).trim()) ||
        /^(?:i (?:do not|don't) know|not sure|cannot say|i cannot say|no idea|मुझे नहीं पता)$/iu.test(value) || unknownPolicy(value)) return null;
    if (field.options) return choice(value,field.options);
    if (field.type === 'date') return parseDate(value,field.key,now);
    if (field.type === 'area' || field.key.endsWith('_hectare')) return area(value);
    if (field.type === 'number') {
        const numeric = value.replace(/^(?:₹|rs\.?|inr)\s*/iu,'').replace(/\s*(?:rupees?|रुपये|रुपए)$/iu,'').replace(/,/g,'');
        return /^\d{1,9}(?:\.\d{1,2})?$/.test(numeric) ? numeric : null;
    }
    if (field.key.endsWith('_pin_code')) return /^[1-9]\d{5}$/.test(value.replace(/\s/g,'')) ? value.replace(/\s/g,'') : null;
    if (field.key === 'mobile_number') return /^(?:\+?91[ -]?)?[6-9]\d{9}$/.test(value.replace(/[ -]/g,'')) ? value.replace(/[ +\-]/g,'').slice(-10) : null;
    if (field.key === 'ifsc_code') return /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(value.replace(/\s/g,'')) ? value.replace(/\s/g,'').toUpperCase() : null;
    if (field.key === 'micr_code') return /^\d{9}$/.test(value.replace(/\s/g,'')) ? value.replace(/\s/g,'') : null;
    if (field.key === 'email') {
        const email = value.replace(/^(?:my )?email(?: address)? is\s+/iu,'').replace(/\s+(?:at the rate|at|एट)\s+/giu,'@')
            .replace(/\s+(?:dot|डॉट)\s+/giu,'.').replace(/\s+underscore\s+/giu,'_').replace(/\s+hyphen\s+/giu,'-');
        return /^[^\s@]+@[^\s@]+\.[^\s@.]+$/u.test(email) ? email : null;
    }
    const prefix=spokenPrefixes[field.key];
    let literal=prefix?value.replace(prefix,''):value;
    if(field.key==='farmer_name')literal=literal.replace(/\s+है$/u,'');
    if(!literal)return null;
    if (['farmer_name','father_name_or_spouse_name'].includes(field.key) &&
        (!/^[\p{L}\p{M}][\p{L}\p{M} .’'()-]{0,99}$/u.test(literal) || /\.\s+(?:on|the|in|i|my|and|last)\b/iu.test(literal))) return null;
    if (field.key === 'crop_name' && require('../crop-names').genericCrop(literal)) return null;
    if (literal.length > 140 || /\d{12,}/u.test(literal)) return null;
    if (field.key.includes('name') && !['notified_area_name','bank_name'].includes(field.key) && !/\p{L}/u.test(literal)) return null;
    return literal;
}
function display(field,value) {
    return typeof value === 'object' && value ? `${value.value} ${value.unit}` : field.options?.[value] || value;
}
module.exports = { companies, fields, profileKeys, parseField, parseDate, choice, normalize, display, indiaDate, hectare };
