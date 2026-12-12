import { useEffect, useRef } from 'react';
import type { LatLngBounds } from 'leaflet';
import { loadCountries } from './farmLocation';

// 현재 지도에서 보이는 영역을 작은 전체 지도에 표시한다.
export function MapOverview({ bounds }: { bounds: LatLngBounds }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // 작은 전체 지도를 만들고 보이는 영역을 표시한다.
  useEffect(() => {
    let attached = true;
    loadCountries().then(data => {
      const context = canvas.current?.getContext('2d');
      if (!attached || !context) return;
      context.clearRect(0, 0, 360, 180);
      context.fillStyle = '#c5d9a3';
      context.strokeStyle = '#769172';
      context.lineWidth = 0.5;
      for (const { geometry } of data.features) {
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
        for (const polygon of polygons) {
          context.beginPath();
          for (const ring of polygon) {
            ring.forEach(([longitude, latitude], index) => {
              if (index === 0) context.moveTo(longitude + 180, 90 - latitude);
              else context.lineTo(longitude + 180, 90 - latitude);
            });
            context.closePath();
          }
          context.fill('evenodd');
          context.stroke();
        }
      }
    }).catch(() => { /* The main map reports the shared data error. */ });
    return () => { attached = false; };
  }, []);

  const left = (Math.max(-180, bounds.getWest()) + 180) / 3.6;
  const right = (Math.min(180, bounds.getEast()) + 180) / 3.6;
  const top = (90 - Math.min(90, bounds.getNorth())) / 1.8;
  const bottom = (90 - Math.max(-90, bounds.getSouth())) / 1.8;

  return (
    <div className="map-overview" role="img" aria-label="전체 지도에서 현재 보고 있는 범위">
      <canvas ref={canvas} width={360} height={180} aria-hidden="true" />
      <span className="map-overview-extent" aria-hidden="true"
        style={{ left: `${left}%`, top: `${top}%`, width: `${right - left}%`, height: `${bottom - top}%` }} />
      <span className="map-overview-label" aria-hidden="true">현재 범위</span>
    </div>
  );
}
