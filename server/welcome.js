'use strict';
function greeting(text){return /^(?:hi|hello|hey|namaste|namaskar|नमस्ते|नमस्कार|हैलो|हेलो|স্বাগতম|নমস্কার|નમસ્તે|ನಮಸ್ಕಾರ|ਸਤ ਸ੍ਰੀ ਅਕਾਲ|வணக்கம்|నమస్కారం|നമസ്കാരം|ନମସ୍କାର)[.!।\s]*$/iu.test(String(text||'').trim());}
const introduction='Welcome to BimaSathi. I help you record crop loss, fill details and keep photos and documents together. A saved draft is not an official claim submission. Choose your language below, or say its name. I will remember your choice.';
const introductionHindi='बीमासाथी में आपका स्वागत है। मैं फसल का नुकसान दर्ज करने, जानकारी भरने और फोटो व दस्तावेज़ रखने में मदद करता हूँ। सुरक्षित ड्राफ्ट आधिकारिक दावा जमा करना नहीं है। नीचे अपनी भाषा चुनें या उसका नाम बोलें। मैं आपकी पसंद याद रखूँगा।';
function dedicated(config){return /^\d{10,15}$/u.test(config.businessNumber||'')&&config.businessNumber!==config.protectedNumber;}
module.exports={greeting,introduction,introductionHindi,dedicated};
