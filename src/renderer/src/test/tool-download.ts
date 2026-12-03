import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** Answers the in-app confirmation that every video tool download opens. */
export async function answerToolDownload(accept = true): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog', { name: 'Download video tools?' })
  await userEvent.click(
    within(dialog).getByRole('button', { name: accept ? 'Download and install' : 'Cancel' })
  )
  return dialog
}
