import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultTableUi} from '../.test-build/assets/style1/table/layouts/DefaultTableUi.js';
import {TexasGamePersonalSettings} from '../.test-build/data/TexasGamePersonalSettings.js';
const state={seatCount:8,mySeat:4,players:[{seat:4,cards:[14,29]}]};
test('seated betting area centers the hand, separates avatar and bet, and preserves opponent geometry',()=>{
 for(const id of ['original','classic','balanced','oval'])for(const [w,h] of [[440,782],[375,500],[320,400],[390,844]]){
  const layout=defaultTableUi.createLayout(id);layout.resize(w,h,false,h-57);
  const old=layout.positions(state);
  for(const mode of ['mixed','round']){
   layout.bettingLayout=mode;
   const next=layout.positions(state),p=next.get(4),u=layout.unit;
   assert.ok(Math.abs((p.x+p.cardsX*p.scale)*u-w/2)<.001);
   assert.ok(p.x*u<w/2&&p.x*u+p.betX*p.scale*u>w/2);
   for(const [seat,position] of next)if(seat!==4){
    const before=old.get(seat);
    assert.equal(position.scale,before.scale);
    assert.equal(position.x,before.x);
   }
   const control=layout.controls(state,1),top=parseFloat(control.styles.top)+28;
   assert.ok(top>(p.y+p.cardsY*p.scale)*u);
   assert.ok(top+parseFloat(control.styles['--mx-op-button-size'])/2<h-57);
  }
  layout.bettingLayout='original';assert.deepEqual(layout.positions(state),old);
 }
});
test('new betting preferences default to mixed, persist per account and reset with quick settings',()=>{
 const values=new Map(),original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}});
 try{
  const s=new TexasGamePersonalSettings('betting-test');s.setAccount(11);
  assert.equal(s.appearance.bettingLayout,'mixed');s.updateAppearance({bettingLayout:'round'});
  s.setAccount(22);assert.equal(s.appearance.bettingLayout,'mixed');
  s.setAccount(11);assert.equal(s.appearance.bettingLayout,'round');
  const restored=new TexasGamePersonalSettings('betting-test');restored.setAccount(11);assert.equal(restored.appearance.bettingLayout,'round');
  restored.resetQuickSettings();assert.equal(restored.appearance.bettingLayout,'mixed');
 }finally{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;}
});
test('spectators and desktop retain the existing table geometry in every betting preference',()=>{
 for(const id of ['original','classic','balanced','oval'])for(const landscape of [true,false]){
  const l=defaultTableUi.createLayout(id);l.resize(landscape?1440:440,landscape?1024:782,landscape);
  const s={...state,mySeat:landscape?4:0},old=l.positions(s),controls=l.controls(s,1);
  l.bettingLayout='mixed';assert.deepEqual(l.positions(s),old);assert.deepEqual(l.controls(s,1),controls);
 }
});
test('Figma 100 percent seated geometry uses independent rectangular and circular button dimensions',()=>{
 const near=(a,b)=>assert.ok(Math.abs(a-b)<.001,`${a} vs ${b}`);
 for(const id of ['original','classic','balanced','oval']){
  const l=defaultTableUi.createLayout(id);l.resize(440,782,false,id==='original'?728:725);
  for(const mode of ['mixed','round']){
   l.bettingLayout=mode;const p=l.positions(state).get(4),c=l.controls(state,1);
   near(199*p.scale*l.unit,59.7454033);
   near(p.x*l.unit,112.022631);near(p.y*l.unit,557.332395);
   near(120*p.cardScale*p.scale*l.unit,52.2772255);
   near(parseFloat(c.styles['--mx-op-raise-size']),64.7241898);
   near(parseFloat(c.styles['--mx-op-button-size']),mode==='mixed'?69.7029724:64.7241898);
   near(parseFloat(c.styles['--mx-op-button-height']),mode==='mixed'?54.7666206:64.7241898);
  }
 }
});
test('initial seated content uses Figma center anchors without a prior positions call',()=>{
 for(const id of ['balanced','oval','classic']){
  const l=defaultTableUi.createLayout(id);l.resize(440,782,false,725);l.bettingLayout='mixed';
  const content=l.content({seated:true,dual:false,boardSize:1,jackpotHeight:0});
  const near=(a,b)=>assert.ok(Math.abs(a-b)<.001,`${id}: ${a}/${b}`);
  near((content.board.y-88*content.board.scale)*l.unit,id==='classic'?219.5:249.5);
  near(content.info.y*l.unit,id==='classic'?334.05:388.05);
  near(content.total.y*l.unit,id==='classic'?371:183.4394795);
  const observer=l.content({seated:false,dual:false,boardSize:1,jackpotHeight:0});
  assert.notDeepEqual(observer.board,content.board,'standing restores the original board anchor');
 }
});
test('both top display slots move together on a nine-seat table',()=>{
 const l=defaultTableUi.createLayout('balanced');l.resize(440,782,false,725);l.bettingLayout='mixed';
 const seats=l.positions({...state,seatCount:9}),tops=[...seats].filter(([seat,p])=>seat!==state.mySeat&&p.x>l.width*.2&&p.x<l.width*.8);
 assert.equal(tops.length,2);
 for(const [,p]of tops)assert.ok(Math.abs(p.y*l.unit-114.14229925)<.001);
 assert.ok(tops[0][1].betX*tops[1][1].betX<0,'top bets grow outward');
});
test('original betting mode delegates all four room layouts without changing seat or content geometry',async()=>{
 for(const [id,name]of Object.entries({original:'Original',classic:'Classic',balanced:'Balanced',oval:'Oval'})){
  const Klass=(await import(`../.test-build/assets/style1/table/layouts/Layout${name}.js`))[`Layout${name}`];
  for(const [w,h]of [[440,782],[375,500]])for(const count of [2,6,8,9]){
   const actual=defaultTableUi.createLayout(id),expected=new Klass();
   actual.bettingLayout='original';actual.resize(w,h,false,h-57);expected.resize(w,h,false,h-57);
   const snapshot={...state,seatCount:count,mySeat:1};
   assert.deepEqual(actual.positions(snapshot),expected.positions(snapshot));
   const opts={seated:true,dual:false,boardSize:1,jackpotHeight:0};
   assert.deepEqual(actual.content(opts),expected.content(opts));assert.deepEqual(actual.controls(snapshot,1),expected.controls(snapshot,1));
  }
 }
});
