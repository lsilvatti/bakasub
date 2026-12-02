import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { ApiKeyStatus } from '@shared/ipc-contract'
import { LanguageSelect } from '@renderer/components/common/language-select'
import { InstallProgress } from '@renderer/components/sidecars/install-progress'
import { ToolsPanel } from '@renderer/components/sidecars/tools-panel'
import { Button } from '@renderer/components/ui/button'
import { qk } from '@renderer/data/query-keys'
import { useApiKeyStatus } from '@renderer/data/settings'
import {
  installableTools,
  useInstallingSidecars,
  useInstallSidecars,
  useSidecarReport
} from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { cn } from '@renderer/lib/utils'
import { DefaultsStep } from './defaults-step'
import { KeyStep } from './key-step'
import { useWelcomeDefaults } from './use-defaults'

type StepId = 'key' | 'defaults' | 'tools'

/** The setup is two screens. The video tools join them only when their download did not work. */
const BASE_STEPS: readonly StepId[] = ['key', 'defaults']

/**
 * First run (and whenever the key, default model or default language is missing): the key, then
 * the defaults to confirm. The video tools download starts in the background once the key is
 * saved (always after the native consent dialog), and a third screen shows only if it fails.
 */
export function WelcomePage(): React.JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const key = useApiKeyStatus().data
  const defaults = useWelcomeDefaults()
  const report = useSidecarReport().data
  const install = useInstallSidecars()
  const installing = useInstallingSidecars()
  const toolsReady = !!report?.ready
  const keyPresent = !!key?.present

  const [currentId, setCurrentId] = useState<StepId>(() => {
    // The route loader already put the key status in the cache.
    const k = qc.getQueryData<ApiKeyStatus>(qk.settings.apiKey())
    return k?.present ? 'defaults' : 'key'
  })

  // The first request is the only automatic one: a refusal or a failure is not asked again.
  const requested = useRef(false)
  useEffect(() => {
    // On the defaults screen, not before: the consent dialog then comes with its context and the
    // download progress is in view.
    if (requested.current || currentId !== 'defaults' || !keyPresent) return
    if (!report || report.ready || installing) return
    const names = installableTools(report.tools)
    if (names.length === 0) return
    requested.current = true
    install.mutate(names)
  }, [keyPresent, currentId, report, installing, install])

  // Settled (not pending) and still not ready: declined, cancelled or failed. Sticky, so the
  // screen does not vanish under the person when a retry on it works.
  const [toolsStep, setToolsStep] = useState(false)
  const failed = (install.isError || install.isSuccess) && !!report && !toolsReady
  if (failed && !toolsStep) setToolsStep(true)
  const steps: readonly StepId[] = toolsStep ? [...BASE_STEPS, 'tools'] : BASE_STEPS

  const index = steps.indexOf(currentId)
  const step = steps[index]
  const isDone = (id: StepId): boolean =>
    id === 'key'
      ? keyPresent
      : id === 'defaults'
        ? !!defaults.model && !!defaults.language
        : toolsReady
  const required = (id: StepId): boolean => id !== 'tools'
  const done = isDone(step)
  const last = index === steps.length - 1
  const allRequired = steps.every((id) => !required(id) || isDone(id))

  // One filled button per screen: while the screen waits for its own action (save the key,
  // install the tools), that button is the primary one and the footer stays secondary.
  const waitsForOwnAction = !done && (step === 'key' || step === 'tools')

  const next = (): void => {
    if (!last) return setCurrentId(steps[index + 1])
    // What the person saw as the defaults becomes what is saved, then the setup closes.
    defaults.save().then(
      () => {
        // Releases the session's auto update check, held while the wizard is open. Best effort.
        void window.api.app.onboardingFinished().catch(() => undefined)
        void navigate({ to: '/translate' })
      },
      (err) => toast.error(errorMessage(err))
    )
  }

  const body: Record<StepId, () => ReactNode> = {
    key: () => <KeyStep />,
    defaults: () => (
      <>
        <DefaultsStep defaults={defaults} />
        {installing ? (
          <div className="grid gap-2 border-t pt-3">
            <p className="text-xs text-muted-foreground">
              {t('welcome.defaults.toolsDownloading')}
            </p>
            <InstallProgress active />
          </div>
        ) : null}
      </>
    ),
    tools: () => <ToolsPanel />
  }

  return (
    <div className="grid min-h-screen place-items-center bg-[radial-gradient(ellipse_at_top,var(--primary-soft),transparent_60%)] p-4">
      <div className="grid w-full max-w-4xl items-center gap-6 md:grid-cols-[13rem_1fr]">
        <aside className="grid content-start gap-4">
          <h1 className="text-2xl font-semibold">{t('welcome.title')}</h1>
          {/* First thing on screen: the rest of the setup reads in the chosen language. */}
          <div className="grid gap-1">
            <label htmlFor="welcome-language" className="text-xs text-muted-foreground">
              {t('settings.general.language')}
            </label>
            <LanguageSelect id="welcome-language" className="w-full" />
          </div>
          <ol className="grid gap-1" aria-label={t('welcome.title')}>
            {steps.map((st, i) => {
              const ok = isDone(st)
              // Later required steps open only once the ones before are done.
              const reachable = steps.slice(0, i).every((p) => !required(p) || isDone(p))
              return (
                <li key={st}>
                  <button
                    type="button"
                    disabled={!reachable}
                    aria-current={i === index ? 'step' : undefined}
                    onClick={() => setCurrentId(st)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm disabled:opacity-40',
                      i === index
                        ? 'bg-card text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <span
                      className={cn(
                        'grid size-5 shrink-0 place-items-center rounded-full border text-[11px]',
                        ok
                          ? 'border-muted-foreground/60 bg-muted text-foreground'
                          : i === index
                            ? 'border-primary text-primary'
                            : ''
                      )}
                    >
                      {ok ? <Check className="size-3" strokeWidth={3} /> : i + 1}
                    </span>
                    {t(`welcome.steps.${st}`)}
                  </button>
                </li>
              )
            })}
          </ol>
        </aside>

        <section
          className="grid content-start gap-4 rounded-md border bg-card/92 p-5 shadow-xl"
          aria-labelledby="welcome-step"
        >
          <div className="grid gap-1">
            <h2 id="welcome-step" className="text-lg font-semibold">
              {t(`welcome.${step}.heading`)}
            </h2>
            <p className="max-w-[65ch] text-sm text-muted-foreground">
              {t(`welcome.${step}.body`)}
            </p>
          </div>

          {body[step]()}

          <div className="flex items-center justify-end gap-2 border-t pt-4">
            <Button
              variant={waitsForOwnAction ? 'outline' : 'default'}
              disabled={(required(step) && !done) || (last && !allRequired) || defaults.saving}
              onClick={next}
            >
              {last ? t('welcome.finish') : t('welcome.next')}
            </Button>
          </div>
        </section>
      </div>
    </div>
  )
}
