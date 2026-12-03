import type { ConsentGate } from '../sidecars/types'

/**
 * Desktop: the person already accepted the download in the app, which showed the plan from
 * `sidecars:plan` (tools, versions, servers, folder). Every archive is still checked against the
 * SHA-256 pinned in the manifest before it is installed.
 */
export const inAppConsent: ConsentGate = { confirmDownload: async () => true }
