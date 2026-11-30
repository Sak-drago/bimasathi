'use strict';

const { cleanDictation }=require('./commands');
const { digits }=require('./locale-values');
const ws=require('./workspace');

const options = {
    REMINDERS:['reminders','Reminders'], WEATHER:['weather','Weather updates'], COMMUNITY:['community','Community updates'],
    RETAIN:['retainProfile','Seasonal profile'], DISCREET:['discreet','Discreet messages'], LOCATION:['location','Location context'],
};
const clocks={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,
    'एक':1,'दो':2,'तीन':3,'चार':4,'पाँच':5,'छह':6,'सात':7,'आठ':8,'नौ':9,'दस':10,'ग्यारह':11,'बारह':12};
const formatHour=hour=>`${String(hour).padStart(2,'0')}:00`;
const clockTokens=Object.keys(clocks).join('|');
function parseQuiet(text) {
    const value=digits(cleanDictation(text)).toLowerCase().replace(/\b([ap])\.?\s?m\.?/gu,'$1m').replace(/\s+/gu,' ');
    const range=value.match(new RegExp(`^(?:from |quiet(?: hours)? |शांत समय )?((?:(?:सुबह|रात|शाम) )?(?:\\d{1,2}(?::00)?|${clockTokens})(?: ?[ap]m)?)\\s*(?:to|until|से|–|—|-| )\\s*((?:(?:सुबह|रात|शाम) )?(?:\\d{1,2}(?::00)?|${clockTokens})(?: ?[ap]m)?)(?: तक)?$`,'u'));
    if(!range)return;
    const hours=range.slice(1).map(time=>{
        const meridiem=time.match(/([ap]m)$/u)?.[1] || (time.startsWith('सुबह ')?'am':/^(?:रात|शाम) /u.test(time)?'pm':null);
        const part=time.replace(/^(?:सुबह|रात|शाम) /u,'').replace(/(:00)?(?: ?[ap]m)?$/u,'');
        const n=Object.hasOwn(clocks,part)?clocks[part]:Number(part);
        if(meridiem)return n<1||n>12?NaN:n%12+(meridiem==='pm'?12:0);
        return n;
    });
    if(hours.every(h=>Number.isInteger(h)&&h>=0&&h<=23) && hours[0]!==hours[1])return {quietStart:hours[0],quietEnd:hours[1]};
}
function result(reply,interactive){
    return {handled:true,reply,interactive,translate:true};
}
const resume = {id:'CLAIM RESUME',title:'Continue form'};
const mainMenu = {id:'MENU',title:'Main menu'};
const list = (prompt,rows) => ({kind:'list',prompt,button:'Choose preference',rows});
const buttons = (prompt,items) => ({kind:'buttons',prompt,buttons:items});
function preferenceMenu(prefs, prefix='') {
    const lines=Object.values(options).map(([key,title])=>`${title}: ${prefs[key]?'on':'off'}`);
    return result(`${prefix?prefix+'\n':''}${lines.join('\n')}\nQuiet hours: ${formatHour(prefs.quietStart??20)} to ${formatHour(prefs.quietEnd??8)} India time. Say the preference name to change it.`,
        list('Preferences',[...Object.entries(options).map(([id,[,title]])=>({id:`PREF ${id}`,title})),{id:'QUIET',title:'Set quiet hours'},resume,mainMenu]));
}
async function handlePreferences(client,{farmer,claim,job,text,voiceIntent}) {
    const value=cleanDictation(text);
    const readingQuiet=claim.chat_state?.setting==='quiet';
    const menu=/^(?:preferences|privacy and notifications|settings|सेटिंग्स|पसंद)$/iu.test(value);
    const quiet=/^(?:quiet(?: hours)?|set quiet hours|change quiet hours|शांत समय)$/iu.test(value);
    const clear=()=>client.query("UPDATE cases SET chat_state=chat_state-'setting' WHERE id=$1",[claim.id]);
    if(readingQuiet && /^(?:menu(?: [23])?|main menu|help|back|cancel|वापस|बंद करो|claim resume|resume claim form|continue claim(?: form)?)$/iu.test(value)){
        await clear();
        return /menu|help|resume|continue/iu.test(value) ? undefined : preferenceMenu(farmer.preferences,'Quiet hours unchanged.');
    }
    if(menu) {
        if(readingQuiet)await clear();
        return preferenceMenu(farmer.preferences || {});
    }
    const alias=Object.entries(options).find(([name,[,label]])=>[name,label,`PREF ${name}`].some(choice=>choice.toLowerCase()===value.toLowerCase()));
    if(alias){
        const [name,[key,label]]=alias;
        if(readingQuiet)await clear();
        return result(`${label} are ${farmer.preferences?.[key]?'on':'off'}. Say ${label} on or ${label} off, or tap a choice.`,buttons(label,[
            {id:`${name} ON`,title:'Turn on'},{id:`${name} OFF`,title:'Turn off'},{id:'PREFERENCES',title:'Preferences'}]));
    }
    const toggle=value.match(/^(?:turn )?(.+?)\s+(on|off)$/iu) || value.match(/^(?:turn )?(on|off)\s+(.+)$/iu)?.map((v,i,a)=>i===1?a[2]:i===2?a[1]:v);
    const option=toggle && Object.entries(options).find(([name,[,label]])=>[name,label].some(choice=>choice.toLowerCase()===toggle[1].toLowerCase()));
    const actor={kind:'farmer',id:job.sender};
    if(option) {
        if(readingQuiet)await clear();
        const [key,label]=option[1], enabled=toggle[2].toLowerCase()==='on';
        const updated=await ws.apply(client,actor,claim,'preferences',{[key]:enabled});
        return preferenceMenu(updated.preferences,`${label} ${enabled?'turned on':'turned off'}.`);
    }
    if(readingQuiet && ['choose','detail'].includes(voiceIntent) && !quiet && !/^quiet\s+/iu.test(value)){
        await clear();
        return;
    }
    if(quiet || readingQuiet || /^quiet\s+/iu.test(value)) {
        const hours=parseQuiet(value);
        if(hours) {
            const updated=await ws.apply(client,actor,claim,'preferences',hours);
            if(readingQuiet)await clear();
            return preferenceMenu(updated.preferences,'Quiet hours saved.');
        }
        ws.owner(actor,claim);
        await client.query("UPDATE cases SET chat_state=jsonb_set(chat_state,'{setting}','\"quiet\"') WHERE id=$1",[claim.id]);
        return result(`${quiet?'':'The times were unclear or the same. '}Say both different times in one message, for example 8 PM to 8 AM or 20 to 8. Use whole hours in India time.`,
            buttons('Set quiet hours',[{id:'QUIET 20 8',title:'20:00 to 08:00'},{id:'PREFERENCES',title:'Preferences'},resume]));
    }
}
module.exports={handlePreferences,parseQuiet};
