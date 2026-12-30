import { ApiError, CHEONGJU_CITY_CODE, handleApi, isDemo, tagoList } from '../server/api.mjs';

// Never log keys or request URLs. Use --env-file-if-exists=.env to load settings.
const env = process.env;
const networkIssues = new Set();
let failures = 0;

async function checkedFetch(url, options) {
  try { return await fetch(url, options); }
  catch (error) {
    const code = error.cause?.code;
    if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT'].includes(code)) networkIssues.add(code);
    throw error;
  }
}

async function check(label, task) {
  try {
    console.log(`[OK] ${label}: ${await task()}`);
    return true;
  } catch (error) {
    failures++;
    console.log(`[FAIL] ${label}: ${error instanceof ApiError ? error.message : '연결하지 못했어요. 네트워크와 서비스 설정을 확인해 주세요.'}`);
    if (error instanceof ApiError && error.code) console.log(`       code=${error.code}${error.operation ? `, operation=${error.operation}` : ''}`);
    for (const attempt of error.attempts || []) console.log(`       attempt: ${attempt.operation}, ${attempt.upstreamStatus ? `HTTP ${attempt.upstreamStatus}` : attempt.code}${attempt.providerCode ? `, TAGO ${attempt.providerCode}` : ''}`);
    return false;
  }
}

async function localApi(path) {
  const response = await handleApi(new Request(`http://127.0.0.1:3000${path}`), env, checkedFetch);
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.error || 'API 연결 확인에 실패했어요.', response.status, Object.fromEntries(['code', 'upstreamStatus', 'providerCode', 'operation', 'attempts'].filter(name => data[name] !== undefined).map(name => [name, data[name]])));
  if (data.demo) throw new ApiError('샘플 모드입니다. .env의 TAGO_API_KEY와 DEMO_MODE를 확인해 주세요.');
  return data;
}

async function main() {
  console.log('청주 버스 API 연결 검사 (인증키 값은 표시하지 않습니다)\n');
  if (!env.TAGO_API_KEY?.trim() || !env.KAKAO_JS_KEY?.trim()) throw new ApiError('.env에 KAKAO_JS_KEY와 TAGO_API_KEY를 모두 입력해 주세요.');
  if (isDemo(env)) throw new ApiError('샘플 모드입니다. .env의 DEMO_MODE를 auto 또는 false로 바꿔 주세요.');
  const services = [['stops', 'TAGO 버스정류소정보'], ['arrivals', 'TAGO 버스도착정보'], ['routes', 'TAGO 버스노선정보'], ['vehicles', 'TAGO 버스위치정보']];
  const results = await Promise.all(services.map(([service, label]) => check(label, async () => {
    const cities = await tagoList(service, 'getCtyCodeList', {}, env, checkedFetch);
    if (!cities.some(city => String(city.citycode) === CHEONGJU_CITY_CODE)) throw new ApiError('청주시가 지원 도시 목록에 없어요. 제공기관의 지원 상태를 확인해 주세요.');
    return '인증·서비스 응답·청주시 지원 확인';
  })));

  await check('카카오 지도 SDK', async () => {
    const url = new URL('https://dapi.kakao.com/v2/maps/sdk.js');
    url.searchParams.set('appkey', env.KAKAO_JS_KEY.trim());
    url.searchParams.set('autoload', 'false');
    const response = await checkedFetch(url.toString(), { headers: { Referer: 'http://127.0.0.1:3000/' }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new ApiError(`지도 SDK 응답 HTTP ${response.status}. JavaScript 키와 카카오맵 사용 설정을 확인해 주세요.`);
    if (!(await response.text()).includes('kakao')) throw new ApiError('정상 지도 스크립트인지 확인하지 못했어요.');
    return '스크립트 응답 확인 (실제 지도 표시는 브라우저에서도 확인하세요)';
  });

  if (results.every(Boolean)) {
    await check('청주 정류장·도착·노선 조회', async () => {
      const nearby = await localApi('/api/nearby?lat=36.6358&lng=127.4888');
      if (!nearby.stations.length) return '연결 성공, 성안길 주변 정류장 응답 없음';
      const detail = await localApi(`/api/stations/${encodeURIComponent(nearby.stations[0].id)}`);
      if (detail.notice?.includes('가져오지 못했어요')) throw new ApiError(detail.notice);
      const routeId = detail.routes[0]?.id || detail.arrivals[0]?.routeId;
      if (routeId) {
        const route = await localApi(`/api/routes/${encodeURIComponent(routeId)}`);
        if (route.notice) throw new ApiError(route.notice);
        return `주변 정류장 ${nearby.stations.length}개, 선택 정류장 도착 정보 ${detail.arrivals.length}개, 노선 정류장 ${route.stops.length}개, 운행 차량 ${route.vehicles.length}대`;
      }
      return `주변 정류장 ${nearby.stations.length}개, 선택 정류장의 현재 운행 정보 없음`;
    });
  }
  if (networkIssues.size) console.log(`\n네트워크 오류: ${[...networkIssues].join(', ')}. 이 결과만으로 인증키 오류라고 판단할 수 없습니다.`);
  console.log('\n카카오 SDK 도메인에 http://localhost:3000 과 http://127.0.0.1:3000 을 등록하세요.');
  if (failures) { console.log(`\n${failures}개 검사를 완료하지 못했습니다. 위 항목을 확인해 주세요.`); process.exitCode = 1; }
  else console.log('\nAPI 연결 확인을 마쳤습니다. start-preview.cmd를 실행해 화면을 확인하세요.');
}

main().catch(error => {
  console.log(`[FAIL] ${error instanceof ApiError ? error.message : 'API 검사를 완료하지 못했어요.'}`);
  process.exitCode = 1;
});
