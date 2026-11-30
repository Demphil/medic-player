import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../aws-event-player.js', import.meta.url), 'utf8');
const files = ['739184.html', 'watch.html', 'player.html', 'index.html', '404.html'];
test('all five watch documents load the shared protected player and keep their existing links', () => {
  for (const file of files) {
    const html = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
    assert.match(html, /src="\.\/aws-event-player\.js\?v=/);
    assert.match(html, /id="video"/);
  }
  const player = readFileSync(new URL('../../player.js', import.meta.url), 'utf8');
  const start = player.indexOf('function embedSrc('), end = player.indexOf('function openEmbedModal(');
  for (const origin of ['https://medic.cymru', 'https://fabor.sbs']) {
    const make = vm.runInNewContext(player.slice(start, end) + ';iframeCode', {
      activeMatchId: '05064624034602802212', embeddedMatchId: '', entry: '', URL,
      window: { location: { origin } },
    });
    assert.ok(make().includes(`src="${origin}/watch.html?match=05064624034602802212"`));
    assert.match(make(), /referrerpolicy="no-referrer"/);
  }
});

test('Medic owns its Pages hostname without reusing another site ad zone', () => {
  assert.equal(readFileSync(new URL('../../CNAME', import.meta.url), 'utf8').trim(), 'medic.cymru');
  const context = { window: {}, URL };
  vm.runInNewContext(readFileSync(new URL('../../config/monetagDomains.js', import.meta.url), 'utf8'), context);
  assert.equal(context.window.MonetagDomains.resolve('medic.cymru'), null);
  assert.equal(context.window.MonetagDomains.resolve('fabor.sbs').multitagZoneId, '305126');
});

for (const native of [false, true]) test(`automatic renewal preserves the existing ${native ? 'native' : 'Hls.js'} connection and selected server`, async () => {
  const timers = [], stats = { created: 0, destroyed: 0, loaded: 0, src: 0, paused: 0, requests: 0 };
  const elements = new Map();
  class Element {
    constructor() { this.children = []; this.listeners = {}; this.attributes = {}; this.style = {}; this.classList = { add() {}, remove() {} }; this.dataset = {}; }
    setAttribute(name, value) { this.attributes[name] = value; } addEventListener(name, fn) { this.listeners[name] = fn; }
    append(...nodes) { this.children.push(...nodes); } replaceChildren(...nodes) { this.children = nodes; }
    before() {} removeAttribute() {} load() {} canPlayType() { return 'probably'; }
  }
  const video = new Element();
  Object.assign(video, { readyState: 4, videoWidth: 1280, paused: false, play: async () => {}, pause: () => stats.paused++ });
  Object.defineProperty(video, 'src', { get: () => '', set: () => stats.src++ });
  for (const id of ['player-container', 'status', 'match-home-name', 'match-away-name', 'match-panel']) elements.set(id, new Element());
  elements.get('player-container').before = node => elements.set('server-bar', node);
  elements.set('video', video);
  class Hls {
    static isSupported() { return !native; }
    static Events = { MANIFEST_PARSED: 'parsed', ERROR: 'error' };
    static ErrorTypes = { MEDIA_ERROR: 'media' };
    constructor() { stats.created++; }
    on() {} loadSource(url) { this.url = url; stats.loaded++; } attachMedia() {} destroy() { stats.destroyed++; }
  }
  const body = () => ({ ok: true, matchId: '05064624034602802212', expiresAt: new Date(Date.now() + 100000).toISOString(),
    event: { homeTeam: 'Home', awayTeam: 'Away' }, routes: [0, 1, 2].map(index => ({ id: 'stable-' + index,
      name: 'Server ' + (index + 1), proxyUrl: `https://aws-stream.koratv.click/qa-e2e/api/proxy-hls?ticket=renewed-${stats.requests}-${index}&delivery=secure2` })) });
  const context = vm.createContext({ Hls, URL, Date, Set, Map, AbortController, TextDecoder, console,
    document: { getElementById: id => elements.get(id), createElement: () => new Element(), createTextNode: text => text },
    window: { KoraPageMode: { ready: Promise.resolve(), detailsOnly: false }, addEventListener() {} },
    setTimeout: (fn, delay) => { const item = { fn, delay, cleared: false }; timers.push(item); return item; },
    clearTimeout: item => { if (item) item.cleared = true; },
    fetch: async url => {
      if (String(url).includes('/event-stream?')) { stats.requests++; return Response.json(body()); }
      return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=1280x720\nchild\n');
    },
  });
  vm.runInContext(source, context);
  await context.window.KoraAwsRoutes.tryStart('05064624034602802212');
  const baseline = { ...stats };
  const renew = async () => {
    const timer = timers.findLast(timer => !timer.cleared && timer.delay === 10000);
    assert.ok(timer); timer.cleared = true; await timer.fn();
  };
  await renew(); await renew();
  assert.equal(stats.requests, 3); assert.equal(stats.created, baseline.created); assert.equal(stats.loaded, baseline.loaded);
  assert.equal(stats.destroyed, 0); assert.equal(stats.src, baseline.src); assert.equal(stats.paused, 0);
  const bar = elements.get('server-bar');
  bar.children[1].listeners.click({ isTrusted: false });
  const switched = { ...stats };
  await renew();
  assert.equal(stats.created, switched.created); assert.equal(stats.src, switched.src); assert.equal(stats.destroyed, switched.destroyed);
  assert.equal(bar.children[1].attributes['aria-pressed'], 'true');
});
