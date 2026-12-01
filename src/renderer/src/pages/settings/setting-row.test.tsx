// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import { NumberSetting } from './setting-row'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const field = (): HTMLInputElement => screen.getByLabelText('Limit') as HTMLInputElement
const show = (
  props: Partial<React.ComponentProps<typeof NumberSetting>> = {}
): ReturnType<typeof vi.fn> => {
  const onSave = vi.fn()
  render(
    <NumberSetting
      label="Limit"
      value={0.4}
      min={0}
      max={1000}
      step={0.01}
      onSave={onSave}
      {...props}
    />
  )
  return onSave
}

describe('NumberSetting', () => {
  it('shows decimals in the app language, whatever the system uses', async () => {
    show()
    expect(field().value).toBe('0.4')
    // A native number field would format by the system locale.
    expect(field().type).toBe('text')
    expect(field().inputMode).toBe('decimal')
    cleanup()
    await i18n.changeLanguage('pt-BR')
    show({ value: 1000 })
    expect(field().value).toBe('1000')
    cleanup()
    show()
    expect(field().value).toBe('0,4')
  })

  it.each(['0,75', '0.75'])('accepts %s', async (typed) => {
    const onSave = show()
    await userEvent.clear(field())
    await userEvent.type(field(), `${typed}{Enter}`)
    expect(onSave).toHaveBeenCalledWith(0.75)
  })

  it('refuses a thousands separator instead of reading it as a decimal one', async () => {
    const onSave = show({ value: 60, min: 1, step: 1 })
    expect(field().inputMode).toBe('numeric')
    await userEvent.clear(field())
    await userEvent.type(field(), '1.000{Enter}')
    expect(onSave).not.toHaveBeenCalled()
    expect(field().getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Use a value from 1 to 1,000.')).toBeTruthy()
  })

  it('writes the limits in the app language', async () => {
    await i18n.changeLanguage('pt-BR')
    show({ value: 0.5, min: 0.25, max: 10 })
    await userEvent.clear(field())
    await userEvent.type(field(), 'abc')
    expect(screen.getByText('Use um valor de 0,25 a 10.')).toBeTruthy()
  })

  it('steps with the arrow keys, inside the limits', async () => {
    await i18n.changeLanguage('pt-BR')
    const onSave = show({ value: 0.25, min: 0.25, max: 0.75, step: 0.25 })
    await userEvent.type(field(), '{ArrowDown}')
    expect(field().value).toBe('0,25')
    await userEvent.type(field(), '{ArrowUp}{ArrowUp}{ArrowUp}')
    expect(field().value).toBe('0,75')
    await userEvent.tab()
    expect(onSave).toHaveBeenCalledWith(0.75)
  })

  it('clearing an optional field saves null', async () => {
    const onSave = show({ nullable: true })
    await userEvent.clear(field())
    await userEvent.type(field(), '{Enter}')
    expect(onSave).toHaveBeenCalledWith(null)
  })
})
