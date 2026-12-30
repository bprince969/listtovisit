/** Styles and script for the public property pages. Inlined so a page is a single fast request. */
export const SITE_CSS = `
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;font-family:'Schibsted Grotesk',system-ui,sans-serif;font-size:16px;line-height:1.5;color:#16292B;background:#fff}
h1,h2,p,dl,dd,ul{margin:0}ul{padding:0;list-style:none}img{display:block;width:100%;object-fit:cover}
button,input,select{font:inherit;color:inherit}button{cursor:pointer}a{color:var(--bt)}
:focus-visible{outline:3px solid #2563EB;outline-offset:2px}
h2{font-size:22px;line-height:1.25}.mut{color:#566769}
.wrap{max-width:1200px;margin:0 auto;padding:24px 16px 56px}
.btns{display:flex;flex-wrap:wrap;gap:8px}
.b{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 20px;border:1px solid var(--brand);border-radius:8px;background:var(--brand);color:var(--on);font-weight:600;text-decoration:none}
.b:disabled{opacity:.6;cursor:default}
.b.alt{background:#fff;color:#16292B;border-color:#A9B8B7}
.logo{width:44px;height:44px;border-radius:8px;object-fit:contain;background:#fff}.logo.mono{display:grid;place-items:center;font-size:17px;font-weight:700;color:var(--bt)}
.hero{background:var(--brand);color:var(--on)}.hero .wrap{padding:32px 16px;display:flex;flex-wrap:wrap;gap:24px 40px;align-items:flex-end;justify-content:space-between}
.hero h1{font-size:clamp(34px,5vw,56px);line-height:1.05;letter-spacing:-.025em;margin-top:16px;overflow-wrap:anywhere}.hero p{font-size:18px;margin-top:10px}
.hero .b{background:#fff;color:#16292B;border-color:#fff}.hero .b.alt{background:transparent;color:var(--on);border-color:var(--on)}
.filters{display:flex;flex-wrap:wrap;gap:12px 16px;align-items:flex-end}.filters .lab{flex:0 1 200px}.filters .grow{flex:1 1 240px}
.lab{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600}
.lab input,.lab select{width:100%;height:48px;padding:0 12px;border:1px solid #A9B8B7;border-radius:8px;background:#fff;font-size:16px;font-weight:400}
.chip{min-height:48px;padding:0 16px;border:1px solid #A9B8B7;border-radius:8px;background:#fff;font-weight:600}.chip[aria-pressed=true]{background:var(--brand);border-color:var(--brand);color:var(--on)}
.count{margin:24px 0 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr));gap:32px 24px}
.home{color:#16292B;text-decoration:none;min-width:0}.home img,.home .blank{aspect-ratio:8/5;border-radius:12px}
.blank{display:grid;place-items:center;width:100%;aspect-ratio:8/5;background:#EDF1F0;color:#566769;font-size:14px;text-align:center}
.t{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 16px;margin-top:12px;font-size:20px;line-height:1.3;font-weight:700}
.top{border-bottom:1px solid #DCE4E3}.top .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 24px;padding:8px 16px}.top a{display:flex;align-items:center;gap:12px;min-height:44px;text-decoration:none;font-weight:600}.top a:first-child{color:#16292B;font-weight:700;font-size:18px}
.top .logo{width:32px;height:32px;border-radius:6px}.top .mono{background:var(--brand);color:var(--on);font-size:13px}
.prop{display:flex;flex-wrap:wrap;gap:40px 48px;align-items:flex-start}.prop>div{flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:32px}.prop>aside{flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:24px}
.big{position:relative;border-radius:12px;overflow:hidden}.big img{aspect-ratio:8/5}
.sold{position:absolute;left:0;bottom:0;background:#8A2F1E;color:#fff;font-size:22px;font-weight:700;padding:10px 24px;border-radius:0 12px 0 0}
.thumbs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:8px}.thumbs button{padding:0;border:0;border-radius:8px;overflow:hidden;background:none}.thumbs img{aspect-ratio:4/3}.thumbs [aria-pressed=true]{box-shadow:0 0 0 3px var(--bt)}
.head{display:flex;flex-wrap:wrap;gap:16px 32px;align-items:flex-end;justify-content:space-between}
.prop h1{font-size:clamp(30px,4vw,44px);line-height:1.1;letter-spacing:-.02em;overflow-wrap:anywhere}.head .mut{margin-top:8px}.price{font-size:26px;font-weight:700;margin-top:12px}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:20px 24px;padding:20px 0;border:solid #DCE4E3;border-width:1px 0}.facts dt{font-size:14px;color:#566769}.facts dd{font-weight:600;overflow-wrap:anywhere}
.vid{display:block;width:min(100%,320px);aspect-ratio:9/16;margin-top:12px;border-radius:12px;background:#16292B;object-fit:cover}
.links{display:flex;flex-wrap:wrap;gap:0 24px}.links a{display:flex;align-items:center;min-height:44px;font-weight:600}
.hl{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px 24px;margin-top:12px}
.loc{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0 16px;margin-top:12px;padding:8px 16px;border:1px solid #DCE4E3;border-radius:12px}.loc a{display:flex;align-items:center;min-height:44px;font-weight:600}
.ask{background:#F1F5F4;border-radius:12px;padding:24px;display:flex;flex-direction:column;gap:16px}.ask p{color:#41575A}.ask h2+p{margin-top:8px}.ask form{display:flex;flex-direction:column;gap:14px}
.ok{display:flex;gap:10px;font-size:13px;line-height:1.45;color:#41575A}.ok input{flex:none;width:20px;height:20px;margin:0;accent-color:var(--bt)}
.ask .err{color:#9F1239;font-weight:600}.err:empty{display:none}.ask .done{padding:16px;background:#fff;border-radius:8px;color:#16292B;font-weight:600}
.ag{display:flex;gap:14px;align-items:center}.ag>span{flex:none;width:52px;height:52px;border-radius:50%;background:var(--brand);color:var(--on);display:grid;place-items:center;font-weight:700}
.more{flex:1 1 100%;min-width:0}.more>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:16px 24px;margin-top:16px}.more a{display:flex;gap:14px;align-items:center;color:#16292B;text-decoration:none}.more a>img,.more .blank{flex:none;width:124px;height:88px;aspect-ratio:auto;border-radius:8px}.more a>span:last-child{display:flex;flex-direction:column}
.foot{background:#F1F5F4;font-size:13px;color:#4C5E60}.foot p{max-width:1200px;margin:0 auto;padding:24px 16px}
dialog{width:min(440px,calc(100vw - 32px));padding:0;border:0;border-radius:12px;color:inherit}dialog::backdrop{background:rgba(22,41,43,.55)}
.dhead{display:flex;justify-content:space-between;align-items:center}.x{display:grid;place-items:center;width:44px;height:44px;margin:-10px;border:0;background:none}
`;

export const SITE_JS = `
(function(){
var $=function(s){return document.querySelector(s)},all=function(s){return [].slice.call(document.querySelectorAll(s))};
var post=function(url,body){return fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:true})};
var params=new URLSearchParams(location.search),listing=document.body.dataset.listing,view=null;
if(listing)view=post('/public/views',{listingId:listing,utmSource:params.get('utm_source')||undefined,referrer:document.referrer||undefined,r:params.get('r')||undefined}).then(function(r){return r.ok?r.json():null}).catch(function(){return null});
var did={};
var act=function(a){if(!view||did[a])return;did[a]=1;view.then(function(v){if(v&&v.viewId)post('/public/views/'+v.viewId+'/actions',{action:a}).catch(function(){})})};
document.addEventListener('play',function(){act('VIDEO')},true);
document.addEventListener('click',function(ev){
var a=ev.target.closest('[data-act]');if(a)act(a.dataset.act);
var b=ev.target.closest('button');if(!b)return;
if(b.dataset.shot){$('#big').src=b.dataset.shot;all('[data-shot]').forEach(function(x){x.setAttribute('aria-pressed',x===b)});act('PHOTOS')}
else if(b.id==='gocall'){$('#ask').scrollIntoView({block:'center'});var i=$('#ask input:not([type=hidden])');if(i)i.focus({preventScroll:true})}
else if('openCall' in b.dataset)$('#call').showModal();
else if('closeCall' in b.dataset)$('#call').close();
else if('type' in b.dataset){type=b.dataset.type;all('[data-type]').forEach(function(x){x.setAttribute('aria-pressed',x===b)});filter()}
else if(b.id==='reset'){type='';$('#q').value='';$('#max').value='';all('[data-type]').forEach(function(x){x.setAttribute('aria-pressed',!x.dataset.type)});filter()}
});
var type='';
function filter(){var q=$('#q').value.trim().toLowerCase(),max=Number($('#max').value)||Infinity,n=0;
all('.home').forEach(function(h){var ok=(!type||h.dataset.types.split('|').indexOf(type)>=0)&&Number(h.dataset.from)<=max&&h.dataset.text.indexOf(q)>=0;h.hidden=!ok;if(ok)n++});
$('.count').textContent=n+(n===1?' property':' properties')+' available';$('#none').hidden=n>0}
if($('#q')){$('#q').addEventListener('input',filter);$('#max').addEventListener('change',filter)}
all('.callform').forEach(function(f){f.addEventListener('submit',function(ev){ev.preventDefault();
var err=f.querySelector('.err'),btn=f.querySelector('.b'),body={consentGiven:true};err.textContent='';btn.disabled=true;
new FormData(f).forEach(function(v,k){if(k!=='consentGiven')body[k]=v});
['utm_source','utm_medium','utm_campaign'].forEach(function(k){if(params.get(k))body[k.replace(/_(.)/,function(_,c){return c.toUpperCase()})]=params.get(k)});
post('/public/leads',body).then(function(r){return r.json().then(function(d){if(!r.ok)throw new Error(d.message||'Something went wrong. Please try again.');
var p=document.createElement('p');p.className='done';p.setAttribute('role','status');p.textContent=d.message;f.replaceWith(p)})}).catch(function(x){err.textContent=x instanceof TypeError?'No connection. Please try again.':x.message;btn.disabled=false})})});
})();
`;
