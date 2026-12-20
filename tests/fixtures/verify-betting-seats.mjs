import assert from 'node:assert/strict';const {chromium}=await import(process.env.MX_PLAYWRIGHT_MODULE||'playwright-core');
const base=process.env.MX_AUDIT_BASE||'http://127.0.0.1:4180';const b=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--mute-audio']});const p=await b.newPage({viewport:{width:440,height:782},isMobile:true,hasTouch:true});let cases=0;
try{for(const layout of ['original','classic','balanced','oval'])for(const mode of ['mixed','round']){
await p.goto(`${base}/tests/fixtures/home-screen-audit.html?layout=${layout}&scene=actions&betting=${mode}&quick=5&seats=8&hero=1`);await p.locator('#audit-stage[data-ready=true]').waitFor();
const m=await p.evaluate(()=>{const r=e=>{const a=e.getBoundingClientRect();return{x:a.x,y:a.y,w:a.width,h:a.height,r:a.right,b:a.bottom}};document.querySelectorAll('.mx-dealer').forEach(e=>e.hidden=false);return{seats:[...document.querySelectorAll('.mx-seat')].map(e=>({id:e.dataset.seat,mine:e.classList.contains('mx-seat-mine'),adjusted:e.classList.contains('mx-seat-new-backs'),dealer:r(e.querySelector('.mx-dealer')),avatar:r(e.querySelector('.mx-avatar')),info:r(e.querySelector('.mx-player-info')),backs:[...e.querySelectorAll('.mx-small-cards .mx-card-slot')].map(r)})),bets:[...document.querySelectorAll('.mx-seat-bet')].map(r),board:[...document.querySelectorAll('.mx-public-slot')].map(r),quick:[...document.querySelectorAll('.mx-quick-bet')].map(r),add:r(document.querySelector('.mx-add-time')),chat:r(document.querySelector('.mx-chat-button'))};});
const overlap=(a,b)=>a.x<b.r-.2&&a.r>b.x+.2&&a.y<b.b-.2&&a.b>b.y+.2;
for(const s of m.seats){if(s.adjusted&&s.backs.length){const gap=s.info.y-Math.max(...s.backs.map(r=>r.b));assert.ok(layout==='original'?Math.abs(gap-1)<.2:gap>=0,`${layout}: back/name gap seat ${s.id}`);}assert.ok(!overlap(s.dealer,s.info),`${layout}/${mode}: dealer vs balance seat ${s.id}`);for(const q of m.quick){assert.ok(!overlap(s.dealer,q),`${layout}: D/quick ${s.id}`);for(const c of s.backs)assert.ok(!overlap(c,q),`${layout}: back/quick ${s.id}`)}}
assert.ok(!overlap(m.add,m.chat),`${layout}: add/chat`);
for(const seat of m.seats)if(!seat.mine)assert.ok(!overlap(m.add,seat.info)&&!overlap(m.add,seat.dealer),`${layout}: add-time avoids opponent info/D ${seat.id}`);
const hero=m.seats.find(s=>s.mine);assert.ok(hero.dealer.x+hero.dealer.w/2>hero.avatar.x+hero.avatar.w/2,'hero dealer right corner');
if(layout==='original'){const bottom=Math.max(...m.board.map(r=>r.b)),quickTop=m.quick[0].y;assert.ok(Math.abs(quickTop-bottom-33)<.15,`original board gap ${quickTop-bottom}`);assert.ok(Math.abs(m.board[0].w-48.87)<.2,'original card size');}
cases++;if(process.env.MX_BETTING_SCREENSHOT_DIR)await p.screenshot({path:`${process.env.MX_BETTING_SCREENSHOT_DIR}/seats-${layout}-${mode}.png`});}
await p.goto(`${base}/tests/fixtures/home-screen-audit.html?layout=original&scene=betting-obstructions&betting=mixed&quick=5&seats=8&hero=1`);await p.locator('#audit-stage[data-ready=true]').waitFor();
const pools=await p.locator('.mx-side-pools .mx-pool-side').evaluateAll(nodes=>nodes.map(e=>({y:e.getBoundingClientRect().y,b:e.getBoundingClientRect().bottom})));
assert.equal(pools.length,4);assert.ok(pools.every(r=>Math.abs(r.y-pools[0].y)<.1),'four side pots in one row');
const info=await p.locator('.mx-room-info').boundingBox(),board=await p.locator('.mx-public-slot').first().boundingBox();
assert.ok(pools[0].b<info.y&&info.y+info.height<board.y,'pots, details and board have separate rows');
console.log(`${cases} seat-level obstruction checks and four side-pot arrangement passed`);
}finally{await b.close();}
