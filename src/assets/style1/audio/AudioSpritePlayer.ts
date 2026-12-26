import { MediaElementSegment } from '../media/MediaElementSegment.js';
import { media } from 'virtual:mx-media';
import { mediaRange, type MediaRule } from './MediaRule.js';
import { retainAudioVoice, retainResourceFootprint, setAudioContextState } from '../../../logic/ResourceFootprint.js';
const MAX_VOICES = 16;
/** One decoded buffer per pack, multiple independently stoppable voices. No game-engine dependency. */
export class AudioSpritePlayer {
  private context?:AudioContext;
  private buffers=new Map<string,Promise<AudioBuffer>>();
  private requests=new Set<AbortController>();
  private voices=new Set<()=>void>();
  private disposed=false;
  private footprints=new Set<()=>void>();
  private recoveryTimer?:ReturnType<typeof setTimeout>;
  private needsReset=false;
  private checkAfterResume=false;
  private onStateChange=()=>{
    const state=(this.context?.state as string|undefined)??null;
    setAudioContextState(state);
    if(state && state!=='running')this.stop();
  };
  private kickstart(context:AudioContext):void {
    try{
      if(typeof context.createBuffer!=='function')return;
      const silent=context.createBuffer(1,1,22050);
      const source=context.createBufferSource();
      source.buffer=silent;source.connect(context.destination);source.start(0);
    }catch{/* Best-effort iOS audio session wake. */}
  }
  private probeClock(target:AudioContext):void {
    clearTimeout(this.recoveryTimer);
    const before=typeof target.currentTime==='number'?target.currentTime:null;
    this.recoveryTimer=setTimeout(()=>{
      this.recoveryTimer=undefined;
      if(this.disposed||this.context!==target)return;
      const state=target.state as string;
      const frozen=before!==null && typeof target.currentTime==='number' && target.currentTime<=before;
      if(state!=='running'||frozen)this.needsReset=true;
    },250);
  }
  private resetContext(fromGesture=false):void {
    if(this.disposed)return;
    clearTimeout(this.recoveryTimer);this.recoveryTimer=undefined;
    this.needsReset=false;this.checkAfterResume=false;
    this.stop();
    for(const request of this.requests)request.abort();this.requests.clear();
    this.buffers.clear();
    for(const release of this.footprints)release();this.footprints.clear();
    const old=this.context;this.context=undefined;
    old?.removeEventListener?.('statechange',this.onStateChange);
    if(old)void old.close?.().catch(()=>{});
    const fresh=new AudioContext();
    this.context=fresh;
    fresh.addEventListener?.('statechange',this.onStateChange);
    const state=fresh.state as string;
    setAudioContextState(state);
    if(state!=='running' && state!=='closed')void fresh.resume?.().catch(()=>{});
    if(fromGesture)this.kickstart(fresh);
  }
  suspend():void {
    clearTimeout(this.recoveryTimer);this.recoveryTimer=undefined;
    this.stop();
    if(!this.context)return;
    this.checkAfterResume=true;
    if((this.context.state as string)==='running')void this.context.suspend?.().catch(()=>{});
  }
  unlock(fromGesture=false):void {
    if(this.disposed)return;
    if(fromGesture && this.context && (this.needsReset || (this.context.state as string)==='interrupted')){
      // Recreate synchronously inside the user gesture so iOS PWA grants a fresh live audio session.
      this.resetContext(true);
      return;
    }
    if(!this.context){
      this.context=new AudioContext();
      this.context.addEventListener?.('statechange',this.onStateChange);
    }
    const target=this.context;
    const state=target.state as string;
    setAudioContextState(state);
    if(state!=='running' && state!=='closed'){
      void target.resume?.().catch(()=>{});
      if(fromGesture)this.kickstart(target);
      this.probeClock(target);
    }else if(state==='running' && this.checkAfterResume){
      this.checkAfterResume=false;
      this.probeClock(target);
    }
  }
  private buffer(url:string):Promise<AudioBuffer>{
    let task=this.buffers.get(url);if(task)return task;
    const controller=new AbortController();this.requests.add(controller);
    const timeout=setTimeout(()=>controller.abort(),15000);
    task=fetch(url,{signal:controller.signal}).then(response=>{if(!response.ok)throw new Error(`Audio HTTP ${response.status}`);return response.arrayBuffer();})
      .then(data=>{if(this.disposed)throw new Error('Audio player disposed');return this.context!.decodeAudioData(data);})
      .then(buffer=>{if(!this.disposed)this.footprints.add(retainResourceFootprint('audioBuffers',buffer.length*buffer.numberOfChannels*4));return buffer;})
      .catch(error=>{this.buffers.delete(url);throw error;})
      .finally(()=>{clearTimeout(timeout);this.requests.delete(controller);});
    this.buffers.set(url,task);return task;
  }
  preload(path:string):void {
    if(this.disposed)return;this.unlock();const clip=media[path];
    if(clip?.type==='audio'&&clip.playback!=='stream')void this.buffer(clip.url).catch(()=>{});
  }
  play(path:string,rule:MediaRule={}):()=>void {
    if(this.disposed)return ()=>{};
    const clip=media[path];if(!clip||clip.type!=='audio')return ()=>{};
    if(clip.playback==='stream')return this.stream(clip.url,rule);
    this.unlock();
    if(!this.context || this.context.state!=='running')return ()=>{};
    while(this.voices.size>=MAX_VOICES)this.voices.values().next().value?.();
    let cancelled=false,source:AudioBufferSourceNode|undefined,gain:GainNode|undefined;
    const releaseVoice=retainAudioVoice();
    const stop=()=>{cancelled=true;try{source?.stop();}catch{/* Not started or already stopped. */}source?.disconnect();gain?.disconnect();source=undefined;gain=undefined;this.voices.delete(stop);releaseVoice();};
    this.voices.add(stop);
    void this.buffer(clip.url).then(buffer=>{
      if(cancelled||this.disposed||!this.context||this.context.state!=='running'){stop();return;}
      const segment=mediaRange(clip.duration??buffer.duration,rule.start,rule.duration);
      source=this.context.createBufferSource();source.buffer=buffer;
      gain=this.context.createGain();gain.gain.value=Math.max(0,Math.min(1,rule.volume??1));source.connect(gain);gain.connect(this.context.destination);
      source.onended=()=>{source?.disconnect();gain?.disconnect();source=undefined;gain=undefined;this.voices.delete(stop);releaseVoice();};
      const offset=clip.start+segment.start;
      if(rule.loop){source.loop=true;source.loopStart=offset;source.loopEnd=offset+segment.duration!;source.start(0,offset);}
      else source.start(0,offset,segment.duration);
    }).catch(()=>stop());
    return stop;
  }
  /** Independent files use the browser media pipeline, never our whole-file decode cache. */
  private stream(url:string,rule:MediaRule):()=>void {
    while(this.voices.size>=MAX_VOICES)this.voices.values().next().value?.();
    const audio=new Audio();
    const segment=new MediaElementSegment(audio,rule);let cancelled=false;
    const releaseVoice=retainAudioVoice();
    const stop=()=>{
      if(cancelled)return;cancelled=true;segment.destroy();
      audio.onended=audio.onerror=audio.onpause=null;audio.pause();audio.removeAttribute('src');audio.load();this.voices.delete(stop);releaseVoice();
    };
    audio.onerror=stop;
    if(!rule.loop){audio.onended=stop;audio.onpause=stop;}
    this.voices.add(stop);audio.src=url;void audio.play().catch(stop);return stop;
  }
  stop():void {for(const stop of [...this.voices])stop();}
  destroy():void {
    this.disposed=true;clearTimeout(this.recoveryTimer);this.recoveryTimer=undefined;
    this.stop();for(const request of this.requests)request.abort();this.requests.clear();this.buffers.clear();
    for(const release of this.footprints)release();this.footprints.clear();
    this.context?.removeEventListener?.('statechange',this.onStateChange);
    setAudioContextState(null);
    if(this.context)void this.context.close().catch(()=>{});this.context=undefined;
  }
}
