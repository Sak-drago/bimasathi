'use strict';
// Only the agreed Bulbul language set is offered end to end. No automatic fallback.
const LANGUAGES = Object.freeze([
    { id: 'hi', code: 'hi-IN', name: 'हिन्दी', english: 'Hindi', speaker: 'tarun_hi_conversational' },
    { id: 'en', code: 'en-IN', name: 'English', english: 'English', speaker: 'simran_en_customer' },
    { id: 'bn', code: 'bn-IN', name: 'বাংলা', english: 'Bengali', speaker: 'roopa_bn_conversational' },
    { id: 'gu', code: 'gu-IN', name: 'ગુજરાતી', english: 'Gujarati', speaker: 'pooja_gu_conversational' },
    { id: 'kn', code: 'kn-IN', name: 'ಕನ್ನಡ', english: 'Kannada', speaker: 'chaitra_kn_conversation' },
    { id: 'mr', code: 'mr-IN', name: 'मराठी', english: 'Marathi', speaker: 'ishita_mr_conversational' },
    { id: 'pa', code: 'pa-IN', name: 'ਪੰਜਾਬੀ', english: 'Punjabi', speaker: 'anand_pa_conversation' },
    { id: 'ta', code: 'ta-IN', name: 'தமிழ்', english: 'Tamil', speaker: 'gokul_ta_narration' },
    { id: 'te', code: 'te-IN', name: 'తెలుగు', english: 'Telugu', speaker: 'kavitha_te_conversation' },
    // v4 accepts these languages with an existing persona; native-speaker QA is required.
    { id: 'ml', code: 'ml-IN', name: 'മലയാളം', english: 'Malayalam', speaker: 'tarun_hi_conversational' },
    { id: 'od', code: 'od-IN', name: 'ଓଡ଼ିଆ', english: 'Odia', speaker: 'tarun_hi_conversational' },
]);
function language(value = 'hi') {
    const key = String(value).toLowerCase().replace('_', '-').split('-')[0];
    return LANGUAGES.find(item => item.id === (key === 'or' ? 'od' : key));
}
const ALIASES={hi:['hindi','हिंदी','हिन्दी','हिन्दी भाषा'],en:['english','अंग्रेजी','अंग्रेज़ी','इंग्लिश'],bn:['bengali','bangla','বাংলা','বাংলায়'],gu:['gujarati','ગુજરાતી','ગુજરાતીમાં'],kn:['kannada','ಕನ್ನಡ','ಕನ್ನಡದಲ್ಲಿ'],mr:['marathi','मराठी','मराठीत'],pa:['punjabi','ਪੰਜਾਬੀ','ਪੰਜਾਬੀ ਵਿੱਚ'],ta:['tamil','தமிழ்','தமிழில்'],te:['telugu','తెలుగు','తెలుగులో'],ml:['malayalam','മലയാളം','മലയാളത്തിൽ'],od:['odia','oriya','ଓଡ଼ିଆ','ଓଡ଼ିଆରେ']};
for(const [id,name] of Object.entries({en:'अंग्रेजी',bn:'बंगाली',gu:'गुजराती',kn:'कन्नड़',mr:'मराठी',pa:'पंजाबी',ta:'तमिल',te:'तेलुगु',ml:'मलयालम',od:'ओड़िया'}))ALIASES[id].push(name);
function languageCommand(text) {
    const value=String(text||'').normalize('NFC').toLowerCase().trim().replace(/[.!?।॥]+$/u,'');
    if(value==='hi')return; // An ordinary greeting is not an explicit language selection.
    const explicit=value.match(/^(?:language|भाषा)\s+([a-z]{2})(?:-in)?$/u);if(explicit)return language(explicit[1]);
    const exact=language(value);if(exact&&[exact.id,exact.code.toLowerCase()].includes(value))return exact;
    for(const item of LANGUAGES)for(const alias of ALIASES[item.id]){
        if(value===alias)return item;
        if(value.includes(alias)&&value.length<100&&/(?:language|speak|talk|switch|change|use |भाषा|बोल|बात|करो|करें|चाहिए|বাংল|বল|বলো|কথা|भाषेत|मला|बोला|बोलू|பேசு|மொழி|பேச|మాట్లా|భాష|ಮಾತನಾ|ಭಾಷೆ|സംസാരി|ഭാഷ|બોલ|ભાષા|ਬੋਲ|ਭਾਸ਼ਾ|କୁହ|ଭାଷା)/u.test(value))return item;
    }
}
function detectTextLanguage(text) {
    const value=String(text||'').normalize('NFC');if(value.replace(/[^\p{L}]/gu,'').length<8)return;
    const scripts=[['bn',/[\u0980-\u09ff]/u],['gu',/[\u0a80-\u0aff]/u],['kn',/[\u0c80-\u0cff]/u],['ml',/[\u0d00-\u0d7f]/u],['pa',/[\u0a00-\u0a7f]/u],['ta',/[\u0b80-\u0bff]/u],['te',/[\u0c00-\u0c7f]/u],['od',/[\u0b00-\u0b7f]/u]];
    for(const [id,pattern]of scripts)if(pattern.test(value))return id;
    if(/[\u0900-\u097f]/u.test(value))return /(?:माझ|झाल|आहे|होत|नुकसान झाले|मला|शेतात|पिकाच)/u.test(value)?'mr':'hi';
    if(/\b(?:mera|meri|fasal|khet|nuksan|nuksaan|gehun|gaon|barish)\b/iu.test(value))return 'hi';
    if(value.trim().split(/\s+/u).length>=3&&/^[\p{Script=Latin}\p{N}\p{P}\p{Z}\s]+$/u.test(value))return 'en';
}
module.exports = { LANGUAGES, language, languageCommand, detectTextLanguage, ALIASES };
