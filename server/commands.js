'use strict';

function cleanDictation(text) {
    return String(text || '').normalize('NFC').trim().replace(/^[“"‘']+|[”"’']+$/gu, '')
        .replace(/[.!?।॥,\s]+$/gu, '').replace(/\s+/gu, ' ').trim();
}

function requestWords(text) {
    return cleanDictation(text).replace(/^please[, ]+/iu,'')
        .replace(/^(?:i (?:want|need|would like) to |(?:can|could|would) you )/iu,'')
        .replace(/[, ]+please$/iu,'').trim();
}

function command(text) {
    const value = requestWords(text);
    const commands = {
        status: /^(?:status|claim|show (?:my )?claim|(?:what is |what's )my (?:claim )?status|mera claim(?: dikhao| kahan tak pahuncha(?: hai)?)?|मेरे क्लेम की स्थिति|मेरा क्लेम(?: दिखाओ| कहाँ तक पहुँचा(?: है)?)?|स्थिति|अभी क्या करना है)$/iu,
        repeat: /^(?:repeat|repeat that|say (?:that |it )?again|dobara (?:batao|bolo)|phir se batao|दोबारा (?:बताओ|बोलो)|फिर से बताओ)$/iu,
        help: /^(?:help|menu|what can you do|madad|मदद|मेनू)$/iu,
        stop: /^(?:stop|stop the bot|band karo|बंद|बंद करो)$/iu,
        new: /^(?:new|new (?:case|claim)|(?:start|begin|create|open) (?:(?:a )?new|another) (?:case|claim)|naya (?:claim|case)|नया|नया (?:केस|क्लेम))$/iu,
        confirm: /^(?:confirm|yes|correct|haan|sahi hai|हाँ|हां|सही है|पुष्टि करें|হ্যাঁ|নিশ্চিত করুন|હા|પુષ્ટિ કરો|ಹೌದು|ದೃಢೀಕರಿಸಿ|होय|पुष्टी करा|ਹਾਂ|ਪੁਸ਼ਟੀ ਕਰੋ|ஆம்|உறுதிப்படுத்து|అవును|నిర్ధారించండి|അതെ|സ്ഥിരീകരിക്കുക|ହଁ|ନିଶ୍ଚିତ କରନ୍ତୁ)$/iu,
        english: /^(?:english|speak english|अंग्रेजी|अंग्रेज़ी)$/iu,
        hindi: /^(?:hindi|हिन्दी|हिंदी)$/iu,
        cases: /^(?:cases|my cases|show my cases|मेरे केस|मेरे क्लेम दिखाओ)$/iu,
        undo: /^(?:undo|undo last (?:edit|change)|pichla badlav hatao|पिछला बदलाव हटाओ)$/iu,
        checklist: /^(?:checklist|what is missing|kya baki hai|क्या बाकी है|क्या चाहिए)$/iu,
        privacy: /^(?:privacy|गोपनीयता|scam|धोखाधड़ी)$/iu,
        photos: /^(?:photos|photo help|how to take photos|फोटो कैसे लें|तस्वीर कैसे लें)$/iu,
        policy: /^(?:policy help|find (?:my )?policy|policy nahi pata|पॉलिसी नहीं पता|पॉलिसी खोजो)$/iu,
        deadline: /^(?:deadline|reporting help|submit|report loss|कहाँ रिपोर्ट करूँ|समय सीमा)$/iu,
    };
    return Object.keys(commands).find(key => commands[key].test(value)) || null;
}

function normalizeInput(text) {
    const value = cleanDictation(text).replace(/[०-९]/gu, digit => String(digit.charCodeAt(0) - 0x0966));
    const recognized = command(value);
    if (recognized) return recognized;
    const correction = value.match(/^(?:change |correct )?(?:the )?(area|date|crop|village)(?: (?:to|is))?\s+(.+)$/iu)
        || value.match(/^(क्षेत्र|तारीख|फसल|गाँव)(?: को)?\s+(.+?)(?: कर दो| बदलो)?$/u);
    if (correction) {
        const key = { क्षेत्र: 'AREA', तारीख: 'DATE', फसल: 'CROP', गाँव: 'VILLAGE' }[correction[1]] || correction[1].toUpperCase();
        return `${key} ${correction[2]}`;
    }
    return value;
}

module.exports = { cleanDictation, requestWords, command, normalizeInput };
