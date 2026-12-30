const plannerRad = value => value * Math.PI / 180;
export function plannerDistance(a, b) {
  if (![a?.lat, a?.lng, b?.lat, b?.lng].every(Number.isFinite)) return 0;
  const h = Math.sin(plannerRad(b.lat - a.lat) / 2) ** 2 + Math.cos(plannerRad(a.lat)) * Math.cos(plannerRad(b.lat)) * Math.sin(plannerRad(b.lng - a.lng) / 2) ** 2;
  return Math.round(12742000 * Math.asin(Math.sqrt(Math.min(1, h))));
}

export async function mapLimited(items, limit, task) {
  const output = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try { output[index] = { ok: true, value: await task(items[index], index) }; }
      catch (error) { output[index] = { ok: false, error }; }
    }
  }));
  return output;
}

function plannerSegment(graph, fromId, toId) {
  if (fromId === toId) return null;
  let best = null;
  for (let i = 0; i < graph.stops.length - 1; i++) {
    if (graph.stops[i].id !== fromId) continue;
    for (let j = i + 1; j < graph.stops.length; j++) {
      if (graph.stops[j].id !== toId) continue;
      const stops = graph.stops.slice(i, j + 1);
      const directions = new Set(stops.map(stop => stop.directionCode).filter(value => value !== null && value !== undefined && value !== ''));
      // Do not recommend remaining on board through a direction change/terminus.
      if (directions.size > 1) continue;
      const km = stops.slice(1).reduce((sum, point, index) => sum + plannerDistance(stops[index], point), 0) / 1000;
      const rideSeconds = Math.max((j - i) * 50, Math.round(km * 1.25 / 20 * 3600 + (j - i) * 20));
      const segment = { routeId: graph.id, routeName: graph.name, color: graph.color, boarding: stops[0], alighting: stops.at(-1), stopCount: j - i, rideSeconds, points: stops.filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lng)) };
      if (!best || segment.rideSeconds < best.rideSeconds) best = segment;
    }
  }
  return best;
}

function plannerCandidate(origin, destination, boarding, alighting, legs, arrivalByStop) {
  const walkToMeters = plannerDistance(origin, boarding), walkFromMeters = plannerDistance(alighting, destination);
  const walkToSeconds = Math.ceil(walkToMeters * 1.25 / 1.2), walkFromSeconds = Math.ceil(walkFromMeters * 1.25 / 1.2);
  const arrival = (arrivalByStop.get(boarding.id) || []).find(item => item.routeId === legs[0].routeId);
  const threshold = walkToSeconds + 20;
  const etaSeconds = arrival?.seconds >= threshold ? arrival.seconds : arrival?.nextSeconds >= threshold ? arrival.nextSeconds : null;
  const rideSeconds = legs.reduce((sum, leg) => sum + leg.rideSeconds, 0);
  const transfers = legs.length - 1;
  const totalSeconds = etaSeconds !== null && !transfers ? etaSeconds + rideSeconds + walkFromSeconds : null;
  const movingMinutes = Math.ceil((walkToSeconds + rideSeconds + walkFromSeconds) / 60);
  const score = totalSeconds !== null ? totalSeconds / 60 : movingMinutes + 45 + transfers * 20;
  return {
    id: `${legs.map(leg => leg.routeId).join('-')}:${boarding.id}:${alighting.id}`,
    boarding, alighting, legs, transfers, walkToMeters, walkFromMeters,
    walkToMinutes: Math.ceil(walkToSeconds / 60), walkFromMinutes: Math.ceil(walkFromSeconds / 60),
    rideMinutes: Math.ceil(rideSeconds / 60), movingMinutes,
    waitSeconds: etaSeconds, totalMinutes: totalSeconds === null ? null : Math.ceil(totalSeconds / 60),
    estimatedArrivalAt: totalSeconds === null ? null : new Date(Date.now() + totalSeconds * 1000).toISOString(),
    note: etaSeconds === null ? '탑승 가능한 다음 차량의 도착 정보를 확인해 주세요.' : '버스 도착은 실시간 정보, 도보·이동 시간은 거리 기준 추정입니다.',
    score
  };
}

export function assembleTrips({ origin, destination, boardings, alightings, graphs, arrivalByStop = new Map() }) {
  const direct = [];
  for (const start of boardings) for (const end of alightings) {
    for (const routeId of start.routeIds) {
      if (!end.routeIds.includes(routeId)) continue;
      const graph = graphs.get(routeId);
      const leg = graph && plannerSegment(graph, start.stop.id, end.stop.id);
      if (leg) direct.push(plannerCandidate(origin, destination, start.stop, end.stop, [leg], arrivalByStop));
    }
  }
  const candidates = [...direct];
  // Direct routes are preferred. When none connects, look for one transfer at an exact stop ID.
  if (!direct.length) for (const start of boardings) for (const end of alightings) {
    for (const firstId of start.routeIds) for (const secondId of end.routeIds) {
      if (firstId === secondId) continue;
      const first = graphs.get(firstId), second = graphs.get(secondId);
      if (!first || !second) continue;
      const secondStops = new Set(second.stops.map(stop => stop.id));
      let best = null;
      for (const transferId of new Set(first.stops.map(stop => stop.id))) {
        if (!secondStops.has(transferId)) continue;
        const firstLeg = plannerSegment(first, start.stop.id, transferId), secondLeg = plannerSegment(second, transferId, end.stop.id);
        if (!firstLeg || !secondLeg) continue;
        const candidate = plannerCandidate(origin, destination, start.stop, end.stop, [firstLeg, secondLeg], arrivalByStop);
        if (!best || candidate.score < best.score) best = candidate;
      }
      if (best) candidates.push(best);
    }
  }
  const bestByRoute = new Map();
  for (const candidate of candidates.sort((a, b) => a.score - b.score || a.walkToMeters - b.walkToMeters)) {
    const key = candidate.legs.map(leg => leg.routeId).join(':');
    if (!bestByRoute.has(key)) bestByRoute.set(key, candidate);
  }
  return [...bestByRoute.values()].slice(0, 5).map((trip, index) => ({ ...trip, recommended: index === 0, recommendation: trip.totalMinutes !== null ? '실시간 도착·이동 시간 기준' : '직행·도보 거리 기준' }));
}
