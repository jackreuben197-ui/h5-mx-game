import { componentBox } from '../../ComponentBox.js';
import viewConfig from './config.json';
import type { RoomEmojis } from '../../../../../core/RoomEmojis.js';
import type { EmojiSpineRenderer } from '../../../effects/spine/EmojiSpineRenderer.js';
import type { DiamondGiftEffect } from '../../../effects/DiamondGiftEffect.js';
import { ThrowPropSpinePlayer } from '../../../effects/spine/ThrowPropSpinePlayer.js';
import { TexasGameRoomDataEmoji, type EmojiBroadcastData, type ThrowPropBroadcastData, type DiamondGiftBroadcastData } from '../../../../../data/TexasGameRoomDataEmoji.js';
import { findEmojiProp, resolveEmojiResources } from '../../../../../logic/EmojiResources.js';
import { i18nMgr } from '../../../../../i18n/i18nMgr.js';
import { RemoteEmojiPlayer } from '../../../effects/RemoteEmojiPlayer.js';
import { BindingScope } from '../../../../../binding/BindingScope.js';
import { bindEvent } from '../../../../../binding/bindEvent.js';
import type { TableSound } from '../../../audio/TableSound.js';
import { element } from '../../dom.js';
/** CC ThrowPropManager.playEmoji: one shot above sender avatar, replace per user, clear on leave. */
export class SeatEmojiView {
    readonly root = componentBox(element('div', 'mx-seat-emoji-layer'),viewConfig);
    private bindings = new BindingScope(this);
    private renderer?: EmojiSpineRenderer;
    private pending?: Promise<EmojiSpineRenderer>;
    private dead = false;
    private emojiPlayer: RemoteEmojiPlayer;
    private propPlayer?: ThrowPropSpinePlayer;
    private diamond?: DiamondGiftEffect;
    private diamondPending?: Promise<DiamondGiftEffect>;
    constructor(private service: RoomEmojis, private avatar: (userRID:number)=>HTMLElement|null, private sound: TableSound) {
        this.emojiPlayer = new RemoteEmojiPlayer(this.root, sound, viewConfig.layout);
        this.bindings.bind({emoji: service.data});
        i18nMgr.register(this);
        if(!service.config.isChannelDiamondFreeMode)
            void import('../../../effects/DiamondGiftEffect.js').then(({DiamondGiftEffect})=>DiamondGiftEffect.preload()).catch(()=>undefined);
    }
    @bindEvent(TexasGameRoomDataEmoji.EMOJI, {dataSource: 'emoji', initIgnore: true})
    private onEmoji(data: EmojiBroadcastData): void { void this.play(data); }
    @bindEvent(TexasGameRoomDataEmoji.THROW_PROP, {dataSource: 'emoji', initIgnore: true})
    private onThrowProp(data: ThrowPropBroadcastData): void { void this.playProp(data); }
    @bindEvent(TexasGameRoomDataEmoji.DIAMOND_GIFT, {dataSource:'emoji',initIgnore:true})
    private onDiamondGift(data: DiamondGiftBroadcastData): void {
        if(this.service.config.isChannelDiamondFreeMode)return;
        void this.getDiamond().then(effect=>effect.play(data)).catch(error=>{if(!this.dead)console.warn('[MX diamond] animation failed',error);});
    }
    private getDiamond():Promise<DiamondGiftEffect>{
        return this.diamondPending ??= import('../../../effects/DiamondGiftEffect.js').then(({DiamondGiftEffect})=>{
            if(this.dead)throw new DOMException('Disposed','AbortError');
            return this.diamond=new DiamondGiftEffect(this.root,this.avatar,()=>this.getRenderer());
        }).catch(error=>{this.diamondPending=undefined;throw error;});
    }
    private async getRenderer(): Promise<EmojiSpineRenderer> {
        return this.pending ??= import('../../../effects/spine/EmojiSpineRenderer.js').then(({EmojiSpineRenderer}) => {
            if (this.dead) throw new DOMException('Disposed', 'AbortError');
            return this.renderer = new EmojiSpineRenderer(this.root, error => console.warn('[MX effect]', error));
        }).catch(error => {this.pending = undefined;throw error;});
    }
    private async playProp(data: ThrowPropBroadcastData): Promise<void> {
        if (!this.service.seatForUser(data.userID) || !this.service.seatForUser(data.targetUserID)) return;
        try {
            const renderer = await this.getRenderer(); if (this.dead) return;
            this.propPlayer ??= new ThrowPropSpinePlayer(renderer,this.sound,userRID => {
                const avatar = this.avatar(userRID);
                if (!avatar) return null;
                const r = avatar.getBoundingClientRect(), frame = this.root.getBoundingClientRect();
                const scale = frame.width / frame.height > viewConfig.layout.wideRatio ? frame.height / viewConfig.layout.screenHeight : frame.width / viewConfig.layout.screenWidth;
                return {x:r.left+r.width/2,y:r.top+r.height/2,scale};
            },() => {const r = this.root.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,scale:r.width/r.height > viewConfig.layout.wideRatio ? r.height/viewConfig.layout.screenHeight : r.width/viewConfig.layout.screenWidth};},this.service.userRID,error => console.warn('[MX prop]',error));
            this.propPlayer.play(data);
        } catch (error) {if (!this.dead) console.warn('[MX prop] load failed',error);}
    }
    refreshLanguage(): void { if (!this.dead) this.emojiPlayer.refreshResources(); }
    private play(data: EmojiBroadcastData): void {
        const resolve = () => {
            const prop = findEmojiProp(this.service.data.propList, data);
            return resolveEmojiResources(prop?.langConfig, i18nMgr.getResourceLocale());
        };
        const resources = resolve();
        if (!resources) return;
        this.emojiPlayer.play(data.userID, resources, () => {
            if (!this.service.seatForUser(data.userID)) return null;
            return this.avatar(data.userID)?.getBoundingClientRect() ?? null;
        }, resolve);
    }
    destroy(): void { this.dead = true; this.bindings.destroy(); this.emojiPlayer.destroy(); this.propPlayer?.destroy(); this.diamond?.destroy(); this.renderer?.destroy(); this.root.remove(); }
}
