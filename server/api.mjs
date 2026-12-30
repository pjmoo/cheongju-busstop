import { DEMO_CENTER, DEMO_STATIONS, demoDetail, demoRoute } from './demo.mjs';
import { assembleTrips, mapLimited } from './planner.mjs';

export const CHEONGJU_CITY_CODE = '33010';
export const APP_REVISION = 'cheongju-tago-r5';
export class ApiError extends Error {
  constructor(message, status = 502, details = {}) { super(message); this.status = status; Object.assign(this, details); }
}
export const isDemo = env => env.DEMO_MODE === 'true' || (env.DEMO_MODE !== 'false' && !env.TAGO_API_KEY?.trim());
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const asArray = value => Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
const cache = new Map();
const workingGateways = new Map();
// Current portal service names, followed by their earlier gateway aliases.
const TAGO_SERVICES = {
  stops: ['BusSttnInfo', 'BusSttnInfoInqireService'],
  arrivals: ['ArvlInfo', 'ArvlInfoInqireService'],
  routes: ['BusRouteInfo', 'BusRouteInfoInqireService'],
  vehicles: ['BusLcInfo', 'BusLcInfoInqireService']
};

async function cached(key, ttl, task) {
  const existing = cache.get(key);
  if (existing && Date.now() - existing.time < ttl) return existing.data;
  const data = await task();
  if (cache.size >= 200) cache.delete(cache.keys().next().value);
  cache.set(key, { time: Date.now(), data });
  return data;
}

export function validNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function distance(a, b) {
  const rad = n => n * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(Math.min(h, 1))));
}

export function normalizeStation(item, center) {
  const lat = validNumber(item.gpslati), lng = validNumber(item.gpslong);
  const id = String(item.nodeid || '');
  if (!/^CJB[A-Za-z0-9_-]+$/.test(id) || (item.citycode != null && String(item.citycode) !== CHEONGJU_CITY_CODE)) return null;
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !item.nodenm) return null;
  const station = { id, name: String(item.nodenm), type: 'bus', cityCode: CHEONGJU_CITY_CODE, lat, lng, nodeNo: String(item.nodeno ?? ''), line: item.nodeno ? `청주 버스 · 정류장 ${item.nodeno}` : '청주 버스정류장' };
  station.distance = distance(center, station);
  return station;
}

function numberParam(params, name, min, max) {
  const value = validNumber(params.get(name));
  if (value === null || value < min || value > max) throw new ApiError('올바른 지도 좌표를 입력해 주세요.', 400);
  return value;
}

function validateId(id) {
  if (!/^CJB[A-Za-z0-9_-]{1,57}$/.test(id)) throw new ApiError('청주시 정류장 또는 노선 ID가 필요해요.', 400);
}

function tagoResponse(text) {
  let data;
  try { data = JSON.parse(text); } catch { /* Gateways can return XML errors. */ }
  const rawCode = data?.response?.header?.resultCode ?? data?.cmmMsgHeader?.returnReasonCode ?? data?.OpenAPI_ServiceResponse?.cmmMsgHeader?.returnReasonCode ?? text.match(/<(?:returnReasonCode|resultCode)>\s*([A-Za-z0-9_]{1,50})\s*<\//)?.[1];
  let code = rawCode == null ? '' : String(rawCode).trim();
  if (/^\d+$/.test(code)) code = String(Number(code)).padStart(2, '0');
  else if (!/^[A-Z_]{1,50}$/.test(code)) code = '';
  if (!code) {
    if (text.includes('NO_OPENAPI_SERVICE_ERROR')) code = '12';
    else if (text.includes('SERVICE_KEY_IS_NOT_REGISTERED_ERROR')) code = '30';
    else if (text.includes('LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR')) code = '22';
    else if (text.includes('SERVICE_ACCESS_DENIED_ERROR')) code = '21';
  }
  return { data, code };
}

function tagoFailure(serviceName, method, httpStatus, providerCode = '') {
  const suffix = `(HTTP ${httpStatus}${providerCode ? ` · TAGO ${providerCode}` : ''})`;
  let message = `TAGO 버스 정보 서버에서 오류가 발생했어요. ${suffix}`;
  let code = 'TAGO_UPSTREAM_ERROR';
  if (httpStatus === 429 || providerCode === '22') {
    message = `TAGO 호출 한도를 초과했어요. ${suffix}`; code = 'TAGO_RATE_LIMIT';
  } else if ([401, 403].includes(httpStatus) || ['20', '21', '30', '31', '32', '33'].includes(providerCode)) {
    message = `TAGO 인증 또는 접근이 거절되었어요. API 키와 해당 서비스의 활용 승인 상태를 확인해 주세요. ${suffix}`; code = 'TAGO_AUTH_ERROR';
  } else if (['10', '11'].includes(providerCode)) {
    message = `TAGO 요청 인자를 확인해 주세요. ${suffix}`; code = 'TAGO_REQUEST_ERROR';
  } else if (httpStatus === 404 || providerCode === '12') {
    message = `TAGO 서비스 경로를 찾지 못했어요. ${suffix}`; code = 'TAGO_ENDPOINT_ERROR';
  }
  return new ApiError(message, 502, { code, upstreamStatus: httpStatus, ...(providerCode ? { providerCode } : {}), operation: `${serviceName}/${method}` });
}

async function tagoPage(service, method, params, env, fetcher) {
  let key = env.TAGO_API_KEY?.trim();
  if (!key) throw new ApiError('청주 버스 정보를 연결하려면 공공데이터포털 TAGO API 키가 필요해요.', 503);
  try { key = decodeURIComponent(key); } catch { /* Use a decoding key unchanged. */ }
  const preferenceKey = `${env.TAGO_API_KEY}:${service}:${method}`;
  const preferred = workingGateways.get(preferenceKey);
  const services = [...TAGO_SERVICES[service]];
  if (preferred && preferred.expires > Date.now()) services.sort((a, b) => Number(b === preferred.name) - Number(a === preferred.name));
  let lastError;
  const attempts = [];
  const recordFailure = error => {
    attempts.push(Object.fromEntries(['code', 'upstreamStatus', 'providerCode', 'operation'].filter(name => error[name] !== undefined).map(name => [name, error[name]])));
    error.attempts = [...attempts];
    return error;
  };
  for (const [index, serviceName] of services.entries()) {
    const hasAlias = index < services.length - 1;
    // The new gateway uses Get..., while the earlier InqireService uses get....
    // Confirmed nearby endpoint: BusSttnInfo/GetCrdntPrxmtSttnList.
    const operation = serviceName === TAGO_SERVICES[service][0] ? method.replace(/^get/, 'Get') : method.replace(/^Get/, 'get');
    const url = new URL(`https://apis.data.go.kr/1613000/${serviceName}/${operation}`);
    Object.entries({ ...params, serviceKey: key, _type: 'json' }).forEach(([name, value]) => url.searchParams.set(name, value));
    let response, text;
    try { response = await fetcher(url.toString(), { signal: AbortSignal.timeout(8000) }); text = await response.text(); }
    catch (error) {
      if (response && [401, 403, 429].includes(response.status)) throw recordFailure(tagoFailure(serviceName, operation, response.status));
      const networkCode = error.cause?.code || error.cause?.errors?.[0]?.code || error.name;
      const timeout = ['TimeoutError', 'AbortError', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(networkCode);
      const dns = ['ENOTFOUND', 'EAI_AGAIN'].includes(networkCode);
      lastError = recordFailure(new ApiError(timeout ? 'TAGO 응답 대기 시간이 초과됐어요.' : dns ? 'TAGO 서버 주소를 찾지 못했어요. 인터넷 또는 DNS 연결을 확인해 주세요.' : 'TAGO 서버에 연결하지 못했어요. 네트워크 연결을 확인해 주세요.', 502, { code: timeout ? 'TAGO_TIMEOUT' : dns ? 'TAGO_DNS_ERROR' : 'TAGO_NETWORK_ERROR', operation: `${serviceName}/${operation}` }));
      if (hasAlias && (timeout || ['ECONNRESET', 'UND_ERR_SOCKET'].includes(networkCode))) continue;
      throw lastError;
    }
    const { data, code } = tagoResponse(text);
    const fatal = [401, 403, 429].includes(response.status) || ['10', '11', '20', '21', '22', '30', '31', '32', '33'].includes(code);
    const retryable = [404, 500, 502, 503, 504].includes(response.status) || ['01', '02', '03', '04', '05', '12', '99'].includes(code);
    if (fatal || !response.ok || (code && code !== '00')) {
      lastError = recordFailure(tagoFailure(serviceName, operation, response.status, code));
      // The provider supports both gateways during its migration period.
      // Retry availability/path failures, but never authentication or quota denials.
      if (!fatal && retryable && hasAlias) continue;
      throw lastError;
    }
    const result = data?.response, header = result?.header, body = result?.body;
    if (!header || code !== '00') throw recordFailure(new ApiError('TAGO 응답 형식을 읽지 못했어요.', 502, { code: 'TAGO_INVALID_RESPONSE', upstreamStatus: response.status, operation: `${serviceName}/${operation}` }));
    if (!body || !Object.hasOwn(body, 'items')) throw new ApiError('TAGO 데이터 형식을 확인해 주세요.');
    const rawItems = body.items?.item;
    if (rawItems != null && rawItems !== '' && typeof rawItems !== 'object') throw new ApiError('TAGO 목록 데이터 형식을 확인해 주세요.');
    const items = asArray(rawItems);
    const totalCount = validNumber(body.totalCount);
    if (!items.length && totalCount > 0 && Number(params.pageNo) === 1) throw new ApiError('TAGO 목록 데이터가 누락되었어요.');
    workingGateways.set(preferenceKey, { name: serviceName, expires: Date.now() + 60000 });
    return { items, totalCount };
  }
  throw lastError || new ApiError('TAGO 서비스 주소를 확인해 주세요.');
}

export async function tagoList(service, method, params, env, fetcher, ttl = 20000) {
  const key = `${env.TAGO_API_KEY}:${service}:${method}:${JSON.stringify(params)}`;
  return cached(key, ttl, async () => {
    const rows = 100, items = [];
    for (let pageNo = 1; pageNo <= 20; pageNo++) {
      const page = await tagoPage(service, method, { ...params, pageNo, numOfRows: rows }, env, fetcher);
      items.push(...page.items);
      if (!page.items.length || (page.totalCount !== null ? items.length >= page.totalCount : page.items.length < rows)) return items;
    }
    throw new ApiError('정류장 목록이 너무 길어 모두 불러오지 못했어요.');
  });
}

const busColor = type => /급행|광역|좌석/.test(String(type)) ? '#d55353' : /순환|지선|마을/.test(String(type)) ? '#16a66b' : '#3970db';
export function normalizeRoutes(items) {
  return items.filter(item => item.routeid && item.routeno != null).map(item => ({ id: String(item.routeid), name: String(item.routeno), direction: item.endnodenm ? `${item.endnodenm} 방면` : '', type: item.routetp || '시내버스', color: busColor(item.routetp) }));
}

function etaText(seconds) {
  if (seconds === null) return '';
  if (seconds <= 30) return '곧 도착';
  const minutes = Math.floor(seconds / 60), rest = Math.round(seconds % 60);
  return `${minutes}분${rest ? ` ${rest}초` : ''} 후`;
}

export function normalizeArrivals(items, routes = []) {
  const groups = new Map();
  for (const [index, item] of items.entries()) {
    if (!item.routeid || item.routeno == null) continue;
    const route = routes.find(route => route.id === String(item.routeid));
    const eta = validNumber(item.arrtime), remaining = validNumber(item.arrprevstationcnt);
    const arrival = { id: `${item.routeid}-${index}`, route: String(item.routeno), routeId: String(item.routeid), direction: route?.direction || '정류장 도착 예정', seconds: eta !== null && eta >= 0 ? eta : null, message: remaining !== null && remaining >= 0 ? `${remaining}정류장 전` : '예상 시간 정보 없음', next: item.vehicletp ? String(item.vehicletp) : '', color: route?.color || busColor(item.routetp) };
    if (!groups.has(arrival.routeId)) groups.set(arrival.routeId, []);
    groups.get(arrival.routeId).push(arrival);
  }
  return [...groups.values()].map(arrivals => {
    arrivals.sort((a, b) => (a.seconds ?? Infinity) - (b.seconds ?? Infinity));
    const first = arrivals[0], following = arrivals[1];
    first.nextSeconds = following?.seconds ?? null;
    if (following?.seconds !== null && following?.seconds !== undefined) first.next = `다음 버스 ${etaText(following.seconds)}`;
    return first;
  }).sort((a, b) => (a.seconds ?? Infinity) - (b.seconds ?? Infinity));
}

async function busDetail(id, env, fetcher) {
  const params = { cityCode: CHEONGJU_CITY_CODE, nodeId: id };
  const [arrivalResult, routeResult] = await Promise.allSettled([
    tagoList('arrivals', 'getSttnAcctoArvlPrearngeInfoList', params, env, fetcher),
    tagoList('stops', 'getSttnThrghRouteList', params, env, fetcher, 300000)
  ]);
  if (arrivalResult.status === 'rejected' && routeResult.status === 'rejected') throw arrivalResult.reason;
  const routes = routeResult.status === 'fulfilled' ? normalizeRoutes(routeResult.value) : [];
  const arrivals = arrivalResult.status === 'fulfilled' ? normalizeArrivals(arrivalResult.value, routes) : [];
  const messages = [];
  if (arrivalResult.status === 'rejected') messages.push(`도착 정보를 가져오지 못했어요. ${arrivalResult.reason.message}`);
  else if (!arrivals.length) messages.push('현재 도착 예정 버스가 없어요. 운행 시간 또는 정보 제공 상태를 확인해 주세요.');
  if (routeResult.status === 'rejected') messages.push(`경유 노선을 가져오지 못했어요. ${routeResult.reason.message}`);
  return { arrivals, routes, notice: messages.join(' '), demo: false, source: '국토교통부 TAGO · 청주시', updatedAt: new Date().toISOString() };
}

async function busRoute(id, env, fetcher) {
  const params = { cityCode: CHEONGJU_CITY_CODE, routeId: id };
  const [stationResult, infoResult, vehicleResult] = await Promise.allSettled([
    tagoList('routes', 'getRouteAcctoThrghSttnList', params, env, fetcher, 300000),
    tagoList('routes', 'getRouteInfoIem', params, env, fetcher, 300000),
    tagoList('vehicles', 'getRouteAcctoBusLcList', params, env, fetcher, 15000)
  ]);
  if (stationResult.status === 'rejected') throw stationResult.reason;
  const stops = orderedRouteStops(stationResult.value);
  const points = stops.filter(stop => stop.lat !== null && stop.lng !== null && Math.abs(stop.lat) <= 90 && Math.abs(stop.lng) <= 180 && stop.lat !== 0 && stop.lng !== 0);
  const info = infoResult.status === 'fulfilled' ? infoResult.value[0] : null;
  const vehicles = vehicleResult.status === 'fulfilled' ? vehicleResult.value.map((item, index) => ({ id: String(item.vehicleno || index), lat: validNumber(item.gpslati), lng: validNumber(item.gpslong), station: item.nodenm || '' })).filter(item => item.lat !== null && item.lng !== null && Math.abs(item.lat) <= 90 && Math.abs(item.lng) <= 180 && item.lat !== 0 && item.lng !== 0) : [];
  const notices = [];
  if (vehicleResult.status === 'rejected') notices.push(`차량 위치를 가져오지 못했어요. ${vehicleResult.reason.message}`);
  if (!points.length) notices.push('지도에 표시할 정류장 좌표가 없어요.');
  if (infoResult.status === 'rejected') notices.push(`노선의 기본 정보를 가져오지 못했어요. ${infoResult.reason.message}`);
  return { id, name: info?.routeno != null ? String(info.routeno) : id, color: busColor(info?.routetp), firstTime: info?.startvehicletime || '', lastTime: info?.endvehicletime || '', interval: info?.intervaltime || '', stops, points, vehicles, notice: notices.join(' '), demo: false, source: '국토교통부 TAGO · 청주시', updatedAt: new Date().toISOString(), geometryLabel: '정류장 연결선 · 실제 도로 경로와 다를 수 있어요' };
}

function orderedRouteStops(items) {
  return items.map(item => ({ id: String(item.nodeid || ''), name: String(item.nodenm || '이름 없는 정류장'), nodeNo: String(item.nodeno || ''), lat: validNumber(item.gpslati), lng: validNumber(item.gpslong), order: validNumber(item.nodeord), directionCode: item.updowncd == null ? null : String(item.updowncd) })).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
}

async function nearbyStops(center, env, fetcher) {
  const items = await tagoList('stops', 'getCrdntPrxmtSttnList', { gpsLati: center.lat, gpsLong: center.lng }, env, fetcher, 60000);
  return items.map(item => normalizeStation(item, center)).filter(Boolean).sort((a, b) => a.distance - b.distance);
}

async function planTrip(origin, destination, env, fetcher) {
  const [originStops, destinationStops] = await Promise.all([nearbyStops(origin, env, fetcher), nearbyStops(destination, env, fetcher)]);
  if (!originStops.length || !destinationStops.length) return { trips: [], demo: false, notice: '출발지 또는 목적지의 반경 500m 안에 청주 정류장이 없어요. 위치를 조금 옮겨보세요.' };
  const startStops = originStops.slice(0, 3), endStops = destinationStops.slice(0, 3);
  const loaded = await mapLimited([...startStops, ...endStops], 4, async stop => {
    const rows = await tagoList('stops', 'getSttnThrghRouteList', { cityCode: CHEONGJU_CITY_CODE, nodeId: stop.id }, env, fetcher, 300000);
    return { stop, routes: normalizeRoutes(rows) };
  });
  const names = new Map();
  for (const item of loaded) if (item.ok) for (const route of item.value.routes) names.set(route.id, route);
  const boardings = loaded.slice(0, startStops.length).filter(item => item.ok).map(item => ({ stop: item.value.stop, routeIds: item.value.routes.map(route => route.id) }));
  const alightings = loaded.slice(startStops.length).filter(item => item.ok).map(item => ({ stop: item.value.stop, routeIds: item.value.routes.map(route => route.id) }));
  if (!boardings.length || !alightings.length) throw loaded.find(item => !item.ok)?.error || new ApiError('주변 정류장의 경유 노선을 찾지 못했어요.');
  const ids = [...names.keys()];
  const shared = ids.filter(id => boardings.some(item => item.routeIds.includes(id)) && alightings.some(item => item.routeIds.includes(id)));
  const selectedIds = [...shared, ...ids.filter(id => !shared.includes(id))].slice(0, 24);
  const graphResults = await mapLimited(selectedIds, 4, async id => {
    const rows = await tagoList('routes', 'getRouteAcctoThrghSttnList', { cityCode: CHEONGJU_CITY_CODE, routeId: id }, env, fetcher, 300000);
    return { ...names.get(id), stops: orderedRouteStops(rows) };
  });
  const graphs = new Map(graphResults.filter(item => item.ok).map(item => [item.value.id, item.value]));
  if (!graphs.size) throw graphResults.find(item => !item.ok)?.error || new ApiError('노선 정류장을 불러오지 못했어요.');
  const arrivalResults = await mapLimited(startStops, 3, async stop => ({ id: stop.id, arrivals: normalizeArrivals(await tagoList('arrivals', 'getSttnAcctoArvlPrearngeInfoList', { cityCode: CHEONGJU_CITY_CODE, nodeId: stop.id }, env, fetcher), [...names.values()]) }));
  const arrivalByStop = new Map(arrivalResults.filter(item => item.ok).map(item => [item.value.id, item.value.arrivals]));
  const trips = assembleTrips({ origin, destination, boardings, alightings, graphs, arrivalByStop });
  const partial = ids.length > selectedIds.length || loaded.some(item => !item.ok) || graphResults.some(item => !item.ok);
  return { trips, demo: false, partial, notice: !trips.length ? '조회한 노선에서 직행 또는 같은 정류장 1회 환승 경로를 찾지 못했어요. 주변 정류장이나 목적지 위치를 바꿔보세요.' : partial ? '일부 노선을 불러오지 못해 확인된 경로 중에서 추천합니다.' : '', arrivalNotice: arrivalResults.some(item => !item.ok) ? '일부 도착 정보를 불러오지 못했어요. 시간 미확인 경로는 거리를 기준으로 비교합니다.' : '', searchScope: '출발·도착 주변 3개 정류장, 최대 24개 노선 · 직행 우선, 없으면 같은 정류장 1회 환승', updatedAt: new Date().toISOString() };
}

export async function handleApi(request, env = {}, fetcher = fetch) {
  const url = new URL(request.url), params = url.searchParams, demo = isDemo(env);
  try {
    if (request.method !== 'GET') return json({ error: 'GET 요청만 지원합니다.' }, 405);
    if (url.pathname === '/api/health') return json({ ok: true, revision: APP_REVISION, city: '청주시', mode: demo ? 'demo' : 'live' });
    if (url.pathname === '/api/config') return json({ demo, kakaoJsKey: env.KAKAO_JS_KEY || '', center: DEMO_CENTER, cityCode: CHEONGJU_CITY_CODE, cityName: '청주시', radius: 500, capabilities: { nearby: Boolean(env.TAGO_API_KEY), bus: Boolean(env.TAGO_API_KEY) } });
    if (url.pathname === '/api/search') {
      const query = (params.get('q') || '').trim();
      if (query.length < 2 || query.length > 60) throw new ApiError('검색어를 2~60자로 입력해 주세요.', 400);
      const center = { lat: numberParam(params, 'lat', -90, 90), lng: numberParam(params, 'lng', -180, 180) };
      if (demo) return json({ stations: DEMO_STATIONS.filter(item => item.name.includes(query)), demo });
      const items = await tagoList('stops', 'getSttnNoList', { cityCode: CHEONGJU_CITY_CODE, ...(/^\d+$/.test(query) ? { nodeNo: query } : { nodeNm: query }) }, env, fetcher, 60000);
      return json({ stations: items.map(item => normalizeStation(item, center)).filter(Boolean).sort((a, b) => a.distance - b.distance).slice(0, 30), demo });
    }
    if (url.pathname === '/api/plan') {
      const origin = { lat: numberParam(params, 'fromLat', -90, 90), lng: numberParam(params, 'fromLng', -180, 180) };
      const destination = { lat: numberParam(params, 'toLat', -90, 90), lng: numberParam(params, 'toLng', -180, 180) };
      if (demo) {
        const route = demoRoute('demo-route-747');
        const end = { ...route.points.at(-1), id: 'demo-destination' };
        const graph = { id: route.id, name: route.name, color: route.color, stops: route.points.map((point, index) => ({ ...point, id: index === 0 ? DEMO_STATIONS[2].id : index === route.points.length - 1 ? end.id : `demo-plan-${index}` })) };
        return json({ demo: true, trips: assembleTrips({ origin, destination, boardings: [{ stop: DEMO_STATIONS[2], routeIds: [route.id] }], alightings: [{ stop: end, routeIds: [route.id] }], graphs: new Map([[route.id, graph]]), arrivalByStop: new Map([[DEMO_STATIONS[2].id, [{ routeId: route.id, seconds: 600 }]]]) }), notice: '화면 확인용 가상 경로입니다.', searchScope: '샘플 경로', updatedAt: new Date().toISOString() });
      }
      return json(await cached(`plan:${env.TAGO_API_KEY}:${origin.lat.toFixed(5)}:${origin.lng.toFixed(5)}:${destination.lat.toFixed(5)}:${destination.lng.toFixed(5)}`, 15000, () => planTrip(origin, destination, env, fetcher)));
    }
    if (url.pathname === '/api/nearby') {
      const center = { lat: numberParam(params, 'lat', -90, 90), lng: numberParam(params, 'lng', -180, 180) };
      if (demo) return json({ stations: [...DEMO_STATIONS].sort((a, b) => a.distance - b.distance), demo, center: DEMO_CENTER, radius: 500, updatedAt: new Date().toISOString() });
      const stations = await nearbyStops(center, env, fetcher);
      return json({ stations, demo, center, radius: 500, notice: stations.length ? '' : '현재 지도 위치의 반경 500m 안에 청주시 정류장이 없어요. 청주 중심으로 이동하거나 지도 위치를 바꿔 주세요.', updatedAt: new Date().toISOString() });
    }
    const stationMatch = url.pathname.match(/^\/api\/stations\/([\w-]+)$/);
    if (stationMatch) {
      const id = stationMatch[1];
      if (params.has('type') && params.get('type') !== 'bus') throw new ApiError('청주 버스 정류장만 지원해요.', 400);
      if (demo) { const detail = demoDetail(id); return detail ? json(detail) : json({ error: '정류장을 찾을 수 없어요.' }, 404); }
      validateId(id);
      return json(await busDetail(id, env, fetcher));
    }
    const routeMatch = url.pathname.match(/^\/api\/routes\/([\w-]+)$/);
    if (routeMatch) {
      const id = routeMatch[1];
      if (demo) { const route = demoRoute(id); return route ? json(route) : json({ error: '노선을 찾을 수 없어요.' }, 404); }
      validateId(id);
      return json(await busRoute(id, env, fetcher));
    }
    return json({ error: '요청한 API를 찾을 수 없어요.' }, 404);
  } catch (error) {
    const safeDetails = error instanceof ApiError ? Object.fromEntries(['code', 'upstreamStatus', 'providerCode', 'operation', 'attempts'].filter(name => error[name] !== undefined).map(name => [name, error[name]])) : {};
    return json({ error: error instanceof ApiError ? error.message : '버스 정보를 읽지 못했어요. 잠시 후 다시 시도해 주세요.', ...safeDetails }, error instanceof ApiError ? error.status : 502);
  }
}
