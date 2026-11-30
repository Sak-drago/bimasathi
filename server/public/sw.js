'use strict';
// Cache public application files only. Farmer cases, tokens, API responses and uploads never enter this cache.
const VERSION='bimasathi-shell-operator-v4';
const FILES=[
 '/','/operator.html','/desk.html','/workspace.css','/desk.css','/ui-icons.css','/ui-icons.svg',
 '/language-state.js','/lang.js','/flow-copy.js','/desk-copy.js','/understand.js','/server-voice.js',
 '/i18n.js','/voice-ui.js','/welcome-ui.js','/workspace-ui.js','/demo-hint.js','/integration-status.js','/desk.js','/logo.svg','/favicon.svg',
 '/smart-camera.js','/smart-camera.css',
];
self.addEventListener('install',event=>event.waitUntil(caches.open(VERSION).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('bimasathi-shell-')&&k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin||url.search||!FILES.includes(url.pathname))return;
 event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();event.waitUntil(caches.open(VERSION).then(c=>c.put(url.pathname,copy)));}return response;}).catch(()=>caches.match(url.pathname)));
});
