/**
 * dsh-workflow-lite — 一页收导入的东西：把包或浏览器里的链接拖到、粘贴到带 `data-wl-file-drop` 的区域里，
 * 交给这一页的导入（{@link useImportReceiver}）。这块区域自己收，宿主不插手。
 *
 * 宿主在 `document` 上（冒泡阶段）听所有带文件的拖动：盖上整页的「文件或图片拖动到此处即可添加」，
 * 放下去就当对话附件加进去，并且靠它自己的 dragenter / dragleave 计数收起那层；页面上开着模态框时它让开不管。
 * 收文件的区域都在工作流中心（模态框）里，但不靠这一条：我们在区域里 `stopPropagation` 的话，
 * 宿主收不到 drop、计数不归零，那层就可能一直盖着。
 *
 * 所以这里在 `document` 的**捕获阶段**先接住落在区域里的拖动事件（宿主在冒泡阶段，被我们截下后看不到），
 * 自己管高亮和放下；放下之后补发一个 `dragend`，让宿主把之前（从区域外进来时）攒的计数和遮罩清掉。
 *
 * 链接（`text/uri-list`）宿主不管，照样在这里收：拖着的时候只看得到类型，放下才取得到内容。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/useImportReceiver
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { canReceive, type Incoming, incomingFrom } from '../../../model/incoming.ts'

/** 交进来的一样东西；`seq` 每次加一（同一个再拖一次也算新的）。 */
export interface Received {
  incoming: Incoming
  seq: number
}

export interface ImportReceiver {
  /** 有东西正拖在区域上。 */
  dragging: boolean
  /** 最近交进来的、还没收掉的那一样。 */
  received: Received | null
  /** 打开导入：给了东西就交进去，`null` = 只是打开。 */
  receive(next: Incoming | null): void
  /** 收掉（离开导入、做完之后）。 */
  clear(): void
}

/**
 * 区域里拖放、页面上粘贴，或者自己点「导入」（{@link ImportReceiver.receive}），都会先调 `onOpen` 打开导入。
 * `active` 为假时不截事件、不听粘贴。
 */
export function useImportReceiver(active: boolean, onOpen: () => void): ImportReceiver {
  const [received, setReceived] = useState<Received | null>(null)
  const seq = useRef(0)
  const openRef = useRef(onOpen)
  openRef.current = onOpen
  const receive = useCallback((next: Incoming | null): void => {
    openRef.current()
    seq.current += 1
    setReceived(next === null ? null : { incoming: next, seq: seq.current })
  }, [])
  const clear = useCallback((): void => setReceived(null), [])
  const dragging = useFileDrop(receive, active)
  usePageReceive(receive, active)
  return { dragging, received, receive, clear }
}

const AREA = '[data-wl-file-drop]'

/** 拖动里带文件或链接、并且落点在某个收东西的区域里；否则返回 null（不管）。 */
function transferIn(event: globalThis.DragEvent): DataTransfer | null {
  const transfer = event.dataTransfer
  if (transfer === null || !canReceive([...transfer.types])) return null
  const target = event.target
  return target instanceof Element && target.closest(AREA) !== null ? transfer : null
}

/** 返回「有东西正拖在区域上」；放下时把文件或链接交给 `onDrop`。`active` 为假时不截事件。 */
function useFileDrop(onDrop: (incoming: Incoming) => void, active = true): boolean {
  const [dragging, setDragging] = useState(false)
  const latest = useRef(onDrop)
  latest.current = onDrop

  useEffect(() => {
    if (!active) {
      setDragging(false)
      return
    }
    const onEnter = (event: globalThis.DragEvent): void => {
      if (transferIn(event) === null) return
      event.stopPropagation()
      event.preventDefault()
      setDragging(true)
    }
    const onOver = (event: globalThis.DragEvent): void => {
      const transfer = transferIn(event)
      if (transfer === null) return
      event.stopPropagation()
      event.preventDefault()
      transfer.dropEffect = 'copy'
    }
    const onLeave = (event: globalThis.DragEvent): void => {
      if (transferIn(event) === null) return
      event.stopPropagation()
      // 在区域里的子元素之间挪也会冒 dragleave：只有真的挪出区域才算离开。
      const next = event.relatedTarget
      if (!(next instanceof Element && next.closest(AREA) !== null)) setDragging(false)
    }
    const onDropEvent = (event: globalThis.DragEvent): void => {
      const transfer = transferIn(event)
      if (transfer === null) return
      event.stopPropagation()
      event.preventDefault()
      setDragging(false)
      const incoming = incomingFrom(transfer)
      // 宿主的计数和遮罩靠 dragend 清（见文件头）。
      window.dispatchEvent(new Event('dragend'))
      if (incoming !== null) latest.current(incoming)
    }
    const stop = (): void => setDragging(false)
    document.addEventListener('dragenter', onEnter, true)
    document.addEventListener('dragover', onOver, true)
    document.addEventListener('dragleave', onLeave, true)
    document.addEventListener('drop', onDropEvent, true)
    window.addEventListener('dragend', stop)
    return () => {
      document.removeEventListener('dragenter', onEnter, true)
      document.removeEventListener('dragover', onOver, true)
      document.removeEventListener('dragleave', onLeave, true)
      document.removeEventListener('drop', onDropEvent, true)
      window.removeEventListener('dragend', stop)
    }
  }, [active])

  return dragging
}

/**
 * 在页面上（不在别的输入框里）Ctrl+V：剪贴板里是文件或链接就交给 `onPaste`。`active` 为假时不听。
 */
function usePageReceive(onPaste: (incoming: Incoming) => void, active = true): void {
  const latest = useRef(onPaste)
  latest.current = onPaste
  useEffect(() => {
    if (!active) return
    const onPasteEvent = (event: ClipboardEvent): void => {
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, [contenteditable]') !== null)
      ) {
        return
      }
      // 焦点在这一页里，或者哪儿都不在（页面本身）；在别的面板、对话框里的不管。
      const onPage =
        target === document.body ||
        target === document.documentElement ||
        (target instanceof Element && target.closest(AREA) !== null)
      if (!onPage) return
      const data = event.clipboardData
      if (data === null) return
      const incoming = incomingFrom(data)
      if (incoming === null) return
      event.preventDefault()
      latest.current(incoming)
    }
    document.addEventListener('paste', onPasteEvent)
    return () => document.removeEventListener('paste', onPasteEvent)
  }, [active])
}
