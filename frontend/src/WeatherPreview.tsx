import { apiFetch } from './auth';
import { useEffect, useState, type FormEvent } from 'react';
import type { CatalogCrop } from './CropCatalog';
import { canGrow } from './CropRegions';
import type { Coordinates } from './farmLocation';

export type Weather = {
  timezone: string;
  localTime: string;
  intervalSeconds: number;
  temperatureC: number;
  relativeHumidity: number;
  rainfallMm: number;
  snowfallCm: number;
  precipitationMm: number;
  shortwaveRadiation: number;
  daytime: boolean;
};

// 선택한 좌표의 날씨를 서버에서 조회한다.
export async function fetchWeather(selection: Coordinates, signal?: AbortSignal): Promise<Weather> {
  const query = new URLSearchParams({
    latitude: String(selection.latitude),
    longitude: String(selection.longitude),
  });
  const response = await apiFetch(`/api/weather?${query}`, { signal });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Weather request failed');
  }
  return response.json();
}

type Lookup = { coordinates: Coordinates; weather: Weather | null };

// 후보 지역의 날씨를 미리 보여 주고 농장에 적용하는 버튼을 연결한다.
export function WeatherPreview({ selection, onSelect, onApply, applying, city, crop }: {
  city?: string;
  crop?: CatalogCrop;
  selection: Coordinates | null;
  onSelect: (coordinates: Coordinates) => void;
  onApply: (coordinates: Coordinates, weather: Weather) => void;
  applying: boolean;
}) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const result = lookup?.coordinates === selection ? lookup : null;

  // 미리 볼 좌표가 바뀔 때마다 해당 지역의 날씨를 조회한다.
  useEffect(() => {
    if (!selection) return;
    const controller = new AbortController();
    fetchWeather(selection, controller.signal)
      .then(weather => {
        if (!controller.signal.aborted) setLookup({ coordinates: selection, weather });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLookup({ coordinates: selection, weather: null });
      });
    return () => controller.abort();
  }, [selection]);

  // 입력한 좌표로 지도 위치를 선택한다.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSelect({ latitude: Number(form.get('latitude')), longitude: Number(form.get('longitude')) });
  }

  return (
    <section aria-label="좌표별 날씨">
      <div aria-live="polite">
        {city && <h2>{city} · 추천 지역</h2>}
        {crop && result?.weather && <p>{crop.name} · {canGrow(crop, result.weather.temperatureC, result.weather.shortwaveRadiation)
          ? '기온과 일사량이 성장 조건에 맞아요.' : '현재 날씨가 성장 조건에 맞지 않아요.'} 토양 수분은 별도로 확인하세요.</p>}
        {selection ? (
          <p className="map-coordinates">
            위도 {selection.latitude.toFixed(5)} · 경도 {selection.longitude.toFixed(5)}
          </p>
        ) : <p>지도를 클릭하거나 좌표를 입력해 날씨를 확인하세요.</p>}
        {selection && !result && <p>날씨를 불러오는 중…</p>}
        {result && !result.weather && (
          <p>날씨를 불러오지 못했습니다. <button type="button" onClick={() => onSelect({ ...result.coordinates })}>다시 시도</button></p>
        )}
        {result?.weather && (
          <>
            <p>{result.weather.localTime.replace('T', ' ')} ({result.weather.timezone}) · {result.weather.daytime ? '낮' : '밤'}</p>
            <dl>
              <dt>기온</dt><dd>{result.weather.temperatureC} °C</dd>
              <dt>상대습도</dt><dd>{result.weather.relativeHumidity}%</dd>
              <dt>강수량 ({result.weather.intervalSeconds / 60}분)</dt><dd>{result.weather.precipitationMm} mm</dd>
              {result.weather.snowfallCm > 0 && <><dt>강설량</dt><dd>{result.weather.snowfallCm} cm</dd></>}
              <dt>일사량</dt><dd>{result.weather.shortwaveRadiation} W/m²</dd>
            </dl>
            <button type="button" disabled={applying} onClick={() => {
              if (result.weather) onApply(result.coordinates, result.weather);
            }}>이 날씨를 농장에 적용</button>
            <p><a href="https://open-meteo.com/">날씨 데이터 제공 · Open-Meteo</a></p>
          </>
        )}
      </div>
      <details>
        <summary>좌표 직접 입력</summary>
        <form key={selection ? `${selection.latitude},${selection.longitude}` : 'initial'} onSubmit={submit}>
          <label>위도 <input name="latitude" type="number" min="-90" max="90" step="any" defaultValue={selection?.latitude ?? 37.5665} required /></label>
          <label>경도 <input name="longitude" type="number" min="-180" max="180" step="any" defaultValue={selection?.longitude ?? 126.978} required /></label>
          <button>날씨 조회</button>
        </form>
      </details>
    </section>
  );
}
