import { ArrowDownAZ, ChevronDown, GripVertical, Hand } from 'lucide-react'
import type { DragEvent, HTMLAttributes, KeyboardEvent } from 'react'
import { moveItem, setOrder, useApp } from '../store'
import { Popover } from '../ui'

/** 순서를 바꿀 수 있는 항목. 같은 kind와 scope 안에서만 옮긴다. */
export interface Sortable {
  kind: 'hosts' | 'groups'
  id: string
  scope: string
  /** 지금 화면에 보이는 순서 */
  siblings: string[]
}
let dragging: Sortable | undefined

export function OrderMenu() {
  const order = useApp((s) => s.order) ?? 'name'
  return (
    <Popover wide label="정렬 방식" trigger={<>{order === 'name' ? <ArrowDownAZ size={15} /> : <Hand size={15} />} {order === 'name' ? '이름순' : '직접 정렬'} <ChevronDown size={13} /></>}>
      {(close) => (
        <div className="menu" role="radiogroup" aria-label="호스트와 그룹 정렬 방식">
          <button role="radio" aria-checked={order === 'name'} onClick={() => (close(), setOrder('name'))}><ArrowDownAZ size={15} /> 이름순</button>
          <button role="radio" aria-checked={order === 'manual'} onClick={() => (close(), setOrder('manual'))}><Hand size={15} /> 직접 정렬 (끌어서 옮기기)</button>
        </div>
      )}
    </Popover>
  )
}

/** 끌기 시작하는 요소에 붙인다. */
export const dragItem = (item: Sortable | undefined): HTMLAttributes<HTMLElement> => item ? {
  draggable: true,
  onDragStart: (e: DragEvent<HTMLElement>) => {
    e.stopPropagation()
    dragging = item
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('application/x-daedalus-order', item.id)
  },
  onDragEnd: () => (dragging = undefined)
} : {}

/** 놓을 수 있는 요소에 붙인다. 카드는 좌우, 줄은 위아래 절반으로 앞뒤를 가른다. */
export function dropItem(item: Sortable | undefined, axis: 'x' | 'y'): HTMLAttributes<HTMLElement> {
  if (!item) return {}
  const accepts = (): boolean => dragging?.kind === item.kind && dragging.scope === item.scope && dragging.id !== item.id
  const isAfter = (e: DragEvent<HTMLElement>): boolean => {
    const r = e.currentTarget.getBoundingClientRect()
    return axis === 'x' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2
  }
  const clear = (el: HTMLElement): void => void delete el.dataset.drop
  return {
    onDragOver: (e) => {
      if (!accepts()) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      e.currentTarget.dataset.drop = `${axis}-${isAfter(e) ? 'after' : 'before'}`
    },
    onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && clear(e.currentTarget),
    onDrop: (e) => {
      clear(e.currentTarget)
      if (!accepts()) return
      e.preventDefault()
      void moveItem(item.kind, dragging!.id, item.id, isAfter(e))
      dragging = undefined
    }
  }
}

/** 옮길 수 있다는 표시이자, 화살표 키로 한 칸씩 옮기는 버튼 */
export function Grip({ item, label }: { item: Sortable | undefined; label: string }) {
  if (!item) return null
  const onKey = (e: KeyboardEvent): void => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
    if (!step) return
    e.preventDefault()
    const target = item.siblings[item.siblings.indexOf(item.id) + step]
    if (target) void moveItem(item.kind, item.id, target, step > 0)
  }
  return <button type="button" className="icon sort-grip" aria-label={`${label} 순서 바꾸기`} title="끌거나 화살표 키로 순서를 바꿉니다" onKeyDown={onKey}><GripVertical size={15} /></button>
}
