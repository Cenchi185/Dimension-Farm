import L from 'leaflet';

export type MapLayer = 'plain' | 'daylight' | 'rain' | 'solar';
export type WeatherLayer = 'rain' | 'solar';

export type WeatherGrid = {
  observedAt: string;
  cells: {
    south: number;
    west: number;
    north: number;
    east: number;
    rainRate: number | null;
    radiation: number | null;
  }[];
};

const rain = [
  { limit: 8, color: '#513fc0', label: '8 이상' },
  { limit: 3, color: '#287bc0', label: '3–8' },
  { limit: 1, color: '#23a6ba', label: '1–3' },
  { limit: 0.001, color: '#81c7df', label: '1 미만' },
  { limit: 0, color: 'transparent', label: '0' },
];

const solar = [
  { limit: 900, color: '#dc6a26', label: '900 이상' },
  { limit: 600, color: '#f0a53a', label: '600–900' },
  { limit: 300, color: '#f3ce57', label: '300–600' },
  { limit: 100, color: '#f0e383', label: '100–300' },
  { limit: 1, color: '#a9b2d3', label: '100 미만' },
  { limit: 0, color: '#293d68', label: '0' },
];

export const weatherLegends = {
  rain: { title: '강우 강도', unit: 'mm/h', bands: rain },
  solar: { title: '일사량', unit: 'W/m²', bands: solar },
};

// 지도에 보이는 영역을 날씨 격자 API의 조회 매개변수로 바꾼다.
export function gridQuery(bounds: L.LatLngBounds) {
  return new URLSearchParams({
    south: String(Math.max(-90, Math.floor(bounds.getSouth() * 1000) / 1000)),
    west: String(Math.max(-180, Math.floor(bounds.getWest() * 1000) / 1000)),
    north: String(Math.min(90, Math.ceil(bounds.getNorth() * 1000) / 1000)),
    east: String(Math.min(180, Math.ceil(bounds.getEast() * 1000) / 1000)),
  });
}

// 조회한 격자 데이터를 강우량 또는 일사량 레이어 이미지로 그린다.
export function renderWeatherGrid(grid: WeatherGrid, layer: WeatherLayer, outlined = false) {
  const blocks = grid.cells.flatMap(cell => {
    const value = layer === 'rain' ? cell.rainRate : cell.radiation;
    if (value === null) return [];
    const band = weatherLegends[layer].bands.find(entry => value >= entry.limit);
    if (!band || band.color === 'transparent') return [];
    return L.rectangle([[cell.south, cell.west], [cell.north, cell.east]], {
      pane: layer === 'rain' ? 'rainOverlay' : 'solarOverlay',
      interactive: false,
      stroke: outlined,
      color: band.color,
      weight: 2,
      opacity: 1,
      dashArray: outlined ? '5 4' : undefined,
      fillColor: band.color,
      fillOpacity: outlined ? 0.18 : 0.64,
      className: `weather-grid-cell weather-grid-${layer}`,
    });
  });
  return L.layerGroup(blocks);
}

// 지역별 현지 시계를 따로 조회하지 않고 같은 순간의 태양 위치와 경도로 낮과 밤을 구분한다.
export function daylightImage(now: Date): string {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 360;
  const context = canvas.getContext('2d');
  if (!context) return canvas.toDataURL();

  // NOAA solar position approximation, using UTC and geographic longitude.
  const year = now.getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
  const gamma = 2 * Math.PI * ((now.getTime() - start) / 86400000 - 0.5) / days;
  const equation = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60;
  const rad = Math.PI / 180;
  const solarLongitude = (720 - minutes - equation) / 4;
  const image = context.createImageData(canvas.width, canvas.height);
  const hourCosines = Array.from({ length: canvas.width }, (_, x) =>
    Math.cos((-180 + (x + 0.5) * 360 / canvas.width - solarLongitude) * rad));
  const twilight = Math.sin(-6 * rad);

  for (let y = 0; y < canvas.height; y++) {
    const latitude = (90 - (y + 0.5) * 180 / canvas.height) * rad;
    const baseline = Math.sin(latitude) * Math.sin(declination);
    const scale = Math.cos(latitude) * Math.cos(declination);
    for (let x = 0; x < canvas.width; x++) {
      const altitudeSine = baseline + scale * hourCosines[x];
      const darkness = Math.max(0, Math.min(1, -altitudeSine / -twilight));
      const offset = (y * canvas.width + x) * 4;
      image.data[offset] = 20;
      image.data[offset + 1] = 32;
      image.data[offset + 2] = 71;
      image.data[offset + 3] = Math.round(152 * darkness);
    }
  }

  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}
