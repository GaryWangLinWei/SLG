import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getEditionCapabilities, resolveEdition } from './edition'

describe('resolveEdition', () => {
  it('accepts the main edition', () => {
    expect(resolveEdition('main')).toBe('main')
  })

  it('accepts the agent edition', () => {
    expect(resolveEdition('agent')).toBe('agent')
  })

  it.each([undefined, '', 'enterprise'])('rejects missing or invalid value %s', (value) => {
    expect(() => resolveEdition(value)).toThrow(/VITE_APP_EDITION/)
  })
})

describe('getEditionCapabilities', () => {
  it('enables commercial capabilities for main', () => {
    expect(getEditionCapabilities('main')).toEqual({
      showPurchaseEntry: true,
      showRenewEntry: true,
    })
  })

  it('hides only the purchase entry for agent', () => {
    const capabilities = getEditionCapabilities('agent')

    expect(capabilities).toEqual({
      showPurchaseEntry: false,
      showRenewEntry: true,
    })
    expect(Object.keys(capabilities).sort()).toEqual([
      'showPurchaseEntry',
      'showRenewEntry',
    ])
  })
})

/**
 * capabilities 有两份数据：config/editions.json（构建/Electron 侧读）和
 * edition.ts 里的硬编码表（web 运行时读，App.tsx 靠它决定渲染哪些入口）。
 * 两份曾经漂移过，且当时是朝错误方向对齐的——代理商版只应隐藏"在线购买"，
 * 续费入口必须保留（激活码由代理商发放，但续费仍走自助）。
 * 这条测试锁住两者一致。
 */
describe('capabilities 与 config/editions.json 一致', () => {
  const editions: Record<string, { capabilities: Record<string, boolean> }> =
    JSON.parse(readFileSync(new URL('../../config/editions.json', import.meta.url), 'utf8'))

  it('两份数据覆盖同样的版本', () => {
    expect(Object.keys(editions).sort()).toEqual(['agent', 'main'])
  })

  it.each(['main', 'agent'] as const)('%s 版两份一致', (id) => {
    const fromJson = editions[id]?.capabilities
    expect(fromJson).toBeDefined()
    expect(getEditionCapabilities(id)).toEqual(fromJson)
  })
})
