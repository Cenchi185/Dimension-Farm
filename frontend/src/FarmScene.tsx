import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

import { useHorizontalDrag } from './useHorizontalDrag';

export type WeatherVisuals = {
  timezone: string;
  daytime: boolean;
  rainfallMm: number;
  snowfallCm: number;
  precipitationMm: number;
  intervalSeconds: number;
};

const labels = {
  cold: ['thermometer-cold', 'snow'],
  heat: ['thermometer-hot', 'sun'],
  water: ['rain'],
  sunlight: ['cloud-sun'],
};

export function GrowthWarningIcon({ blocker }: { blocker: keyof typeof labels }) {
  return (
    <span className="growth-icon">
      {labels[blocker].map(icon => <WeatherIcon key={icon} name={icon} />)}
    </span>
  );
}

export function WeatherIcon({ name }: { name: string }) {
  return <img className="weather-icon" src={`/farm/weather/${name}.png`} alt="" />;
}

const particles = Array.from({ length: 38 }, (_, index) => ({
  x: (index * 73 + 11) % 100,
  delay: (index * 13 % 31) / 6,
  duration: (index * 7 % 11) / 10,
  restingHeight: (index * 31 + 7) % 100,
}));

function Precipitation({ kind }: { kind: 'rain' | 'snow' }) {
  return (
    <div className={`precipitation precipitation-${kind}`} aria-hidden="true">
      {particles.map(({ x, delay, duration, restingHeight }, index) => (
        <span key={index} style={{
          '--particle-x': `${x}%`,
          '--particle-delay': `-${delay}s`,
          '--particle-duration': `${(kind === 'snow' ? 3.8 : 0.7) + duration}s`,
          '--particle-resting-height': `${restingHeight}%`,
        } as CSSProperties} />
      ))}
    </div>
  );
}

export type Reservoir = {
  waterAmount: number;
  capacity: number;
  litresPerWatering: number;
  nextCapacity: number | null;
  expansionPrice: number | null;
};

function ReservoirDisplay({ reservoir }: { reservoir: Reservoir }) {
  const fill = reservoir.capacity > 0 ? reservoir.waterAmount / reservoir.capacity * 100 : 0;
  return (
    <section className="farm-reservoir" aria-label="농장 저수지">
      <strong>저수지</strong>
      <span className="reservoir-basin" role="meter" aria-label="저수지 저장량" aria-valuemin={0}
        aria-valuemax={reservoir.capacity} aria-valuenow={reservoir.waterAmount}>
        <span style={{ height: `${fill}%` }} />
      </span>
      <span>{Number(reservoir.waterAmount.toFixed(1))} / {reservoir.capacity} L</span>
      {reservoir.waterAmount < reservoir.litresPerWatering && <small>물 부족</small>}
    </section>
  );
}

type FarmSceneProps = {
  region?: string;
  temperature?: number;
  sunlight?: number;
  visuals: WeatherVisuals | null;
  reservoir?: Reservoir;
  columns: number;
  rows: number;
  children: ReactNode;
};

export function FarmScene({ region, temperature, sunlight, visuals, reservoir, columns, rows, children }: FarmSceneProps) {
  const [now, setNow] = useState(() => new Date());
  const pan = useHorizontalDrag(true);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const daylight = visuals?.daytime ?? (now.getHours() >= 6 && now.getHours() < 18);
  const time = new Intl.DateTimeFormat('ko-KR', {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: visuals?.timezone,
  }).format(now);
  const rain = visuals && (visuals.rainfallMm > 0 || (visuals.precipitationMm > 0 && visuals.snowfallCm === 0));
  const snow = visuals && visuals.snowfallCm > 0;
  const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });

  return (
    <section className="farm-scene-viewport" aria-label="농장 전경"
      data-light={daylight ? 'day' : 'night'} style={{ '--field-columns': columns } as CSSProperties}>
      <section className="farm-weather" aria-label="현재 농장 날씨">
        <strong>{region ?? '농장 위치 설정 중'}</strong>
        <dl className="weather-readout">
          <div><dt><WeatherIcon name="thermometer" />기온</dt><dd>{temperature === undefined ? '—' : `${number.format(temperature)}°C`}</dd></div>
          <div><dt><WeatherIcon name="sun" />일사량</dt><dd>{sunlight === undefined ? '—' : `${number.format(sunlight)} W/m²`}</dd></div>
          <div>
            <dt><WeatherIcon name={snow ? 'snow' : 'rain'} />강수량</dt>
            <dd>{visuals ? `${number.format(visuals.precipitationMm)} mm / ${visuals.intervalSeconds / 60}분` : '—'}</dd>
          </div>
          <div><dt><WeatherIcon name="clock" />{visuals ? '현지 시각' : '기기 시각'}</dt><dd>{time} · {daylight ? '낮' : '밤'}</dd></div>
        </dl>
        {snow && <small>강설량 {number.format(visuals.snowfallCm)} cm</small>}
        {temperature !== undefined && !visuals && <small>상세 날씨 정보 없음</small>}
      </section>
      {reservoir && <ReservoirDisplay reservoir={reservoir} />}
      <div className="farm-scene-scroll" tabIndex={0} role="region" aria-label="농장 전경 스크롤"
        data-pannable={columns > 4 || rows > 4} data-tall={rows > 4} {...pan}>
        <div className="scene" data-light={daylight ? 'day' : 'night'} data-overcast={Boolean(rain || snow)}>
          <div className="sky-decor" aria-hidden="true">
            <div className="sky-celestial"><WeatherIcon name={daylight ? 'sun' : 'moon'} /></div>
            <span className="sky-cloud sky-cloud-west" />
            <span className="sky-cloud sky-cloud-east" />
            <span className="sky-cloud sky-cloud-low" />
            <span className="sky-stars" />
          </div>
          <div className="farm-island">
            <div className="scenery-layer" aria-hidden="true">
              <img className="scenery tree tree-left" src="/farm/tree.png" alt="" />
              <img className="scenery tree tree-top" src="/farm/tree.png" alt="" />
              <img className="scenery house" src="/farm/house.png" alt="" />
              <img className="scenery flowers flowers-left" src="/farm/flower.png" alt="" />
              <img className="scenery flowers flowers-right" src="/farm/flower.png" alt="" />
              <img className="scenery bush" src="/farm/bush.png" alt="" />
            </div>
            {children}
          </div>
          {rain && <Precipitation kind="rain" />}
          {snow && <Precipitation kind="snow" />}
        </div>
      </div>
    </section>
  );
}
