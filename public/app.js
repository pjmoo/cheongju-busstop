import { createTransitMap } from './map.js';

const $ = selector => document.querySelector(selector);
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const safeColor = value => /^#[a-f0-9]{6}$/i.test(value || '') ? value : '#3970db';
const FAVORITES_STORAGE_KEY = 'tago-cheongju-favorites-v1';
const state = { config: null, stations: [], details: new Map(), query: '', view: 'nearby', panel: null, selected: null, route: null, routeStop: null, routeArrival: null, plan: null, selectedTrip: null, origin: null, destination: null, center: null, map: null, mapWarning: '', pickerTarget: 'destination', pickerResults: [], picking: null, favorites: [], seq: 0, nearbySeq: 0, pickerSeq: 0 };
try { state.favorites = JSON.parse(localStorage.getItem(FAVORITES_STORAGE_KEY) || '[]').filter(item => item && item.type === 'bus' && item.cityCode === '33010' && Number.isFinite(item.lat) && Number.isFinite(item.lng)).slice(0, 100); } catch { /* Storage is optional. */ }
let toastTimer, searchTimer;

function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 5500); }
function notice(message = '', error = false) { $('#notice').textContent = message; $('#notice').hidden = !message; $('#notice').classList.toggle('error', error); }
async function api(path, timeout = 25000) {
  const response = await fetch(path, { signal: AbortSignal.timeout(timeout) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `정보를 불러오지 못했어요. HTTP ${response.status}`);
  return data;
}
const clock = date => new Date(date).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
function timeLabel(seconds) {
  if (seconds === null || seconds === undefined) return '시간 미확인';
  if (seconds <= 30) return '곧 도착';
  return `${Math.floor(seconds / 60)}분 ${Math.floor(seconds % 60)}초`;
}
function dueTime(arrival, data) { return arrival.seconds == null ? null : new Date(data.updatedAt || Date.now()).getTime() + arrival.seconds * 1000; }
function dueHtml(arrival, data) { const due = dueTime(arrival, data); return due === null ? escapeHtml(arrival.message || '도착 정보 없음') : `<span data-due="${due}">${timeLabel(Math.max(0, (due - Date.now()) / 1000))}</span>`; }
function emptyState(title, body = '', symbol = 'bus') { return `<div class="empty-state">${icon(symbol)}<strong>${escapeHtml(title)}</strong><span>${escapeHtml(body)}</span></div>`; }
const favoriteKey = station => `${station.demo ?? state.config?.demo}:${station.id}`;
const isFavorite = station => state.favorites.some(item => favoriteKey(item) === favoriteKey(station));
function saveFavorite(station) {
  if (isFavorite(station)) state.favorites = state.favorites.filter(item => favoriteKey(item) !== favoriteKey(station));
  else state.favorites.push({ ...station, demo: state.config.demo });
  try { localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(state.favorites)); } catch { toast('즐겨찾기가 이번 실행 동안만 유지됩니다.'); }
  if (state.panel === 'station') renderStation(); else renderList();
}
function getStations() {
  const source = state.view === 'favorites' ? state.favorites.filter(station => station.demo === state.config?.demo) : state.stations;
  return source.filter(station => `${station.name} ${station.nodeNo || ''}`.includes(state.query));
}
function setView(view) {
  state.view = view;
  document.querySelectorAll('[data-view]').forEach(button => { const active = button.dataset.view === view; button.classList.toggle('active', active); if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); });
}
function renderLabels() { $('#origin-label').textContent = state.origin?.name || '지도 중심'; $('#destination-label').textContent = state.destination?.name || '어디로 가세요?'; }
function closePanel() {
  state.seq++; state.panel = null; state.selected = null; state.route = null; state.selectedTrip = null;
  $('#detail').hidden = true; $('#station-list').hidden = false; $('#app').classList.remove('focus-detail');
  notice(); renderList(); renderMap();
}
function renderList() {
  $('#detail').hidden = Boolean(!state.panel);
  $('#station-list').hidden = Boolean(state.panel);
  $('#list-search').hidden = state.view === 'plan' || Boolean(state.panel);
  if (state.panel) return;
  if (state.view === 'plan') return renderPlans();
  const stations = getStations(), favorite = state.view === 'favorites';
  $('#eyebrow').textContent = favorite ? '자주 가는 곳, 한눈에' : '지금, 내 주변';
  $('#list-title').innerHTML = `${favorite ? '즐겨찾는 정류장' : '가까운 버스정류장'} <span>${stations.length}</span>`;
  $('#list-description').textContent = favorite ? '별표한 청주 정류장' : '반경 500m · 가까운 순';
  if (!stations.length) { $('#station-list').innerHTML = emptyState(favorite ? '아직 즐겨찾기가 없어요' : '주변에서 찾지 못했어요', favorite ? '정류장 옆 별표를 눌러보세요.' : '검색어를 지우거나 지도 위치를 바꿔보세요.', favorite ? 'star' : 'search'); return; }
  $('#station-list').innerHTML = stations.map(station => {
    const detail = state.details.get(station.id);
    const arrivalPreview = detail?.arrivals?.length ? detail.arrivals.slice(0, 2).map(arrival => `<div class="mini-row"><span class="mini-route">${escapeHtml(arrival.route)}번</span><strong>${dueHtml(arrival, detail)}</strong></div>`).join('') : `<div class="card-hint">${detail?.unavailable ? '도착 정보 연결 실패 · 눌러서 재시도' : detail ? '현재 실시간 도착 정보 없음 · 경유 노선 확인' : '눌러서 도착 정보 확인'}</div>`;
    return `<article class="station-card"><div class="station-main"><button class="station-select" data-station="${escapeHtml(station.id)}"><span class="station-icon">${icon('bus')}</span><span class="station-copy"><span class="station-title">${escapeHtml(station.name)}</span><span class="station-line">${station.nodeNo ? `${escapeHtml(station.nodeNo)} · ` : ''}청주 버스정류장</span></span></button><span class="distance">${station.distance >= 1000 ? `${(station.distance / 1000).toFixed(1)}km` : `${station.distance || 0}m`}</span><button class="star-button ${isFavorite(station) ? 'saved' : ''}" data-favorite="${escapeHtml(station.id)}" aria-label="${escapeHtml(station.name)} 즐겨찾기" aria-pressed="${isFavorite(station)}">${icon('star')}</button></div><div class="card-arrivals">${arrivalPreview}<button class="card-link" data-station="${escapeHtml(station.id)}">도착 정보·노선 보기${icon('chevron')}</button></div></article>`;
  }).join('');
}
async function hydrateStations(stations) {
  await Promise.allSettled(stations.slice(0, 3).map(async station => {
    try { state.details.set(station.id, await api(`/api/stations/${encodeURIComponent(station.id)}`)); }
    catch { state.details.set(station.id, { arrivals: [], unavailable: true }); }
  }));
  if (!state.panel && state.view !== 'plan') renderList();
}
async function loadNearby() {
  if (!state.config) return init();
  const version = ++state.nearbySeq;
  closePanel(); $('#station-list').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
  $('#refresh').classList.add('spinning'); $('#refresh').disabled = true;
  try {
    const data = await api(`/api/nearby?${new URLSearchParams(state.center)}`);
    if (version !== state.nearbySeq) return false;
    state.stations = data.stations; notice(data.notice || ''); renderList(); renderMap();
    $('#updated').textContent = data.demo ? '샘플 데이터' : '방금 조회';
    $('#source-note').textContent = data.demo ? '가상 운행 정보입니다. 실제 탑승에 사용하지 마세요.' : 'TAGO · 청주시 · 거리는 직선거리 기준';
    hydrateStations(state.stations);
    return true;
  } catch (error) { if (version === state.nearbySeq) { state.stations = []; renderList(); renderMap(); notice(error.message, true); } return false; }
  finally { if (version === state.nearbySeq) { $('#refresh').classList.remove('spinning'); $('#refresh').disabled = false; } }
}
function detailToolbar(label) { return `<div class="detail-toolbar"><button class="detail-close" data-action="close">${icon('close')}목록으로</button><span>${escapeHtml(label)}</span></div>`; }
async function selectStation(station, quiet = false) {
  const version = ++state.seq, scroll = $('#detail').scrollTop;
  state.panel = 'station'; state.selected = station; state.route = null; state.selectedTrip = null;
  $('#app').classList.add('focus-detail'); $('#station-list').hidden = true; $('#detail').hidden = false; $('#list-search').hidden = true;
  notice(); if (!quiet) $('#detail').innerHTML = detailToolbar('도착 정보') + '<div class="skeleton"></div><div class="skeleton"></div>';
  renderMap();
  if (!quiet) state.map?.setCenter(station);
  try { const detail = await api(`/api/stations/${encodeURIComponent(station.id)}`); if (version !== state.seq) return; state.details.set(station.id, detail); renderStation(); $('#detail').scrollTop = quiet ? scroll : 0; }
  catch (error) { if (version === state.seq) $('#detail').innerHTML = detailToolbar('도착 정보') + emptyState('도착 정보 연결을 확인해 주세요', error.message); }
}
function renderStation() {
  const station = state.selected, detail = state.details.get(station?.id);
  if (!station || !detail) return;
  notice(detail.notice || '');
  $('#detail').innerHTML = detailToolbar('실시간 도착') + `<div class="detail-station"><span class="station-icon">${icon('bus')}</span><div><h2>${escapeHtml(station.name)}</h2><p>${escapeHtml(station.nodeNo || '')} · 청주 버스</p></div><button class="star-button ${isFavorite(station) ? 'saved' : ''}" data-action="favorite" aria-label="즐겨찾기" aria-pressed="${isFavorite(station)}">${icon('star')}</button></div>` + detail.arrivals.map(arrival => `<div class="arrival-item"><div><span class="route-badge" style="--route-color:${safeColor(arrival.color)}">${escapeHtml(arrival.route)}번</span><div class="arrival-direction">${escapeHtml(arrival.direction)}</div><p class="arrival-next">${escapeHtml(arrival.next || '')}</p><button class="route-link" data-route="${escapeHtml(arrival.routeId)}">${icon('clock')}실시간 도착·노선</button></div><div class="arrival-time ${arrival.seconds == null ? 'message' : ''}">${dueHtml(arrival, detail)}<small>${arrival.seconds == null ? '' : escapeHtml(arrival.message)}</small></div></div>`).join('') + (!detail.arrivals.length ? `<p class="detail-note">현재 제공되는 실시간 도착 정보가 없습니다. 새벽·운행 종료 시간에는 도착 정보가 없을 수 있어요. 아래 노선을 누르면 기점 첫차·막차와 도착 정보를 확인할 수 있습니다.</p>` : '') + `<p class="detail-note">이 정류장을 지나는 노선</p>` + (detail.routes || []).map(route => `<button class="route-link" data-route="${escapeHtml(route.id)}"><span class="route-badge" style="--route-color:${safeColor(route.color)}">${escapeHtml(route.name)}번</span>${escapeHtml(route.direction || '실시간 도착·노선 보기')}${icon('chevron')}</button>`).join('') + `<button class="route-link" data-action="use-origin">${icon('pin')}이 정류장을 출발지로 사용</button>`;
  $('#updated').textContent = detail.demo ? '샘플 데이터' : `${clock(detail.updatedAt)} 조회`;
}
function findRouteName(id) {
  for (const detail of state.details.values()) { const route = detail.routes?.find(item => item.id === id); if (route) return route.name; }
  return state.plan?.trips?.flatMap(trip => trip.legs).find(leg => leg.routeId === id)?.routeName || '';
}
async function showRoute(id, quiet = false) {
  const version = ++state.seq, scroll = $('#detail').scrollTop;
  const name = findRouteName(id), selected = state.selected;
  state.panel = 'route'; state.selectedTrip = null;
  $('#app').classList.add('focus-detail'); $('#detail').hidden = false; $('#station-list').hidden = true; $('#list-search').hidden = true;
  notice(); if (!quiet) $('#detail').innerHTML = detailToolbar('실시간 도착·노선') + '<div class="skeleton"></div>';
  try {
    const route = await api(`/api/routes/${encodeURIComponent(id)}`);
    if (version !== state.seq) return;
    if (route.name === route.id && name) route.name = name;
    state.route = route;
    if (!quiet || !state.routeStop) state.routeStop = route.stops?.find(stop => stop.id === selected?.id) || route.stops?.find(stop => stop.id) || selected || route.points[0];
    if (state.routeStop?.id === selected?.id && !state.routeStop.nodeNo) state.routeStop.nodeNo = selected.nodeNo;
    state.routeArrival = state.routeStop?.id ? state.details.get(state.routeStop.id) : null;
    renderSchedule(); renderMap(!quiet); $('#detail').scrollTop = quiet ? scroll : 0;
    await loadRouteArrivals(version);
  } catch (error) { if (version === state.seq) $('#detail').innerHTML = detailToolbar('실시간 도착·노선') + emptyState('노선을 불러오지 못했어요', error.message, 'route'); }
}
async function loadRouteArrivals(version = state.seq) {
  const id = state.routeStop?.id;
  if (!id) return;
  try { const data = await api(`/api/stations/${encodeURIComponent(id)}`); if (version !== state.seq || id !== state.routeStop?.id) return; state.routeArrival = data; state.details.set(id, data); renderSchedule(); }
  catch (error) { if (version === state.seq) { state.routeArrival = { arrivals: [], notice: error.message }; renderSchedule(); } }
}
function renderSchedule() {
  if (!state.route || state.panel !== 'route') return;
  const route = state.route, stops = route.stops || route.points;
  const index = Math.max(0, stops.findIndex(stop => stop.id === state.routeStop?.id));
  const options = stops.map((stop, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>${escapeHtml(stop.name)}${stop.nodeNo ? ` (${escapeHtml(stop.nodeNo)})` : ''}</option>`).join('');
  const data = state.routeArrival;
  const arrival = data?.arrivals?.find(item => item.routeId === route.id || item.route === route.name);
  const rows = [];
  if (arrival) { const due = dueTime(arrival, data); rows.push(`<tr><td>${due === null ? '시간 미확인' : clock(due)}</td><td>${escapeHtml(arrival.message)}</td><td>${dueHtml(arrival, data)}</td></tr>`); if (arrival.nextSeconds != null) rows.push(`<tr><td>${clock(new Date(data.updatedAt).getTime() + arrival.nextSeconds * 1000)}</td><td>다음 차량</td><td>${timeLabel(arrival.nextSeconds)}</td></tr>`); }
  const table = `<p class="detail-note">${data?.demo ? '샘플 도착 시간입니다.' : '정류장에 도착할 버스의 실시간 예상 시간입니다.'}</p>` + (rows.length ? `<table class="schedule-table"><thead><tr><th>도착 예정</th><th>현재 상태</th><th>남은 시간</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : `<div class="empty-state">${icon('clock')}<strong>현재 실시간 도착 정보가 없어요</strong><span>${escapeHtml(data?.notice || '아직 운행 전이거나 도착 예정 차량이 없을 수 있습니다.')}</span></div>`);
  $('#detail').innerHTML = detailToolbar('실시간 도착·노선') + `<div class="route-summary"><span class="route-badge" style="--route-color:${safeColor(route.color)}">청주 버스</span><strong>${escapeHtml(route.name)}번</strong></div><select id="route-stop" class="stop-select" aria-label="도착 정보를 볼 정류장">${options}</select>${table}${route.firstTime || route.lastTime ? `<p class="detail-note">기점 출발 기준 · 첫차 ${escapeHtml(route.firstTime || '미제공')} · 막차 ${escapeHtml(route.lastTime || '미제공')}<br>선택 정류장의 도착 시각과는 다릅니다.</p>` : ''}${route.notice ? `<p class="detail-note">${escapeHtml(route.notice)}</p>` : ''}<p class="detail-note">${escapeHtml(route.geometryLabel)}</p><ol class="route-stops" style="--route-color:${safeColor(route.color)}">${stops.map((stop, i) => `<li class="${i === index ? 'current-stop' : ''}"><button data-route-stop="${i}">${escapeHtml(stop.name)}</button></li>`).join('')}</ol>`;
  $('#updated').textContent = route.demo ? '샘플 데이터' : `${clock(route.updatedAt)} 조회`;
  $('#source-note').textContent = 'TAGO · 청주시 · 예상 시간은 실제와 달라질 수 있어요';
}

async function runPlan() {
  if (!state.destination) return openPicker('destination');
  if (!state.origin) return openPicker('origin');
  const version = ++state.seq;
  state.panel = null; state.route = null; state.selected = null; state.selectedTrip = null;
  setView('plan'); $('#app').classList.remove('focus-detail'); $('#detail').hidden = true; $('#station-list').hidden = false; $('#list-search').hidden = true;
  $('#eyebrow').textContent = '목적지까지, 어떤 버스를 탈까요?'; $('#list-title').textContent = '버스를 찾고 있어요'; $('#list-description').textContent = '직행 우선 · 없으면 1회 환승'; notice();
  $('#station-list').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><p class="detail-note">주변 정류장과 연결 노선을 확인하고 있어요.</p>';
  $('#find-buses').disabled = true;
  try {
    const data = await api(`/api/plan?${new URLSearchParams({ fromLat: state.origin.lat, fromLng: state.origin.lng, toLat: state.destination.lat, toLng: state.destination.lng })}`, 90000);
    if (version !== state.seq) return;
    state.plan = data; renderPlans(); renderMap();
  } catch (error) { if (version === state.seq) { state.plan = null; $('#station-list').innerHTML = emptyState('추천 경로를 불러오지 못했어요', error.message, 'route'); notice(error.message, true); } }
  finally { $('#find-buses').disabled = false; }
}
function renderPlans() {
  $('#eyebrow').textContent = '목적지까지, 어떤 버스를 탈까요?';
  $('#list-title').textContent = '탈 버스 추천';
  $('#list-description').textContent = '직행 우선 · 없으면 같은 정류장 1회 환승';
  $('#list-search').hidden = true;
  if (!state.destination) { $('#station-list').innerHTML = emptyState('어디로 가세요?', '위의 도착지를 눌러 장소나 정류장을 선택하세요.', 'route'); return; }
  if (!state.plan) { $('#station-list').innerHTML = emptyState('출발지와 목적지를 골랐어요', '위의 버스 찾기 버튼을 눌러주세요.', 'route'); return; }
  const plan = state.plan;
  notice([plan.notice, plan.arrivalNotice].filter(Boolean).join(' '));
  $('#updated').textContent = plan.demo ? '샘플 경로' : `${clock(plan.updatedAt)} 조회`;
  $('#source-note').textContent = plan.demo ? '가상 경로입니다. 실제 탑승에 사용하지 마세요.' : '버스 대기: 실시간 · 도보·탑승 시간: 거리 기준 추정';
  if (!plan.trips.length) { $('#station-list').innerHTML = emptyState('연결되는 경로를 찾지 못했어요', plan.notice, 'route'); return; }
  $('#station-list').innerHTML = plan.trips.map((trip, index) => `<button class="trip-card ${trip.recommended ? 'recommended' : ''}" data-trip="${index}"><div class="trip-card-top">${trip.recommended ? '<span class="recommended-tag">추천</span>' : ''}<small>${escapeHtml(trip.recommendation)}</small></div><div class="trip-time"><strong>${trip.totalMinutes !== null ? `약 ${trip.totalMinutes}분` : `이동 약 ${trip.movingMinutes}분`}</strong><span>${trip.estimatedArrivalAt ? `${clock(trip.estimatedArrivalAt)} 도착 예상` : '+ 배차 대기 시간'}</span></div><div class="trip-lines">${trip.legs.map((leg, i) => `${i ? '<small>환승</small>' : ''}<span class="route-badge" style="--route-color:${safeColor(leg.color)}">${escapeHtml(leg.routeName)}번</span>`).join('')}<small>${trip.transfers ? '환승 1회' : '직행'} · 도보 ${trip.walkToMinutes + trip.walkFromMinutes}분</small></div><div class="trip-stop">${escapeHtml(trip.boarding.name)} 승차<br>${escapeHtml(trip.alighting.name)} 하차</div><div class="trip-foot">${trip.waitSeconds !== null ? `탑승할 버스 ${timeLabel(trip.waitSeconds)} 후 도착` : '현재 탑승 가능한 차량의 도착 시간 미확인'}</div></button>`).join('') + `<p class="detail-note">${escapeHtml(plan.searchScope)}<br>도보 경로와 실제 도로 정체를 반영하지 않은 비교입니다. 환승 대기 시간은 제공하지 않습니다.</p>`;
}
function selectTrip(index) {
  const trip = state.plan?.trips[index]; if (!trip) return;
  state.seq++; state.panel = 'trip'; state.selectedTrip = trip; state.route = null; state.selected = null;
  $('#app').classList.add('focus-detail'); $('#station-list').hidden = true; $('#detail').hidden = false;
  $('#detail').innerHTML = detailToolbar('추천 경로') + `<div class="route-summary"><strong>${trip.totalMinutes !== null ? `약 ${trip.totalMinutes}분` : `이동 약 ${trip.movingMinutes}분`}</strong><span>${trip.transfers ? '1회 환승' : '직행'}</span></div><div class="trip-detail-step">${icon('walk')} ${escapeHtml(state.origin.name)}에서<br><strong>${escapeHtml(trip.boarding.name)}까지 도보 약 ${trip.walkToMinutes}분</strong></div>${trip.legs.map((leg, i) => `<div class="trip-detail-step"><span class="route-badge" style="--route-color:${safeColor(leg.color)}">${escapeHtml(leg.routeName)}번</span><strong>${escapeHtml(leg.boarding.name)} ${i ? '환승' : '승차'}</strong>${leg.stopCount}개 정류장 이동 · 약 ${Math.ceil(leg.rideSeconds / 60)}분 추정<br>${escapeHtml(leg.alighting.name)} 하차<button class="route-link" data-route="${escapeHtml(leg.routeId)}">실시간 도착·노선 보기${icon('chevron')}</button></div>`).join('')}<div class="trip-detail-step">${icon('walk')} 하차 후 도보 약 ${trip.walkFromMinutes}분<br><strong>${escapeHtml(state.destination.name)} 도착</strong></div><p class="detail-note">${escapeHtml(trip.note)}${trip.transfers ? ' 환승 버스의 대기 시간은 포함되지 않습니다.' : ''}</p>`;
  renderMap(true);
}

function mapPin(point, label, kind = '') { const content = document.createElement('div'); content.className = `point-marker ${kind}`; content.textContent = label; return { ...point, content, zIndex: 7 }; }
function renderMap(fit = false) {
  if (!state.map) return;
  const markers = [];
  if (state.origin) markers.push(mapPin(state.origin, '출발'));
  if (state.destination) markers.push(mapPin(state.destination, '도착', 'destination'));
  if (!state.selectedTrip) for (const station of getStations().slice(0, 35)) {
    const content = document.createElement('button'); content.className = `map-marker ${station.id === state.selected?.id || state.stations.length < 7 ? '' : 'compact'} ${station.id === state.selected?.id ? 'selected' : ''}`;
    content.setAttribute('aria-label', `${station.name} 도착 정보`); content.innerHTML = `${icon('bus')}<span>${escapeHtml(station.name)}</span>`;
    content.addEventListener('click', event => { event.stopPropagation(); selectStation(station); }); markers.push({ ...station, content });
  }
  let paths = [];
  if (state.selectedTrip) {
    const trip = state.selectedTrip;
    paths = trip.legs.map(leg => ({ points: leg.points, color: leg.color }));
    paths.push({ points: [state.origin, trip.boarding], color: '#799a84', dashed: true }, { points: [trip.alighting, state.destination], color: '#799a84', dashed: true });
    markers.push(mapPin(trip.boarding, '승차', 'destination'), mapPin(trip.alighting, '하차', 'destination'));
  } else if (state.route) {
    paths = [{ points: state.route.points, color: state.route.color }];
    for (const vehicle of state.route.vehicles) { const pin = mapPin(vehicle, '', 'vehicle'); pin.content.innerHTML = icon('bus'); markers.push(pin); }
  }
  state.map.setMarkers(markers); state.map.setPaths(paths);
  if (fit) state.map.fit([...paths.flatMap(path => path.points), ...markers]);
}
async function setupMap() {
  const result = await createTransitMap($('#map'), state.center, state.config.kakaoJsKey, {
    onMove: () => { if (!state.picking) $('#search-area').hidden = false; },
    onClick: point => { if (state.picking) state.map.setCenter(point); },
    onError: message => toast(message)
  });
  state.map = result.map; state.mapWarning = result.warning;
  $('#map-help').textContent = state.map.providerName;
  renderMap(); if (result.warning) toast(result.warning);
}
function openPicker(target) {
  state.pickerTarget = target; state.pickerSeq++; state.pickerResults = [];
  $('#picker-title').textContent = target === 'origin' ? '출발지 선택' : '도착지 선택';
  $('#place-search').value = ''; $('#place-results').innerHTML = ''; $('#place-picker').hidden = false;
  $('#picker-hint').textContent = '장소나 정류장을 검색하거나 지도에서 위치를 골라주세요.';
  $('#place-search').focus();
}
function closePicker() { state.pickerSeq++; $('#place-picker').hidden = true; clearTimeout(searchTimer); }
async function searchPlaces(query) {
  const version = ++state.pickerSeq;
  if (query.length < 2) { $('#place-results').innerHTML = ''; return; }
  $('#place-results').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
  const results = await Promise.allSettled([state.map?.searchPlaces(query) || [], api(`/api/search?${new URLSearchParams({ q: query, lat: state.center.lat, lng: state.center.lng })}`)]);
  if (version !== state.pickerSeq) return;
  const places = results[0].status === 'fulfilled' ? results[0].value : [];
  const stops = results[1].status === 'fulfilled' ? results[1].value.stations : [];
  state.pickerResults = [...places, ...stops].slice(0, 35);
  $('#picker-hint').textContent = places.length ? '청주 장소·정류장 검색 결과' : '정류장 검색 결과입니다. 찾는 장소가 없으면 지도에서 선택하세요.';
  $('#place-results').innerHTML = state.pickerResults.length ? state.pickerResults.map((place, index) => `<button class="place-result" data-choice="${index}">${icon(place.type === 'bus' ? 'bus' : 'pin')}<div><strong>${escapeHtml(place.name)}</strong><span>${escapeHtml(place.address || `${place.nodeNo || ''} · 청주 버스정류장`)}</span></div></button>`).join('') : emptyState('검색 결과가 없어요', results[1].status === 'rejected' ? results[1].reason.message : '정류장 이름을 바꿔 검색하거나 지도에서 위치를 선택하세요.', 'search');
}
function choosePoint(point, target = state.pickerTarget) {
  if (!point || !['origin', 'destination'].includes(target)) return;
  closePanel();
  state[target] = { lat: Number(point.lat), lng: Number(point.lng), name: point.name || '지도에서 선택한 위치' };
  state.plan = null; closePicker(); renderLabels();
  if (target === 'origin') { state.center = { lat: point.lat, lng: point.lng }; state.map?.setCenter(point); setView('nearby'); loadNearby(); }
  else { renderMap(); state.map?.fit([state.origin, state.destination].filter(Boolean)); if (state.view === 'plan') renderPlans(); toast('목적지를 선택했어요. 버스 찾기를 눌러주세요.'); }
}
function locate(target = 'origin') {
  if (!window.isSecureContext) return toast('휴대폰 GPS는 HTTPS 접속에서 사용할 수 있어요. 지금은 정류장 검색이나 지도 선택으로 위치를 골라주세요.');
  if (!navigator.geolocation) return toast('이 브라우저는 위치 기능을 지원하지 않아요. 지도에서 위치를 선택해 주세요.');
  $('#locate').disabled = true;
  navigator.geolocation.getCurrentPosition(position => { $('#locate').disabled = false; choosePoint({ lat: position.coords.latitude, lng: position.coords.longitude, name: '현재 위치' }, target); }, error => { $('#locate').disabled = false; toast(error.code === 1 ? '브라우저 설정에서 위치 권한을 허용하거나 지도에서 선택해 주세요.' : '위치를 찾지 못했어요. 지도에서 선택해 주세요.'); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
}
$('#choose-origin').addEventListener('click', () => openPicker('origin'));
$('#choose-destination').addEventListener('click', () => openPicker('destination'));
$('#close-picker').addEventListener('click', closePicker);
$('#picker-location').addEventListener('click', () => locate(state.pickerTarget));
$('#picker-map').addEventListener('click', () => { const target = state.pickerTarget; closePicker(); state.picking = target; $('#app').classList.add('picking'); $('#map-picker').hidden = false; $('#map-picker .center-pin').textContent = target === 'origin' ? '출발' : '도착'; });
$('#cancel-map-pick').addEventListener('click', () => { state.picking = null; $('#app').classList.remove('picking'); $('#map-picker').hidden = true; });
$('#confirm-map-pick').addEventListener('click', () => { const point = state.map?.getCenter() || state.center, target = state.picking; state.picking = null; $('#app').classList.remove('picking'); $('#map-picker').hidden = true; choosePoint({ ...point, name: '지도에서 선택한 위치' }, target); });
$('#place-search').addEventListener('input', event => { clearTimeout(searchTimer); const query = event.target.value.trim(); state.pickerSeq++; searchTimer = setTimeout(() => searchPlaces(query), 450); });
$('#place-results').addEventListener('click', event => { const button = event.target.closest('[data-choice]'); if (button) choosePoint(state.pickerResults[Number(button.dataset.choice)]); });
$('#find-buses').addEventListener('click', runPlan);
$('#locate').addEventListener('click', () => locate('origin'));
$('#city-center').addEventListener('click', () => { if (!state.config) return; state.center = { ...state.config.center }; state.map?.setCenter(state.center); state.query = ''; $('#search').value = ''; setView('nearby'); $('#search-area').hidden = true; loadNearby(); });
$('#search-area').addEventListener('click', () => { state.center = state.map.getCenter(); setView('nearby'); $('#search-area').hidden = true; loadNearby(); });
$('#map-help').addEventListener('click', () => toast(state.mapWarning ? `${state.mapWarning} 현재 접속 주소: ${window.location.origin}` : `지도: ${state.map?.providerName || '연결 중'}`));
$('#mode-badge').addEventListener('click', () => toast(state.config?.demo ? '정류장과 경로가 샘플 데이터로 표시됩니다.' : '청주 실제 버스 정보를 조회합니다. 새벽에는 운행 차량이 없을 수 있어요.'));
$('#search').addEventListener('input', event => { state.query = event.target.value.trim(); renderList(); renderMap(); });
$('#sheet-toggle').addEventListener('click', () => { const expanded = $('#app').classList.toggle('expanded'); $('#sheet-toggle').setAttribute('aria-expanded', expanded); });
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => { setView(button.dataset.view); closePanel(); if (state.view === 'plan' && !state.destination) openPicker('destination'); }));
$('#station-list').addEventListener('click', event => {
  const trip = event.target.closest('[data-trip]'); if (trip) return selectTrip(Number(trip.dataset.trip));
  const favorite = event.target.closest('[data-favorite]'), stationButton = event.target.closest('[data-station]');
  const id = favorite?.dataset.favorite || stationButton?.dataset.station, station = getStations().find(item => item.id === id);
  if (station) { if (favorite) saveFavorite(station); else selectStation(station); }
});
$('#detail').addEventListener('click', event => {
  const route = event.target.closest('[data-route]'); if (route) return showRoute(route.dataset.route);
  const stop = event.target.closest('[data-route-stop]'); if (stop) { state.routeStop = (state.route.stops || state.route.points)[Number(stop.dataset.routeStop)]; state.routeArrival = null; renderSchedule(); loadRouteArrivals(); return; }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'close') closePanel();
  if (action === 'favorite' && state.selected) saveFavorite(state.selected);
  if (action === 'use-origin' && state.selected) choosePoint(state.selected, 'origin');
});
$('#detail').addEventListener('change', event => { if (event.target.id === 'route-stop') { state.routeStop = (state.route.stops || state.route.points)[Number(event.target.value)]; state.routeArrival = null; renderSchedule(); loadRouteArrivals(); } });
$('#refresh').addEventListener('click', () => { if (state.panel === 'station') selectStation(state.selected, true); else if (state.panel === 'route') showRoute(state.route.id, true); else if (state.view === 'plan') runPlan(); else loadNearby(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#place-picker').hidden) closePicker(); });
setInterval(() => { if (!document.hidden) document.querySelectorAll('[data-due]').forEach(node => { const seconds = (Number(node.dataset.due) - Date.now()) / 1000; node.textContent = seconds < -90 ? '갱신 필요' : timeLabel(Math.max(0, seconds)); }); }, 1000);
setInterval(() => { if (document.hidden || !state.config || state.config.demo) return; if (state.panel === 'station') selectStation(state.selected, true); else if (state.panel === 'route') showRoute(state.route.id, true); else if (!state.panel && state.view !== 'plan') hydrateStations(state.stations); }, 30000);
async function init() {
  try {
    state.config = await api('/api/config'); state.center = { ...state.config.center }; state.origin = { ...state.center, name: '지도 중심' };
    $('#mode-badge').textContent = state.config.demo ? '미리보기' : '실시간'; renderLabels();
    const mapReady = setupMap(); await loadNearby(); await mapReady;
  } catch (error) { notice(error.message || '서버 연결을 확인해 주세요.', true); $('#station-list').innerHTML = emptyState('연결을 기다리고 있어요', '새로고침 버튼을 눌러주세요.', 'refresh'); }
}
init();
