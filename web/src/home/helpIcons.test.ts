import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 圆形问号帮助图标的守卫。原先整页 JSX 都在 Home.tsx，所以只 grep 一个文件；
 * 拆成组件后两个图标各自归属不同文件，断言必须跟着搬，否则会退化成
 * 「grep 一个不含该图标的文件」并在图标被删掉时依然报绿。
 */
const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')

describe('home help icons', () => {
  it.each([
    ['账号调度', '账号调度说明', './components/AccountScheduleBar.tsx', 2],
    ['组合采集', '组合采集说明', './panels/GemGatherPanel.tsx', 1],
  ])('keeps the round help icon beside %s', (_label, ariaLabel, file, count) => {
    // 钉住出现次数：账号调度有收起/展开两个变体（展开态那个要 stopPropagation，
    // 因为它套在展开按钮里），只用 toContain 的话删掉其中一个照样报绿。
    const needle = `aria-label="${ariaLabel}"`
    expect(read(file as string).split(needle).length - 1).toBe(count)
  })
})
