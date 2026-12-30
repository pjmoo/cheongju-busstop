import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_REVISION, handleApi, normalizeArrivals, distance } from '../server/api.mjs';

const req = path => new Request(`https://test.local${path}`);
const packet = (items, totalCount = Array.isArray(items) ? items.length : items ? 1 : 0) => Response.json({ response: { header: { resultCode: '00' }, body: { items: items ? { item: items } : '', totalCount } } });
const stop = (id = 'CJB1', lat = 36.6358, lng = 127.4888) => ({ nodeid: id, nodenm: '도청', nodeno: '1234', gpslati: lat, gpslong: lng, citycode: 33010 });
const route = { routeid: 'CJB747', routeno: '747', routetp: '급행버스', endnodenm: '오송역' };
const arrivals = [{ ...route, arrtime: '140', arrprevstationcnt: '2', vehicletp: '저상버스' }];
const denied = () => Response.json({ response: { header: { resultCode: '30', resultMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' } } });
const neverFetch = () => { throw new Error('Unexpected provider call'); };

test('health identifies the running revision without exposing keys or contacting TAGO', async () => {
  const response = await handleApi(req('/api/health'), { TAGO_API_KEY: 'health-private-key', KAKAO_JS_KEY: 'health-map-key' }, neverFetch);
  const text = await response.text(), data = JSON.parse(text);
  assert.equal(response.status, 200); assert.equal(data.revision, APP_REVISION); assert.equal(data.mode, 'live');
  assert.ok(!text.includes('health-private-key')); assert.ok(!text.includes('health-map-key'));
});

test('config exposes only the public map key, Cheongju and no private API key', async () => {
  const response = await handleApi(req('/api/config'), { TAGO_API_KEY: 'secret-tago', KAKAO_JS_KEY: 'public-map-key' });
  const text = await response.text(), data = JSON.parse(text);
  assert.equal(data.cityCode, '33010'); assert.equal(data.cityName, '청주시');
  assert.equal(data.center.lat, 36.6358); assert.equal(data.radius, 500);
  assert.ok(!text.includes('secret-tago')); assert.ok(!('subway' in data.capabilities));
});

test('demo is entirely Cheongju buses and never contacts a provider', async () => {
  const data = await (await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), {}, neverFetch)).json();
  assert.equal(data.demo, true); assert.equal(data.stations.length, 4);
  assert.ok(data.stations.every(item => item.type === 'bus' && item.cityCode === '33010'));
  for (const station of data.stations) {
    const detail = await (await handleApi(req(`/api/stations/${station.id}`), {}, neverFetch)).json();
    assert.ok(detail.arrivals.length); assert.equal(detail.demo, true);
    for (const item of detail.routes) {
      const routeData = await (await handleApi(req(`/api/routes/${item.id}`), {}, neverFetch)).json();
      assert.ok(routeData.points.length > 1); assert.equal(routeData.demo, true);
    }
  }
});

test('live nearby sends GPS coordinates, filters other cities and sorts distance', async () => {
  const fetcher = async raw => {
    const url = new URL(raw);
    assert.equal(url.hostname, 'apis.data.go.kr'); assert.equal(url.pathname, '/1613000/BusSttnInfo/GetCrdntPrxmtSttnList');
    assert.equal(url.searchParams.get('gpsLati'), '36.6358'); assert.equal(url.searchParams.get('gpsLong'), '127.4888');
    assert.equal(url.searchParams.get('_type'), 'json');
    return packet([stop('CJB2', 36.637), stop(), { ...stop('DJB1'), citycode: 25 }, { ...stop('CJB3'), citycode: 25 }, stop('CJB4', '')]);
  };
  const response = await handleApi(req('/api/nearby?lat=36.6358&lng=127.4888'), { TAGO_API_KEY: 'nearby-test' }, fetcher);
  const data = await response.json();
  assert.equal(data.demo, false); assert.equal(data.stations.length, 2);
  assert.equal(data.stations[0].id, 'CJB1'); assert.equal(data.stations[0].distance, 0);
});

test('single-item TAGO responses are normalized to a list', async () => {
  const data = await (await handleApi(req('/api/nearby?lat=36.63&lng=127.48'), { TAGO_API_KEY: 'singleton-test' }, async () => packet(stop()))).json();
  assert.equal(data.stations.length, 1);
});

test('no nearby Cheongju stops returns an empty list and useful region guidance', async () => {
  const data = await (await handleApi(req('/api/nearby?lat=37.5&lng=127'), { TAGO_API_KEY: 'empty-test' }, async () => packet(null))).json();
  assert.deepEqual(data.stations, []); assert.ok(data.notice.includes('청주시')); assert.equal(data.demo, false);
});

test('missing, empty and invalid coordinates fail before calling TAGO', async () => {
  for (const query of ['', '?lat=abc&lng=127', '?lat=91&lng=127', '?lat=&lng=127']) assert.equal((await handleApi(req(`/api/nearby${query}`), {}, neverFetch)).status, 400);
});

test('strict live mode without a TAGO key returns 503, never demo data', async () => {
  const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { DEMO_MODE: 'false' }, neverFetch);
  assert.equal(response.status, 503); assert.ok((await response.json()).error.includes('TAGO API 키'));
});

test('encoded government keys are encoded exactly once in outbound requests', async () => {
  const fetcher = async raw => { assert.equal(new URL(raw).searchParams.get('serviceKey'), 'hello+world='); return packet(stop()); };
  assert.equal((await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'hello%2Bworld%3D' }, fetcher)).status, 200);
});

test('authentication errors are not retried as aliases or replaced by samples', async () => {
  let calls = 0;
  const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'denied-test' }, async () => { calls++; return denied(); });
  assert.equal(response.status, 502); assert.equal(calls, 1); assert.ok(!(await response.text()).includes('demo-cheongju'));
});

test('a missing gateway path retries its documented earlier alias', async () => {
  const paths = [];
  const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'alias-test' }, async raw => {
    const path = new URL(raw).pathname; paths.push(path);
    return paths.length === 1 ? new Response('not found', { status: 404 }) : packet(stop());
  });
  assert.equal(response.status, 200); assert.equal(paths.length, 2); assert.ok(paths[1].includes('BusSttnInfoInqireService'));
});

test('malformed JSON and XML authentication responses produce errors, not empty arrivals', async () => {
  for (const [index, body] of ['<OpenAPI_ServiceResponse>DENIED</OpenAPI_ServiceResponse>', '{}', '{bad', JSON.stringify({ response: { header: { resultCode: '00' }, body: {} } })].entries()) {
    const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: `malformed-${index}` }, async () => new Response(body));
    assert.equal(response.status, 502);
  }
});

test('live station uses TAGO IDs and fixed Cheongju code for arrivals and routes', async () => {
  const seen = [];
  const fetcher = async raw => {
    const url = new URL(raw); seen.push(url.pathname);
    assert.equal(url.searchParams.get('cityCode'), '33010'); assert.equal(url.searchParams.get('nodeId'), 'CJB1234');
    return packet(url.pathname.endsWith('/GetSttnThrghRouteList') ? [route] : arrivals);
  };
  const data = await (await handleApi(req('/api/stations/CJB1234'), { TAGO_API_KEY: 'station-test' }, fetcher)).json();
  assert.equal(seen.length, 2); assert.equal(data.arrivals[0].seconds, 140); assert.equal(data.arrivals[0].message, '2정류장 전');
  assert.equal(data.arrivals[0].routeId, 'CJB747'); assert.equal(data.arrivals[0].direction, '오송역 방면');
  assert.equal(data.routes[0].id, 'CJB747'); assert.equal(data.demo, false);
});

test('arrival estimates are sorted and grouped by route without fabricating missing values', () => {
  const data = normalizeArrivals([
    { ...route, arrtime: '600', arrprevstationcnt: '5' },
    { ...route, arrtime: '140', arrprevstationcnt: '2' },
    { routeid: 'CJB502', routeno: '502', arrtime: '', arrprevstationcnt: '' },
    { routeid: 'CJBZERO', routeno: '1', arrtime: '0', arrprevstationcnt: '0' }
  ]);
  assert.equal(data.length, 3); assert.equal(data[0].seconds, 0);
  assert.equal(data[1].seconds, 140); assert.equal(data[1].next, '다음 버스 10분 후');
  assert.equal(data[2].seconds, null); assert.equal(data[2].message, '예상 시간 정보 없음');
});

test('arrivals remain visible when the stop-route service fails', async () => {
  const fetcher = async raw => new URL(raw).pathname.endsWith('/GetSttnThrghRouteList') ? denied() : packet(arrivals);
  const data = await (await handleApi(req('/api/stations/CJB1235'), { TAGO_API_KEY: 'partial-route-test' }, fetcher)).json();
  assert.equal(data.arrivals.length, 1); assert.equal(data.routes.length, 0); assert.ok(data.notice.includes('경유 노선'));
});

test('routes remain visible when the arrival service fails', async () => {
  const fetcher = async raw => new URL(raw).pathname.endsWith('/GetSttnThrghRouteList') ? packet(route) : denied();
  const data = await (await handleApi(req('/api/stations/CJB1236'), { TAGO_API_KEY: 'partial-arrival-test' }, fetcher)).json();
  assert.equal(data.arrivals.length, 0); assert.equal(data.routes.length, 1); assert.ok(data.notice.includes('도착 정보'));
});

test('no scheduled arrivals is a successful empty result, not an API error', async () => {
  const data = await (await handleApi(req('/api/stations/CJB1237'), { TAGO_API_KEY: 'no-arrival-test' }, async () => packet(null))).json();
  assert.equal(data.arrivals.length, 0); assert.ok(data.notice.includes('현재 도착 예정 버스가 없어요'));
});

test('subway requests and other-city IDs are rejected without an external call', async () => {
  for (const path of ['/api/stations/CJB1?type=subway', '/api/stations/DJB123', '/api/routes/100100146']) {
    assert.equal((await handleApi(req(path), { TAGO_API_KEY: 'invalid-id-test' }, neverFetch)).status, 400);
  }
});

test('route stops preserve sequence and missing coordinates; vehicle GPS uses TAGO fields', async () => {
  const fetcher = async raw => {
    const url = new URL(raw);
    assert.equal(url.searchParams.get('cityCode'), '33010'); assert.equal(url.searchParams.get('routeId'), 'CJB747');
    if (url.pathname.endsWith('/GetRouteInfoIem')) return packet(route);
    if (url.pathname.endsWith('/GetRouteAcctoBusLcList')) return packet([{ vehicleno: '충북70자1234', gpslati: '36.637', gpslong: '127.49' }, { vehicleno: 'missing', gpslati: '', gpslong: '' }]);
    return packet([{ ...stop('CJB2'), nodeord: 2 }, { ...stop('CJB1'), nodeord: 1 }, { ...stop('CJB3', ''), nodeord: 3 }]);
  };
  const data = await (await handleApi(req('/api/routes/CJB747'), { TAGO_API_KEY: 'route-test' }, fetcher)).json();
  assert.equal(data.name, '747'); assert.equal(data.stops.length, 3); assert.equal(data.points.length, 2);
  assert.equal(data.stops[0].id, 'CJB1'); assert.equal(data.vehicles.length, 1); assert.equal(data.vehicles[0].lat, 36.637);
});

test('route pagination returns all stops, including repeated stops on a loop', async () => {
  const pages = [];
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.pathname.endsWith('/GetRouteInfoIem')) return packet(route);
    if (url.pathname.endsWith('/GetRouteAcctoBusLcList')) return packet(null);
    const page = Number(url.searchParams.get('pageNo')); pages.push(page);
    return packet(page === 1 ? Array.from({ length: 100 }, (_, index) => ({ ...stop('CJB1'), nodeord: index + 1 })) : [{ ...stop('CJB1'), nodeord: 101 }], 101);
  };
  const data = await (await handleApi(req('/api/routes/CJB747'), { TAGO_API_KEY: 'paging-test' }, fetcher)).json();
  assert.deepEqual(pages, [1, 2]); assert.equal(data.stops.length, 101); assert.equal(data.points.length, 101);
});

test('vehicle lookup failure preserves route geometry with an explicit notice', async () => {
  const fetcher = async raw => {
    const path = new URL(raw).pathname;
    if (path.endsWith('/GetRouteInfoIem')) return packet(route);
    if (path.endsWith('/GetRouteAcctoBusLcList')) return denied();
    return packet({ ...stop(), nodeord: 1 });
  };
  const data = await (await handleApi(req('/api/routes/CJB747'), { TAGO_API_KEY: 'vehicle-fail-test' }, fetcher)).json();
  assert.equal(data.points.length, 1); assert.equal(data.vehicles.length, 0); assert.ok(data.notice.includes('차량 위치'));
});

test('mutating API methods and unknown endpoints are rejected', async () => {
  assert.equal((await handleApi(new Request('https://test.local/api/config', { method: 'POST' }))).status, 405);
  assert.equal((await handleApi(req('/api/missing'))).status, 404);
});

test('distances are nonnegative and symmetric', () => {
  const a = { lat: 36.6358, lng: 127.4888 }, b = { lat: 36.6368, lng: 127.4898 };
  assert.equal(distance(a, a), 0); assert.equal(distance(a, b), distance(b, a)); assert.ok(distance(a, b) > 100);
});

test('HTTP 500 on the new gateway falls back to the previous gateway and remembers recovery', async () => {
  const paths = [];
  const fetcher = async raw => {
    const path = new URL(raw).pathname; paths.push(path);
    return path.includes('/BusSttnInfo/') ? new Response('upstream error', { status: 500 }) : packet(stop());
  };
  const env = { TAGO_API_KEY: 'recovery-500-test' };
  const first = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), env, fetcher);
  assert.equal(first.status, 200);
  assert.ok(paths[0].includes('/BusSttnInfo/'));
  assert.ok(paths[1].includes('/BusSttnInfoInqireService/'));
  const second = await handleApi(req('/api/nearby?lat=36.601&lng=127.4'), env, fetcher);
  assert.equal(second.status, 200); assert.equal(paths.length, 3);
  assert.ok(paths[2].includes('/BusSttnInfoInqireService/'));
});

test('HTTP 502, 503 and 504 during migration also recover using the supported alias', async () => {
  for (const status of [502, 503, 504]) {
    let calls = 0;
    const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: `recover-${status}` }, async () => ++calls === 1 ? new Response('upstream error', { status }) : packet(stop()));
    assert.equal(response.status, 200); assert.equal(calls, 2);
  }
});

test('when both gateways fail, the error includes safe HTTP status and operation details', async () => {
  let calls = 0;
  const secret = 'never-display-this-secret';
  const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: secret }, async () => { calls++; return new Response(`upstream failed: serviceKey=${secret}`, { status: 503 }); });
  const text = await response.text(), data = JSON.parse(text);
  assert.equal(calls, 2); assert.equal(response.status, 502);
  assert.equal(data.code, 'TAGO_UPSTREAM_ERROR'); assert.equal(data.upstreamStatus, 503);
  assert.match(data.error, /HTTP 503/); assert.ok(data.operation.endsWith('/getCrdntPrxmtSttnList'));
  assert.ok(!text.includes(secret)); assert.ok(!text.includes('serviceKey='));
});

test('HTTP 200 with TAGO HTTP_ERROR 04 recovers on the other gateway', async () => {
  let calls = 0;
  const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'recover-code04' }, async () => ++calls === 1 ? Response.json({ response: { header: { resultCode: '04', resultMsg: 'HTTP_ERROR' } } }) : packet(stop()));
  assert.equal(response.status, 200); assert.equal(calls, 2);
});

test('XML unavailable-service errors recover, while XML authentication errors never retry', async () => {
  let missingCalls = 0;
  const recovered = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'xml-missing-test' }, async () => ++missingCalls === 1 ? new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>12</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>') : packet(stop()));
  assert.equal(recovered.status, 200); assert.equal(missingCalls, 2);
  let authCalls = 0;
  const rejected = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'xml-auth-test' }, async () => { authCalls++; return new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>'); });
  const data = await rejected.json();
  assert.equal(authCalls, 1); assert.equal(data.code, 'TAGO_AUTH_ERROR'); assert.equal(data.providerCode, '30');
});

test('HTTP authentication, permission and quota errors never trigger migration retries', async () => {
  for (const status of [401, 403, 429]) {
    let calls = 0;
    const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: `fatal-http-${status}` }, async () => { calls++; return new Response('denied', { status }); });
    const data = await response.json();
    assert.equal(calls, 1); assert.equal(data.upstreamStatus, status);
    assert.equal(data.code, status === 429 ? 'TAGO_RATE_LIMIT' : 'TAGO_AUTH_ERROR');
  }
});

test('provider authentication codes take precedence over a transient HTTP status', async () => {
  let calls = 0;
  const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'auth-in-500-test' }, async () => { calls++; return Response.json({ response: { header: { resultCode: '30' } } }, { status: 500 }); });
  const data = await response.json();
  assert.equal(calls, 1); assert.equal(data.code, 'TAGO_AUTH_ERROR'); assert.equal(data.providerCode, '30');
});

test('TAGO quota and request-parameter codes are explicit and never retried', async () => {
  for (const [code, expected] of [['22', 'TAGO_RATE_LIMIT'], ['11', 'TAGO_REQUEST_ERROR']]) {
    let calls = 0;
    const response = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: `fatal-code-${code}` }, async () => { calls++; return Response.json({ response: { header: { resultCode: code } } }); });
    assert.equal(calls, 1); assert.equal((await response.json()).code, expected);
  }
});

test('network timeouts retry the alternate gateway without retrying DNS failures', async () => {
  let timeoutCalls = 0;
  const recovered = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'timeout-recovery-test' }, async () => { if (++timeoutCalls === 1) { const error = new Error('timeout'); error.name = 'TimeoutError'; throw error; } return packet(stop()); });
  assert.equal(recovered.status, 200); assert.equal(timeoutCalls, 2);
  let dnsCalls = 0;
  const failed = await handleApi(req('/api/nearby?lat=36.6&lng=127.4'), { TAGO_API_KEY: 'dns-failure-test' }, async () => { dnsCalls++; throw new Error('network', { cause: { code: 'ENOTFOUND' } }); });
  const data = await failed.json();
  assert.equal(dnsCalls, 1); assert.equal(data.code, 'TAGO_DNS_ERROR'); assert.match(data.error, /DNS/);
});

test('a legacy authentication error preserves the original new-gateway failure', async () => {
  let calls = 0;
  const secret = 'gateway-history-secret';
  const response = await handleApi(req('/api/nearby?lat=36.657253&lng=127.466826'), { TAGO_API_KEY: secret }, async () => {
    calls++;
    return calls === 1 ? new Response('new gateway failed', { status: 500 }) : Response.json({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '30', returnAuthMsg: secret } } }, { status: 403 });
  });
  const text = await response.text(), data = JSON.parse(text);
  assert.equal(data.code, 'TAGO_AUTH_ERROR');
  assert.equal(data.attempts.length, 2);
  assert.equal(data.attempts[0].upstreamStatus, 500);
  assert.equal(data.attempts[0].operation, 'BusSttnInfo/GetCrdntPrxmtSttnList');
  assert.equal(data.attempts[1].providerCode, '30');
  assert.equal(data.attempts[1].operation, 'BusSttnInfoInqireService/getCrdntPrxmtSttnList');
  assert.ok(!text.includes(secret)); assert.ok(!text.includes('serviceKey='));
});
