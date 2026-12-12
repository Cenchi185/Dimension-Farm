import { apiFetch } from './auth';
import { useEffect, useRef, useState } from 'react';
import { QualityGauge } from './QualityGauge';
import { cropSprites } from './cropSprites';

type DeliveryBatch = { quality: number; quantity: number; bonusPerUnit: number };
type DeliveryItem = { code: string; quality: number; quantity: number };
type DeliveryRequest = { items: DeliveryItem[] } | { mode: 'highest' | 'lowest' };

type OrderItem = {
  code: string;
  name: string;
  quantity: number;
  minQuality: number;
  eligibleQuantity: number;
  batches: DeliveryBatch[];
};

export type Order = {
  id: number;
  title: string;
  description: string;
  accepted: boolean;
  rewardGold: number;
  items: OrderItem[];
  autoReward: { lowestBonus: number; highestBonus: number } | null;
};

type OrderBoardData = {
  orders: Order[];
  capacity: number;
  secondsUntilNext: number | null;
  gold: number;
  payout: { title: string; gold: number; bonusGold: number } | null;
};
type Action = 'accept' | 'abandon' | 'deliver';

// 의뢰 조회나 수락·포기·납품 요청을 보내고 갱신된 주문서를 반환한다.
export async function requestOrders(path = '', signal?: AbortSignal, request?: DeliveryRequest): Promise<OrderBoardData> {
  const result = await apiFetch(`/api/farm/orders${path}`, {
    signal,
    method: path ? 'POST' : 'GET',
    cache: 'no-store',
    headers: request ? { 'Content-Type': 'application/json' } : undefined,
    body: request ? JSON.stringify(request) : undefined,
  });
  if (!result.ok) throw new Error(`Order API: ${result.status}`);
  return result.json();
}

// 골드 금액을 화면에 표시할 문자열로 바꾼다.
function gold(amount: number) {
  return `${amount.toLocaleString('ko-KR')} G`;
}

// 남은 초를 의뢰 도착까지의 시간으로 표시한다.
function countdown(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// 의뢰 한 건의 조건과 보상을 표시하고 선택한 납품 방식을 부모 화면에 전달한다.
function OrderCard({ order, disabled, onAction }: {
  order: Order;
  disabled: boolean;
  onAction: (order: Order, action: Action, request?: DeliveryRequest) => void;
}) {
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const delivery: DeliveryItem[] = [];
  const selectedPerCrop = new Map<string, number>();
  let bonus = 0;

  for (const item of order.items) {
    let selected = 0;
    for (const batch of item.batches) {
      if (batch.quality < item.minQuality) continue;
      const key = `${item.code}-${batch.quality}`;
      const quantity = Math.min(chosen[key] ?? 0, batch.quantity, item.quantity - selected);
      if (quantity <= 0) continue;
      delivery.push({ code: item.code, quality: batch.quality, quantity });
      selected += quantity;
      bonus += quantity * batch.bonusPerUnit;
    }
    selectedPerCrop.set(item.code, selected);
  }

  const ready = order.items.length > 0 && order.items.every(item => selectedPerCrop.get(item.code) === item.quantity);
  const autoReward = order.autoReward;
  const quantities = new Map(delivery.map(item => [`${item.code}-${item.quality}`, item.quantity]));

  return (
    <article className="panel order-card">
      <header className="order-card-heading">
        <h2>{order.title}</h2>
        {order.accepted && <span className="order-accepted">수락함</span>}
      </header>
      <p className="order-description">{order.description}</p>
      <ul className="order-items" aria-label="요구 작물">
        {order.items.map(item => (
          <li key={item.code}>
            <img src={cropSprites(item.code).harvest} alt="" />
            <span><strong>{item.name} {item.quantity}개</strong>
              <small>{item.minQuality === 0 ? '품질 제한 없음' : `품질 ${item.minQuality} 이상`}</small>
            </span>
            <span className="order-stock" data-ready={item.eligibleQuantity >= item.quantity}>
              {item.minQuality === 0 ? '보유' : '조건 충족'} {item.eligibleQuantity}개
            </span>
          </li>
        ))}
      </ul>
      {order.accepted && (
        <div className="delivery-selection">
          <h3>창고에서 납품할 작물 선택</h3>
          {order.items.map(item => {
            const selected = selectedPerCrop.get(item.code) ?? 0;
            const complete = selected === item.quantity;
            const showAll = !complete || Boolean(expanded[item.code]);
            const visibleBatches = showAll ? item.batches : item.batches.filter(batch =>
              quantities.has(`${item.code}-${batch.quality}`));
            return (
              <fieldset className="delivery-crop" key={item.code}>
                <legend>{item.name} · 선택 {selected}/{item.quantity}개</legend>
                {complete && item.batches.some(batch => !quantities.has(`${item.code}-${batch.quality}`)) && (
                  <button className="delivery-expand" type="button" aria-expanded={showAll}
                    onClick={() => setExpanded(current => ({ ...current, [item.code]: !showAll }))}>
                    {showAll ? '선택 항목만 보기' : '다른 품질 보기'}
                  </button>
                )}
                {item.batches.length === 0 && <p className="menu-empty">창고에 보관 중인 작물이 없어요.</p>}
                {visibleBatches.map(batch => {
                  const key = `${item.code}-${batch.quality}`;
                  const quantity = quantities.get(key) ?? 0;
                  const eligible = batch.quality >= item.minQuality;
                  const label = `${item.name} 품질 ${batch.quality}`;
                  return (
                    <div className="delivery-batch" key={key} data-selected={quantity > 0}>
                      <span>
                        <strong>품질 {batch.quality}</strong>
                        <small>보유 {batch.quantity}개{!eligible && ' · 최소 품질 미달'}</small>
                      </span>
                      <QualityGauge quality={batch.quality} label={`${label} 게이지`} />
                      {eligible && (
                        <div className="delivery-stepper" aria-label={label}>
                          <button type="button" aria-label={`${label} 선택 빼기`}
                            disabled={disabled || quantity === 0}
                            onClick={() => {
                              setExpanded(current => ({ ...current, [item.code]: false }));
                              setChosen(current => ({ ...current, [key]: quantity - 1 }));
                            }}>−</button>
                          <output aria-label={`${label} 선택 수량`}>{quantity}</output>
                          <button type="button" aria-label={`${label} 선택 추가`}
                            disabled={disabled || selected === item.quantity || quantity === batch.quantity}
                            onClick={() => setChosen(current => ({ ...current, [key]: quantity + 1 }))}>+</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            );
          })}
        </div>
      )}
      <div className="order-card-payment">
        <span>기본 보상 <strong>{gold(order.rewardGold)}</strong></span>
        {order.accepted && <span>선택 품질 보너스 <strong>+{gold(bonus)}</strong></span>}
      </div>
      {autoReward && (
        <p className="order-auto-reward">
          최고 품질 보너스 <strong>+{gold(autoReward.highestBonus)}</strong>
          <span> · 낮은 품질 자동 납품보다 <strong>+{gold(autoReward.highestBonus - autoReward.lowestBonus)}</strong></span>
        </p>
      )}
      <div className="order-actions">
        {order.accepted ? (
          <button type="button" disabled={disabled || !ready} onClick={() => onAction(order, 'deliver', { items: delivery })}>
            납품 · {gold(order.rewardGold + bonus)}
          </button>
        ) : <button type="button" disabled={disabled} onClick={() => onAction(order, 'accept')}>수락</button>}
        {order.accepted && (
          <div className="order-auto-actions" aria-label="자동 납품">
            <button type="button" disabled={disabled || !autoReward}
              onClick={() => onAction(order, 'deliver', { mode: 'highest' })}>
              최고 품질 자동 납품{autoReward && ` · ${gold(order.rewardGold + autoReward.highestBonus)}`}
            </button>
            <button type="button" disabled={disabled || !autoReward}
              onClick={() => onAction(order, 'deliver', { mode: 'lowest' })}>
              낮은 품질 자동 납품{autoReward && ` · ${gold(order.rewardGold + autoReward.lowestBonus)}`}
            </button>
          </div>
        )}
        <button type="button" className="order-abandon" disabled={disabled}
          onClick={() => onAction(order, 'abandon')}>포기</button>
      </div>
    </article>
  );
}

// 주문서 목록과 처리 상태를 관리하고 의뢰별 버튼을 서버 요청에 연결한다.
export function OrderBoard({ onDelivered }: { onDelivered: () => void }) {
  const [snapshot, setSnapshot] = useState<{ board: OrderBoardData; deadline: number | null } | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [abandonTarget, setAbandonTarget] = useState<Order | null>(null);
  const confirmation = useRef<HTMLDialogElement>(null);

  // 포기할 의뢰가 선택되면 확인창을 열고 선택이 해제되면 닫는다.
  useEffect(() => {
    const dialog = confirmation.current;
    if (!dialog) return;
    if (abandonTarget && !dialog.open) dialog.showModal();
    if (!abandonTarget && dialog.open) dialog.close();
  }, [abandonTarget]);

  // 서버가 알려 준 남은 시간을 기준으로 마감 시각을 잡는다. 보관 한도에 도달하면 카운트다운을 멈춘다.
  function display(board: OrderBoardData) {
    const seconds = board.secondsUntilNext;
    setSnapshot({ board, deadline: seconds === null ? null : performance.now() + seconds * 1000 });
    setRemaining(seconds);
  }

  // 주문서를 열어 두는 동안 서버 목록과 남은 시간을 갱신한다.
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    // 서버에서 최신 주문서를 받아 목록과 다음 의뢰 도착 시간을 갱신한다.
    async function refresh() {
      try {
        const board = await requestOrders('', controller.signal);
        if (!controller.signal.aborted) display(board);
      } catch {
        if (!controller.signal.aborted) setError('주문서를 불러오지 못했어요.');
      }
    }
    if (!snapshot) {
      if (!error) void refresh();
      return () => controller.abort();
    }
    const deadline = snapshot.deadline;
    if (deadline === null || error) return;
    // 의뢰 도착 예정 시각과 현재 시각을 비교해 남은 시간을 갱신한다.
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) {
        window.clearInterval(timer);
        void refresh();
      }
    };
    const timer = window.setInterval(tick, 250);
    tick();
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [snapshot, busy, error, reload]);

  // 의뢰 버튼의 동작을 서버에 보내고, 납품이 끝나면 보상을 표시하고 농장 정보도 다시 읽는다.
  async function act(order: Order, action: Action, request?: DeliveryRequest) {
    if (busy || error) return;
    setBusy(true);
    setMessage('');
    try {
      const updated = await requestOrders(`/${order.id}/${action}`, undefined, request);
      display(updated);
      if (updated.payout) {
        const { payout } = updated;
        const bonus = payout.bonusGold > 0 ? ` · 품질 보너스 ${gold(payout.bonusGold)} 포함` : '';
        setMessage(`납품 완료 · ${payout.title} · ${gold(payout.gold)} 획득${bonus}`);
        onDelivered();
      } else {
        setMessage(action === 'accept' ? `'${order.title}' 의뢰를 수락했어요.` : '의뢰를 포기했어요.');
      }
    } catch {
      setError('의뢰를 처리하지 못했어요. 주문서를 다시 불러와 주세요.');
    } finally {
      setBusy(false);
    }
  }

  const board = snapshot?.board;
  const actionsDisabled = busy || Boolean(error);
  return (
    <section id="farm-panel" className="order-board" aria-label="주문서" aria-busy={busy}>
      {board && (
        <header className="order-board-status">
          <div className="order-board-balances">
            <strong>의뢰 {board.orders.length}/{board.capacity}</strong>
            <span className="gold-amount"><img src="/farm/gold.png" alt="" />보유 골드 {gold(board.gold)}</span>
          </div>
          <span>{remaining === null ? '주문서가 가득 차 새 의뢰 대기 중' : `다음 의뢰까지 ${countdown(remaining)}`}</span>
        </header>
      )}
      {error && <div className="panel" role="alert">{error}{' '}
        <button type="button" onClick={() => { setSnapshot(null); setError(''); setReload(value => value + 1); }}>다시 불러오기</button>
      </div>}
      {message && <p className="order-feedback" role="status">{message}</p>}
      {!board && !error && <p role="status">주문서를 불러오는 중이에요.</p>}
      {board?.orders.length === 0 && <p className="panel">올라온 의뢰가 없어요.</p>}
      <div className="order-list">
        {board?.orders.map(order => (
          <OrderCard key={order.id} order={order} disabled={actionsDisabled}
            onAction={(target, action, request) => {
              if (action === 'abandon') setAbandonTarget(target);
              else void act(target, action, request);
            }} />
        ))}
      </div>
      <dialog ref={confirmation} className="order-confirm" aria-labelledby="order-confirm-title"
        aria-describedby="order-confirm-description"
        onCancel={event => { event.preventDefault(); setAbandonTarget(null); }}>
        <h2 id="order-confirm-title">의뢰를 포기할까요?</h2>
        <p id="order-confirm-description">‘{abandonTarget?.title}’ 의뢰가 주문서에서 사라져요.</p>
        <div className="order-actions">
          <button type="button" autoFocus onClick={() => setAbandonTarget(null)}>취소</button>
          <button type="button" className="order-abandon" disabled={actionsDisabled}
            onClick={() => {
              setAbandonTarget(null);
              if (abandonTarget) void act(abandonTarget, 'abandon');
            }}>포기하기</button>
        </div>
      </dialog>
    </section>
  );
}
