'use strict';
const starts=[0x0966,0x09e6,0x0a66,0x0ae6,0x0b66,0x0be6,0x0c66,0x0ce6,0x0d66];
function digits(value){return String(value||'').replace(/[\u0966-\u096f\u09e6-\u09ef\u0a66-\u0a6f\u0ae6-\u0aef\u0b66-\u0b6f\u0be6-\u0bef\u0c66-\u0c6f\u0ce6-\u0cef\u0d66-\u0d6f]/gu,char=>String(char.charCodeAt(0)-starts.find(start=>char.charCodeAt(0)>=start&&char.charCodeAt(0)<start+10)));}
const units={acres:['acre','acres','एकड़','एकड़','एकर','একর','એકર','ಎಕರೆ','ಎಕರೆಗಳು','ਏਕੜ','ஏக்கர்','ஏக்கர்கள்','ఎకరం','ఎకరాలు','ఎకరాల','ഏക്കർ','ഏക്കര്‍','ଏକର'],hectares:['hectare','hectares','ha','हेक्टेयर','हेक्टर','হেক্টর','હેક્ટર','ಹೆಕ್ಟೇರ್','ਹੈਕਟੇਅਰ','ஹெக்டேர்','హెక్టారు','హెక్టార్లు','ഹെക്ടർ','ഹെക്ടര്‍','ହେକ୍ଟର']};
const smallNumbers=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve',
    'thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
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

function wholeNumber(words) {
    if(words[0]==='and')return wholeNumber(words.slice(1));
    for(const [scale,multiplier] of [['crore',10000000],['lakh',100000],['thousand',1000],['hundred',100]]) {
        const index=words.indexOf(scale);
        if(index<0)continue;
        const count=shortNumber(words.slice(0,index));
        const remainder=index===words.length-1?0:wholeNumber(words.slice(index+1));
        return count>0 && remainder>=0 && remainder<multiplier?count*multiplier+remainder:undefined;
    }
    return shortNumber(words);
}
function quantity(input) {
    const value=digits(input).toLowerCase().trim();
    if(/^\d+(?:\.\d+)?$/u.test(value))return Number(value);
    const half={'half':0.5,'half an':0.5,'half a':0.5,'आधा':0.5,'अर्धा':0.5,'डेढ़':1.5,'डेढ़':1.5,'दीड':1.5,'ढाई':2.5};
    if(Object.hasOwn(half,value))return half[value];
    const compoundHalf=value.match(/^(.+) and a half$/u);
    if(compoundHalf){
        const whole=wholeNumber(compoundHalf[1].split(/[\s-]+/u));
        if(whole!=null)return whole+0.5;
    }
    const words=value.split(/[\s-]+/u);
    const point=words.indexOf('point');
    if(point<0)return wholeNumber(words);
    const whole=wholeNumber(words.slice(0,point));
    const decimal=words.slice(point+1).map(word=>shortNumber([word]));
    if(whole!=null && decimal.length && decimal.every(n=>n>=0&&n<10))
        return Number(`${whole}.${decimal.join('')}`);
}
function area(input) {
    const value=digits(input).normalize('NFC').toLowerCase().trim().replace(/[।.!]+$/u,'');
    for(const [unit,names] of Object.entries(units)) {
        const suffix=names.find(name=>value.endsWith(name) && /[\s\d]/u.test(value.at(-(name.length+1)) || ''));
        if(!suffix)continue;
        const amount=quantity(value.slice(0,-suffix.length));
        return amount>0 && amount<=100000?{value:amount,unit}:null;
    }
    return null;
}
function quotedArea(input) {
    const literal=area(input);
    if(literal)return literal;
    const text=digits(input).normalize('NFC');
    for(const match of text.matchAll(/\d+(?:\.\d+)?\s*[^\d\s,.;।]+/gu)){
        const parsed=area(match[0]);
        if(parsed)return parsed;
    }
    return null;
}
function unknownPolicy(value){return ['unknown','not known',"don't know",'नहीं पता','पता नहीं','माहित नाही','জানি না','জানা নেই','ખબર નથી','મને ખબર નથી','ಗೊತ್ತಿಲ್ಲ','ಪತ್ತೆ ಇಲ್ಲ','ਪਤਾ ਨਹੀਂ','தெரியாது','எனக்கு தெரியாது','తెలియదు','నాకు తెలియదు','അറിയില്ല','എനിക്കറിയില്ല','ଜଣା ନାହିଁ','ମୁଁ ଜାଣିନି'].includes(String(value||'').normalize('NFC').trim().toLowerCase().replace(/[।.!]+$/u,''));}
module.exports={digits,area,quotedArea,unknownPolicy,quantity,smallNumbers,shortNumber};
