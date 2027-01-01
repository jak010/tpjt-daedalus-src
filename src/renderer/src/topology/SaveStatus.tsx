import { Check, CircleAlert, LoaderCircle } from 'lucide-react'
import type { Topology } from '../../../shared/types'
import { putTopology, useApp, usePick } from '../store'

/** 시각. 오늘이 아니면 날짜까지 적는다. */
export function when(at: number, today = ''): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString('ko', { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? today + time : `${date.toLocaleDateString('ko', { year: 'numeric', month: 'long', day: 'numeric' })} ${time}`
}

/** 편집 중인 그림이 파일에 저장됐는지 보여준다. 저장에 실패하면 다시 저장할 때까지 남는다. */
export function SaveStatus({ topology }: { topology: Topology }) {
  const { saves, unsaved, mac } = usePick('saves', 'unsaved', 'mac')
  const save = saves[topology.id]
  const state = unsaved === topology.id ? 'saving' : save?.state ?? 'saved'
  const at = save?.at ?? topology.updatedAt // 이번에 저장한 적이 없으면 파일에서 읽은 시각
  const retry = (): void => {
    const latest = useApp.getState().topologies.find((t) => t.id === topology.id)
    if (latest) putTopology(latest, false)
  }
  return (
    <span className="save-status" data-state={state}>
      <span role="status" aria-label="저장 상태" title={state === 'failed' ? '파일에 저장하지 못했습니다. 앱을 끄면 바뀐 내용이 사라질 수 있습니다.' : `고치면 자동으로 저장합니다. ${mac ? '⌘S' : 'Ctrl+S'}를 누르면 바로 저장합니다.`}>
        {state === 'saving' ? <><LoaderCircle size={14} /> 저장 중</>
          : state === 'failed' ? <><CircleAlert size={14} /> 저장 안 됨</>
          : <><Check size={14} /> 저장됨{at > 0 && ` ${when(at)}`}</>}
      </span>
      {state === 'failed' && <button onClick={retry}>다시 저장</button>}
    </span>
  )
}
