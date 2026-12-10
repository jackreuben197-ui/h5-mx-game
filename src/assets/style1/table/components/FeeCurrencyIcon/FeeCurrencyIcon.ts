import config from './config.json';
import { SpriteAtlas } from '../../SpriteAtlas.js';
import { element } from '../../dom.js';

/** Fee quotes select the currency; repaint only when the package changes. */
export class FeeCurrencyIcon {
  static create(className: string, privateUc = false): HTMLSpanElement {
    const icon = element('span', className);
    icon.setAttribute('aria-hidden', 'true');
    this.paint(icon, privateUc);
    return icon;
  }

  static paint(icon: HTMLElement, privateUc: boolean): void {
    const currency = privateUc ? 'club-coin' : 'diamond';
    if (icon.dataset.currency === currency) return;
    SpriteAtlas.paint(icon, privateUc ? config.paths.clubCoin : config.paths.diamond);
    if (privateUc) {
      icon.style.backgroundSize = 'contain';
      icon.style.backgroundRepeat = 'no-repeat';
    }
    icon.dataset.currency = currency;
  }
}
