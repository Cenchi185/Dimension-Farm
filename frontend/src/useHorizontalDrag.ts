import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

// 드래그로 스크롤할 때 쓸 이벤트 처리와 드래그 상태를 제공한다.
export function useHorizontalDrag(vertical = false) {
  const [dragging, setDragging] = useState(false);
  const release = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);

  // 화면에서 요소가 사라지면 연결해 둔 드래그 이벤트를 정리한다.
  useEffect(() => () => { release.current?.(); }, []);

  // 누른 위치와 스크롤 시작점을 기록하고 이동·종료 이벤트를 연결한다.
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    release.current?.();
    suppressClick.current = false;
    const scroller = event.currentTarget;
    const canY = vertical && scroller.scrollHeight > scroller.clientHeight;
    if (scroller.scrollWidth <= scroller.clientWidth && !canY) return;
    const startY = event.clientY;
    const top = scroller.scrollTop;

    const { pointerId, clientX: startX } = event;
    const startScroll = scroller.scrollLeft;
    let moved = false;

    // 포인터가 움직인 거리만큼 스크롤 위치를 바꾼다.
    function move(pointer: globalThis.PointerEvent) {
      if (pointer.pointerId !== pointerId) return;
      if (pointer.buttons === 0 || !scroller.isConnected) {
        finish();
        return;
      }
      const distance = pointer.clientX - startX;
      if (!moved) {
        if (Math.abs(distance) < 6 && (!canY || Math.abs(pointer.clientY - startY) < 6)) return;
        moved = true;
        suppressClick.current = true;
        setDragging(true);
      }
      pointer.preventDefault();
      scroller.scrollLeft = startScroll - distance;
      if (canY) scroller.scrollTop = top + startY - pointer.clientY;
    }

    // 드래그 이벤트 연결을 해제하고 종료 상태를 정리한다.
    function finish(pointer?: Event) {
      if (pointer instanceof globalThis.PointerEvent && pointer.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      release.current = null;
      if (moved) setDragging(false);
    }

    release.current = finish;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
  }

  return {
    'data-dragging': dragging,
    onPointerDown: startDrag,
    onDragStart: (event: MouseEvent<HTMLDivElement>) => event.preventDefault(),
    onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
      if (!suppressClick.current || event.detail === 0) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
