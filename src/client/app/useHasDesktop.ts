/**
 * dsh-workflow-lite — 这台宿主能不能把文件交给系统程序（远程访问、没接上服务时不能）：问到之前当作不能。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/useHasDesktop
 */

import { useEffect, useState } from 'react'
import type { Desktop } from './desktop.ts'

export function useHasDesktop(desktop: Desktop | undefined): boolean {
  const [has, setHas] = useState(false)
  useEffect(() => {
    let alive = true
    if (desktop === undefined) {
      setHas(false)
      return
    }
    void desktop.available().then((value) => {
      if (alive) setHas(value)
    })
    return () => {
      alive = false
    }
  }, [desktop])
  return has
}
