import { retainResourceFootprint } from '../../../../logic/ResourceFootprint.js';
export interface SpineClipConfig {
    spine: string; animation: string; propCode?: string; type?: number; sound?: string; assetGroup?: 'prop' | 'diamond';
}
export interface EmojiSpineAsset { atlas: string; binary: Uint8Array; images: Map<string, HTMLImageElement>; }
/** Original multi-page Spine atlases, loaded per category/effect; Vite hashes URLs at build. */
export class EmojiSpineAssets {
    private static urls = import.meta.glob<string>(['../../resources/spine/prop/**/*', '../../resources/audio/prop/**/*', '../../resources/spine/diamond/**/*'], {eager: true, query: '?url', import: 'default'});
    private static pending = new Map<string, Promise<EmojiSpineAsset>>();
    static url(path: string): string {
        const url = this.urls[`../../resources/${path}`];
        if (!url) throw new Error(`Missing emoji asset: ${path}`);
        return new URL(url, import.meta.url).href;
    }
    static load(config: SpineClipConfig): Promise<EmojiSpineAsset> {
        let pending = this.pending.get(config.spine);
        if (!pending) {
            pending = this.read(config).catch(error => { this.pending.delete(config.spine); throw error; });
            this.pending.set(config.spine, pending);
        }
        return pending;
    }
    private static async read(config: SpineClipConfig): Promise<EmojiSpineAsset> {
        const path = config.assetGroup === 'diamond' ? `spine/diamond/${config.spine.split('/').at(-1)}` : `spine/${config.assetGroup || 'prop'}/${config.spine.split('/').slice(-2).join('/')}`;
        const read = async (suffix: string) => {
            const response = await fetch(this.url(path + suffix), {signal: AbortSignal.timeout(15000)});
            if (!response.ok) throw new Error(`Emoji resource HTTP ${response.status}`);
            return response;
        };
        const [atlas, binary] = await Promise.all([read('.atlas').then(r => r.text()), read('.skel').then(r => r.arrayBuffer())]);
        const names = [...atlas.matchAll(/^([^\r\n]+\.png)\s*$/gm)].map(m => m[1]!.trim());
        const images = new Map<string, HTMLImageElement>();
        await Promise.all(names.map(async name => {
            const image = await new Promise<HTMLImageElement>((resolve, reject) => {
                const img = new Image(); img.crossOrigin = 'anonymous';
                const timer = setTimeout(() => { img.src = ''; reject(new Error('Emoji texture timeout')); }, 15000);
                img.onload = () => { clearTimeout(timer); img.decode().then(() => resolve(img), reject); };
                img.onerror = () => { clearTimeout(timer); reject(new Error('Emoji texture failed')); };
                img.src = this.url(`${path.slice(0, path.lastIndexOf('/') + 1)}${name}`);
            });
            images.set(name, image);
        }));
        for(const image of images.values())retainResourceFootprint('spineImages',image.naturalWidth*image.naturalHeight*4);
        return {atlas, binary: new Uint8Array(binary), images};
    }
}
