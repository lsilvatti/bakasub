import { useMutation, type UseMutationResult } from '@tanstack/react-query'
import { useState } from 'react'
import type { SidecarDownloadPlan, SidecarInstallResult } from '@shared/ipc-contract'
import { useInstallingSidecars, useInstallSidecars } from '@renderer/data/sidecars'
import { unwrap } from '@renderer/lib/ipc'
import { InstallConfirmDialog } from './install-confirm-dialog'

interface Pending {
  tools: string[]
  plan: SidecarDownloadPlan
}

export interface ConfirmedInstall {
  /** Reads what would be downloaded, then asks before anything is fetched. */
  request(tools: string[]): void
  /** The confirmation; render it once, next to the button that calls `request`. */
  dialog: React.JSX.Element
  install: UseMutationResult<SidecarInstallResult, Error, string[]>
  /** Reading the plan, or any screen installing (the Main runs one install at a time). */
  busy: boolean
  /** The person said no, or cancelled the download midway. */
  declined: boolean
  error: Error | null
}

/**
 * Every video tool download goes through here: the app shows which tools, versions and servers
 * (`sidecars:plan`) and installs only after "Download and install".
 */
export function useConfirmedInstall(): ConfirmedInstall {
  const install = useInstallSidecars()
  const installing = useInstallingSidecars()
  const [pending, setPending] = useState<Pending | null>(null)
  const [declined, setDeclined] = useState(false)
  const plan = useMutation({
    mutationFn: (tools: string[]) => unwrap(window.api.sidecars.plan(tools)),
    onSuccess: (result, tools) => {
      // Nothing left to fetch (installed meanwhile): the install only refreshes the report.
      if (result.items.length === 0) install.mutate(tools)
      else setPending({ tools, plan: result })
    }
  })

  const request = (tools: string[]): void => {
    setDeclined(false)
    install.reset()
    plan.mutate(tools)
  }
  const accept = (): void => {
    if (!pending) return
    setPending(null)
    install.mutate(pending.tools)
  }
  const dismiss = (open: boolean): void => {
    if (open) return
    setPending(null)
    setDeclined(true)
  }

  return {
    request,
    dialog: (
      <InstallConfirmDialog plan={pending?.plan ?? null} onAccept={accept} onOpenChange={dismiss} />
    ),
    install,
    busy: plan.isPending || installing,
    declined:
      declined || install.data?.outcome === 'declined' || install.data?.outcome === 'cancelled',
    error: plan.error ?? install.error
  }
}
