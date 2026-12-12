import { apiFetch } from './auth';
import { useEffect, useState } from 'react';
import type { CatalogCrop } from './CropCatalog';
import type { Coordinates } from './farmLocation';

export type City = Coordinates & {
  name: string; temperature: number; radiation: number; rainfallMm: number; observedAt: string;
};

// 후보 지역의 기온과 일사량이 작물의 성장 조건에 드는지 확인한다.
export function canGrow(crop: CatalogCrop, temperature: number, light: number) {
  return temperature >= crop.minimumTemperature && temperature <= crop.maximumTemperature && light >= crop.minimumSunlight;
}

// Normalize just the two weather terms from farm_crop_quality. Soil is local to the farm.
// 지역을 바꿔도 밭의 수분은 유지되므로 후보지의 기온과 일사량만 비교한다.
function weatherScore(crop: CatalogCrop, city: City) {
  const p = crop.preference;
  const deviation = Math.max(0, p.temperatureMin - city.temperature, city.temperature - p.temperatureMax);
  return (Math.max(0, 100 - 7 * deviation) + Math.min(100, Math.max(0, city.radiation * 100 / p.minimumSunlight))) / 2;
}

// 선택한 작물이 자랄 수 있는 후보 도시를 추려 지도 미리보기로 연결한다.
export function CropRegions({ crop, needsWater, onPreview }: {
  crop: CatalogCrop; needsWater: boolean; onPreview: (city: City) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rain, setRain] = useState(false);
  const [cities, setCities] = useState<City[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  // 추천에 쓸 도시별 날씨를 서버에서 불러온다.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setCities(null);
    setError(false);
    apiFetch('/api/weather/cities', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const data: City[] = await response.json();
      if (!controller.signal.aborted) setCities(data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [open, retry]);

  const best = (cities ?? []).filter(c => canGrow(crop, c.temperature, c.radiation) && (!rain || c.rainfallMm > 0))
    .map(c => ({ ...c, score: weatherScore(crop, c) }))
    .sort((a, b) => (rain ? b.rainfallMm - a.rainfallMm : 0) || b.score - a.score ||
      (needsWater ? b.rainfallMm - a.rainfallMm : a.rainfallMm - b.rainfallMm))
    .slice(0, 3);

  return <section className="crop-regions">
    {needsWater && <p>토양 수분이 부족해요. 물을 먼저 주거나 비 오는 후보를 찾아보세요.</p>}
    <button aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '추천 지역 접기' : '성장하기 좋은 지역 찾기'}
    </button>
    {open && <>
      <div className="trade-buttons">
        <button aria-pressed={!rain} onClick={() => setRain(false)}>선호 환경순</button>
        <button aria-pressed={rain} onClick={() => setRain(true)}>강우량순</button>
      </div>
      {error ? <button onClick={() => setRetry(retry + 1)}>날씨 조회 실패 · 다시 시도</button>
        : !cities ? <p role="status">도시별 날씨 비교 중…</p>
        : <>
          <small>{cities.length}개 도시 중 성장 가능한 기온·일사량만 비교해요. 적합도는 토양을 제외한 점수예요.</small>
          {!best.length && <p role="status">{rain ? '성장 조건에 맞으면서 비가 오는 도시가 없어요.' : '지금은 조건에 맞는 도시가 없어요.'}</p>}
          {best.map(city => <button key={city.name} className="city-choice" onClick={() => onPreview(city)}>
            <strong>{city.name} · 적합도 {Math.floor(city.score)}%</strong>
            <span>{city.temperature}°C · {city.radiation} W/m² · 비 {city.rainfallMm} mm</span>
            <small>지도에서 날씨 확인 →</small>
          </button>)}
          <small>Open-Meteo · {cities[0] && new Date(cities[0].observedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 기준</small>
        </>}
    </>}
  </section>;
}
