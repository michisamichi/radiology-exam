/* Offline-first service worker. No question-answer data or login secrets are sent anywhere. */
const CACHE='radiology-pwa-v2026-12-11-firebase-configured-2139';
const ASSETS=['./','./index.html','./manifest.webmanifest','./firebase-config.js','./sync.js','./daily-study.js','./daily-study.css','./icons/icon-192.png','./icons/icon-512.png','./icons/apple-touch-icon-180.png','./icons/favicon-64.png',...["./assets/2014/2014_Q001_figure.png","./assets/2014/2014_Q004_figure.png","./assets/2014/2014_Q095_figure.png","./assets/2015/2015_Q066_prostate_MRI.png","./assets/2016/Q051_original.png","./assets/2016/Q057_original.png","./assets/2016/Q086_original.png","./assets/2018/2018-Q007.png","./assets/2019/exam_2019_q025.png","./assets/2020/Q076_graph.png","./assets/2022/Q098_X線管_原本図.png"]];
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(names=>Promise.all(names.filter(x=>x.startsWith('radiology-pwa-')&&x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==self.location.origin)return;
 event.respondWith(caches.match(req).then(hit=>{
  if(hit)return hit;
  return fetch(req).then(response=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE).then(c=>c.put(req,copy));}
    return response;
  }).catch(()=>{if(req.mode==='navigate')return caches.match('./index.html');return Response.error()});
 }));
});
