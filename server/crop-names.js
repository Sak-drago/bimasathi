'use strict';
// Generic words for a crop do not establish which crop was damaged.
const generic=new Set(['crop','crops','my crop','the crop','unknown','फसल','फ़सल','मेरी फसल','पिक','पीक','पिकाचे','पिकाची','माझे पीक','ফসল','পাক','પાક','ಬೆಳೆ','ಬೆಳೆಯ','ਫਸਲ','பயிர்','பயிர்கள்','పంట','పంటలు','കൃഷി','വിള','ଫସଲ']);
for(const value of ['my crops','the crops','field crop','my field crop','standing crop','my standing crop','ನನ್ನ ಬೆಳೆ','ಹೊಲದ ಬೆಳೆ','ನನ್ನ ಹೊಲದ ಬೆಳೆ','আমার ফসল','મારો પાક','મારા ખેતરનો પાક','माझे पीक','माझ्या शेतातील पीक','ਮੇਰੀ ਫਸਲ','எனது பயிர்','என் பயிர்','నా పంట','എന്റെ കൃഷി','എന്റെ വിള','ମୋର ଫସଲ'])generic.add(value);
function genericCrop(value){return generic.has(String(value||'').normalize('NFC').toLowerCase().trim().replace(/[.!।]+$/u,''));}
module.exports={genericCrop};
