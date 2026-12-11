const V='gb-v33',FORM='gb-form-v1',FILES=['./','index.html','style.css','app.js','program.js','i18n.js','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V&&!x.startsWith('gb-form-')).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
// network-first: updates show up immediately when online; cache only matters offline (gym with no signal)
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  // Form check model files (opt-in, ~21 MB): never in FILES, cache-first in their own cache, versioned by folder name
  if(new URL(e.request.url).pathname.includes('/form/')){e.respondWith(caches.open(FORM).then(c=>c.match(e.request,{ignoreSearch:true}).then(m=>m||fetch(e.request).then(r=>{if(r.ok)c.put(e.request,r.clone());return r}))));return}
  e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>{if(r.ok){const c=r.clone();caches.open(V).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
