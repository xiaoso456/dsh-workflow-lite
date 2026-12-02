import { describe, expect, it } from 'vitest'
import { boardTheme } from '../../src/client/model/boardTheme.ts'
import {
  BROKEN_IMAGES,
  boardScript,
  brokenImagesOf,
  PREVIEW_STYLE,
  THUMB,
  withPreviewStyle,
} from '../../src/client/model/htmlPreview.ts'
import { BOARD_THEME_EVENT, BOARD_THEME_MESSAGE } from '../../src/shared/board.ts'

describe('htmlPreview', () => {
  it('withPreviewStyle 插入位置优先级与零优先级样式', () => {
    expect(withPreviewStyle('<!DOCTYPE html><html lang="zh"><head><title>x</title></head>')).toBe(
      `<!DOCTYPE html><html lang="zh"><head>${PREVIEW_STYLE}<title>x</title></head>`,
    )
    expect(withPreviewStyle('<html><body>a</body></html>')).toBe(
      `<html>${PREVIEW_STYLE}<body>a</body></html>`,
    )
    expect(withPreviewStyle('<!doctype html>\n<h1>a</h1>')).toBe(
      `<!doctype html>${PREVIEW_STYLE}\n<h1>a</h1>`,
    )
    expect(withPreviewStyle('<header>a</header>')).toBe(`${PREVIEW_STYLE}<header>a</header>`)
    expect(PREVIEW_STYLE).toContain(':where(*)')
    expect(PREVIEW_STYLE).toContain(`var(--wl-preview-thumb,${THUMB.unknown})`)
    expect(PREVIEW_STYLE).toContain(`type:'${BROKEN_IMAGES}'`)
  })

  it('预览滚动条脚本按 body/html 亮暗底色自动定滑块与轨道色', () => {
    const colorsFor = (backgrounds: { body?: string; html?: string }) => {
      const script = /<script data-wl-preview>([\s\S]*?)<\/script>/u.exec(PREVIEW_STYLE)?.[1] ?? ''
      const set: Record<string, string> = {}
      const html = {
        kind: 'html',
        style: { setProperty: (name: string, value: string) => (set[name] = value) },
      }
      new Function('document', 'getComputedStyle', 'addEventListener', script)(
        { readyState: 'complete', body: { kind: 'body' }, documentElement: html },
        (el: { kind: string }) => ({
          backgroundColor:
            (el.kind === 'body' ? backgrounds.body : backgrounds.html) ?? 'rgba(0, 0, 0, 0)',
        }),
        () => {},
      )
      return { thumb: set['--wl-preview-thumb'], track: set['--wl-preview-track'] }
    }

    expect(colorsFor({ body: 'rgb(15, 17, 21)' })).toEqual({
      thumb: THUMB.onDark,
      track: 'rgb(15, 17, 21)',
    })
    expect(colorsFor({ html: 'rgb(24, 28, 35)' })).toEqual({
      thumb: THUMB.onDark,
      track: 'rgb(24, 28, 35)',
    })
    expect(colorsFor({ body: 'rgb(250, 250, 250)' }).thumb).toBe(THUMB.onLight)
    expect(colorsFor({})).toEqual({ thumb: THUMB.onLight, track: '#fff' })
  })

  it('brokenImagesOf：只认合法非负整数并封顶 9999', () => {
    expect(brokenImagesOf({ type: BROKEN_IMAGES, count: 3 })).toBe(3)
    expect(brokenImagesOf({ type: BROKEN_IMAGES, count: 0 })).toBe(0)
    expect(brokenImagesOf({ type: BROKEN_IMAGES, count: 1e9 })).toBe(9999)
    for (const bad of [
      null,
      'x',
      42,
      {},
      { type: 'other', count: 1 },
      { type: BROKEN_IMAGES },
      { type: BROKEN_IMAGES, count: -1 },
      { type: BROKEN_IMAGES, count: 1.5 },
      { type: BROKEN_IMAGES, count: '2' },
    ]) {
      expect(brokenImagesOf(bad)).toBeNull()
    }
  })

  function runBoard(script: string) {
    const attrs: Record<string, string> = {}
    const vars: Record<string, string> = {}
    const style = {
      colorScheme: '',
      setProperty: (name: string, value: string) => (vars[name] = value),
    }
    const root = {
      style,
      setAttribute: (name: string, value: string) => (attrs[name] = value),
      toggleAttribute: (name: string, on: boolean) => {
        if (on) attrs[name] = ''
        else delete attrs[name]
      },
    }
    const listeners: ((event: { source: unknown; data: unknown }) => void)[] = []
    const events: string[] = []
    const parent = { kind: 'parent' }
    const body = /<script data-wl-preview>([\s\S]*?)<\/script>/u.exec(script)?.[1] ?? ''
    new Function('document', 'addEventListener', 'dispatchEvent', 'parent', 'Event', body)(
      { documentElement: root },
      (type: string, listener: (event: { source: unknown; data: unknown }) => void) => {
        if (type === 'message') listeners.push(listener)
      },
      (event: { type: string }) => events.push(event.type),
      parent,
      class {
        constructor(readonly type: string) {}
      },
    )
    return {
      attrs,
      vars,
      style,
      events,
      post: (data: unknown, source: unknown = parent) => {
        for (const listener of listeners) listener({ source, data })
      },
    }
  }

  it('boardScript：初始属性/变量、父窗口来源与 --board- 白名单过滤、clear/still 切换', () => {
    const light = boardTheme('light', 'white')
    const dark = boardTheme('dark', 'slate')
    const page = runBoard(boardScript('card', light))
    expect(page.attrs['data-board']).toBe('card')
    expect(page.vars['--board-bg']).toBe(light.vars['--board-bg'])
    expect(page.style.colorScheme).toBe('light')
    expect(withPreviewStyle('<head></head>')).not.toContain('data-board')
    expect(withPreviewStyle('<head></head>', { mode: 'full', theme: light })).toBe(
      `<head>${boardScript('full', light)}${PREVIEW_STYLE}</head>`,
    )

    page.post({ type: BOARD_THEME_MESSAGE, ...dark }, { kind: 'someone else' })
    page.post({ type: 'other', ...dark })
    expect(page.events).toEqual([])
    page.post({
      type: BOARD_THEME_MESSAGE,
      scheme: 'dark',
      vars: { ...dark.vars, color: 'red', '--board-text': 3 },
    })
    expect(page.vars['--board-bg']).toBe(dark.vars['--board-bg'])
    expect(page.vars['--board-text']).toBe(light.vars['--board-text'])
    expect(page.vars.color).toBeUndefined()
    expect(page.style.colorScheme).toBe('dark')
    expect(page.events).toEqual([BOARD_THEME_EVENT])

    const clearPage = runBoard(boardScript('card', { ...light, clear: true, still: true }))
    expect(clearPage.attrs['data-board-clear']).toBe('')
    expect(clearPage.attrs['data-board-still']).toBe('')
    expect(clearPage.vars['--board-bg']).toBe(light.canvas)
    clearPage.post({ type: BOARD_THEME_MESSAGE, ...light })
    expect(clearPage.attrs['data-board-clear']).toBeUndefined()
    expect(clearPage.attrs['data-board-still']).toBeUndefined()
    expect(clearPage.vars['--board-bg']).toBe(light.vars['--board-bg'])
    clearPage.post({ type: BOARD_THEME_MESSAGE, scheme: 'light', vars: light.vars, clear: true })
    expect(clearPage.attrs['data-board-clear']).toBeUndefined()
  })

  it('转义 </script> 防止闭合脚本块注入', () => {
    const script = boardScript('card', {
      scheme: 'light',
      vars: { '--board-font': 'x</script><b>' },
    })
    expect(script.match(/<\/script>/gu)).toHaveLength(1)
    expect(runBoard(script).vars['--board-font']).toBe('x</script><b>')
  })
})
