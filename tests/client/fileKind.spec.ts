import { describe, expect, it } from 'vitest'
import { fileGroupOf, stripAnsi } from '../../src/client/model/fileKind.ts'

describe('fileKind', () => {
  it('按扩展名、特殊文件名（Dockerfile/Makefile/点文件）与目录无关分类', () => {
    for (const [name, group] of [
      ['README.md', 'markdown'],
      ['notes.txt', 'text'],
      ['report.docx', 'doc'],
      ['paper.pdf', 'pdf'],
      ['data.csv', 'sheet'],
      ['budget.xlsx', 'sheet'],
      ['deck.pptx', 'slides'],
      ['package.json', 'data'],
      ['config.yaml', 'config'],
      ['main.ts', 'code'],
      ['style.css', 'code'],
      ['index.html', 'web'],
      ['run.sh', 'shell'],
      ['schema.sql', 'database'],
      ['shot.PNG', 'image'],
      ['a/b.c/d.png', 'image'],
      ['song.mp3', 'audio'],
      ['clip.mp4', 'video'],
      ['bundle.zip', 'archive'],
      ['font.woff2', 'font'],
      ['pnpm.lock', 'lock'],
      ['tool.exe', 'binary'],
      ['Dockerfile', 'config'],
      ['Makefile', 'shell'],
      ['LICENSE', 'text'],
      ['.gitignore', 'config'],
      ['mystery', 'other'],
      ['thing.unknownext', 'other'],
    ] as const) {
      expect(fileGroupOf(name), name).toBe(group)
    }
  })

  it('stripAnsi 清除 ANSI 颜色与标题序列并保留纯文本方括号', () => {
    const ESC = String.fromCharCode(27)
    expect(stripAnsi(`${ESC}[32mINFO ${ESC}[0m ok`)).toBe('INFO  ok')
    expect(stripAnsi(`${ESC}]0;title${String.fromCharCode(7)}x`)).toBe('x')
    expect(stripAnsi('plain [32m kept')).toBe('plain [32m kept')
  })
})
