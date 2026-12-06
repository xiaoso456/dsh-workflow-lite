import { describe, expect, it } from 'vitest'
import {
  delimiterOf,
  isNumeric,
  newLines,
  numberOf,
  numericColumns,
  parseDelimited,
  prettyJson,
  sortOrder,
} from '../../src/client/model/textShape.ts'

describe('textShape', () => {
  it('delimiterOf 与 parseDelimited：CSV/TSV 分隔、引号内逗号换行转义、CRLF 与齐宽列数', () => {
    expect(delimiterOf('csv', 'a,b,c\n1;2')).toBe(',')
    expect(delimiterOf('csv', 'a;b;c\n1,2')).toBe(';')
    expect(delimiterOf('tsv', 'a,b')).toBe('\t')

    const table = parseDelimited(
      'name,note\r\n"Smith, J","说 ""好""\n第二行"\r\nLi,\r\n\r\n',
      ',',
      10,
    )
    expect(table).toEqual({
      head: ['name', 'note'],
      rows: [
        ['Smith, J', '说 "好"\n第二行'],
        ['Li', ''],
      ],
      total: 2,
      columns: 2,
    })
    expect(parseDelimited('a\n1,2,3\n4', ',', 10).columns).toBe(3)
    expect(parseDelimited('a\tb\n1\t2', '\t', 10).rows).toEqual([['1', '2']])
    expect(parseDelimited('', ',', 10)).toEqual({ head: [], rows: [], total: 0, columns: 0 })
  })

  it('parseDelimited 行数上限与引号内换行计数', () => {
    const text = ['h', ...Array.from({ length: 50 }, (_, n) => String(n))].join('\n')
    const capped = parseDelimited(text, ',', 5)
    expect(capped.rows).toHaveLength(5)
    expect(capped.rows[4]).toEqual(['4'])
    expect(capped.total).toBe(50)

    const quoted = 'h,n\n1,a\n2,"x\ny"\n3,"""q""\nz"\n\n4,b\n'
    expect(parseDelimited(quoted, ',', 1).total).toBe(4)
    expect(parseDelimited(quoted, ',', 0).total).toBe(4)
  })

  it('isNumeric / numberOf / numericColumns（70% 阈值）', () => {
    for (const cell of ['1240', '-3.5', '1,284.00', '¥1,284.00', '86%', '12.5ms', ' 7 ']) {
      expect(isNumeric(cell), cell).toBe(true)
    }
    for (const cell of ['v1.2.3', '2026-10-29', 'abc', '1,2', '12 apples']) {
      expect(isNumeric(cell), cell).toBe(false)
    }
    expect(numberOf('¥1,284.00')).toBe(1284)
    expect(numberOf('12.5ms')).toBe(12.5)
    expect(numberOf('-3')).toBe(-3)
    expect(numberOf('n/a')).toBeNull()

    const table = parseDelimited('名,P99,备注\na,1240,x\nb,610,\nc,—,y\nd,240,z', ',', 10)
    expect(numericColumns(table)).toEqual([false, true, false])
  })

  it('sortOrder：数字升降序、自然字符串排序、空值与非数排最后', () => {
    const rows = [
      ['b', '1,200 ms'],
      ['a10', ''],
      ['a2', '¥35.5'],
      ['', '-4'],
      ['c', 'n/a'],
    ]
    expect(sortOrder(rows, 1, true, false)).toEqual([3, 2, 0, 1, 4])
    expect(sortOrder(rows, 1, true, true)).toEqual([0, 2, 3, 1, 4])
    expect(sortOrder(rows, 0, false, false)).toEqual([2, 1, 0, 4, 3])
  })

  it('prettyJson：单行 JSON 格式化，多行/坏 JSON/JSONL/标量原样返回 null', () => {
    expect(prettyJson('a.json', '{"a":1,"b":[1,2]}')).toBe(
      '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}',
    )
    expect(prettyJson('a.json', '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}')).toBeNull()
    expect(prettyJson('a.json', '{"a":')).toBeNull()
    expect(prettyJson('a.jsonl', '{"a":1}')).toBeNull()
    expect(prettyJson('a.json', 'null')).toBeNull()
  })

  it('newLines：末尾追加、续行与滑窗头移识别', () => {
    expect([...newLines('a\nb\n', 'a\nb\nc\nd\n')]).toEqual([2, 3])
    expect([...newLines('a\nb', 'a\nbc\nd')]).toEqual([1, 2])
    expect([
      ...newLines(
        'line 3\nline 4 ok\nline 5 ok\nline 6 ok\n',
        'line 5 ok\nline 6 ok\nline 7 new\nline 8 new\n',
      ),
    ]).toEqual([2, 3])
    const longer = 'a long line 4\na long line 5\na long line 6\n'
    expect([...newLines(`old\n${longer}`, `${longer}fresh 7\nfresh 8\n`)]).toEqual([3, 4])
  })

  it('newLines：中间单行改动与全同/全重写', () => {
    expect([...newLines('a\nb\nc\nd\ne\n', 'a\nB\nc\nd\ne\n')]).toEqual([1])
    expect(newLines('a\nb', 'a\nb').size).toBe(0)
    expect(newLines('a\nb\nc', 'x\ny\nz').size).toBe(0)
  })
})
