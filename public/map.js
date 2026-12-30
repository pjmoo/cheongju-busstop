const TILE_SIZE = 256;
export function project(point, zoom) {
  const size = TILE_SIZE * 2 ** zoom;
  const lat = Math.max(-85.05112878, Math.min(85.05112878, point.lat));
  const sin = Math.sin(lat * Math.PI / 180);
  return { x: (point.lng + 180) / 360 * size, y: (.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size };
}
export function unproject(point, zoom) {
  const size = TILE_SIZE * 2 ** zoom;
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * point.y / size))) * 180 / Math.PI, lng: point.x / size * 360 - 180 };
}
const mapColor = value => /^#[a-f0-9]{6}$/i.test(value || '') ? value : '#227753';

class RasterMap {
  constructor(root, center, handlers) {
    this.root = root; this.center = { ...center }; this.zoom = 16; this.handlers = handlers; this.tiles = new Map(); this.markers = []; this.paths = []; this.providerName = 'OpenStreetMap'; this.pointers = new Map();
    root.replaceChildren(); root.classList.add('raster-map');
    this.tilePane = document.createElement('div'); this.tilePane.className = 'raster-tiles';
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); this.svg.classList.add('raster-lines');
    this.markerPane = document.createElement('div'); this.markerPane.className = 'raster-markers';
    const attribution = document.createElement('a'); attribution.className = 'map-attribution'; attribution.href = 'https://www.openstreetmap.org/copyright'; attribution.target = '_blank'; attribution.rel = 'noopener'; attribution.textContent = '© OpenStreetMap contributors';
    root.append(this.tilePane, this.svg, this.markerPane, attribution);
    this.addControls(); this.listen();
    this.resize = new ResizeObserver(() => this.render()); this.resize.observe(root);
    this.render();
  }
  addControls() {
    const controls = document.createElement('div'); controls.className = 'map-zoom';
    for (const [text, delta, label] of [['+', 1, '지도 확대'], ['−', -1, '지도 축소']]) {
      const button = document.createElement('button'); button.textContent = text; button.setAttribute('aria-label', label);
      button.addEventListener('click', event => { event.stopPropagation(); this.zoom = Math.max(8, Math.min(19, this.zoom + delta)); this.render(); }); controls.append(button);
    }
    this.root.append(controls);
  }
  listen() {
    this.root.addEventListener('pointerdown', event => {
      if (event.target.closest('button,a')) return;
      this.root.setPointerCapture(event.pointerId); this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointers.size === 1) { this.start = { x: event.clientX, y: event.clientY, point: project(this.center, this.zoom) }; this.moved = false; this.pinched = false; }
      if (this.pointers.size === 2) { const p = [...this.pointers.values()]; this.pinch = { distance: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), zoom: this.zoom }; this.pinched = true; }
    });
    this.root.addEventListener('pointermove', event => {
      if (!this.pointers.has(event.pointerId)) return;
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointers.size > 1) {
        const p = [...this.pointers.values()], ratio = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / this.pinch.distance;
        this.zoom = Math.max(8, Math.min(19, this.pinch.zoom + Math.round(Math.log2(Math.max(.1, ratio))))); this.render(); return;
      }
      if (this.pinched) return;
      const dx = event.clientX - this.start.x, dy = event.clientY - this.start.y;
      this.moved ||= Math.hypot(dx, dy) > 5;
      this.center = unproject({ x: this.start.point.x - dx, y: this.start.point.y - dy }, this.zoom); this.render();
    });
    const end = event => {
      if (!this.pointers.has(event.pointerId)) return;
      this.pointers.delete(event.pointerId);
      if (this.pointers.size) return;
      if (event.type === 'pointerup' && !this.moved && !this.pinched) {
        const rect = this.root.getBoundingClientRect(), center = project(this.center, this.zoom);
        this.handlers.onClick?.(unproject({ x: center.x + event.clientX - rect.left - rect.width / 2, y: center.y + event.clientY - rect.top - rect.height / 2 }, this.zoom));
      } else this.handlers.onMove?.(this.getCenter());
    };
    this.root.addEventListener('pointerup', end); this.root.addEventListener('pointercancel', end);
    this.root.addEventListener('wheel', event => { event.preventDefault(); this.zoom = Math.max(8, Math.min(19, this.zoom + (event.deltaY < 0 ? 1 : -1))); this.render(); }, { passive: false });
  }
  getCenter() { return { ...this.center }; }
  setCenter(point) { this.center = { ...point }; this.render(); }
  setMarkers(markers) {
    this.markerPane.replaceChildren();
    this.markers = markers.map(marker => { const wrapper = document.createElement('div'); wrapper.className = 'map-anchor'; wrapper.append(marker.content); this.markerPane.append(wrapper); return { ...marker, wrapper }; });
    this.render();
  }
  setPaths(paths) { this.paths = paths; this.render(); }
  fit(points) {
    const valid = points.filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lng));
    if (!valid.length) return;
    for (let zoom = 17; zoom >= 8; zoom--) {
      const pixels = valid.map(point => project(point, zoom));
      const x1 = Math.min(...pixels.map(p => p.x)), x2 = Math.max(...pixels.map(p => p.x)), y1 = Math.min(...pixels.map(p => p.y)), y2 = Math.max(...pixels.map(p => p.y));
      if ((x2 - x1 < this.root.clientWidth - 70 && y2 - y1 < this.root.clientHeight - 120) || zoom === 8) { this.zoom = zoom; this.center = unproject({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, zoom); break; }
    }
    this.render();
  }
  searchPlaces() { return Promise.resolve([]); }
  render() {
    const width = this.root.clientWidth, height = this.root.clientHeight;
    if (!width || !height) return;
    const point = project(this.center, this.zoom), left = point.x - width / 2, top = point.y - height / 2;
    const visible = new Set(), count = 2 ** this.zoom;
    for (let x = Math.floor(left / TILE_SIZE); x <= Math.floor((left + width - 1) / TILE_SIZE); x++) for (let y = Math.floor(top / TILE_SIZE); y <= Math.floor((top + height - 1) / TILE_SIZE); y++) {
      if (y < 0 || y >= count) continue;
      const key = `${this.zoom}/${x}/${y}`; visible.add(key);
      let tile = this.tiles.get(key);
      if (!tile) {
        tile = document.createElement('img'); tile.alt = ''; tile.draggable = false; tile.referrerPolicy = 'strict-origin-when-cross-origin';
        tile.src = `https://tile.openstreetmap.org/${this.zoom}/${((x % count) + count) % count}/${y}.png`;
        tile.addEventListener('error', () => { if (!this.tileErrorShown) { this.tileErrorShown = true; this.handlers.onError?.('지도 타일을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'); } });
        this.tiles.set(key, tile); this.tilePane.append(tile);
      }
      tile.style.transform = `translate(${Math.round(x * TILE_SIZE - left)}px,${Math.round(y * TILE_SIZE - top)}px)`;
    }
    for (const [key, tile] of this.tiles) if (!visible.has(key)) { tile.remove(); this.tiles.delete(key); }
    for (const marker of this.markers) { const p = project(marker, this.zoom); marker.wrapper.style.transform = `translate(${p.x - left}px,${p.y - top}px)`; }
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.svg.innerHTML = this.paths.map(path => {
      const d = path.points.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng)).map((p, index) => { const pixel = project(p, this.zoom); return `${index ? 'L' : 'M'}${pixel.x - left},${pixel.y - top}`; }).join(' ');
      return `<path d="${d}" fill="none" stroke="white" stroke-width="8"/><path d="${d}" fill="none" stroke="${mapColor(path.color)}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"${path.dashed ? ' stroke-dasharray="5 7"' : ''}/>`;
    }).join('');
  }
}

class KakaoTransitMap {
  constructor(root, center, handlers) {
    this.providerName = '카카오맵'; this.layers = []; this.lines = [];
    root.replaceChildren();
    this.map = new window.kakao.maps.Map(root, { center: new window.kakao.maps.LatLng(center.lat, center.lng), level: 4 });
    const maps = window.kakao.maps;
    this.map.addControl(new maps.ZoomControl(), maps.ControlPosition.LEFT);
    maps.event.addListener(this.map, 'dragend', () => handlers.onMove?.(this.getCenter()));
    maps.event.addListener(this.map, 'click', event => handlers.onClick?.({ lat: event.latLng.getLat(), lng: event.latLng.getLng() }));
    new ResizeObserver(() => this.map.relayout()).observe(root);
  }
  getCenter() { const point = this.map.getCenter(); return { lat: point.getLat(), lng: point.getLng() }; }
  setCenter(point) { this.map.setCenter(new window.kakao.maps.LatLng(point.lat, point.lng)); }
  setMarkers(markers) {
    this.layers.forEach(layer => layer.setMap(null));
    this.layers = markers.map(marker => { const wrapper = document.createElement('div'); wrapper.className = 'map-anchor'; wrapper.append(marker.content); return new window.kakao.maps.CustomOverlay({ position: new window.kakao.maps.LatLng(marker.lat, marker.lng), content: wrapper, map: this.map, zIndex: marker.zIndex || 3 }); });
  }
  setPaths(paths) {
    this.lines.forEach(line => line.setMap(null));
    this.lines = paths.map(path => new window.kakao.maps.Polyline({ path: path.points.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng)).map(p => new window.kakao.maps.LatLng(p.lat, p.lng)), strokeWeight: 4, strokeColor: mapColor(path.color), strokeOpacity: .9, strokeStyle: path.dashed ? 'dash' : 'solid', map: this.map }));
  }
  fit(points) {
    const valid = points.filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lng));
    if (!valid.length) return;
    const bounds = new window.kakao.maps.LatLngBounds(); valid.forEach(point => bounds.extend(new window.kakao.maps.LatLng(point.lat, point.lng))); this.map.setBounds(bounds, 100, 30, 50, 30);
  }
  searchPlaces(query) {
    if (!window.kakao.maps.services) return Promise.resolve([]);
    return new Promise(resolve => new window.kakao.maps.services.Places().keywordSearch(query.includes('청주') ? query : `청주 ${query}`, (data, status) => {
      if (status !== window.kakao.maps.services.Status.OK) return resolve([]);
      resolve(data.filter(item => /청주시/.test(item.address_name)).map(item => ({ id: `place-${item.id}`, type: 'place', name: item.place_name, address: item.road_address_name || item.address_name, lat: Number(item.y), lng: Number(item.x) })));
    }));
  }
}

export async function createTransitMap(root, center, key, handlers = {}) {
  let warning = '';
  if (key) {
    try {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(() => reject(new Error('지도 연결 시간 초과')), 6500);
        script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key.trim())}&autoload=false&libraries=services`;
        script.onerror = () => { clearTimeout(timer); reject(new Error('지도 SDK 연결 실패')); };
        script.onload = () => { if (!window.kakao?.maps) { clearTimeout(timer); return reject(new Error('지도 SDK 권한 확인 필요')); } window.kakao.maps.load(() => { clearTimeout(timer); resolve(); }); };
        document.head.append(script);
      });
      return { map: new KakaoTransitMap(root, center, handlers), warning };
    } catch { warning = '카카오 지도를 불러오지 못해 기본 지도로 표시합니다. 카카오에 현재 접속 주소가 등록되어 있는지 확인해 주세요.'; }
  }
  return { map: new RasterMap(root, center, handlers), warning: warning || '기본 지도를 표시합니다.' };
}
