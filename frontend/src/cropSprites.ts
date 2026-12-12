type CropSprites = {
  seed: string;
  planted: string;
  sprout: string;
  growing: string;
  mature: string;
  harvest: string;
};

const wheat: CropSprites = {
  seed: '/farm/seeds.png',
  planted: '/farm/seeds.png',
  sprout: '/farm/sprout.png',
  growing: '/farm/sprout.png',
  mature: '/farm/wheat.png',
  harvest: '/farm/wheat.png',
};

// 한 품종의 이미지 폴더에서 씨앗·성장 단계·수확물의 파일 경로를 만든다.
function cropSpritesIn(folder: string): CropSprites {
  const path = `/farm/crops/${folder}`;
  return {
    seed: `${path}/seed.png`,
    planted: `${path}/planted.png`,
    sprout: `${path}/sprout.png`,
    growing: `${path}/growing.png`,
    mature: `${path}/mature.png`,
    harvest: `${path}/harvest.png`,
  };
}

const spritesByCrop = new Map<string, CropSprites>([
  ['WHEAT', wheat],
  ['CORN', cropSpritesIn('corn')],
  ['TURNIP', cropSpritesIn('turnip')],
  ['PUMPKIN', cropSpritesIn('pumpkin')],
  ['CARROT', cropSpritesIn('carrot')],
  ['TOMATO', cropSpritesIn('tomato')],
  ['STRAWBERRY', cropSpritesIn('strawberry')],
  ['EGGPLANT', cropSpritesIn('eggplant')],
  ['ONION', cropSpritesIn('onion')],
  ['SUNFLOWER', cropSpritesIn('sunflower')],
]);

// 품종 코드에 맞는 이미지 묶음을 선택한다.
export function cropSprites(code: string | null): CropSprites {
  return (code && spritesByCrop.get(code)) || {
    ...wheat,
    mature: wheat.sprout,
    harvest: wheat.sprout,
  };
}

// 서버가 확정한 성숙 여부와 성장률로 화면에 표시할 단계만 고른다. 실제 성장 계산은 서버에서 담당한다.
export function cropStage(code: string | null, progress: number, grown: boolean) {
  const sprites = cropSprites(code);
  if (grown) return { label: '수확 가능', image: sprites.mature };
  if (progress < 30) return { label: '발아 중', image: sprites.planted };
  if (progress < 70) return { label: '새싹 성장 중', image: sprites.sprout };
  return { label: '성숙 중', image: sprites.growing };
}
