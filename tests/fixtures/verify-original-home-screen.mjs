import assert from 'node:assert/strict';

const { chromium } = await import(process.env.MX_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--mute-audio'],
});
const base = process.env.MX_AUDIT_BASE || 'http://127.0.0.1:4180';
// CC SeatManager + SeatPositionCaculator: 393×852, safe top 59, eight seats.
// Coordinates are measured from the full screen, including the status-bar area.
const ccAnchors = [
  [196.5, 746.927083333], [40.9375, 545.295340402],
  [40.9375, 416.721400670], [40.9375, 288.147460938],
  [196.5, 136.78125], [352.0625, 288.147460938],
  [352.0625, 416.721400670], [352.0625, 545.295340402],
];
// Safari's existing safe content frame must remain unchanged.
const safariAnchors = [
  [196.5, 712.927083333], [40.9375, 523.347423363],
  [40.9375, 400.923037574], [40.9375, 278.498651786],
  [196.5, 136.78125], [352.0625, 278.498651786],
  [352.0625, 400.923037574], [352.0625, 523.347423363],
];
const errors = [];
const baseline = new Map();
let cases = 0;
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < .1, `${label}: ${actual} / ${expected}`);

try {
  for (const mode of ['browser', 'ios', 'media']) {
    const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
    context.on('weberror', error => errors.push(error.error().message));
    await context.addInitScript(mode => {
      Object.defineProperty(navigator, 'standalone', { value: mode === 'ios', configurable: true });
      if (mode === 'media') {
        const original = window.matchMedia.bind(window);
        window.matchMedia = query => {
          const result = original(query);
          if (query === '(display-mode: standalone)') Object.defineProperty(result, 'matches', { value: true });
          return result;
        };
      }
    }, mode);
    const page = await context.newPage();
    for (const layout of ['original', 'classic', 'balanced', 'oval']) {
      for (const scene of ['empty', 'actions']) {
        const url = new URL('/tests/fixtures/home-screen-audit.html', base);
        url.search = new URLSearchParams({ layout, scene, seats: 8 }).toString();
        await page.goto(url.href);
        await page.locator('#audit-stage[data-ready=true][data-phase=table]').waitFor();
        // Exercise the same safe-area variables supplied by the H5 bridge.
        await page.addStyleTag({ content: ':root{--mx-safe-top:59px;--mx-safe-bottom:34px}' });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const actual = await page.evaluate(() => {
          const rect = element => {
            const r = element.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height];
          };
          const table = document.querySelector('.mx-table');
          return {
            mode: table.dataset.displayMode,
            borderBottom: getComputedStyle(table).borderBottomWidth,
            navigation: rect(document.querySelector('.mx-navigation')),
            avatars: [...document.querySelectorAll('.mx-seat')].map(seat => {
              const r = seat.querySelector('.mx-avatar-fallback').getBoundingClientRect();
              return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height];
            }),
            fonts: [...document.querySelectorAll('.mx-player-name,.mx-stack,.mx-nav-button')].map(n => getComputedStyle(n).fontSize),
          };
        });
        assert.equal(actual.mode, mode === 'browser' ? 'browser' : 'standalone');
        const key = `${layout}/${scene}`;
        if (mode === 'browser') baseline.set(key, actual);
        else {
          const old = baseline.get(key);
          assert.deepEqual(actual.fonts, old.fonts, `${key}: font sizes`);
          for (const [index, avatar] of actual.avatars.entries()) {
            near(avatar[2], old.avatars[index][2], `${key}: avatar width`);
            near(avatar[3], old.avatars[index][3], `${key}: avatar height`);
          }
          if (layout !== 'original') assert.deepEqual({ ...actual, mode: 'browser' }, old, `${key}: other layouts`);
        }
        if (layout === 'original') {
          const installed = mode !== 'browser';
          assert.equal(actual.borderBottom, installed ? '0px' : '34px');
          const navigation = installed ? [0, 798, 393, 54] : [8, 761, 377, 54];
          actual.navigation.forEach((v, i) => near(v, navigation[i], `${key}: navigation`));
          // An occupied bottom seat in Safari retains its existing footer clipping.
          const anchors = installed ? ccAnchors : safariAnchors;
          for (const [index, avatar] of actual.avatars.entries()) {
            if (!installed && scene === 'actions' && index === 0) continue;
            near(avatar[0], anchors[index][0], `${key}: seat ${index + 1} x`);
            near(avatar[1], anchors[index][1], `${key}: seat ${index + 1} y`);
          }
        }
        cases++;
      }
    }
    console.log(`${mode}: eight component cases passed`);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(`${cases} home-screen/Safari component cases passed; CC anchors, navigation, avatar sizes and fonts verified`);
} finally {
  await browser.close();
}
