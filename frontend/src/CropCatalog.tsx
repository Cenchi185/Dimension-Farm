import type { SeedItem } from './FarmMenuPanel';
import { useState } from 'react';
import { QualityGauge } from './QualityGauge';
import { cropSprites, cropStage } from './cropSprites';
import { WeatherIcon } from './FarmScene';

export type QualityPreference = {
  moistureMin: number;
  moistureMax: number;
  temperatureMin: number;
  temperatureMax: number;
  minimumSunlight: number;
};

export type CatalogCrop = {
  code: string;
  name: string;
  cultivar: string | null;
  growthSeconds: number;
  minimumMoisture: number;
  preference: QualityPreference;
  minimumTemperature: number;
  maximumTemperature: number;
  minimumSunlight: number;
  bestQuality: number | null;
};

const descriptions = new Map([
  ['WHEAT', '가느다란 싹에서 황금빛 이삭이 맺히는 곡물이에요. 수확한 낟알은 밀가루를 만드는 데 쓰여요.'],
  ['CORN', '잎이 넓게 펼쳐지고 키가 크게 자라는 작물이에요. 다 자라면 잎 사이로 노란 옥수수가 보여요.'],
  ['TURNIP', '잎 아래에 둥근 보랏빛 뿌리가 자라는 채소예요. 뿌리가 통통해지면 수확할 수 있어요.'],
  ['PUMPKIN', '덩굴을 뻗고 노란 꽃을 피우는 작물이에요. 꽃이 진 자리에서 주황색 열매가 자라요.'],
  ['CARROT', '가느다란 잎 아래에서 주황색 뿌리가 자라요. 뿌리 어깨가 흙 위로 드러나면 수확할 때예요.'],
  ['TOMATO', '줄기가 가지를 뻗고 작은 열매가 송이로 달려요. 붉어진 타원형 토마토를 수확해요.'],
  ['STRAWBERRY', '낮게 퍼지는 세 갈래 잎 사이로 하얀 꽃이 피어요. 그 자리에 붉은 하트 모양 열매가 달려요.'],
  ['EGGPLANT', '넓은 잎 아래 보라색 꽃이 피고, 반짝이는 타원형 열매가 아래로 달려요.'],
  ['ONION', '곧게 솟는 잎 밑에서 알뿌리가 둥글게 자라요. 다 자라면 겉껍질이 황금빛을 띠어요.'],
  ['SUNFLOWER', '굵은 줄기가 위로 길게 자라요. 꼭대기에서 어두운 씨앗판을 노란 꽃잎이 둘러싸요.'],
]);

// 재배 기록의 유무에 따라 최고 품질을 표시한다.
function QualityRecord({ quality }: { quality: number | null }) {
  if (quality === null) return <p className="menu-empty">아직 수확 기록이 없어요.</p>;
  return (
    <div className="quality-record" data-perfect={quality === 100}>
      <QualityGauge quality={quality} label="최고 수확 품질" />
      <strong>{quality}%{quality === 100 && <span className="quality-medal" aria-hidden="true">✦</span>}</strong>
    </div>
  );
}

export type Milestone = {
  required: number; golden: number; speed: number; sprinklers: number; slots: number; earned: boolean;
};

// 도감 달성 보상에 포함된 비료·장비 등 보상 내용을 화면용 문구로 만든다.
export function rewardText(m: Milestone) {
  return [m.golden && `황금 비료 ${m.golden}개`, m.speed && `새싹 비료 ${m.speed}개`,
    m.sprinklers && `스프링클러 ${m.sprinklers}개`, m.slots && `의뢰 한도 +${m.slots}개`].filter(Boolean).join(' · ');
}

// 선택한 작물의 성장 단계, 재배 조건, 최고 기록과 도감 보상을 표시한다.
export function CropCatalog({ crops, seeds, milestones = [] }: {
  crops: CatalogCrop[]; seeds: SeedItem[]; milestones?: Milestone[];
}) {
  const [selectedCode, setSelectedCode] = useState(crops[0]?.code);
  const crop = crops.find(item => item.code === selectedCode) ?? crops[0];
  if (!crop) return <p className="panel" id="farm-panel">등록된 작물이 없어요.</p>;
  const seed = seeds.find(i => i.code === crop.code);
  const next = seeds.filter(i => i.prerequisite === crop.name);
  const stages = [
    cropStage(crop.code, 0, false),
    cropStage(crop.code, 30, false),
    cropStage(crop.code, 70, false),
    cropStage(crop.code, 100, true),
  ];

  return (
    <section className="panel catalog" id="farm-panel" aria-label="작물 도감">
      <nav className="catalog-crops" aria-label="작물 선택">
        {crops.map(item => (
          <button key={item.code} type="button" aria-pressed={item.code === crop.code}
            onClick={() => setSelectedCode(item.code)}>
            <img src={cropSprites(item.code).harvest} alt="" />
            {item.name}
          </button>
        ))}
      </nav>
      <article className="catalog-entry" aria-labelledby="catalog-crop-heading">
        <h2 id="catalog-crop-heading">{crop.name}</h2>
        {crop.cultivar && <p className="catalog-cultivar">기준 품종 <strong>{crop.cultivar}</strong></p>}
        <ol className="catalog-stages" aria-label="성장 단계">
          {stages.map(stage => (
            <li key={stage.label}><img src={stage.image} alt="" /><span>{stage.label}</span></li>
          ))}
        </ol>
        {descriptions.has(crop.code) && <p className="catalog-description">{descriptions.get(crop.code)}</p>}
        <div className="catalog-conditions">
          <section>
            <h3>품질 요구 조건</h3>
            <ul className="catalog-requirements">
              <li><WeatherIcon name="rain" />물 사용 후 토양 수분 {crop.preference.moistureMin}~{crop.preference.moistureMax}%</li>
              <li><WeatherIcon name="thermometer" />기온 {crop.preference.temperatureMin}~{crop.preference.temperatureMax}°C</li>
              <li><WeatherIcon name="sun" />일사량 {crop.preference.minimumSunlight} W/m² 이상</li>
            </ul>
            <p>수분 50%, 기온 25%, 일사량 25%를 반영한 성장 중 평균이 최종 품질이에요.</p>
            <p>수치는 기준 품종의 특성을 게임에 맞게 조정했어요.</p>
          </section>
          <section>
            <h3>성장 조건</h3>
            <ul className="catalog-requirements">
              <li><WeatherIcon name="clock" />성장 시간 {Math.floor(crop.growthSeconds / 60)}분 {crop.growthSeconds % 60}초</li>
              <li><WeatherIcon name="rain" />토양 수분 {crop.minimumMoisture}% 이상</li>
              <li><WeatherIcon name="thermometer" />기온 {crop.minimumTemperature}~{crop.maximumTemperature}°C</li>
              <li><WeatherIcon name="sun" />일사량 {crop.minimumSunlight} W/m² 이상</li>
            </ul>
          </section>
        </div>
        <section className="catalog-description">
          <strong>{seed?.unlocked ? '재배 가능' : `잠김 · ${seed?.prerequisite} 품질 ${seed?.unlockQuality}% 이상 수확`}</strong>
          {next.map(i => <p key={i.code}>{crop.name} {i.unlockQuality}% 이상 수확 → {i.name} {i.unlocked ? '해금 완료' : '해금'}</p>)}
          <p>첫 100% 수확 보상 · {crop.name} 씨앗 3개 {crop.bestQuality === 100 && '✓ 지급 완료'}</p>

        </section>
        <section className="catalog-record">
          <h3>내 최고 품질 기록</h3>
          <QualityRecord quality={crop.bestQuality} />
        </section>
        <section className="catalog-record">
          <h3>품질 100% 누적 보상 · {crops.filter(i => i.bestQuality === 100).length} / {crops.length}종</h3>
          <p>품종별 최고 기록을 기준으로 한 번씩 자동 지급해요. 의뢰 한도는 영구적으로 늘어나요.</p>
          {milestones.map(m => <div key={m.required} className="catalog-reward" data-earned={m.earned}>
            <strong>{m.required}종</strong>
            <span>{rewardText(m)}</span>
            <small>{m.earned ? '✓ 지급 완료' : '미달성'}</small>
          </div>)}
        </section>
      </article>
    </section>
  );
}
