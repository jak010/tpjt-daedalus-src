import type { HostGroup, HostView, Order } from '../../shared/types'

/** 이름순이면 이름으로 늘어놓고, 직접 정렬이면 저장된 순서를 그대로 쓴다. */
export const byOrder = <T>(items: T[], name: (item: T) => string, order?: Order): T[] =>
  order === 'manual' ? items : [...items].sort((a, b) => name(a).localeCompare(name(b)))

/** 호스트를 그룹별로 나눈다. 그룹이 없는 호스트는 언제나 마지막에 둔다. */
export function byGroup(hosts: HostView[], groups: HostGroup[], order?: Order): [string, HostView[]][] {
  const map = new Map<string, HostView[]>()
  for (const h of byOrder(hosts, (x) => x.label, order)) {
    const list = map.get(h.group ?? '')
    if (list) list.push(h)
    else map.set(h.group ?? '', [h])
  }
  const names = byOrder(groups.map((g) => g.name), (x) => x, order)
  return [...names, ''].flatMap((name): [string, HostView[]][] => (map.has(name) ? [[name, map.get(name)!]] : []))
}

/** id를 target의 바로 앞이나 뒤로 옮긴 순서 */
export function moved(ids: string[], id: string, target: string, after: boolean): string[] {
  if (id === target || !ids.includes(id) || !ids.includes(target)) return ids
  const rest = ids.filter((x) => x !== id)
  rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, id)
  return rest
}
