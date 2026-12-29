// Network-only: never cache private card data or stale application modules.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET'||event.request.mode!=='navigate'||new URL(event.request.url).origin!==self.location.origin)return;
 event.respondWith(fetch(event.request).catch(()=>new Response('目前離線，請連線後重新開啟卡片地圖。',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})));
});
