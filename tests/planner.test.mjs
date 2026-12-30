import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleTrips, mapLimited } from '../server/planner.mjs';
import { handleApi, normalizeArrivals } from '../server/api.mjs';

const a = { id: 'CJBA', name: '출발 정류장', lat: 36.65, lng: 127.46 };
const x = { id: 'CJBX', name: '환승 정류장', lat: 36.652, lng: 127.47 };
const b = { id: 'CJBB', name: '도착 정류장', lat: 36.66, lng: 127.48 };
const graph = (id, stops) => ({ id, name: id === 'CJBR1' ? '412' : '502', color: '#3970db', stops });
const base = { origin: a, destination: b, boardings: [{ stop: a, routeIds: ['CJBR1'] }], alightings: [{ stop: b, routeIds: ['CJBR1'] }], graphs: new Map([['CJBR1', graph('CJBR1', [a, x, b])]]) };
const req = path => new Request(`https://test.local${path}`);
const packet = items => Response.json({ response: { header: { resultCode: '00' }, body: { items: { item: items }, totalCount: items.length } } });
const upstreamStop = (point, index = 1) => ({ nodeid: point.id, nodenm: point.name, nodeno: '1569', gpslati: point.lat, gpslong: point.lng, citycode: 33010, nodeord: index, updowncd: 0 });

test('planner follows stop order and refuses reverse travel or a direction change', () => {
  const trips = assembleTrips(base);
  assert.equal(trips.length, 1); assert.equal(trips[0].legs[0].stopCount, 2);
  assert.equal(trips[0].totalMinutes, null); assert.equal(trips[0].estimatedArrivalAt, null);
  assert.equal(assembleTrips({ ...base, graphs: new Map([['CJBR1', graph('CJBR1', [b, x, a])]]) }).length, 0);
  assert.equal(assembleTrips({ ...base, graphs: new Map([['CJBR1', graph('CJBR1', [{ ...a, directionCode: '0' }, { ...x, directionCode: '0' }, { ...b, directionCode: '1' }])]]) }).length, 0);
});

test('planner skips an uncatchable first bus and uses only an actual next ETA', () => {
  const origin = { ...a, lat: a.lat - .0015 };
  const arrivals = normalizeArrivals([{ routeid: 'CJBR1', routeno: '412', arrtime: 10 }, { routeid: 'CJBR1', routeno: '412', arrtime: 600 }]);
  assert.equal(arrivals[0].nextSeconds, 600);
  const trips = assembleTrips({ ...base, origin, arrivalByStop: new Map([[a.id, arrivals]]) });
  assert.equal(trips[0].waitSeconds, 600); assert.ok(trips[0].totalMinutes > 10);
  const missed = assembleTrips({ ...base, origin, arrivalByStop: new Map([[a.id, [{ routeId: 'CJBR1', seconds: 10 }]]]) });
  assert.equal(missed[0].waitSeconds, null); assert.equal(missed[0].totalMinutes, null);
});

test('one transfer must share an exact stop ID and does not invent a total with unknown transfer wait', () => {
  const graphs = new Map([['CJBR1', graph('CJBR1', [a, x])], ['CJBR2', graph('CJBR2', [x, b])]]);
  const options = { ...base, alightings: [{ stop: b, routeIds: ['CJBR2'] }], graphs, arrivalByStop: new Map([[a.id, [{ routeId: 'CJBR1', seconds: 600 }]]]) };
  const trips = assembleTrips(options);
  assert.equal(trips.length, 1); assert.equal(trips[0].transfers, 1);
  assert.equal(trips[0].legs[0].alighting.id, trips[0].legs[1].boarding.id);
  assert.equal(trips[0].waitSeconds, 600); assert.equal(trips[0].totalMinutes, null);
  graphs.set('CJBR2', graph('CJBR2', [{ ...x, id: 'CJBOppositeSide' }, b]));
  assert.equal(assembleTrips(options).length, 0);
});

test('API trip planning joins real provider stop IDs, paths and arrivals without sample fallback', async () => {
  const fetcher = async raw => {
    const url = new URL(raw), operation = url.pathname.split('/').at(-1);
    if (operation === 'GetCrdntPrxmtSttnList') return packet([upstreamStop(Number(url.searchParams.get('gpsLati')) < 36.655 ? a : b)]);
    assert.equal(url.searchParams.get('cityCode'), '33010');
    if (operation === 'GetSttnThrghRouteList') return packet([{ routeid: 'CJBR1', routeno: '412' }]);
    if (operation === 'GetRouteAcctoThrghSttnList') return packet([a, x, b].map(upstreamStop));
    if (operation === 'GetSttnAcctoArvlPrearngeInfoList') return packet([{ routeid: 'CJBR1', routeno: '412', arrtime: 300, arrprevstationcnt: 3 }]);
    throw new Error(`Unexpected operation ${operation}`);
  };
  const response = await handleApi(req('/api/plan?fromLat=36.65&fromLng=127.46&toLat=36.66&toLng=127.48'), { TAGO_API_KEY: 'planner-integration' }, fetcher);
  const data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.demo, false);
  assert.equal(data.trips[0].legs[0].routeName, '412');
  assert.equal(data.trips[0].boarding.id, a.id); assert.equal(data.trips[0].alighting.id, b.id);
  assert.equal(data.trips[0].waitSeconds, 300); assert.ok(data.trips[0].totalMinutes > 5);
  assert.doesNotMatch(JSON.stringify(data), /demo-route|planner-integration/);
});

test('search uses TAGO name or stop number, filters cities and validates before external calls', async () => {
  const env = { TAGO_API_KEY: 'search-integration' };
  for (const q of ['우림', '1569']) {
    const response = await handleApi(req(`/api/search?q=${encodeURIComponent(q)}&lat=36.65&lng=127.46`), env, async raw => {
      const url = new URL(raw);
      assert.match(url.pathname, /BusSttnInfo\/GetSttnNoList$/);
      assert.equal(url.searchParams.get('cityCode'), '33010');
      assert.equal(url.searchParams.get(q === '1569' ? 'nodeNo' : 'nodeNm'), q);
      return packet([upstreamStop(a), { ...upstreamStop(b), citycode: 25 }]);
    });
    const data = await response.json(); assert.equal(data.stations.length, 1); assert.equal(data.stations[0].id, a.id);
  }
  const never = () => { throw new Error('Unexpected call'); };
  for (const path of ['/api/search?q=a&lat=36&lng=127', '/api/plan?fromLat=91&fromLng=127&toLat=36&toLng=127']) assert.equal((await handleApi(req(path), env, never)).status, 400);
});

test('bounded concurrency preserves results and records individual failures', async () => {
  let active = 0, max = 0;
  const result = await mapLimited([1, 2, 3, 4, 5], 2, async value => {
    active++; max = Math.max(active, max); await new Promise(setImmediate); active--;
    if (value === 3) throw new Error('Unavailable'); return value * 2;
  });
  assert.equal(max, 2); assert.equal(result[2].ok, false); assert.equal(result[4].value, 10);
});
