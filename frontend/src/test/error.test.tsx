import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ErrorScreen } from '../components/ErrorScreen'

test('a page that crashes leaves a way out instead of a blank screen', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const Broken = () => {
    throw new Error('12 Secret Street')
  }
  render(
    <>
      <nav>Menu</nav>
      <ErrorScreen>
        <Broken />
      </ErrorScreen>
    </>,
  )
  expect(screen.getByRole('alert')).toHaveTextContent('Your schedule is still saved')
  expect(screen.getByRole('button', { name: 'Reload' })).toBeVisible()
  expect(screen.getByText('Menu')).toBeVisible()
  expect(screen.queryByText(/Secret/)).toBeNull()
  quiet.mockRestore()
})
