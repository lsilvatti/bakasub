import type { ConsentGate, ConsentRequest, Log } from '../../main/sidecars/types'

/**
 * Server stand-in for the native consent dialog: the operator decides once, with
 * `BAKASUB_ALLOW_SIDECAR_DOWNLOAD=true`. Every decision is logged with what would be fetched.
 */
export class EnvConsentGate implements ConsentGate {
  constructor(
    private readonly allowed: boolean,
    private readonly log: Log
  ) {}

  async confirmDownload(request: ConsentRequest): Promise<boolean> {
    const what = request.items
      .map((i) => `${i.tools.map((t) => `${t.name} ${t.version}`).join(', ')} <- ${i.host}`)
      .join('; ')
    if (this.allowed) {
      this.log.info(`sidecar download allowed by BAKASUB_ALLOW_SIDECAR_DOWNLOAD: ${what}`)
      return true
    }
    this.log.warn(
      `sidecar download refused (set BAKASUB_ALLOW_SIDECAR_DOWNLOAD=true to allow): ${what}`
    )
    return false
  }
}
