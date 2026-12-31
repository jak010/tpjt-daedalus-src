import { useEffect, useState } from 'react'
import { PRESETS, type Color } from '../../shared/types'

export const colorHex = (color: Color): string => PRESETS[color]?.[1] ?? color
/** 프리셋이 아닌 색만 중복 없이 추린다. */
export const customColors = (colors: (Color | undefined)[]): Color[] =>
  [...new Set(colors)].filter((c): c is Color => !!c && !(c in PRESETS))

/** live: 색상판을 끄는 도중처럼 연달아 들어오는 변경 */
export function ColorPicker({ label, value, used = [], onChange }: {
  label: string
  value?: Color
  used?: Color[]
  onChange(color: Color, live: boolean): void
}) {
  const hex = value ? colorHex(value) : '#888888'
  const [text, setText] = useState(hex)
  useEffect(() => setText(value ? hex : ''), [value])
  const swatch = (color: Color, name: string) => (
    <button key={color} type="button" role="radio" aria-checked={color === value} aria-label={name} title={name} style={{ background: colorHex(color) }} onClick={() => onChange(color, false)} />
  )
  return (
    <div className="field">
      <span>{label}</span>
      <div className="swatches" role="radiogroup" aria-label={label}>
        {Object.entries(PRESETS).map(([color, [name]]) => swatch(color, name))}
        {used.map((color) => swatch(color, `사용 중인 색 ${color}`))}
      </div>
      <div className="custom-color">
        <input type="color" aria-label="직접 고르기" title="직접 고르기" value={hex} onChange={(e) => onChange(e.target.value, true)} />
        <input
          aria-label="색상 코드" placeholder="#6ea3f2" spellCheck={false} maxLength={7} value={text}
          onChange={(e) => {
            setText(e.target.value)
            const m = /^#?([0-9a-f]{6})$/i.exec(e.target.value.trim())
            if (m) onChange(`#${m[1].toLowerCase()}`, true)
          }}
          onBlur={() => setText(value ? hex : '')}
        />
      </div>
    </div>
  )
}

/** 메모 글자색. 평소에는 현재 색만 보여주고, 누르면 색상표를 펼친다. */
export function MemoColor({ value, used, onChange }: { value?: Color; used: Color[]; onChange(color?: Color): void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="memo-color">
      <button type="button" className="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="swatch" style={{ background: value ? colorHex(value) : 'var(--memo)' }} /> 메모 글자색
      </button>
      {value && <button type="button" className="link" onClick={() => onChange(undefined)}>기본색으로</button>}
      {open && <ColorPicker label="메모 글자색" value={value} used={used} onChange={onChange} />}
    </div>
  )
}
/** 고른 색이 없으면 화면마다 정해 둔 기본색을 쓴다. */
export const memoStyle = (color?: Color): { color: string } | undefined => (color ? { color: colorHex(color) } : undefined)
