// Широкая раскладка 16:9: контейнер заполняет экран, потолок ultrawide,
// нет горизонтального скролла на desktop/tablet/mobile. Локальный e2e,
// в GitHub Actions UI-тесты не запускаются. Запуск: npm run build &&
// node tests/wide-layout.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const BASE='http://localhost:4176';
const shots=join(process.env.HOME,'workspace/wide-layout-shots'); mkdirSync(shots,{recursive:true});
function exe(){const root=join(process.env.HOME,'.cache/ms-playwright');for(const d of readdirSync(root).filter(d=>d.startsWith('chromium-')).sort().reverse()){const e=join(root,d,'chrome-linux64/chrome');if(existsSync(e))return e;}throw new Error('no chromium')}
const admin={id:'u1',username:'nikita',avatarUrl:null,role:'developer'};
const items=Array.from({length:60},(_,i)=>({shikimoriId:i+1,titles:{ru:`Тайтл номер ${i+1} с достаточно длинным названием`,en:`Title ${i+1}`,original:null},posterUrl:null,year:2020+(i%6),type:'tv',genres:['Драма','Экшен'],rating:7+(i%30)/10,status:'released',episodes:12,episodesAired:12,nextEpisodeAt:null,releases:[],voiceKeys:['anilibria'],voiceCount:3}));
async function mock(ctx){await ctx.route('https://anhub-gateway.0n26.workers.dev/**',async route=>{const url=new URL(route.request().url());const cors={'access-control-allow-origin':BASE,'access-control-allow-headers':'authorization, content-type, if-none-match','access-control-allow-methods':'GET, POST, PUT, DELETE, OPTIONS','access-control-expose-headers':'etag'};
if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
const json=(b,s=200,x={})=>route.fulfill({status:s,contentType:'application/json',headers:{...cors,...x},body:JSON.stringify(b)});
if(url.pathname==='/api/catalog/version')return json({version:1,builtAt:'2026-12-23T00:00:00Z',total:items.length,degraded:[]},200,{etag:'"v1"'});
if(url.pathname==='/api/catalog/snapshot')return json({version:1,builtAt:'2026-12-23T00:00:00Z',total:items.length,degraded:[],items},200,{etag:'"v1"'});
if(url.pathname.startsWith('/api/catalog'))return json({version:1,builtAt:null,total:items.length,limit:60,offset:0,items,item:items[0],title:items[0],voices:[],episodes:[]});
if(url.pathname==='/api/me')return json({user:admin});
if(url.pathname.includes('/schedule'))return json({days:[{date:'2026-12-23',items:items.slice(0,12).map((t,i)=>({shikimoriId:t.shikimoriId,episode:i+1,airsAt:'2026-12-23T18:00:00Z',title:t}))}]});
if(url.pathname.includes('/feed'))return json({items:Array.from({length:12},(_,i)=>({id:`e${i}`,type:'score',actor:{id:'u2',username:'friend',avatarUrl:null},titleId:i+1,score:9,createdAt:'2026-12-23T10:00:00Z',likes:2,likedByMe:false,isOwn:false})),nextCursor:null});
return json({ok:true,user:admin,items:[],total:0});});}
const preview=spawn('./node_modules/.bin/vite',['preview','--port','4176','--strictPort'],{cwd:join(process.env.HOME,'workspace/0n26.github.io'),stdio:'pipe'});
try{
for(let i=0;i<60;i++){try{if((await fetch(BASE)).ok)break}catch{}await new Promise(r=>setTimeout(r,500))}
const browser=await chromium.launch({executablePath:exe(),args:['--mute-audio']});
const views=[['1920x1080',1920,1080],['2560x1440',2560,1440],['1366x768',1366,768],['tablet',820,1180],['mobile',390,844]];
for(const [name,w,h] of views){
 const ctx=await browser.newContext({viewport:{width:w,height:h}});
 await mock(ctx); const page=await ctx.newPage();
 await page.addInitScript(u=>localStorage.setItem('anhub.session',JSON.stringify({sessionToken:'t',user:u})),admin);
 for(const [route,label] of [['/','catalog'],['/schedule','schedule'],['/feed','feed'],['/anime/1','title'],['/admin/overview','admin']]){
   await page.goto(BASE+route,{waitUntil:'domcontentloaded'});
   await page.waitForTimeout(900);
   const m=await page.evaluate(()=>{const c=document.querySelector('main.container');const r=c?.getBoundingClientRect();return{mainWidth:r?Math.round(r.width):0,left:r?Math.round(r.left):0,scrollW:document.documentElement.scrollWidth,innerW:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth+1}});
   console.log(name,label,JSON.stringify(m));
   if(m.overflow) throw new Error(`${name} ${label}: horizontal overflow`);
   if(w>=1920 && m.mainWidth<Math.min(w,2240)) throw new Error(`${name} ${label}: narrow container ${m.mainWidth}`);
   if(label==='catalog'||label==='title') await page.screenshot({path:join(shots,`${label}-${name}.png`)});
 }
 await ctx.close();
}
await browser.close();
}finally{preview.kill()}
