import { apiFetch } from './auth';
import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapOverview } from './MapOverview';
import { loadCountries, locate, type Coordinates, type FarmLocation } from './farmLocation';

import { daylightImage, gridQuery, renderWeatherGrid, weatherLegends,
  type MapLayer, type WeatherGrid } from './mapWeather';

type OverlayLayer = Exclude<MapLayer, 'plain'>;

const layerOptions: { id: MapLayer; label: string }[] = [
  { id: 'plain', label: '기본' },
  { id: 'daylight', label: '낮·밤' },
  { id: 'rain', label: '강우' },
  { id: 'solar', label: '일사량' },
];

const worldBounds = L.latLngBounds([-90, -180], [90, 180]);
const zoomStep = 0.25;

// 지도 영역 크기를 기준으로 세계 전체가 들어오는 확대 수준을 계산한다.
function fullWorldZoom(map: L.Map) {
  const extent = map.project(worldBounds.getNorthEast(), 0).subtract(map.project(worldBounds.getSouthWest(), 0));
  const size = map.getSize();
  const scale = Math.min(size.x / Math.abs(extent.x), size.y / Math.abs(extent.y));
  return Math.min(map.getMaxZoom(), Math.floor(map.getScaleZoom(scale, 0) / zoomStep) * zoomStep);
}

// 지도 이동·확대와 날씨 레이어, 현재 농장 위치 및 후보 지역 선택을 관리한다.
export function WorldMap({ selection, farmLocation, onSelect }: {
  selection: Coordinates | null;
  farmLocation: FarmLocation | null;
  onSelect: (coordinates: Coordinates) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const previewMarker = useRef<L.CircleMarker | null>(null);
  const farmMarker = useRef<L.CircleMarker | null>(null);
  const map = useRef<L.Map | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [overviewBounds, setOverviewBounds] = useState<L.LatLngBounds | null>(null);
  const [layers, setLayers] = useState<OverlayLayer[]>(['daylight']);
  const [grid, setGrid] = useState<WeatherGrid | null>(null);
  const [rainSearch, setRainSearch] = useState(false);
  const [rainRegions, setRainRegions] = useState<string[]>([]);
  const rainCandidates = useMemo(() => grid?.cells
    .filter(cell => (cell.rainRate ?? 0) > 0)
    .sort((left, right) => (right.rainRate ?? 0) - (left.rainRate ?? 0))
    .slice(0, 3)
    .map(cell => ({
      latitude: Number(((cell.south + cell.north) / 2).toFixed(5)),
      longitude: Number(((cell.west + cell.east) / 2).toFixed(5)),
      rainRate: cell.rainRate ?? 0,
    })) ?? [], [grid]);
  const [weatherError, setWeatherError] = useState(false);
  const [retry, setRetry] = useState(0);
  const showRain = layers.includes('rain');
  const showSolar = layers.includes('solar');
  const weatherLayer = showRain || showSolar;
  const daylight = layers.includes('daylight') || (weatherLayer && weatherError);
  const farmLatitude = farmLocation?.latitude;
  const farmLongitude = farmLocation?.longitude;
  const previewLatitude = selection?.latitude;
  const previewLongitude = selection?.longitude;

  // 지도가 처음 표시될 때 Leaflet과 이동·크기 변경 이벤트를 연결한다.
  useEffect(() => {
    if (!container.current) return;
    const instance = L.map(container.current, {
      crs: L.CRS.EPSG4326,
      maxBounds: worldBounds,
      maxBoundsViscosity: 1,
      zoomSnap: zoomStep,
      maxZoom: 6,
      zoomControl: false,
      scrollWheelZoom: true,
    });
    map.current = instance;
    for (const [name, order] of Object.entries({ solarOverlay: 410, daylightOverlay: 415, rainOverlay: 420 })) {
      const pane = instance.createPane(name);
      pane.style.zIndex = String(order);
      pane.style.pointerEvents = 'none';
    }
    instance.createPane('locationMarkers').style.zIndex = '430';
    const initialZoom = fullWorldZoom(instance);
    instance.setMinZoom(initialZoom);
    instance.setView(worldBounds.getCenter(), initialZoom);
    // 지도에서 현재 보이는 범위를 읽어 작은 전체 지도에 반영한다.
    const updateOverview = () => {
      setOverviewBounds(instance.getZoom() - instance.getMinZoom() >= 1.5 ? instance.getBounds() : null);
    };
    instance.on('moveend zoomend', updateOverview);
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === 0 || entry.contentRect.height === 0) return;
      const previousMinimum = instance.getMinZoom();
      const wasShowingWorld = instance.getZoom() === previousMinimum;
      instance.invalidateSize({ pan: false, debounceMoveend: true });
      const minimum = fullWorldZoom(instance);
      if (minimum !== previousMinimum) instance.setMinZoom(minimum);
      if (wasShowingWorld) instance.setView(worldBounds.getCenter(), minimum, { animate: false });
      updateOverview();
    });
    observer.observe(container.current);
    instance.attributionControl.setPrefix(false);
    instance.attributionControl.addAttribution('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');
    instance.on('click', ({ latlng }: L.LeafletMouseEvent) => {
      if (worldBounds.contains(latlng)) {
        onSelect({ latitude: Number(latlng.lat.toFixed(5)), longitude: Number(latlng.lng.toFixed(5)) });
      }
    });

    let attached = true;
    loadCountries().then(data => {
      if (!attached) return;
      L.geoJSON(data as GeoJSON.GeoJsonObject, {
        interactive: false,
        style: { color: '#617e60', weight: 0.8, fillColor: '#c5d9a3', fillOpacity: 1 },
      }).addTo(instance).bringToBack();
    }).catch(() => { if (attached) setLoadError(true); });

    return () => {
      attached = false;
      observer.disconnect();
      instance.off('moveend zoomend', updateOverview);
      instance.remove();
      map.current = null;
      previewMarker.current = null;
      farmMarker.current = null;
    };
  }, [onSelect]);

  // 농장 위치가 바뀌면 지도에 표시한 농장 마커를 갱신한다.
  useEffect(() => {
    if (!map.current || farmLatitude === undefined || farmLongitude === undefined) return;
    const position: L.LatLngTuple = [farmLatitude, farmLongitude];
    if (farmMarker.current) {
      farmMarker.current.setLatLng(position);
    } else {
      farmMarker.current = L.circleMarker(position, {
        pane: 'locationMarkers', radius: 8, weight: 3, color: '#fffdf4', fillColor: '#246944', fillOpacity: 1, interactive: false,
      }).addTo(map.current).bindTooltip('내 농장', {
        permanent: true, direction: 'right', offset: [7, 0], className: 'farm-map-marker',
      });
    }
    map.current.setView(position, Math.max(3, map.current.getZoom()));
  }, [farmLatitude, farmLongitude]);

  // 미리 보는 좌표가 바뀌면 후보 위치 마커를 갱신한다.
  useEffect(() => {
    if (!map.current) return;
    if (previewLatitude === undefined || previewLongitude === undefined
        || (farmLatitude === previewLatitude && farmLongitude === previewLongitude)) {
      previewMarker.current?.remove();
      previewMarker.current = null;
      return;
    }
    const position: L.LatLngTuple = [previewLatitude, previewLongitude];
    if (previewMarker.current) {
      previewMarker.current.setLatLng(position);
    } else {
      previewMarker.current = L.circleMarker(position, {
        pane: 'locationMarkers', radius: 7, weight: 3, color: '#fffdf4', fillColor: '#a74428', fillOpacity: 1, interactive: false,
      }).addTo(map.current);
    }
    if (selection && 'city' in selection) map.current.setView(position, 4, { animate: false });
    else if (!map.current.getBounds().contains(position)) map.current.panTo(position);
  }, [previewLatitude, previewLongitude, farmLatitude, farmLongitude]);

  // 낮·밤 레이어를 켜면 그림자를 표시하고 주기적으로 갱신한다.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !daylight) return;
    const overlay = L.imageOverlay(daylightImage(new Date()), worldBounds, {
      pane: 'daylightOverlay', interactive: false, className: 'daylight-overlay',
    }).addTo(instance);
    const timer = window.setInterval(() => overlay.setUrl(daylightImage(new Date())), 60000);
    return () => {
      window.clearInterval(timer);
      overlay.remove();
    };
  }, [daylight]);

  // 지도 범위에 맞춰 기상 격자를 조회하고, 범위가 바뀌면 이전 요청을 취소한다.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !weatherLayer) return;
    let timer: number;
    let request: AbortController | undefined;

    // 지도 이동이 멈춘 후 보이는 범위의 날씨를 조회하도록 예약한다.
    function schedule(delay: number) {
      window.clearTimeout(timer);
      request?.abort();
      setGrid(null);
      setRainRegions([]);
      setWeatherError(false);
      timer = window.setTimeout(async () => {
        if (!instance) return;
        const controller = new AbortController();
        request = controller;
        try {
          const response = await apiFetch(`/api/weather/grid?${gridQuery(instance.getBounds())}`, { signal: controller.signal });
          if (!response.ok) throw new Error('Weather grid unavailable');
          const sample: WeatherGrid = await response.json();
          if (!controller.signal.aborted) setGrid(sample);
        } catch {
          if (!controller.signal.aborted) setWeatherError(true);
        }
      }, delay);
    }

    // 지도 이동이 끝나면 날씨 조회를 예약한다.
    const onMove = () => schedule(700);
    const refresh = window.setInterval(() => schedule(0), 5 * 60000);
    instance.on('moveend', onMove);
    schedule(0);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(refresh);
      request?.abort();
      instance.off('moveend', onMove);
    };
  }, [weatherLayer, retry]);

  // 선택한 강우·일사량 레이어를 지도에 겹쳐 표시한다.
  useEffect(() => {
    if (!map.current || !grid) return;
    const overlays = L.layerGroup().addTo(map.current);
    if (showSolar) overlays.addLayer(renderWeatherGrid(grid, 'solar'));
    if (showRain) overlays.addLayer(renderWeatherGrid(grid, 'rain', showSolar));
    return () => { overlays.remove(); };
  }, [grid, showRain, showSolar]);

  // 강우량 상위 후보에 순위를 붙이고 좌표를 지역 이름으로 바꾼다.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !rainSearch || !rainCandidates.length) return;
    let active = true;
    Promise.all(rainCandidates.map(candidate => locate(candidate))).then(regions => {
      if (active) setRainRegions(regions.map(region => region.region));
    });
    const ranks = L.layerGroup(rainCandidates.map((candidate, index) =>
      L.marker([candidate.latitude, candidate.longitude], {
        pane: 'locationMarkers', interactive: false, keyboard: false,
        icon: L.divIcon({ className: 'rain-rank-marker', html: String(index + 1), iconSize: [22, 22] }),
      }),
    )).addTo(instance);
    return () => { active = false; ranks.remove(); };
  }, [rainSearch, rainCandidates]);

  // 강수량이 많은 지역을 찾는 기능을 켜거나 끈다.
  function toggleRainSearch() {
    if (rainSearch) {
      setRainSearch(false);
      return;
    }
    setRainRegions([]);
    setRainSearch(true);
    setLayers(active => active.includes('rain') ? active : [...active, 'rain']);
  }

  // 선택한 날씨 레이어의 표시 상태를 전환한다.
  function toggleLayer(layer: MapLayer) {
    if (layer === 'plain') {
      setLayers([]);
      setRainSearch(false);
      return;
    }
    if (layer === 'rain' && showRain) setRainSearch(false);
    setLayers(active => active.includes(layer) ? active.filter(item => item !== layer) : [...active, layer]);
  }

  // 현재 농장이 연결된 위치로 지도의 중심을 옮긴다.
  function centerFarm() {
    if (!map.current || farmLatitude === undefined || farmLongitude === undefined) return;
    map.current.setView([farmLatitude, farmLongitude], Math.max(3, map.current.getZoom()));
  }

  return (
    <section className="world-map" aria-label="세계 지도">
      <div className="map-toolbar">
        <div className="map-layer-buttons" role="group" aria-label="지도 레이어">
          {layerOptions.map(option => (
            <button type="button" key={option.id} aria-pressed={option.id === 'plain' ? layers.length === 0 : layers.includes(option.id)}
              onClick={() => toggleLayer(option.id)}>{option.label}</button>
          ))}
        </div>
        <div className="map-navigation">
          <button type="button" aria-pressed={rainSearch} onClick={toggleRainSearch}>비 많이 오는 곳 찾기</button>
          <button type="button" onClick={() => { if (map.current) map.current.setView(worldBounds.getCenter(), map.current.getMinZoom()); }}>세계 보기</button>
          {farmLocation && <button type="button" onClick={centerFarm}>내 농장 위치</button>}
        </div>
      </div>
      <div className="map-stage">
        <div ref={container} className="world-map-canvas" aria-label="세계 지도 탐색" />
        {overviewBounds && <MapOverview bounds={overviewBounds} />}
      </div>
      {loadError && <p role="alert">지도 데이터를 불러오지 못했습니다. 페이지를 새로고침해 주세요.</p>}
      {rainSearch && (
        <section className="map-legend rain-search-results" aria-label="현재 지도 강우 상위 지점">
          <strong>현재 지도에서 비가 강한 곳</strong>
          {weatherError ? <p>강우 데이터를 불러오지 못했어요.</p>
            : !grid ? <p role="status">강우량을 비교하는 중이에요.</p>
              : rainCandidates.length === 0 ? <p>이 화면에서 비가 내리는 격자가 없어요.</p>
                : (
                  <ol>
                    {rainCandidates.map((candidate, index) => (
                      <li key={`${candidate.latitude},${candidate.longitude}`}>
                        <button type="button" onClick={() => onSelect(candidate)}>
                          <span className="rain-result-rank">{index + 1}</span>
                          <span>{rainRegions[index] && rainRegions[index] !== '지역 미확인'
                            ? rainRegions[index]
                            : `${candidate.latitude.toFixed(1)}°, ${candidate.longitude.toFixed(1)}°`}</span>
                          <strong>{candidate.rainRate.toLocaleString('ko-KR', { maximumFractionDigits: 2 })} mm/h</strong>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
          <small>격자 추정치예요. 지점을 누르면 상세 날씨를 확인할 수 있어요.</small>
        </section>
      )}
      {daylight && (
        <div className="map-legend map-daylight-legend">
          <span><i className="daylight-swatch" />낮</span>
          <span><i className="night-swatch" />밤</span>
          {weatherError && (
            <div role="status">날씨를 불러오지 못해 낮·밤을 표시 중이에요.
              <button type="button" onClick={() => setRetry(value => value + 1)}>다시 시도</button>
            </div>
          )}
        </div>
      )}
      {!weatherError && layers.filter(layer => layer !== 'daylight').map(layer => (
        <div key={layer} className="map-legend map-weather-legend">
          <strong>{weatherLegends[layer].title} ({weatherLegends[layer].unit})</strong>
          {layer === 'rain' && showSolar && <small>점선으로 강우 영역 표시</small>}
          <ul>
            {[...weatherLegends[layer].bands].reverse().map(band => (
              <li key={band.limit}><i style={{ backgroundColor: band.color }} />{band.limit === 0 ? '0' : band.label}</li>
            ))}
          </ul>
          {grid ? (
            <small>지도 격자 추정 · {new Date(grid.observedAt).toLocaleTimeString('ko-KR',
              { hour: '2-digit', minute: '2-digit' })} 기준 · Open-Meteo</small>
          ) : <small role="status">날씨를 불러오는 중이에요.</small>}
        </div>
      ))}
    </section>
  );
}
