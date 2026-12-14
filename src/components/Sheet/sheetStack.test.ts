import { describe, expect, it, vi } from 'vitest'
import { createModalStack } from './sheetStack'

const element = () => document.createElement('dialog')

describe('createModalStack', () => {
  it('puts a modal opened over another in front, and the one under it behind', () => {
    const stack = createModalStack()
    const menu = element()
    const limits = element()
    stack.add('menu', menu)
    expect(stack.behind('menu')).toBe(false)
    stack.add('limits', limits)
    expect(stack.behind('menu')).toBe(true)
    expect(stack.behind('limits')).toBe(false)
    expect(stack.under('limits')).toBe(menu)
    expect(stack.under('menu')).toBeNull()
  })

  it('brings the one under forward as the one in front is taken out', () => {
    const stack = createModalStack()
    const menu = element()
    const limits = element()
    stack.add('menu', menu)
    const remove = stack.add('limits', limits)
    remove()
    expect(stack.getSnapshot()).toEqual(['menu'])
    expect(stack.behind('menu')).toBe(false)
    expect(stack.has(limits)).toBe(false)
    expect(stack.has(menu)).toBe(true)
  })

  it('says nothing is behind or under a modal it doesn’t hold', () => {
    const stack = createModalStack()
    expect(stack.behind('gone')).toBe(false)
    expect(stack.under('gone')).toBeNull()
    stack.add('menu', element())
    stack.add('limits', element())
    expect(stack.behind('gone')).toBe(false)
  })

  it('puts a modal added again on top, once', () => {
    const stack = createModalStack()
    stack.add('menu', element())
    stack.add('limits', element())
    stack.add('menu', element())
    expect(stack.getSnapshot()).toEqual(['limits', 'menu'])
  })

  it('tells its listeners of every change, with a new snapshot, until they leave', () => {
    const stack = createModalStack()
    const listener = vi.fn()
    const leave = stack.subscribe(listener)
    const before = stack.getSnapshot()
    const remove = stack.add('menu', element())
    expect(listener).toHaveBeenCalledOnce()
    expect(stack.getSnapshot()).not.toBe(before)
    leave()
    remove()
    expect(listener).toHaveBeenCalledOnce()
  })
})
