// Cheongju Seongan-gil area. Every sample stop, route and arrival is illustrative.
export const DEMO_CENTER = { lat: 36.6358, lng: 127.4888 };
export const DEMO_STATIONS = [
  { id: 'demo-cheongju-1', name: '도청', type: 'bus', cityCode: '33010', lat: 36.6355, lng: 127.4903, line: '상당공원 방면 · 샘플', distance: 140 },
  { id: 'demo-cheongju-2', name: '지하상가', type: 'bus', cityCode: '33010', lat: 36.6368, lng: 127.4877, line: '사창사거리 방면 · 샘플', distance: 160 },
  { id: 'demo-cheongju-3', name: '상당공원', type: 'bus', cityCode: '33010', lat: 36.6385, lng: 127.4899, line: '청주대학교 방면 · 샘플', distance: 320 },
  { id: 'demo-cheongju-4', name: '청주대교', type: 'bus', cityCode: '33010', lat: 36.6349, lng: 127.4837, line: '시외버스터미널 방면 · 샘플', distance: 470 }
];

export function demoDetail(id) {
  const station = DEMO_STATIONS.find(item => item.id === id);
  if (!station) return null;
  return {
    station,
    arrivals: [
      { id: 'sample-bus-1', route: '747', routeId: 'demo-route-747', direction: '오송역 방면 · 샘플', seconds: 140, nextSeconds: 720, message: '2정류장 전', next: '다음 버스 12분 후', color: '#d55353' },
      { id: 'sample-bus-2', route: '502', routeId: 'demo-route-502', direction: '조치원역 방면 · 샘플', seconds: 360, nextSeconds: 900, message: '4정류장 전', next: '다음 버스 15분 후', color: '#3970db' }
    ],
    routes: [{ id: 'demo-route-747', name: '747', color: '#d55353' }, { id: 'demo-route-502', name: '502', color: '#3970db' }],
    demo: true, source: '청주 버스 화면 확인용 샘플', updatedAt: new Date().toISOString()
  };
}

export function demoRoute(id) {
  if (!['demo-route-747', 'demo-route-502'].includes(id)) return null;
  const points = [
    { name: '상당공원', lat: 36.6385, lng: 127.4899 },
    { name: '도청', lat: 36.6355, lng: 127.4903 },
    { name: '지하상가', lat: 36.6368, lng: 127.4877 },
    { name: '청주대교', lat: 36.6349, lng: 127.4837 },
    { name: '사창사거리', lat: 36.6346, lng: 127.4593 }
  ].map((point, index) => ({ ...point, id: DEMO_STATIONS.find(stop => stop.name === point.name)?.id || `demo-route-stop-${index}`, order: index + 1 }));
  return { id, name: id.endsWith('502') ? '502' : '747', color: id.endsWith('502') ? '#3970db' : '#d55353', points, stops: points, vehicles: [{ id: 'sample-bus', lat: 36.6372, lng: 127.49 }], demo: true, updatedAt: new Date().toISOString(), geometryLabel: '가상 노선 예시 · 실제 정차·진행 경로와 무관합니다' };
}
