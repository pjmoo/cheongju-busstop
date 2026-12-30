import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTransitMap, project, unproject } from '../public/map.js';

function node(tag = 'div') {
  return { tag, children: [], listeners: {}, style: {}, attributes: {}, clientWidth: 390, clientHeight: 300,
    classList: { add() {} }, setAttribute(key, value) { this.attributes[key] = value; },
    append(...children) { for (const child of children) { this.children.push(child); child.parent = this; } },
    replaceChildren() { this.children = []; }, remove() { this.parent.children = this.parent.children.filter(child => child !== this); },
    addEventListener(name, fn) { this.listeners[name] = fn; }, setPointerCapture() {}, closest() { return null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  };
}

test('map projection round trips Cheongju and clamps polar coordinates to finite pixels', () => {
  for (const zoom of [8, 16, 19]) {
    const origin = { lat: 36.657253, lng: 127.466826 };
    const point = unproject(project(origin, zoom), zoom);
    assert.ok(Math.abs(point.lat - origin.lat) < 1e-8); assert.ok(Math.abs(point.lng - origin.lng) < 1e-8);
    assert.ok(Number.isFinite(project({ lat: 90, lng: 0 }, zoom).y));
  }
});

test('keyless map displays visible tiles, attribution, markers and paths, and supports drag selection', async () => {
  const previousDocument = globalThis.document, previousObserver = globalThis.ResizeObserver;
  globalThis.document = { createElement: node, createElementNS: (ns, tag) => node(tag) };
  globalThis.ResizeObserver = class { observe() {} };
  try {
    const root = node(), events = [];
    const { map } = await createTransitMap(root, { lat: 36.657253, lng: 127.466826 }, '', { onMove: point => events.push(point) });
    assert.equal(map.providerName, 'OpenStreetMap');
    assert.ok(root.children.some(child => /OpenStreetMap/.test(child.textContent || '')));
    const tiles = root.children[0].children;
    assert.ok(tiles.length > 0 && tiles.length <= 9);
    assert.ok(tiles.every(tile => /^https:\/\/tile\.openstreetmap\.org\/16\/\d+\/\d+\.png$/.test(tile.src)));
    map.setMarkers([{ lat: 36.657, lng: 127.467, content: node('button') }]);
    map.setPaths([{ color: '#3970db', points: [{ lat: 36.657, lng: 127.467 }, { lat: 36.658, lng: 127.468 }] }]);
    assert.match(map.svg.innerHTML, /stroke="#3970db"/); assert.equal(map.markerPane.children.length, 1);
    const before = map.getCenter();
    root.listeners.pointerdown({ target: root, pointerId: 1, clientX: 100, clientY: 100 });
    root.listeners.pointermove({ pointerId: 1, clientX: 150, clientY: 100 });
    root.listeners.pointerup({ type: 'pointerup', pointerId: 1, clientX: 150, clientY: 100 });
    assert.ok(map.getCenter().lng < before.lng); assert.equal(events.length, 1);
    map.fit([{ lat: 36.65, lng: 127.46 }, { lat: 36.66, lng: 127.48 }]);
    assert.ok(map.zoom < 16);
  } finally { globalThis.document = previousDocument; globalThis.ResizeObserver = previousObserver; }
});

test('Kakao SDK includes place services and replaces the loading element before initializing the map', async () => {
  const previous = { document: globalThis.document, window: globalThis.window, observer: globalThis.ResizeObserver };
  const root = node(); root.append(node());
  let scriptUrl, keyword;
  globalThis.document = { createElement: node, head: { append(script) { scriptUrl = script.src; script.onload(); } } };
  globalThis.ResizeObserver = class { observe() {} };
  class LatLng { constructor(lat, lng) { this.lat = lat; this.lng = lng; } getLat() { return this.lat; } getLng() { return this.lng; } }
  globalThis.window = { kakao: { maps: {
    load: callback => callback(), LatLng, ZoomControl: class {}, ControlPosition: { LEFT: 1 }, event: { addListener() {} },
    Map: class { constructor(container, options) { assert.equal(container.children.length, 0); this.center = options.center; } addControl() {} getCenter() { return this.center; } },
    services: { Status: { OK: 'OK' }, Places: class { keywordSearch(query, callback) { keyword = query; callback([{ id: 1, place_name: '청주터미널', address_name: '충북 청주시 흥덕구', x: '127.43', y: '36.62' }, { id: 2, address_name: '다른 도시' }], 'OK'); } } }
  } } };
  try {
    const { map, warning } = await createTransitMap(root, { lat: 36.65, lng: 127.46 }, 'public-map-key');
    assert.equal(warning, ''); assert.equal(map.providerName, '카카오맵');
    assert.ok(scriptUrl.includes('libraries=services') && scriptUrl.includes('autoload=false'));
    const places = await map.searchPlaces('터미널');
    assert.equal(keyword, '청주 터미널'); assert.equal(places.length, 1); assert.equal(places[0].lat, 36.62);
  } finally { globalThis.document = previous.document; globalThis.window = previous.window; globalThis.ResizeObserver = previous.observer; }
});
