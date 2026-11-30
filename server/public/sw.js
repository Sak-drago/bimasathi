'use strict';
// Cache public application files only. Farmer cases, tokens, API responses and uploads never enter this cache.
const VERSION='bimasathi-shell-flow-v3';
const FILES=['/','/chat.html','/claim.html','/desk.html','/claims.css','/claim-ui.js','/claim-locales.json','/chat.css','/desk.css','/smart-camera.css','/voice-nav.css','/ui-icons.css','/ui-icons.svg','/home.js','/lang.js','/flow-copy.js','/desk-copy.js','/language-state.js','/server-voice.js','/understand.js','/smart-camera.js','/chat-store.js','/chat.js','/desk.js','/voice-nav.js','/logo.svg','/favicon.svg'];
self.addEventListener('install',event=>event.waitUntil(caches.open(VERSION).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('bimasathi-shell-')&&k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 const quick=url.pathname==='/chat.html' && url.search==='?quick=1';
 if(request.method!=='GET'||url.origin!==self.location.origin||(url.search&&!quick)||!FILES.includes(url.pathname))return;
 event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();event.waitUntil(caches.open(VERSION).then(c=>c.put(url.pathname,copy)));}return response;}).catch(()=>caches.match(url.pathname)));
});
