import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { requestOrders, type Order } from './OrderBoard';
import type { Reservoir } from './FarmScene';
import { cropSprites } from './cropSprites';

export const farmMenus = [
  { id: 'shop', label: '상점' },
  { id: 'storage', label: '창고' },
  { id: 'orders', label: '주문서' },
  { id: 'collection', label: '도감' },
  { id: 'map', label: '차원 지도' },
] as const;

export type FarmMenu = (typeof farmMenus)[number]['id'];
type Stock = { code: string; name: string; quantity: number };
export type SeedItem = Stock & {
  cost: number; basePrice: number; unlocked: boolean; prerequisite: string | null; unlockQuality: number;
};
export type HarvestItem = Stock & { quality: number; unitPrice: number };

export const gear = {
  sprinkler: { name: '스프링클러', info: '주변 8칸 중 선호 수분 미만인 작물에 1 L씩 자동 급수 · 회수 가능' },
  quality: { name: '황금 비료', info: '수확 품질 +10%p · 최대 100%' },
  speed: { name: '새싹 비료', info: '남은 성장 속도 2배' },
};
export type Supply = { code: keyof typeof gear; packSize: number; cost: number; quantity: number };

// 구매·판매 수량을 입력하거나 버튼으로 조절하는 조작부를 표시한다.
function Quantity({ label, value, max, busy, change }: {
  label: string; value: number; max: number; busy: boolean; change: (n: number) => void;
}) {
  return <div className="quantity-control">
    <button aria-label={label + ' 감소'} disabled={busy || value <= 0} onClick={() => change(value - 1)}>−</button>
    <input type="number" min={0} max={max} disabled={busy} aria-label={label} value={value || ''} placeholder="0"
      onChange={e => change(Math.max(0, Math.min(max, Math.floor(Number(e.target.value)))))} />
    <button aria-label={label + ' 증가'} disabled={busy || value >= max} onClick={() => change(value + 1)}>+</button>
  </div>;
}

// 상품의 가격과 구매 수량을 표시하고 구매 버튼을 연결한다.
function Buy({ item, gold, busy, buy }: {
  item: SeedItem | Supply; gold: number; busy: boolean; buy: (item: SeedItem | Supply, n: number) => void;
}) {
  const [count, setCount] = useState(1);
  const label = 'name' in item ? item.name + ' 씨앗' : gear[item.code].name;
  const pack = 'packSize' in item ? item.packSize : 1;
  const unit = pack > 1 ? '묶음' : '개';
  const max = Math.min(999, Math.floor(gold / item.cost));
  const n = Math.min(max, count);
  return <>
    {pack > 1 && <small className="pack-summary">{n}묶음 · 총 {n * pack}개</small>}
    <div className="buy-line">
    <Quantity label={label + ' 구매 수량'} value={n} max={max} busy={busy} change={setCount} />
    <button disabled={busy || !n} aria-label={label + ' ' + n + unit + ' 구매'} onClick={() => buy(item, n)}>
      {max ? n * item.cost + ' G 구매' : '골드 부족'}
    </button>
    </div>
  </>;
}

// 상점과 파종 메뉴에서 같은 수락 대기 의뢰를 보여 준다. 화면이 숨겨진 동안에는 조회를 쉬어 간다.
export function useWaitingOrders(enabled: boolean) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [failed, setFailed] = useState(false);
  // 메뉴가 활성화된 동안 수락 대기 의뢰를 조회한다.
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: number;
    let loading = false;
    // 수락 대기 의뢰 표시를 위해 서버에서 주문서 목록을 다시 조회한다.
    async function refresh() {
      if (loading || controller.signal.aborted || document.hidden) return;
      clearTimeout(timer);
      loading = true;
      try {
        const board = await requestOrders('', controller.signal);
        if (controller.signal.aborted) return;
        setOrders(board.orders.filter(order => !order.accepted));
        setFailed(false);
        if (board.secondsUntilNext != null) timer = window.setTimeout(refresh, Math.max(1, board.secondsUntilNext) * 1000);
      } catch {
        if (controller.signal.aborted) return;
        setFailed(true);
        setOrders([]);
        timer = window.setTimeout(refresh, 15000);
      } finally { loading = false; }
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [enabled]);
  return { orders, failed };
}

// 씨앗 정보와 해당 품종을 요구하는 의뢰를 함께 표시한다.
export function SeedCard({ seed, orders, children, planting = false, dragging = false }: {
  seed: SeedItem; orders: Order[]; children: ReactNode; planting?: boolean; dragging?: boolean;
}) {
  const card = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const open = show && !dragging && orders.length > 0;
  const id = (planting ? 'plant-orders-' : 'seed-orders-') + seed.code;
  // 씨앗 목록을 드래그하기 시작하면 의뢰 상세 창을 닫는다.
  useEffect(() => { if (dragging) setShow(false); }, [dragging]);
  // 해당 씨앗의 의뢰 상세 창을 열도록 표시 상태를 갱신한다.
  function reveal() {
    clearTimeout(closeTimer.current);
    if (orders.length && !dragging) setShow(true);
  }
  // 마우스가 떠났을 때 의뢰 상세 창의 표시 상태를 정리한다.
  function leave() {
    closeTimer.current = window.setTimeout(() => setShow(false), 150);
  }
  // 씨앗 카드가 사라지면 창을 닫는 예약을 취소한다.
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  // 의뢰 상세 창을 열면 위치를 계산하고 화면 변화에 맞춰 조정한다.
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = card.current!;
    const box = popup.current!;
    // 씨앗 카드와 화면 경계를 기준으로 의뢰 상세 창의 위치를 정한다.
    function place() {
      const rect = anchor.getBoundingClientRect();
      const panel = anchor.closest('.panel, .farm-seed-strip')!.getBoundingClientRect();
      if (rect.right <= panel.left || rect.left >= panel.right) { setShow(false); return; }
      if (rect.bottom < Math.max(0, panel.top) || rect.top > Math.min(innerHeight, panel.bottom)) {
        setShow(false);
        return;
      }
      const width = box.offsetWidth;
      const right = rect.right + 10;
      const left = rect.left - width - 10;
      const stacked = planting || right + width > innerWidth - 8 && left < 8;
      const x = planting ? Math.max(8, Math.min(rect.left, innerWidth - width - 8)) : right + width <= innerWidth - 8 ? right : left >= 8 ? left : innerWidth - width - 8;
      const below = innerHeight - rect.bottom;
      const above = rect.top;
      box.style.maxHeight = stacked ? Math.max(100, Math.max(above, below) - 18) + 'px' : 'min(65vh, 440px)';
      const y = stacked && below >= above ? rect.bottom + 6 : stacked ? rect.top - box.offsetHeight - 6 : rect.top;
      box.style.left = x + 'px';
      box.style.top = Math.max(8, Math.min(y, innerHeight - box.offsetHeight - 8)) + 'px';
    }
    // 창 바깥에서 발생한 입력을 확인해 의뢰 상세 창을 닫는다.
    function dismiss(e: Event) {
      if (!anchor.contains(e.target as Node) && !box.contains(e.target as Node)) setShow(false);
    }
    // Escape 키로 의뢰 상세 창을 닫는다.
    function escape(e: KeyboardEvent) { if (e.key === 'Escape') setShow(false); }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open, orders, planting]);

  return <div ref={card} className={planting ? 'plant-seed-card' : 'menu-item shop-item purchase-card'}
    onMouseEnter={reveal} onMouseLeave={leave}
    onFocus={planting ? reveal : undefined} onBlur={planting ? leave : undefined}>
    {!planting && <>
    <img src={cropSprites(seed.code).seed} alt="" />
    <div>
      <strong>{seed.name} 씨앗</strong>
      {orders.length > 0 && <button type="button" className="seed-order-badge"
        aria-label={seed.name + ' 수락 대기 의뢰 ' + orders.length + '건'} aria-expanded={open}
        aria-controls={open ? id : undefined} onFocus={reveal} onBlur={leave} onClick={reveal}>
        <img src="/farm/menu-orders.png" alt="" />의뢰 {orders.length}
      </button>}
      <p>{seed.cost} G · 보유 {seed.quantity}개</p>
      <p>{seed.unlocked ? `판매 ${seed.basePrice}~${seed.basePrice + 5} G` : `${seed.prerequisite} ${seed.unlockQuality}% 이상 수확`}</p>
    </div>
    </>}
    {children}
    {open && createPortal(<div ref={popup} id={id} className="seed-order-popup" role="region" tabIndex={0}
      aria-label={seed.name + ' 의뢰 내역'} onMouseEnter={reveal} onMouseLeave={leave} onFocus={reveal} onBlur={leave}>
      <strong>{seed.name} · 수락 대기 {orders.length}건</strong>
      {orders.map(order => <section key={order.id}>
        <div><strong>{order.title}</strong><b>{order.rewardGold.toLocaleString()} G</b></div>
        {order.items.map(i => <p key={i.code} data-match={i.code === seed.code}>
          <img src={cropSprites(i.code).harvest} alt="" />{i.name} {i.quantity}개
          <span>{i.minQuality ? `품질 ${i.minQuality}% 이상` : '품질 무관'}</span>
        </p>)}
      </section>)}
      <small>기본 의뢰금 · 납품 품질에 따라 추가 지급</small>
    </div>, document.body)}
  </div>;
}

// 품질별로 판매 수량을 선택하고 선택한 수확물을 판매 요청에 전달한다.
function Market({ items, busy, sell }: {
  items: HarvestItem[]; busy: boolean; sell: (items: HarvestItem[]) => Promise<boolean>;
}) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  // 같은 품종도 품질별로 수량을 기억할 수 있도록 품종 코드와 품질로 키를 만든다.
  const key = (item: HarvestItem) => item.code + '-' + item.quality;
  // 창고 보유량을 넘지 않는 판매 수량을 반환한다.
  const amount = (item: HarvestItem) => Math.min(counts[key(item)] ?? 0, item.quantity);
  const chosen = items.filter(amount).map(item => ({ ...item, quantity: amount(item) }));
  const total = chosen.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const count = chosen.reduce((sum, item) => sum + item.quantity, 0);
  if (!items.length) return <p className="menu-empty">판매할 수확물이 없어요.</p>;
  return <div className="market">
    <p>품질 20점마다 +1 G · 주문 납품 시 추가 보상</p>
    <div className="trade-buttons">
      <button disabled={busy} onClick={() => setCounts(Object.fromEntries(items.map(i => [key(i), i.quantity])))}>전체 선택</button>
      <button disabled={busy || !count} onClick={() => setCounts({})}>선택 해제</button>
    </div>
    <div className="market-list">
      {items.map(item => <div className="market-row" key={key(item)}>
        <img src={cropSprites(item.code).harvest} alt="" />
        <span><strong>{item.name} · {item.quality}%</strong><br />개당 {item.unitPrice} G · 보유 {item.quantity}개</span>
        <Quantity label={item.name + ' ' + item.quality + '% 판매 수량'} value={amount(item)} max={item.quantity}
          busy={busy} change={n => setCounts({ ...counts, [key(item)]: n })} />
      </div>)}
    </div>
    <div className="trade-buttons">
      <button disabled={busy || !count} onClick={async () => {
        if (window.confirm('선택한 수확물 ' + count + '개를 ' + total + ' G에 판매할까요?') && await sell(chosen)) setCounts({});
      }}>{count}개 판매 · 예상 {total.toLocaleString()} G</button>
    </div>
  </div>;
}

// 한 품종의 수확물을 묶어 품질별 보유량을 펼쳐 볼 수 있게 한다.
function HarvestGroup({ items }: { items: HarvestItem[] }) {
  const [open, setOpen] = useState(false);
  const { code, name } = items[0];
  const listId = `harvest-quality-${code}`;
  const quantity = items.reduce((total, item) => total + item.quantity, 0);
  return (
    <div className="harvest-group">
      <button type="button" className="farm-dropdown-toggle" aria-expanded={open} aria-controls={listId}
        onClick={() => setOpen(value => !value)}>
        <img src={cropSprites(code).harvest} alt="" />
        <strong>{name}</strong>
        <span className="menu-quantity">{quantity}개</span>
        <span className="farm-dropdown-chevron" aria-hidden="true" />
      </button>
      <ul id={listId} className="harvest-quality-list" hidden={!open}>
        {items.map(item => (
          <li key={item.quality}><span>품질 {item.quality}/100</span><strong>{item.quantity}개</strong></li>
        ))}
      </ul>
    </div>
  );
}

// 선택한 메뉴에 맞게 상점 또는 창고 등 농장 패널을 구성한다.
export function FarmMenuPanel({
  menu, waiting, seeds, harvests, gold, onSell, onBuy, buyingDisabled, purchaseStatus,
  supplies, verticalPrice, expansionPrice, width, height, onExpand, reservoir, onExpandReservoir,
}: {
  menu: FarmMenu;
  waiting: ReturnType<typeof useWaitingOrders>;
  seeds: SeedItem[];
  harvests: HarvestItem[];
  gold: number;
  onSell: (items: HarvestItem[]) => Promise<boolean>;
  onBuy: (item: SeedItem | Supply, count: number) => void;
  supplies: Supply[];
  verticalPrice: number | null;
  buyingDisabled: boolean;
  purchaseStatus: string;
  expansionPrice: number | null;
  width: number;
  height: number;
  onExpand: (vertical: boolean) => void;
  reservoir: Reservoir;
  onExpandReservoir: () => void;
}) {
  const [selling, setSelling] = useState(false);
  const { orders, failed } = waiting;
  const harvestGroups = new Map<string, HarvestItem[]>();
  for (const item of harvests) {
    const group = harvestGroups.get(item.code);
    if (group) group.push(item);
    else harvestGroups.set(item.code, [item]);
  }
  const label = farmMenus.find(item => item.id === menu)?.label;
  return (
    <section aria-labelledby="farm-menu-heading">
      <h2 id="farm-menu-heading" className="menu-heading">
        <img src={`/farm/menu-${menu}.png`} alt="" />{label}
      </h2>
      {menu === 'shop' && (
        <>
          <div className="shop-balance"><span className="gold-amount"><img src="/farm/gold.png" alt="" />보유 골드</span><strong>{gold.toLocaleString('ko-KR')} G</strong></div>
          <div className="trade-buttons">
            <button aria-pressed={!selling} onClick={() => setSelling(false)}>구매 · 확장</button>
            <button aria-pressed={selling} onClick={() => setSelling(true)}>수확물 판매</button>
          </div>
          {purchaseStatus && <p className="purchase-status" role="status">{purchaseStatus}</p>}
          {selling ? <Market items={harvests} busy={buyingDisabled} sell={onSell} /> : <>
          <h3 className="storage-heading">장비 · 비료</h3>
          <div className="shop-items">
            {supplies.map(item => <div className="menu-item shop-item purchase-card" key={item.code}>
              <img src={`/farm/${item.code}.svg`} alt="" />
              <div><strong>{gear[item.code].name}</strong><p>{item.packSize > 1 && item.packSize + '개 묶음 '}{item.cost} G · 보유 {item.quantity}개</p></div>
              <p className="supply-info">{gear[item.code].info}</p>
              <Buy item={item} gold={gold} busy={buyingDisabled} buy={onBuy} />
            </div>)}
          </div>
          <h3 className="storage-heading">씨앗</h3>
          <div className="shop-items">
            {failed && <small role="status">의뢰 정보를 불러오지 못해 다시 확인 중이에요.</small>}
            {seeds.map(seed => (
              <SeedCard key={seed.code} seed={seed} orders={orders.filter(o => o.items.some(i => i.code === seed.code))}>
                {seed.unlocked ? <Buy item={seed} gold={gold} busy={buyingDisabled} buy={onBuy} /> : <small>잠김</small>}
              </SeedCard>
            ))}
          </div>

          <h3 className="storage-heading">밭 확장</h3>
          <div className="menu-item shop-item">
            <img src="/farm/dirt.png" alt="" />
            <div><strong>현재 {width}×{height}</strong>
              <p>{expansionPrice == null ? '최대 너비에 도달했어요.' : `오른쪽에 ${height}칸 추가`}</p>
            </div>
            {expansionPrice != null && (
              <button type="button" onClick={() => onExpand(false)} disabled={buyingDisabled || gold < expansionPrice}
                aria-label={`밭 확장, ${expansionPrice} 골드`}>{expansionPrice} G 확장</button>
            )}
          </div>
          <div className="menu-item shop-item">
            <img src="/farm/dirt.png" alt="" />
            <div><strong>세로 확장</strong><p>{verticalPrice == null ? '최대 높이' : `아래에 ${width}칸 추가`}</p></div>
            {verticalPrice != null && <button disabled={buyingDisabled || gold < verticalPrice}
              onClick={() => onExpand(true)}>{verticalPrice} G 확장</button>}
          </div>
          {reservoir && (
            <>
              <h3 className="storage-heading">저수지 확장</h3>
              <div className="menu-item shop-item">
                <img src="/farm/weather/rain.png" alt="" />
                <div>
                  <strong>{Number(reservoir.waterAmount.toFixed(1))} / {reservoir.capacity} L</strong>
                  <p>{reservoir.nextCapacity == null
                    ? '최대 용량에 도달했어요.'
                    : `확장 후 ${reservoir.nextCapacity} L`}</p>
                </div>
                {reservoir.expansionPrice != null && (
                  <button type="button" onClick={onExpandReservoir}
                    disabled={buyingDisabled || gold < reservoir.expansionPrice}
                    aria-label={`저수지 확장, ${reservoir.expansionPrice} 골드`}>{reservoir.expansionPrice} G 확장</button>
                )}
              </div>
            </>
          )}
          </>}
        </>
      )}
      {menu === 'storage' && (
        <>
          {supplies.map(i => <div className="menu-item" key={i.code}>
            <img src={`/farm/${i.code}.svg`} alt="" /><strong>{gear[i.code].name}</strong>
            <span className="menu-quantity">{i.quantity}개</span></div>)}
          {seeds.map(seed => (
            <div className="menu-item" key={seed.code}>
              <img src={cropSprites(seed.code).seed} alt="" />
              <strong>{seed.name} 씨앗</strong><span className="menu-quantity">{seed.quantity}개</span>
            </div>
          ))}
          <h3 className="storage-heading">수확물</h3>
          {harvestGroups.size === 0 && <p className="menu-empty">보관 중인 수확물이 없습니다.</p>}
          {[...harvestGroups].map(([code, items]) => <HarvestGroup key={code} items={items} />)}
        </>
      )}
    </section>
  );
}
