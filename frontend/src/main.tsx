import { Login } from './Login';
import { signOut } from './auth';
import { apiFetch } from './auth';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { SeedCard, useWaitingOrders, gear, type Supply, FarmMenuPanel, farmMenus, type FarmMenu, type HarvestItem, type SeedItem } from './FarmMenuPanel';
import { CropRegions, type City } from './CropRegions';
import { WorldMap } from './WorldMap';
import { locate, startingLocation, type Coordinates, type FarmLocation } from './farmLocation';
import { OrderBoard } from './OrderBoard';
import { CropCatalog, rewardText, type Milestone, type CatalogCrop, type QualityPreference } from './CropCatalog';
import { FarmScene, GrowthWarningIcon, WeatherIcon, type Reservoir, type WeatherVisuals } from './FarmScene';
import { QualityGauge } from './QualityGauge';
import { SeedPicker } from './SeedPicker';
import { useHorizontalDrag } from './useHorizontalDrag';
import { fetchWeather, WeatherPreview, type Weather } from './WeatherPreview';
import { cropSprites, cropStage } from './cropSprites';
import './farm.css';

type GrowthBlocker = 'water' | 'cold' | 'heat' | 'sunlight';
type Environment = {
  temperature: number;
  sunlight: number;
  location: FarmLocation | null;
  visuals: WeatherVisuals | null;
  weatherUpdatedAt: string | null;
  collectingRain: boolean;
};
type EnvironmentUpdate = {
  temperature?: number;
  sunlight?: number;
  location: FarmLocation;
  initialize?: boolean;
  visuals?: WeatherVisuals;
};

// 지도에서 받은 날씨를 농장 환경 변경 API에 보낼 형식으로 바꾼다.
function weatherPayload(weather: Weather) {
  const { timezone, daytime, rainfallMm, snowfallCm, precipitationMm, intervalSeconds } = weather;
  return {
    temperature: weather.temperatureC,
    sunlight: weather.shortwaveRadiation,
    visuals: { timezone, daytime, rainfallMm, snowfallCm, precipitationMm, intervalSeconds },
  };
}

const growthLabels: Record<GrowthBlocker, string> = {
  water: '수분 부족',
  cold: '기온이 너무 낮음',
  heat: '기온이 너무 높음',
  sunlight: '일조 부족',
};

type Plot = {
  x: number;
  y: number;
  cropCode: string | null;
  cropName: string | null;
  grown: boolean;
  moisture: number;
  remainingSeconds: number;
  progress: number;
  quality: number | null;
  nextQualityScore: number | null;
  preference: QualityPreference | null;
  minimumMoisture: number | null;
  minimumTemperature: number | null;
  maximumTemperature: number | null;
  minimumSunlight: number | null;
  blockers: GrowthBlocker[];
  equipment: Supply["code"] | null;
};
type WorkMode = 'inspect' | 'plant' | 'water' | 'dry' | Supply['code'];
type PlotAction = { kind: Exclude<WorkMode, 'inspect'> | 'remove'; x: number; y: number; crop?: string };
type CatchUp = { seconds: number; intervals: number; matured: number; rainMm: number; waterChange: number; irrigations: number };
type FarmState = {
  report: CatchUp | null;
  plots: Plot[]; seeds: SeedItem[]; harvests: HarvestItem[]; environment: Environment;
  gold: number; catalog: CatalogCrop[];
  width: number; height: number; expansionPrice: number | null; reservoir: Reservoir;
  milestones: Milestone[];
  supplies: Supply[]; verticalPrice: number | null;
  drying: { moisturePerUse: number; minimumSunlight: number };
};
type HarvestResult = { farm: FarmState; harvested: number };
type PlotBatchResult = { farm: FarmState; applied: number; skipped: number };

// 농장 API에 요청을 보내고 응답 JSON을 호출한 함수로 돌려준다. 파종 요청의 응답은 drainPlotQueue가 받는다.
async function requestFarm<T = FarmState>(path = '', method = 'GET', signal?: AbortSignal, payload?: EnvironmentUpdate | PlotAction[] | HarvestItem[]): Promise<T> {
  const response = await apiFetch(`/api/farm${path}`, {
    method,
    signal,
    cache: 'no-store',
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (response.status === 503) throw new Error('weather-history');
  if (!response.ok) throw new Error(`Farm API: ${response.status}`);
  return response.json();
}

// 농장 상태와 선택한 도구를 보관하고 밭·지도·주문서 화면의 동작을 연결한다.
function App({ nickname }: { nickname: string }) {
  const [farm, setFarm] = useState<FarmState | null>(null);
  const [selected, setSelected] = useState({ x: 1, y: 1 });
  const seedPan = useHorizontalDrag();
  const [mode, setMode] = useState<WorkMode>('inspect');
  const [workStatus, setWorkStatus] = useState('');
  const queue = useRef<PlotAction[]>([]);
  const batchRunning = useRef(false);
  const [selectedSeedCode, setSelectedSeedCode] = useState('WHEAT');
  const [panel, setPanel] = useState<'farm' | FarmMenu>('farm');
  const [location, setLocation] = useState<(Coordinates & { city?: string }) | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [purchaseStatus, setPurchaseStatus] = useState('');
  const farmLocation = farm?.environment.location ?? null;
  const [report, setReport] = useState<CatchUp | null>(null);
  const farmLatitude = farmLocation?.latitude;
  const farmLongitude = farmLocation?.longitude;
  const mapSelection = useMemo(() => location ?? (farmLatitude !== undefined && farmLongitude !== undefined
    ? { latitude: farmLatitude, longitude: farmLongitude }
    : null), [location, farmLatitude, farmLongitude]);
  const plot = farm?.plots.find(tile => tile.x === selected.x && tile.y === selected.y);
  const selectedCrop = farm?.catalog.find(c => c.code === plot?.cropCode);
  // 추천 도시를 선택하면 지도에서 그 지역의 날씨를 미리 볼 수 있게 한다.
  function previewCity(city: City) {
    setLocation({ latitude: city.latitude, longitude: city.longitude, city: city.name });
    setPanel('map');
    window.scrollTo({ top: 0 });
  }
  const waiting = useWaitingOrders(panel === 'shop' || (mode === 'plant' && (panel === 'farm' || panel === 'storage')));
  const plantable = farm?.seeds.filter(seed => seed.unlocked) ?? [];
  const selectedSeed = plantable.find(seed => seed.code === selectedSeedCode) ?? plantable[0];
  // 밭의 가로·세로 좌표를 A1 같은 화면용 주소로 바꾼다.
  const address = (position: { x: number; y: number }) => `${String.fromCharCode(65 + position.y)}${position.x + 1}`;

  // 서버에서 농장 상태를 읽어 화면에 반영하고, 연결된 지역이 없으면 시작 위치를 정한다.
  async function loadFarm() {
    setPending(true);
    setError('');
    try {
      const loaded = await requestFarm();
      setFarm(loaded);
      if (loaded.report) setReport(loaded.report);
      if (!loaded.environment.location) {
        const initialLocation = await startingLocation();
        const weather = await fetchWeather(initialLocation, AbortSignal.timeout(12000)).catch(() => null);
        const initialized = await requestFarm('/environment', 'POST', undefined, {
          location: initialLocation,
          ...(weather && weatherPayload(weather)),
          initialize: true,
        });
        setFarm(initialized);
      }
    } catch (reason) {
      setError(reason instanceof Error && reason.message === 'weather-history'
        ? '지난 날씨를 가져오지 못했어요. 정산 기록은 그대로예요. 잠시 후 다시 시도해 주세요.'
        : '농장 정보를 불러오지 못했어요.');
    } finally {
      setPending(false);
    }
  }

  // 농장 화면을 처음 열 때 서버에서 농장 상태를 불러온다.
  useEffect(() => { void loadFarm(); }, []);

  // The server owns the observation clock. A returning tab never posts stale weather.
  const waitingForWeather = !farm?.environment.weatherUpdatedAt;
  const collectingRain = farm?.environment.collectingRain ?? false;
  const evaporating = !!farm && farm.environment.sunlight >= 80 && !farm.environment.visuals?.rainfallMm
    && farm.plots.some(tile => tile.moisture > 0);
  const growing = farm?.plots.some(tile => tile.cropCode && !tile.grown && tile.blockers.length === 0) ?? false;
  // 농장이 열려 있는 동안 서버의 성장 정산 결과를 주기적으로 읽는다.
  useEffect(() => {
    if (!farmLocation || pending || error) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    // 작물이 자라거나 비가 모일 때는 다음 농장 조회를 더 일찍 예약한다.
    function schedule() {
      const period = 900000;
      const nextWeather = period - Date.now() % period + 1200;
      const delay = growing || collectingRain || waitingForWeather ? 1000 : evaporating ? 10000 : period;
      timer = setTimeout(refresh, Math.min(delay, nextWeather));
    }
    // 서버가 정산한 최신 농장 상태를 받아 화면에 반영하고 다음 조회를 예약한다.
    async function refresh() {
      if (loading || controller.signal.aborted || document.hidden) return;
      loading = true;
      clearTimeout(timer);
      try {
        const updated = await requestFarm('', 'GET', controller.signal);
        if (!controller.signal.aborted) {
          setFarm(updated);
          if (updated.report) setReport(updated.report);
          schedule();
        }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error && reason.message === 'weather-history'
          ? '지난 날씨 조회에 실패했어요. 다시 불러오면 마지막 정산 시점부터 이어져요.'
          : '성장 상태를 불러오지 못했어요.');
      } finally { loading = false; }
    }
    // 탭을 숨기면 조회 예약을 멈추고 다시 열면 최신 상태를 요청한다.
    function visibility() {
      if (document.hidden) clearTimeout(timer);
      else void refresh();
    }
    document.addEventListener('visibilitychange', visibility);
    schedule();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      controller.abort();
      clearTimeout(timer);
    };
  }, [growing, collectingRain, evaporating, waitingForWeather, pending, error, farmLatitude, farmLongitude]);

  // 선택한 수확물의 품종·품질·수량을 보내 판매하고 결과를 화면에 반영한다.
  async function sell(items: HarvestItem[]) {
    if (pending || error || !items.length) return false;
    setPending(true);
    setPurchaseStatus('');
    try {
      const result = await requestFarm<{ farm: FarmState; proceeds: number }>('/shop/sell', 'POST', undefined, items);
      setFarm(result.farm);
      setPurchaseStatus(`수확물을 판매하고 ${result.proceeds.toLocaleString()} G를 받았어요.`);
      return true;
    } catch {
      setError('판매 결과를 확인하려면 농장 정보를 다시 불러와 주세요.');
      return false;
    } finally {
      setPending(false);
    }
  }

  // 선택한 상품 종류에 맞는 구매 API로 수량을 보내고 보유량과 골드를 갱신한다.
  async function buySeed(seed: SeedItem | Supply, count: number) {
    if (!farm || pending || error || ('unlocked' in seed && !seed.unlocked) || count < 1 || farm.gold < seed.cost * count) return;
    setPending(true);
    setPurchaseStatus('');
    try {
      const path = 'name' in seed ? 'seeds' : 'supplies';
      setFarm(await requestFarm(`/shop/${path}/${encodeURIComponent(seed.code)}?quantity=${count}`, 'POST'));
      setPurchaseStatus(`${'name' in seed ? seed.name + ' 씨앗' : gear[seed.code].name} ${count * ('packSize' in seed ? seed.packSize : 1)}개를 구매했어요.`);
    } catch {
      setError('구매 결과를 확인하지 못했어요. 농장 정보를 다시 불러와 주세요.');
    } finally {
      setPending(false);
    }
  }

  // 선택한 확장 방향이나 저수지에 맞는 요청을 보내고 새 농장 상태를 표시한다.
  async function expand(target: 'field' | 'vertical' | 'reservoir') {
    const price = target === 'vertical' ? farm?.verticalPrice : target === 'field' ? farm?.expansionPrice : farm?.reservoir.expansionPrice;
    if (!farm || pending || error || price == null || farm.gold < price) return;
    setPending(true);
    setPurchaseStatus('');
    try {
      const expanded = await requestFarm(target === 'vertical' ? '/shop/expand?vertical=true' : target === 'field' ? '/shop/expand' : '/shop/expand-reservoir', 'POST');
      setFarm(expanded);
      setPurchaseStatus(target !== 'reservoir'
        ? `밭을 ${expanded.width}×${expanded.height}로 확장했어요.`
        : `저수지 용량을 ${expanded.reservoir.capacity} L로 늘렸어요.`);
    } catch {
      setError('확장 결과를 확인하지 못했어요. 농장 정보를 다시 불러와 주세요.');
    } finally {
      setPending(false);
    }
  }

  // 지도에서 고른 좌표와 날씨를 서버에 보내 농장에 적용한다.
  async function applyWeather(coordinates: Coordinates, weather: Weather) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const appliedLocation = await locate(coordinates);
      setFarm(await requestFarm('/environment', 'POST', undefined, {
        location: appliedLocation,
        ...weatherPayload(weather),
      }));
      setLocation(null);
      setPanel('farm');
    } catch {
      setError('날씨를 농장에 적용하지 못했어요.');
    } finally {
      setPending(false);
    }
  }

  // 연속 클릭은 입력 순서대로 최대 64건씩 전송한다. 응답을 기다리는 동안 들어온 작업은 다음 묶음에서 처리한다.
  async function drainPlotQueue() {
    if (batchRunning.current) return;
    batchRunning.current = true;
    setPending(true);
    setWorkStatus('');
    let applied = 0;
    let skipped = 0;
    try {
      while (queue.current.length) {
        const batch = queue.current.splice(0, 64);
        const result = await requestFarm<PlotBatchResult>('/plots/actions', 'POST', undefined, batch);
        // 서버가 DB에 반영한 밭과 재고를 돌려주면 그 값으로 화면을 다시 그린다.
        setFarm(result.farm);
        applied += result.applied;
        skipped += result.skipped;
      }
      setWorkStatus(skipped ? `${applied}칸 작업 · ${skipped}칸 건너뜀` : `${applied}칸 작업 완료`);
    } catch {
      queue.current = [];
      setError('연속 작업 결과를 확인하지 못했어요. 농장 정보를 다시 불러와 주세요.');
    } finally {
      batchRunning.current = false;
      setPending(false);
    }
  }

  // 클릭한 칸을 선택한다. 파종 모드라면 좌표와 씨앗 코드를 작업 큐에 넣고 drainPlotQueue를 호출한다.
  function clickPlot(tile: Plot) {
    setSelected({ x: tile.x, y: tile.y });
    setPanel('farm');
    if (mode === 'inspect' || error || (pending && !batchRunning.current)) return;
    if (tile.equipment === 'sprinkler' && mode !== 'sprinkler') {
      setWorkStatus('스프링클러 모드에서 먼저 회수하세요.'); return;
    }
    if (mode === 'sprinkler' || mode === 'speed' || mode === 'quality') {
      if (mode === 'sprinkler' && tile.equipment === mode) {
        queue.current.push({ kind: 'remove', x: tile.x, y: tile.y }); void drainPlotQueue(); return;
      }
      if (tile.equipment || tile.grown || (mode === 'sprinkler' && tile.cropCode)) {
        setWorkStatus(mode === 'sprinkler' ? '비료나 작물이 없는 빈 칸에 설치하세요.' : '비료는 빈 땅이나 자라는 작물에 한 번만 쓸 수 있어요.'); return;
      }
      if (!farm?.supplies?.find(i => i.code === mode)?.quantity) {
        setWorkStatus('상점에서 ' + gear[mode].name + ' 구매가 필요해요.'); return;
      }
    }
    if (mode === 'plant' && (tile.cropCode || !selectedSeed?.quantity)) return;
    if (mode === 'water' && (tile.moisture === 100 || !farm?.reservoir
      || farm.reservoir.waterAmount < farm.reservoir.litresPerWatering)) return;
    if (mode === 'dry' && (!farm?.drying || farm.environment.sunlight < farm.drying.minimumSunlight || tile.moisture <= 0)) return;
    queue.current.push({ kind: mode, x: tile.x, y: tile.y, crop: mode === 'plant' ? selectedSeed?.code : undefined });
    void drainPlotQueue();
  }

  // 수확 전후의 도감을 비교해 새로 해금한 씨앗, 첫 100% 품질, 달성 보상을 안내할 문구를 만든다.
  function harvestNotice(updated: FarmState) {
    const unlocked = updated.seeds.filter(seed => seed.unlocked && farm?.seeds.some(old => old.code === seed.code && !old.unlocked));
    const perfect = updated.catalog.filter(c => c.bestQuality === 100 && farm?.catalog.some(old => old.code === c.code && old.bestQuality !== 100));
    const rewards = updated.milestones.filter(m => m.earned && farm?.milestones?.some(old => old.required === m.required && !old.earned));
    return [...rewards.map(m => `도감 ${m.required}종 달성 · ${rewardText(m)}`), ...unlocked.map(i => i.name + ' 해금'), ...perfect.map(i => i.name + ' 첫 100% · 씨앗 +3')].join(' / ');
  }

  // 다 자란 작물의 일괄 수확을 요청하고 성공한 수량과 보상을 표시한다.
  async function harvestAll() {
    if (pending || error || !farm?.plots.some(tile => tile.grown)) return;
    setPending(true);
    setWorkStatus('');
    try {
      const result = await requestFarm<HarvestResult>('/plots/harvest-all', 'POST');
      setFarm(result.farm);
      setWorkStatus(result.harvested ? `작물 ${result.harvested}개를 수확했어요. ${harvestNotice(result.farm)}` : '수확할 수 있는 작물이 없어요.');
    } catch {
      setError('전체 수확 결과를 확인하지 못했어요. 농장 정보를 다시 불러와 주세요.');
    } finally {
      setPending(false);
    }
  }

  // 선택한 한 칸의 파종·급수·수확 API를 호출하고 결과로 받은 농장 상태를 표시한다.
  async function updatePlot(action: 'plant' | 'water' | 'harvest') {
    if (!plot || pending || (action === 'plant' && !selectedSeed?.quantity)) return;
    setPending(true);
    setError('');
    try {
      const query = action === 'plant' && selectedSeed
        ? `?${new URLSearchParams({ crop: selectedSeed.code })}`
        : '';
      const updated = await requestFarm(`/plots/${plot.x}/${plot.y}/${action}${query}`, 'POST');
      setFarm(updated);
      if (action === 'harvest') setWorkStatus('수확 완료 · ' + (harvestNotice(updated) || plot.cropName));
    } catch {
      setError('변경 결과를 확인하지 못했어요. 농장 정보를 다시 불러와 주세요.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><img src="/farm/wheat.png" alt="" /><span>차원 농장</span></div>
        <nav aria-label="농장 메뉴">
          <span className="user-name">{nickname}</span>
          <button disabled={pending} onClick={() => signOut().catch(() => setError('로그아웃하지 못했어요. 다시 시도해 주세요.'))}>로그아웃</button>
          <button aria-pressed={panel === 'farm'} onClick={() => setPanel('farm')}>내 농장</button>

        </nav>
      </header>
      <div className="heading">
        <h1>{panel === 'map' ? '차원 지도' : panel === 'collection' ? '작물 도감' : panel === 'orders' ? '주문서' : '내 농장'}</h1>

      </div>
      <nav className="farm-menu" aria-label="농장 도구">
        {farmMenus.map(menu => (
          <button key={menu.id} aria-pressed={panel === menu.id} aria-controls="farm-panel" onClick={() => setPanel(menu.id)}>
            <img src={`/farm/menu-${menu.id}.png`} alt="" />
            {menu.label}
          </button>
        ))}
      </nav>
      {report && <section className="catch-up" role="status">
        <div><strong>지난 {Math.floor(report.seconds / 3600) > 0 ? Math.floor(report.seconds / 3600) + '시간 ' : ''}{Math.floor(report.seconds / 60) % 60}분 동안의 농장</strong>
          <p>수확 가능해진 작물 {report.matured}개 · 강우 {report.rainMm} mm · 저수지 {report.waterChange > 0 ? '+' : ''}{report.waterChange} L · 자동 급수 {report.irrigations}회</p>
        </div>
        <button onClick={() => setReport(null)} aria-label="농장 정산 닫기">닫기</button>
      </section>}
      {error && <div role="alert">{error} <button onClick={loadFarm} disabled={pending}>다시 불러오기</button></div>}
      {!farm && pending && <p role="status">농장을 불러오는 중이에요.</p>}
      {panel === 'orders' ? <OrderBoard onDelivered={loadFarm} /> : panel === 'collection' ? (farm && <CropCatalog crops={farm.catalog} seeds={farm.seeds} milestones={farm.milestones} />) : (
      <div className="layout">
        {panel === 'map' ? <WorldMap selection={mapSelection} farmLocation={farmLocation} onSelect={setLocation} /> : (
        <div className="farm-workspace">
        {farm && (
          <section className="farm-work-tools" aria-label="밭 작업 모드">
            <div className="farm-work-buttons" role="group" aria-label="작업 모드">
              <button type="button" aria-pressed={mode === 'inspect'} onClick={() => { setMode('inspect'); setWorkStatus(''); }}>
                <img src="/farm/tool-inspect.png" alt="" />칸 보기
              </button>
              <button type="button" aria-pressed={mode === 'plant'} onClick={() => { setMode('plant'); setWorkStatus(''); }}>
                <img src="/farm/seeds.png" alt="" />씨앗 뿌리기
              </button>
              <button type="button" aria-pressed={mode === 'water'} onClick={() => { setMode('water'); setWorkStatus(''); }}>
                <img src="/farm/can.png" alt="" />물주기
              </button>
              <button type="button" aria-pressed={mode === 'dry'} title="집광 렌즈"
                onClick={() => { setMode('dry'); setWorkStatus(''); }}>
                <img src="/farm/tool-solar-lens.png" alt="" />햇볕 말리기
              </button>
              {farm.supplies?.map(i => <button type="button" key={i.code} aria-pressed={mode === i.code}
                onClick={() => { setMode(i.code); setWorkStatus(''); }}>
                <img src={`/farm/${i.code}.svg`} alt="" />{gear[i.code].name} · {i.quantity}
              </button>)}
              <button type="button" onClick={harvestAll}
                disabled={pending || Boolean(error) || !farm.plots.some(tile => tile.grown)}>
                <img src="/farm/tool-sickle.png" alt="" />전체 수확
              </button>
            </div>
            {mode === 'sprinkler' && <p className="farm-mode-help">빈 칸에 설치 · 다시 눌러 회수 · 주변 8칸 중 선호 수분 미만인 작물에 1 L씩 급수 (+20%p)</p>}
            {(mode === 'quality' || mode === 'speed') && <p className="farm-mode-help">{gear[mode].info} · 빈 땅이나 성장 중인 작물에 사용 · 수확 시 소모</p>}
            {mode === 'plant' && farm.seeds.length > 0 && (
              <div className="farm-seed-strip" role="group" aria-label="심을 씨앗 선택" tabIndex={0} {...seedPan}>
                {plantable.map(seed => {
                  const orders = waiting.orders.filter(order => order.items.some(item => item.code === seed.code));
                  return (
                    <SeedCard key={seed.code} seed={seed} orders={orders} planting dragging={seedPan['data-dragging']}>
                      <button type="button" aria-pressed={selectedSeed?.code === seed.code}
                        disabled={Boolean(error)} onClick={() => setSelectedSeedCode(seed.code)}>
                        <img src={cropSprites(seed.code).seed} alt="" />
                        <span><strong>{seed.name}</strong><small>{seed.quantity}개</small></span>
                        {orders.length > 0 && <span className="seed-order-badge">
                          <img src="/farm/menu-orders.png" alt="" />의뢰 {orders.length}
                        </span>}
                      </button>
                    </SeedCard>
                  );
                })}
              </div>
            )}
            {mode === 'plant' && <p className="farm-mode-help">씨앗을 고른 뒤 빈 칸들을 클릭하세요.{waiting.failed && ' 의뢰 정보를 다시 확인 중이에요.'}</p>}
            {mode === 'water' && <p className="farm-mode-help">물을 줄 칸을 클릭하세요. 한 칸에 {farm.reservoir?.litresPerWatering ?? 5} L를 사용해요.</p>}
            {mode === 'dry' && farm.drying && (
              <p className="farm-mode-help">
                {farm.environment.sunlight < farm.drying.minimumSunlight
                  ? `햇볕이 부족해요. 일사량 ${farm.drying.minimumSunlight} W/m² 이상에서 집광 렌즈를 쓸 수 있어요.`
                  : `말릴 칸을 클릭하면 집광 렌즈가 토양 수분을 ${farm.drying.moisturePerUse}%p 낮춰요.`}
              </p>
            )}
            {workStatus && <p className="farm-mode-help" role="status">{workStatus}</p>}
          </section>
        )}
        <FarmScene region={farmLocation?.region} temperature={farm?.environment.temperature}
          sunlight={farm?.environment.sunlight} visuals={farm?.environment.visuals ?? null}
          reservoir={farm?.reservoir} rows={farm?.height ?? 4} columns={farm?.width ?? 4}>
          <div className="field" role="group" aria-label={`${farm?.width ?? 4}×${farm?.height ?? 4} 밭`}
            data-work-mode={mode}>
            {farm?.plots.map(tile => (
              <button
                key={`${tile.x}:${tile.y}`}
                type="button"
                className="plot" data-equipment={tile.equipment ?? undefined}
                data-covered={mode === 'sprinkler' && tile.equipment !== 'sprinkler' && farm.plots.some(other =>
                  other.equipment === 'sprinkler' && Math.abs(other.x - tile.x) <= 1 && Math.abs(other.y - tile.y) <= 1)}
                style={{ '--soil-shade': tile.moisture * 0.0032 } as CSSProperties}
                aria-pressed={selected.x === tile.x && selected.y === tile.y}
                aria-label={`${address(tile)} 구획 · ${tile.cropName ?? '빈 밭'}${tile.equipment ? ' · ' + gear[tile.equipment].name : ''}${!tile.grown && tile.blockers.length ? ` · ${tile.blockers.map(blocker => growthLabels[blocker]).join(', ')}` : ''}`}
                onClick={() => clickPlot(tile)}
              >
                {tile.equipment && <img className="plot-gear" src={`/farm/${tile.equipment}.svg`} alt="" />}
                {tile.cropCode && <img className="plot-crop" src={cropStage(tile.cropCode, tile.progress, tile.grown).image} alt="" />}
                {tile.grown && tile.quality === 100 && (
                  <span className="plot-perfect-sparkles" aria-hidden="true"><i /><i /><i /></span>
                )}
                {!tile.grown && tile.blockers.length > 0 && (
                  <span className="growth-bubble" aria-hidden="true">
                    {tile.blockers.map(blocker => (
                      <GrowthWarningIcon key={blocker} blocker={blocker} />
                    ))}
                  </span>
                )}
              </button>
            ))}
          </div>
        </FarmScene>
        {farm && (farm.width > 4 || farm.height > 4) && <p className="farm-scroll-help">밭 {farm.width}×{farm.height} · 농장 화면을 드래그하거나 스크롤</p>}
        </div>
        )}
        <aside id="farm-panel" className="panel" aria-label={panel === 'farm' ? '선택한 밭' : '농장 메뉴'}>
          {panel === 'map' ? <WeatherPreview city={location?.city} crop={location?.city ? selectedCrop : undefined} selection={mapSelection} onSelect={setLocation} onApply={applyWeather} applying={pending} /> : panel !== 'farm' ? (farm && <FarmMenuPanel
            menu={panel} waiting={waiting} seeds={farm.seeds} harvests={farm.harvests}
            gold={farm.gold} onSell={sell} onBuy={buySeed}
            expansionPrice={farm.expansionPrice} width={farm.width} height={farm.height} onExpand={vertical => expand(vertical ? 'vertical' : 'field')} supplies={farm.supplies ?? []} verticalPrice={farm.verticalPrice}
            reservoir={farm.reservoir} onExpandReservoir={() => expand('reservoir')}
            buyingDisabled={pending || Boolean(error)} purchaseStatus={purchaseStatus}
          />) : (plot && farm && (
            <>
              <div className="plot-meta"><span>선택한 구획</span><strong>{address(selected)}</strong></div>
              <h2>{plot.equipment === 'sprinkler' ? '스프링클러' : plot.cropName ?? '빈 밭'}</h2>
              {plot.equipment && <p className="gear-detail"><img src={`/farm/${plot.equipment}.svg`} alt="" />
                {gear[plot.equipment].name} · {gear[plot.equipment].info}</p>}
              <div className="preview"><img src={plot.equipment === 'sprinkler' ? '/farm/sprinkler.svg' : plot.cropCode ? cropStage(plot.cropCode, plot.progress, plot.grown).image : '/farm/dirt.png'} alt="" /></div>
              <div className="moisture"><label className="environment-line" htmlFor="moisture"><WeatherIcon name="rain" />토양 수분</label><strong>{Number(plot.moisture.toFixed(1))}%</strong></div>
              <meter id="moisture" min="0" max="100" value={plot.moisture} />
              <small>자연 건조 · {evaporating ? (farm.environment.sunlight >= 500 ? 1.8 : farm.environment.sunlight >= 250 ? 1.2 : 0.6) + '%p/분' : '멈춤'}</small>
              {plot.cropCode && (
                <>
                  <div className="plot-meta"><span>성장 단계</span><strong>{cropStage(plot.cropCode, plot.progress, plot.grown).label}</strong></div>
                  <div className="plot-meta"><span>남은 성장 시간</span><strong>{Math.floor(plot.remainingSeconds / 60)}분 {plot.remainingSeconds % 60}초</strong></div>
                  <meter aria-label="성장도" min="0" max="100" value={plot.progress} />
                  <div className="plot-meta"><span>{plot.grown ? '수확 품질' : '현재 평균 품질'}</span><strong>{plot.quality === null ? '계산 중' : `${plot.quality}/100`}</strong></div>
                  {plot.quality !== null && (
                    <div className="plot-quality-gauge">
                      <QualityGauge quality={plot.quality} label={plot.grown ? '수확 품질' : '현재 평균 품질'} />
                    </div>
                  )}
                  {!plot.grown && (
                    <div>
                      <div className="plot-meta"><span>성장 상태</span><strong>{plot.blockers.length ? '일시 정지' : '성장 중'}</strong></div>
                      <ul className="growth-requirements">
                        <li><WeatherIcon name="rain" />수분 {Number(plot.moisture.toFixed(1))}% · 최소 {plot.minimumMoisture}%</li>
                        <li><WeatherIcon name="thermometer" />기온 {farm.environment.temperature}°C · {plot.minimumTemperature}~{plot.maximumTemperature}°C</li>
                        <li><WeatherIcon name="sun" />일사량 {farm.environment.sunlight} W/m² · 최소 {plot.minimumSunlight} W/m²</li>
                      </ul>
                      {plot.blockers.length > 0 && <p>{plot.blockers.map(blocker => growthLabels[blocker]).join(' · ')}</p>}
                      {selectedCrop && <CropRegions key={address(plot) + selectedCrop.code} crop={selectedCrop}
                        needsWater={plot.blockers.includes('water')} onPreview={previewCity} />}
                      {plot.preference && (
                        <>
                          <strong className="plot-quality-heading">선호 환경</strong>
                          <ul className="growth-requirements">
                            <li><WeatherIcon name="rain" />수분 {plot.preference.moistureMin}~{plot.preference.moistureMax}%</li>
                            <li><WeatherIcon name="thermometer" />기온 {plot.preference.temperatureMin}~{plot.preference.temperatureMax}°C</li>
                            <li><WeatherIcon name="sun" />일사량 {plot.preference.minimumSunlight} W/m² 이상</li>
                          </ul>
                          {plot.blockers.length === 0 && plot.nextQualityScore != null && (
                            <>
                              <div className="plot-meta"><span>다음 초 예상 품질</span><strong>{plot.nextQualityScore}/100</strong></div>
                              <div className="plot-quality-gauge">
                                <QualityGauge quality={plot.nextQualityScore} label="다음 초 예상 품질" />
                              </div>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
              {plot.equipment !== 'sprinkler' && <div className="tools">
                {plot.grown && <button onClick={() => updatePlot('harvest')} disabled={pending || Boolean(error)}><img src={cropSprites(plot.cropCode).harvest} alt="" /> 수확</button>}
                {!plot.cropCode && selectedSeed && (
                  <>
                    <SeedPicker key={address(selected)} seeds={plantable} selection={selectedSeed}
                      disabled={pending} onSelect={setSelectedSeedCode} />
                    <button onClick={() => updatePlot('plant')} disabled={pending || Boolean(error) || selectedSeed.quantity === 0}>
                      <img src={cropSprites(selectedSeed.code).seed} alt="" /> {selectedSeed.name} 심기
                      <span>{selectedSeed.quantity}개</span>
                    </button>
                  </>
                )}

                <button onClick={() => updatePlot('water')} disabled={pending || Boolean(error) || plot.moisture === 100 || !farm.reservoir || farm.reservoir.waterAmount < farm.reservoir.litresPerWatering}><img src="/farm/can.png" alt="" /> 물주기</button>
              </div>}
            </>
          ))}
        </aside>
      </div>
      )}
      <footer>스프라이트 · Sprout Lands by Cup Nooble</footer>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Login>{name => <App nickname={name} />}</Login>);
