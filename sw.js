// My Plans v0.8.5: version-pinned, network-first PWA cache.
const VERSION='0.8.5';
const CACHE='my-plans-build-'+VERSION;
const ASSETS=['./index.html','./style.css?v=085','./app.js?v=085','./cloud.js?v=085','./manifest.json?v=085','./icon.png?v=085','./icon512.png?v=085'];
const ROOT=new URL('./',self.registration.scope);
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    // One coherent offline fallback; a failed network request must not keep an old SW active forever.
    await Promise.all(ASSETS.map(async path=>{
      try{const req=new Request(new URL(path,ROOT),{cache:'reload'});
        const response=await fetch(req);
        if(response.ok)await cache.put(req,response);
      }catch(e){/* Offline: keep already available cached resources. */}
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key.startsWith('my-plans-')&&key!==CACHE).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url);
  // Firebase and other cross-origin scripts must be handled entirely by the browser.
  if(url.origin!==self.location.origin)return;
  if(!url.pathname.startsWith(ROOT.pathname))return;
  const isDocument=request.mode==='navigate';
  const isAsset=/\.(?:js|css|html|json|png|svg|ico)$/i.test(url.pathname);
  if(!isDocument&&!isAsset)return;
  event.respondWith((async()=>{
    try{
      const response=await fetch(request,{cache:'no-store'});
      if(response.ok){
        const clone=response.clone();
        event.waitUntil(caches.open(CACHE).then(cache=>cache.put(request,clone)).catch(()=>{}));
      }
      return response;
    }catch(error){
      const cache=await caches.open(CACHE);
      // Do not fall back to a different build when loading a version-pinned asset.
      const exact=await cache.match(request);
      if(exact)return exact;
      if(isDocument){
        const home=await cache.match(new URL('./index.html',ROOT));
        if(home)return home;
      }
      return Response.error();
    }
  })());
});
