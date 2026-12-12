import type { CSSProperties } from 'react';

// 품질 수치를 색과 게이지 길이로 표시한다.
export function QualityGauge({ quality, label }: { quality: number; label: string }) {
  return (
    <div className="quality-track" role="meter" aria-label={label} data-perfect={quality === 100}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={quality}>
      <span style={{
        '--quality-width': `${quality}%`,
        '--quality-color': `hsl(${quality * 1.2} 64% 45%)`,
      } as CSSProperties} />
    </div>
  );
}
