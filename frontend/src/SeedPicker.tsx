import { useState } from 'react';
import { cropSprites } from './cropSprites';
import type { SeedItem } from './FarmMenuPanel';

// 심을 수 있는 씨앗을 표시하고 사용자가 고른 품종을 부모 화면에 전달한다.
export function SeedPicker({ seeds, selection, disabled, onSelect }: {
  seeds: SeedItem[];
  selection: SeedItem;
  disabled: boolean;
  onSelect: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="seed-picker">
      <button type="button" className="farm-dropdown-toggle" aria-label="씨앗 선택"
        aria-expanded={open} aria-controls="farm-seed-options" disabled={disabled}
        onClick={() => setOpen(value => !value)}>
        <img src={cropSprites(selection.code).seed} alt="" />
        <strong>{selection.name} 씨앗</strong>
        <span className="menu-quantity">{selection.quantity}개</span>
        <span className="farm-dropdown-chevron" aria-hidden="true" />
      </button>
      <ul id="farm-seed-options" className="seed-picker-options" hidden={!open}>
        {seeds.map(seed => (
          <li key={seed.code}>
            <button type="button" aria-pressed={seed.code === selection.code} disabled={disabled}
              onClick={() => { onSelect(seed.code); setOpen(false); }}>
              <img src={cropSprites(seed.code).seed} alt="" />
              {seed.name} 씨앗 <span>{seed.quantity}개</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
