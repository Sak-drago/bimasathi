'use strict';

// These are BimaSathi preparation aids, not official coverage or filing rules.
// No provider response or farmer statement can silently become an official status.
function checklist(claim, evidenceCount = 0, language = 'hi') {
    const fields = claim.fields;
    const en = language === 'en';
    const pending = [];
    for (const [key, label, hindi] of [
        ['crop', 'crop', 'फसल'], ['village', 'village/district', 'गाँव/जिला'],
        ['lossDate', 'exact loss date', 'नुकसान की तारीख'], ['area', 'affected area with unit', 'प्रभावित क्षेत्र और इकाई'],
    ]) if (!fields[key]) pending.push(en ? label : hindi);
    if (!fields.confirmedAt) pending.push(en ? 'your readback confirmation' : 'जानकारी सुनकर आपकी पुष्टि');
    if (!fields.policy) pending.push(en ? 'policy/enrolment record recovery' : 'पॉलिसी/नामांकन रिकॉर्ड खोजना');
    if (!evidenceCount) pending.push(en ? 'supporting photos/documents, if safely available' : 'सुरक्षित रूप से उपलब्ध फोटो/दस्तावेज़');
    return en ? `Preparation checklist for ${claim.id}:\n${pending.length ? pending.map(item => `• ${item}`).join('\n') : 'Your basic draft details are present.'}\nThe applicable official document list and reporting deadline still need checking. Do not delay urgent official reporting for this checklist.`
        : `${claim.id} की तैयारी:\n${pending.length ? pending.map(item => `• ${item}`).join('\n') : 'ड्राफ्ट की मूल जानकारी मौजूद है।'}\nआधिकारिक दस्तावेज़ सूची और समय सीमा जाँचना बाकी है। यह सूची पूरी करने के लिए जरूरी आधिकारिक रिपोर्ट न रोकें।`;
}

function preparationHelp(kind, claim, language = 'hi') {
    const en = language === 'en';
    const messages = {
        help: [
            'Send a short voice note or text. Commands: STATUS, REPEAT, CHECKLIST, PHOTOS, POLICY HELP, DEADLINE, CASES, OPEN case-ID, NEW, UNDO, PRIVACY, ENGLISH, HINDI, STOP. Your case remains a draft until official reporting is evidenced.',
            'छोटी आवाज़ रिकॉर्ड करके या लिखकर भेजें। कहें: मेरा क्लेम दिखाओ, दोबारा बताओ, क्या बाकी है, फोटो कैसे लें, पॉलिसी नहीं पता, समय सीमा, मेरे केस, नया केस, पिछला बदलाव हटाओ, गोपनीयता, हिंदी, ENGLISH, बंद करो। आधिकारिक रिपोर्ट का प्रमाण मिलने तक यह ड्राफ्ट है।',
        ],
        privacy: [
            'Sarvam handles speech recognition, spoken replies and AI assistance. Sarvam-105B receives your account, relevant case context and locally extracted text from selected documents. Originals stay in our own database/file storage. Do not send bank OTPs, passwords or full bank credentials. STOP pauses replies without deleting the case. PERMISSIONS controls helper/staff access; PREFERENCES controls retention and notifications.',
            'आवाज़ समझने, जवाब बोलने और AI सहायता के लिए Sarvam का उपयोग होता है। Sarvam-105B को आपकी बात, जरूरी केस जानकारी और चुने दस्तावेज़ से स्थानीय रूप से निकला टेक्स्ट भेजा जाता है। केस और असली दस्तावेज़ हमारे डेटाबेस/फाइल स्टोरेज में रहते हैं। बैंक OTP, पासवर्ड या पूरी बैंक जानकारी न भेजें। STOP से जवाब रुकते हैं, केस नहीं मिटता। PERMISSIONS से मदद की अनुमति और PREFERENCES से जानकारी रखने तथा संदेश की पसंद बदलें।',
        ],
        photos: [
            'Only if safe: send one wide view of the affected field, one close-up of damage, and one boundary/landmark view. These are our preparation suggestions, not a universal insurer requirement. Describe each image in a voice note. We cannot see the native WhatsApp camera preview or verify damage/eligibility from a photo. Unsafe to take photos? Keep the draft and use official assistance.',
            'सुरक्षित हो तभी: खेत की दूर से फोटो, नुकसान की पास से फोटो और मेड़/पहचान वाली फोटो भेजें। यह तैयारी का सुझाव है, हर बीमा कंपनी का नियम नहीं। फोटो के बारे में आवाज़ में बताएं। बॉट WhatsApp कैमरे का लाइव दृश्य नहीं देख सकता। फोटो से बीमा पात्रता की पुष्टि नहीं होती। खतरा हो तो फोटो लेने न जाएँ, आधिकारिक मदद लें।',
        ],
        policy: [
            'An unknown policy number does not prevent saving a draft. Look for an enrolment receipt, policy SMS or authorized bank/CSC/insurer record. Upload a readable policy or receipt for AI-assisted reading when enabled. Compare every proposed detail with the original before accepting. Verify crop, season, parcel and insured area with the official record. Never give anyone an OTP to find your policy.',
            'पॉलिसी नंबर न मिलने पर भी ड्राफ्ट सुरक्षित रह सकता है। नामांकन रसीद, पॉलिसी SMS या अधिकृत बैंक/CSC/बीमा रिकॉर्ड खोजें। साफ पॉलिसी या रसीद भेजकर AI सहायता से पढ़वा सकते हैं। प्रस्तावित जानकारी असली स्रोत से जाँचें। फसल, मौसम, खेत और क्षेत्र आधिकारिक रिकॉर्ड से पुष्ट करें। पॉलिसी खोजने के नाम पर OTP न दें।',
        ],
        deadline: [
            'Contact the reporting channel on your policy/enrolment receipt promptly; do not wait for photos or a polished draft. We have not verified your applicable scheme/state/season/peril reporting rule, so no exact deadline or countdown is available. BimaSathi has not submitted this case or received an official acknowledgement.',
            'अपनी पॉलिसी/नामांकन रसीद पर दिए अधिकृत रिपोर्टिंग चैनल से जल्दी संपर्क करें। फोटो या पूरा ड्राफ्ट बनने का इंतजार न करें। आपकी योजना, राज्य, मौसम और नुकसान का लागू नियम अभी सत्यापित नहीं है, इसलिए पक्की समय सीमा या उलटी गिनती नहीं बता सकते। बीमासाथी ने यह केस आधिकारिक रूप से जमा नहीं किया है।',
        ],
    };
    return messages[kind]?.[en ? 0 : 1] || null;
}

module.exports = { checklist, preparationHelp };
