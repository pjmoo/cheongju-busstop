import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { handleApi } from '../server/api.mjs';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const script = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');

// Exercises UI/API interactions with a map adapter stub; does not test browser layout.
function element(dataset = {}) {
  const classes = new Set();
  return { dataset, innerHTML: '', textContent: '', hidden: false, value: '', disabled: false, scrollTop: 0, style: {}, listeners: {}, attributes: {},
    classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value), toggle: (value, force) => { const active = force ?? !classes.has(value); if (active) classes.add(value); else classes.delete(value); return active; } },
    setAttribute(name, value) { this.attributes[name] = String(value); }, removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(name, listener) { this.listeners[name] = listener; }, replaceChildren() {}, append() {}, focus() {}
  };
}
function createUi(fetcher = path => handleApi(new Request(`https://test.local${path}`))) {
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [`#${match[1]}`, element()]));
  elements.set('#map-picker .center-pin', element());
  const nav = ['nearby', 'plan', 'favorites'].map(view => element({ view }));
  const storage = new Map(), calls = [], intervals = [];
  let center;
  const map = { providerName: 'Test map', setCenter: point => { center = point; }, getCenter: () => center, setMarkers(markers) { this.markers = markers; }, setPaths(paths) { this.paths = paths; }, fit(points) { this.points = points; }, searchPlaces: async () => [] };
  const document = { hidden: false, querySelector: selector => elements.get(selector) || null, querySelectorAll: selector => selector === '[data-view]' ? nav : [], createElement: () => element(), addEventListener() {} };
  const context = vm.createContext({ document, window: { isSecureContext: true, location: { origin: 'https://test.local' } }, navigator: {}, localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }, URLSearchParams, AbortSignal, fetch: path => { calls.push(path); return fetcher(path); }, createTransitMap: async (root, point) => { center = point; return { map, warning: '' }; }, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return 0; }, setTimeout: () => 0, clearTimeout() {}, console });
  vm.runInContext(script.replace(/^import .*;\r?\n/, ''), context);
  return { context, elements, storage, nav, map, calls, intervals, run: code => vm.runInContext(code, context) };
}
async function ready(ui) {
  for (let index = 0; index < 40; index++) {
    if (ui.run('state.stations.length === 4 && state.map !== null && state.details.size === 3')) return;
    await new Promise(setImmediate);
  }
  throw new Error('Cheongju UI did not initialize');
}

test('mobile UI has destination, route and arrival controls', () => {
  for (const id of ['choose-origin', 'choose-destination', 'find-buses', 'city-center', 'map', 'place-picker']) assert.ok(html.includes(`id="${id}"`));
  assert.doesNotMatch(html, /지하철|서울|강남|i-train|data-filter/);
  assert.match(html, /type="module"/);
});

test('UI initializes a map adapter independently and renders arrival previews and route details', async () => {
  const ui = createUi(); await ready(ui);
  assert.match(ui.elements.get('#station-list').innerHTML, /도청/);
  assert.match(ui.elements.get('#station-list').innerHTML, /747번/);
  assert.match(ui.elements.get('#list-title').innerHTML, /가까운 버스정류장/);
  assert.ok(ui.map.markers.length >= 5);
  await ui.run('selectStation(state.stations[0])');
  assert.match(ui.elements.get('#detail').innerHTML, /2정류장 전/);
  assert.match(ui.elements.get('#detail').innerHTML, /실시간 도착·노선/);
  await ui.run('showRoute(state.details.get(state.selected.id).routes[0].id)');
  assert.match(ui.elements.get('#detail').innerHTML, /도착 예정/);
  assert.match(ui.elements.get('#detail').innerHTML, /사창사거리/);
  assert.ok(ui.map.paths[0].points.length > 1);
  assert.equal(ui.run('state.routeStop.id'), ui.run('state.selected.id'));
});

test('favorites retain their Cheongju namespace; filtering and resetting center work', async () => {
  const ui = createUi(); await ready(ui);
  ui.run('saveFavorite(state.stations[0]); setView("favorites"); closePanel()');
  assert.equal(ui.run('getStations().length'), 1);
  assert.ok(ui.storage.has('tago-cheongju-favorites-v1'));
  ui.run('setView("nearby"); closePanel()');
  ui.elements.get('#search').listeners.input({ target: { value: '도청' } });
  assert.equal(ui.run('getStations().length'), 1);
  ui.elements.get('#city-center').listeners.click(); await new Promise(setImmediate);
  assert.equal(ui.run('state.center.lat'), 36.6358); assert.equal(ui.run('state.query'), '');
  assert.equal(ui.run('getStations().length'), 4);
});

test('destination search, selection and recommendation show boarding, alighting and map geometry', async () => {
  const ui = createUi(); await ready(ui);
  ui.run('openPicker("destination")');
  assert.equal(ui.elements.get('#place-picker').hidden, false);
  await ui.run('searchPlaces("지하상가")');
  assert.match(ui.elements.get('#place-results').innerHTML, /지하상가/);
  ui.run('choosePoint(state.pickerResults[0])');
  assert.equal(ui.elements.get('#place-picker').hidden, true);
  assert.equal(ui.elements.get('#destination-label').textContent, '지하상가');
  await ui.run('runPlan()');
  assert.ok(ui.calls.some(path => path.startsWith('/api/plan?') && path.includes('toLat=36.6368')));
  assert.match(ui.elements.get('#station-list').innerHTML, /747번/);
  assert.match(ui.elements.get('#station-list').innerHTML, /승차/);
  assert.match(ui.elements.get('#station-list').innerHTML, /하차/);
  ui.run('selectTrip(0)');
  assert.match(ui.elements.get('#detail').innerHTML, /도보 약/);
  assert.ok(ui.map.paths.some(path => path.dashed));
});

test('map selection works from detail and HTTP location explains the manual alternative', async () => {
  const ui = createUi(); await ready(ui);
  await ui.run('selectStation(state.stations[0])');
  ui.run('openPicker("origin")'); ui.elements.get('#picker-map').listeners.click();
  assert.equal(ui.run('state.picking'), 'origin');
  ui.map.setCenter({ lat: 36.65, lng: 127.46 });
  ui.elements.get('#confirm-map-pick').listeners.click();
  await new Promise(setImmediate);
  assert.equal(ui.run('state.origin.lat'), 36.65);
  assert.equal(ui.run('state.panel'), null);
  ui.run('window.isSecureContext = false; locate()');
  assert.match(ui.elements.get('#toast').textContent, /HTTPS/);
});

test('a slow nearby service does not prevent map initialization', async () => {
  let resolveNearby;
  const ui = createUi(path => path.startsWith('/api/nearby') ? new Promise(resolve => { resolveNearby = resolve; }) : handleApi(new Request(`https://test.local${path}`)));
  await new Promise(setImmediate);
  assert.equal(ui.run('state.map.providerName'), 'Test map');
  resolveNearby(await handleApi(new Request('https://test.local/api/nearby?lat=36.63&lng=127.48')));
  await ready(ui);
});
