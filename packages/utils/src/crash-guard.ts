/**
 * The crash guard (both apps): a tiny script in <head>, run with the theme
 * script (so the Content-Security-Policy hash already covers it).
 *
 * Why: Next.js 15.5 draws its own last-resort screen ("Application error: a
 * client-side exception has occurred") when its router itself fails. That
 * screen sits above every error screen of ours (app/global-error.tsx is
 * inside the router), so ours never shows. The known case is the React #310
 * fault in the bundled react-dom while a "not found" page is being opened.
 * The real fix is in Next.js itself (a patch, or Next 16.4); until then this
 * guard replaces that blank screen with a plain "Page not found" and a
 * "Go back" button, and reports it (the same report as our error screens).
 *
 * It only acts on Next's own fallback (<html id="__next_error__"> with that
 * text); it never touches a page that works. Plain ES5, no dependencies.
 */
export function crashGuardScript(opts: { home: string; homeLabel: string; reportUrl: string }): string {
  const page = [
    '<main role="alert" data-testid="crash-guard" style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;box-sizing:border-box;font-family:system-ui,-apple-system,\'Segoe UI\',Roboto,sans-serif;background:#f8fafc;color:#0f172a">',
    '<div style="width:100%;max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:32px 24px;text-align:center">',
    '<h1 style="font-size:1.25rem;margin:0 0 8px">Page not found</h1>',
    '<p style="margin:0;color:#475569;font-size:.9rem;line-height:1.55">This page could not be opened. Nothing you entered has been lost.</p>',
    '<div style="margin-top:24px;display:flex;flex-wrap:wrap;gap:10px;justify-content:center">',
    '<button type="button" id="ejo-crash-back" style="border:0;border-radius:10px;padding:10px 18px;font-size:.9rem;font-weight:600;cursor:pointer;background:#3E4095;color:#fff;min-height:44px">Go back</button>',
    `<a href="${opts.home}" style="border:1px solid #e2e8f0;border-radius:10px;padding:10px 18px;font-size:.9rem;font-weight:600;color:#0f172a;text-decoration:none;min-height:44px;box-sizing:border-box;display:inline-flex;align-items:center">${opts.homeLabel}</a>`,
    '</div></div></main>',
  ].join('');
  return `(function(){try{
var done=false,tries=0;
function report(){try{var a=new Uint32Array(2);crypto.getRandomValues(a);var ref=String(1000000000+(a[0]%900000)*10000+(a[1]%10000));
var body=JSON.stringify({ref:ref,name:'RouterFallback',message:'Next.js router failed: showed Page not found with Go back instead of its blank screen',path:location.pathname});
if(navigator.sendBeacon){navigator.sendBeacon(${JSON.stringify(opts.reportUrl)},new Blob([body],{type:'application/json'}));}
else{fetch(${JSON.stringify(opts.reportUrl)},{method:'POST',headers:{'Content-Type':'application/json'},body:body,keepalive:true});}}catch(e){}}
function look(){if(done)return;var h=document.documentElement;if(!h||h.id!=='__next_error__')return;var b=document.body;
if(!b||(b.textContent||'').indexOf('Application error')<0){if(tries++<20)setTimeout(look,50);return;}
done=true;b.innerHTML=${JSON.stringify(page)};document.title='Page not found';report();
var back=document.getElementById('ejo-crash-back');if(back){back.onclick=function(){
if(history.length>1){window.addEventListener('popstate',function(){location.reload();});history.back();}else{location.href=${JSON.stringify(opts.home)};}};back.focus();}}
var mo=new MutationObserver(function(){tries=0;look();});
mo.observe(document.documentElement,{attributes:true,attributeFilter:['id']});
function watchBody(){if(document.body)mo.observe(document.body,{childList:true});else setTimeout(watchBody,50);}
watchBody();
}catch(e){}})();`;
}
