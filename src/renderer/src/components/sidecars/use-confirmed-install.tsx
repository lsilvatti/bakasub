import { useMutation, type UseMutationResult } from '@tanstack/react-query'
import { useState } from 'react'
import type { SidecarDownloadPlan, SidecarInstallResult } from '@shared/ipc-contract'
import {
  useInstallingSidecars,
  useInstallSidecars,
  useSidecarReport
} from '@renderer/data/sidecars'
import { unwrap } from '@renderer/lib/ipc'
import { InstallConfirmDialog } from './install-confirm-dialog'

interface Pending {
  tools: string[]
  plan: SidecarDownloadPlan
  /** The plan also lists ffmpeg, offered as an opt-in in the confirmation. */
  offersFfmpeg: boolean
}

const FFMPEG = 'ffmpeg'
const carriesOnly = (item: SidecarDownloadPlan['items'][number], name: string): boolean =>
  item.tools.every((tool) => tool.name === name)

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
 * (`sidecars:plan`) and installs only after "Download and install". When ffmpeg is missing and not
 * requested, the plan includes it and the confirmation offers it, off by default.
 */
export function useConfirmedInstall(): ConfirmedInstall {
  const install = useInstallSidecars()
  const installing = useInstallingSidecars()
  const [pending, setPending] = useState<Pending | null>(null)
  const [declined, setDeclined] = useState(false)
  const [withFfmpeg, setWithFfmpeg] = useState(false)
  // ffmpeg is optional: the confirmation offers it while there is no copy and a download exists.
  const ffmpeg = useSidecarReport().data?.tools.find((tool) => tool.name === FFMPEG)
  const canOfferFfmpeg = !!ffmpeg && !ffmpeg.source && ffmpeg.state !== 'unsupported'
  const plan = useMutation({
    mutationFn: ({ planned }: { tools: string[]; planned: string[] }) =>
      unwrap(window.api.sidecars.plan(planned)),
    onSuccess: (result, { tools, planned }) => {
      const offersFfmpeg =
        planned.length > tools.length && result.items.some((item) => carriesOnly(item, FFMPEG))
      const required = offersFfmpeg
        ? result.items.filter((item) => !carriesOnly(item, FFMPEG))
        : result.items
      // Nothing left to fetch (installed meanwhile): the install only refreshes the report.
      if (required.length === 0) install.mutate(tools)
      else setPending({ tools, plan: result, offersFfmpeg })
    }
  })

  const request = (tools: string[]): void => {
    setDeclined(false)
    setWithFfmpeg(false)
    install.reset()
    const planned = canOfferFfmpeg && !tools.includes(FFMPEG) ? [...tools, FFMPEG] : tools
    plan.mutate({ tools, planned })
  }
  const accept = (): void => {
    if (!pending) return
    setPending(null)
    install.mutate(pending.offersFfmpeg && withFfmpeg ? [...pending.tools, FFMPEG] : pending.tools)
  }
  const dismiss = (open: boolean): void => {
    if (open) return
    setPending(null)
    setDeclined(true)
  }

  return {
    request,
    dialog: (
      <InstallConfirmDialog
        plan={pending?.plan ?? null}
        ffmpeg={pending?.offersFfmpeg ? { checked: withFfmpeg, onChange: setWithFfmpeg } : null}
        onAccept={accept}
        onOpenChange={dismiss}
      />
    ),
    install,
    busy: plan.isPending || installing,
    declined:
      declined || install.data?.outcome === 'declined' || install.data?.outcome === 'cancelled',
    error: plan.error ?? install.error
  }
}
