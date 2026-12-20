import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { TexasGamePersonalSettings, TABLE_FELT_COLORS, TABLE_CARD_BACKS } from '../.test-build/data/TexasGamePersonalSettings.js';

// Exercise the real event-driven view and settings with deferred asset loading.
const mocks={
  dom:`export class Node {
    constructor(tag,cls='',text=''){this.tagName=tag;this.className=cls;this.textContent=typeof text==='function'?text():text;this.children=[];this.attributes={};this.dataset={};this.hidden=false;this.style={setProperty(k,v){this[k]=v}};}
    append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node)}}
    replaceChildren(...nodes){this.children=[];this.append(...nodes)}
    after(node){const parent=this.parentElement;node.parentElement=parent;parent.children.splice(parent.children.indexOf(this)+1,0,node)}
    setAttribute(k,v){this.attributes[k]=v} getAttribute(k){return this.attributes[k]??null} removeAttribute(k){delete this.attributes[k]}
    querySelector(selector){for(const child of this.children){if(child.className.split(' ').includes(selector.slice(1)))return child;const found=child.querySelector(selector);if(found)return found}return null}
    closest(){return null} remove(){} focus(){}
  }
  export function element(...args){return new Node(...args)}`,
  box:'export const componentBox=node=>node;',
  previews:`import {element} from 'qa:dom'; export class LayoutPreview{root=element('img','mx-layout-preview')} export class BettingLayoutPreview{root;constructor(mode){this.root=element('span','mx-betting-layout-preview');this.root.dataset.bettingLayout=mode}} export class DeskPreview{root=element('img','mx-settings-desk-thumb')}`,
  sprites:'export const SpriteAtlas={paint(){}};',
  resources:'export const AppearanceResources={desk:async()=>{},cards:async()=>{}};',
  i18n:'export const i18nMgr={language:"zh_CN",Get:key=>key};',
  labels:'export const i18nLabel={bind(){}};',
};
const aliases={ComponentBox:'box',dom:'dom',LayoutPreview:'previews',BettingLayoutPreview:'previews',DeskPreview:'previews',SpriteAtlas:'sprites',AppearanceResources:'resources',i18nMgr:'i18n',i18nLabel:'labels'};
const built=await build({stdin:{contents:`export {PersonalSettingsView} from './src/assets/style1/table/components/PersonalSettingsView/PersonalSettingsView.ts';export {AppearanceResources} from 'qa:resources';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',loader:{'.css':'empty'},plugins:[{name:'settings-assets',setup(b){
  b.onResolve({filter:/TexasGamePersonalSettings\.js$/},()=>({path:new URL('../.test-build/data/TexasGamePersonalSettings.js',import.meta.url).href,external:true}));
  b.onResolve({filter:/^qa:|(?:ComponentBox|dom|LayoutPreview|BettingLayoutPreview|DeskPreview|SpriteAtlas|AppearanceResources|i18nMgr|i18nLabel)\.js$/},args=>({path:args.path.startsWith('qa:')?args.path.slice(3):aliases[args.path.split('/').at(-1).replace('.js','')],namespace:'settings-test'}));
  b.onLoad({filter:/.*/,namespace:'settings-test'},args=>({contents:mocks[args.path]}));
}}]});
const {PersonalSettingsView,AppearanceResources}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const next=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}};
const find=(view,cls)=>view.root.querySelector('.'+cls);

test('each plain card-back choice updates selection while retaining the rest of the table appearance',()=>{
  const settings=new TexasGamePersonalSettings('settings-plain-backs');
  settings.updateAppearance({layout:'balanced',feltColor:'#3296d2',publicCardSize:110,tableTextSize:90,betButtonSize:105});
  const initial={...settings.appearance},view=new PersonalSettingsView(settings),options=find(view,'mx-settings-backs');
  for(const color of TABLE_CARD_BACKS){
    const option=options.children.find(node=>node.getAttribute('aria-label')===color);
    option.onclick();
    assert.deepEqual(settings.appearance,{...initial,cardBack:color});
    assert.equal(option.getAttribute('aria-pressed'),'true');
    assert.equal(options.children.filter(node=>node.getAttribute('aria-pressed')==='true').length,1);
    const previews=options.children.map(node=>node.querySelector('.mx-card'));
    assert.deepEqual(previews.map(node=>node.dataset.cardBack),TABLE_CARD_BACKS);
    assert.ok(previews.every(node=>node.dataset.cardValue===undefined),'back previews must stay out of live table repaint queries');
  }
  view.destroy();
});

test('table settings show colors with numbered cloths and apply every color in every layout',async()=>{
  AppearanceResources.desk=async()=>{};
  const settings=new TexasGamePersonalSettings('settings-view'),view=new PersonalSettingsView(settings);
  const desks=find(view,'mx-settings-desks'),solid=find(view,'mx-settings-solid'),colors=find(view,'mx-settings-colors');
  const options=find(view,'mx-settings-appearance-options');
  assert.ok(options.children.indexOf(find(view,'mx-settings-backs'))<options.children.indexOf(find(view,'mx-settings-decks')));
  for(const layout of ['original','classic','balanced','oval']){
    settings.updateAppearance({layout});
    for(const color of TABLE_FELT_COLORS){
      desks.children.find(n=>n.getAttribute('aria-label')==='3').onclick();await next();
      assert.equal(settings.tableAppearance.style,'legacy');assert.equal(colors.hidden,false);assert.equal(solid.hidden,false);
      assert.equal(find(view,'mx-settings-color-heading').hidden,false);
      colors.children.find(n=>n.getAttribute('aria-label')===color).onclick();
      assert.equal(settings.tableAppearance.style,'solid');assert.equal(settings.tableAppearance.feltColor,color);
      assert.equal(solid.getAttribute('aria-pressed'),'true');
      assert.equal(desks.children.filter(n=>n.getAttribute('aria-pressed')==='true').length,1);
      assert.equal(colors.children.filter(n=>n.getAttribute('aria-pressed')==='true').length,1);
    }
  }
  view.destroy();
});

test('color selection supersedes pending numbered cloth success or failure',async()=>{
  for(const fail of [false,true]){
    const load=deferred();AppearanceResources.desk=()=>load.promise;
    const settings=new TexasGamePersonalSettings('settings-race'),view=new PersonalSettingsView(settings);
    settings.updateAppearance({style:'legacy'});
    find(view,'mx-settings-desks').children.find(n=>n.getAttribute('aria-label')==='3').onclick();
    assert.equal(find(view,'mx-personal-settings').getAttribute('aria-busy'),'true');
    find(view,'mx-settings-colors').children.find(n=>n.getAttribute('aria-label')==='#3296d2').onclick();
    if(fail)load.reject(new Error('Old numbered cloth failed'));else load.resolve();
    await next();
    assert.equal(settings.tableAppearance.style,'solid');assert.equal(settings.tableAppearance.feltColor,'#3296d2');
    assert.equal(find(view,'mx-settings-status').textContent,'');
    assert.equal(find(view,'mx-personal-settings').getAttribute('aria-busy'),null);
    view.destroy();
  }
});

test('choosing a felt color retains a pending card face selection',async()=>{
  const load=deferred();AppearanceResources.cards=()=>load.promise;
  const settings=new TexasGamePersonalSettings('settings-cards'),view=new PersonalSettingsView(settings);
  find(view,'mx-settings-decks').children[1].onclick();
  find(view,'mx-settings-colors').children[2].onclick();
  load.resolve();await next();
  assert.equal(settings.pokerCardType,2);assert.equal(settings.tableAppearance.style,'solid');
  view.destroy();
});

test('system settings expose mute-all and power-saving switches defaulting to off across all four table layouts',t=>{
  const values=new Map(),original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;});
  const settings=new TexasGamePersonalSettings('settings-system-switches');
  settings.setAccount(101);
  const view=new PersonalSettingsView(settings);
  const system=find(view,'mx-settings-system');
  assert.equal(system.children.length,3);
  const bySetting=id=>system.children.find(row=>row.dataset.setting===id)?.querySelector('.mx-settings-switch');
  const sound=bySetting('sound'),mute=bySetting('oneKeyMute'),powerSaving=bySetting('oneKeyPowerSaving');
  assert.ok(sound&&mute&&powerSaving);
  assert.equal(mute.getAttribute('aria-checked'),'false');
  assert.equal(powerSaving.getAttribute('aria-checked'),'false');
  for(const layout of ['original','classic','balanced','oval']){
    settings.updateAppearance({layout});
    assert.equal(find(view,'mx-settings-tabs').children[2].hidden,false);
    mute.onclick();
    assert.equal(settings.oneKeyMute,true);
    assert.equal(mute.getAttribute('aria-checked'),'true');
    powerSaving.onclick();
    assert.equal(settings.oneKeyPowerSaving,true);
    assert.equal(powerSaving.getAttribute('aria-checked'),'true');
    mute.onclick();
    powerSaving.onclick();
    assert.equal(settings.oneKeyMute,false);
    assert.equal(settings.oneKeyPowerSaving,false);
    assert.equal(mute.getAttribute('aria-checked'),'false');
    assert.equal(powerSaving.getAttribute('aria-checked'),'false');
  }
  mute.onclick();
  powerSaving.onclick();
  settings.setAccount(102);
  assert.equal(mute.getAttribute('aria-checked'),'false');
  assert.equal(powerSaving.getAttribute('aria-checked'),'false');
  settings.setAccount(101);
  assert.equal(mute.getAttribute('aria-checked'),'true');
  assert.equal(powerSaving.getAttribute('aria-checked'),'true');
  view.destroy();
});

test('betting layout options render thumbnail previews and update bettingLayout',()=>{
  const settings=new TexasGamePersonalSettings('settings-betting-previews');
  const view=new PersonalSettingsView(settings);
  const group=find(view,'mx-settings-betting-layouts');
  assert.equal(group.children.length,3);
  assert.deepEqual(group.children.map(b=>b.dataset.bettingLayout),['original','round','mixed']);
  for(const option of group.children){
    const preview=option.querySelector('.mx-betting-layout-preview');
    assert.ok(preview,'each betting layout option must include a thumbnail preview');
    assert.equal(preview.dataset.bettingLayout,option.dataset.bettingLayout);
    option.onclick();
    assert.equal(settings.appearance.bettingLayout,option.dataset.bettingLayout);
    assert.equal(option.getAttribute('aria-pressed'),'true');
    assert.equal(group.children.filter(b=>b.getAttribute('aria-pressed')==='true').length,1);
  }
  view.destroy();
});
