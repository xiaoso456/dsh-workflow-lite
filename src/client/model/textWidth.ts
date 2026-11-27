/**
 * dsh-workflow-lite — 不量 DOM，估一段界面文字有多宽。
 *
 * 宽度按字号的倍数查表：中日韩字、全角符号一个字号；西文按字形大致分几档（窄的 i / l / 标点，宽的 m / w，
 * 大写、数字、其余小写）。界面字体跟着宿主走，表按常见的无衬线体取偏宽的值：宁可估宽一点，
 * 用在排版上时宽了只多一点空，窄了会把名字截掉。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/textWidth
 */

const NARROW = new Set("iljI.,:;'|!`")
const SLIM = new Set('ftr()[]{}/\\ -"*')
const WIDE = new Set('mwMW@%&')

/** 一个字符占几个字号宽。 */
function charEm(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if (code >= 0x2e80) return 1
  if (NARROW.has(char)) return 0.3
  if (SLIM.has(char)) return 0.38
  if (WIDE.has(char)) return 0.88
  if (char >= 'A' && char <= 'Z') return 0.68
  if (char >= '0' && char <= '9') return 0.58
  return 0.56
}

/** `text` 在 `size` 像素的界面字体里大约多宽（像素）。 */
export function textWidth(text: string, size: number): number {
  let em = 0
  for (const char of text) em += charEm(char)
  return em * size
}
