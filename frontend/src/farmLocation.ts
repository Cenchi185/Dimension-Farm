export type Coordinates = { latitude: number; longitude: number };
export type FarmLocation = Coordinates & { region: string };

const startingLocations: FarmLocation[] = [
  { latitude: 37.57, longitude: 126.98, region: '대한민국' },
  { latitude: 35.68, longitude: 139.69, region: '일본' },
  { latitude: 48.86, longitude: 2.35, region: '프랑스' },
  { latitude: 41.90, longitude: 12.50, region: '이탈리아' },
  { latitude: -33.45, longitude: -70.67, region: '칠레' },
  { latitude: -34.60, longitude: -58.38, region: '아르헨티나' },
  { latitude: -35.28, longitude: 149.13, region: '호주' },
  { latitude: 35.78, longitude: -78.64, region: '미국' },
];

type Point = [number, number];
type Polygon = Point[][];
type CountryFeature = {
  properties: { NAME_KO?: string; NAME?: string };
  geometry: { type: 'Polygon'; coordinates: Polygon } | { type: 'MultiPolygon'; coordinates: Polygon[] };
};
export type CountryMap = { type: 'FeatureCollection'; features: CountryFeature[] };

let countries: Promise<CountryMap> | undefined;
// 지도에서 좌표가 속한 나라를 찾을 때 쓸 경계 데이터를 불러온다.
export function loadCountries() {
  countries ??= fetch('/maps/world-countries.geojson').then(response => {
    if (!response.ok) throw new Error('Map data unavailable');
    return response.json() as Promise<CountryMap>;
  }).catch(error => {
    countries = undefined;
    throw error;
  });
  return countries;
}

// 주어진 좌표가 지도 경계선 안에 있는지 판별한다.
function containsPoint(ring: Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [aX, aY] = ring[i];
    const [bX, bY] = ring[j];
    if ((aY > y) !== (bY > y) && x < aX + (bX - aX) * (y - aY) / (bY - aY)) {
      inside = !inside;
    }
  }
  return inside;
}

// 위도·경도로 지도에서 표시할 지역 정보를 만든다.
export async function locate(coordinates: Coordinates): Promise<FarmLocation> {
  const { longitude, latitude } = coordinates;
  const data = await loadCountries().catch(() => null);
  const country = data?.features.find(({ geometry }) => {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return polygons.some(([outer, ...holes]) =>
      containsPoint(outer, longitude, latitude)
      && !holes.some(hole => containsPoint(hole, longitude, latitude)));
  });
  return { ...coordinates, region: country?.properties.NAME_KO || country?.properties.NAME || '지역 미확인' };
}

// 브라우저 위치 권한을 요청하고 좌표를 얻지 못하면 null을 반환한다.
function browserCoordinates(): Promise<Coordinates | null> {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve(null);
    const timer = window.setTimeout(() => resolve(null), 7000);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      window.clearTimeout(timer);
      resolve({
        latitude: Number(coords.latitude.toFixed(2)),
        longitude: Number(coords.longitude.toFixed(2)),
      });
    }, () => {
      window.clearTimeout(timer);
      resolve(null);
    }, { timeout: 6000, enableHighAccuracy: false, maximumAge: 300000 });
  });
}

// 새 농장의 시작 위치를 정한다. 브라우저 위치를 사용할 수 없으면 대체 위치를 고른다.
export async function startingLocation(): Promise<FarmLocation> {
  const location = await browserCoordinates();
  if (location) return locate(location);
  return startingLocations[Math.floor(Math.random() * startingLocations.length)];
}
