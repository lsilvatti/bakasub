import { useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { ApiKeyStatus } from '@shared/ipc-contract'
import { LanguageSelect } from '@renderer/components/common/language-select'
import { ToolsPanel } from '@renderer/components/sidecars/tools-panel'
import { Button } from '@renderer/components/ui/button'
import { qk } from '@renderer/data/query-keys'
import { useApiKeyStatus } from '@renderer/data/settings'
import { useSidecarReport } from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { cn } from '@renderer/lib/utils'
import { DefaultsStep } from './defaults-step'
import { KeyStep } from './key-step'
import { useWelcomeDefaults } from './use-defaults'

type StepId = 'key' | 'defaults' | 'tools'

/** The setup is two screens. The video tools join them when mkvmerge or mkvextract are missing. */
const BASE_STEPS: readonly StepId[] = ['key', 'defaults']

/**
 * First run (and whenever the key, default model or default language is missing): the key, then
 * the defaults to confirm, then the video tools when the boot check found them missing. The check
 * is silent: nothing is downloaded and no consent dialog opens until the person clicks the
 * download button on the tools screen.
 */
export function WelcomePage(): React.JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const key = useApiKeyStatus().data
  const defaults = useWelcomeDefaults()
  const report = useSidecarReport().data
  const toolsReady = !!report?.ready
  const keyPresent = !!key?.present

  const [currentId, setCurrentId] = useState<StepId>(() => {
    // The route loader already put the key status in the cache.
    const k = qc.getQueryData<ApiKeyStatus>(qk.settings.apiKey())
    return k?.present ? 'defaults' : 'key'
  })

  // Sticky: once listed, the tools screen stays, so it does not vanish under the person when
  // the download on it works (it then shows the green check).
  const [toolsStep, setToolsStep] = useState(false)
  if (!toolsStep && !!report && !toolsReady) setToolsStep(true)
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
    defaults: () => <DefaultsStep defaults={defaults} />,
    tools: () => <ToolsPanel />
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-[radial-gradient(ellipse_at_top,var(--primary-soft),transparent_60%)] p-4">
      <div className="grid w-full max-w-4xl items-center gap-6 md:grid-cols-[13rem_1fr]">
        <aside className="grid min-w-0 content-start gap-3 md:gap-4">
          <h1 className="text-2xl font-semibold">{t('welcome.title')}</h1>
          {/* First thing on screen: the rest of the setup reads in the chosen language. */}
          <div className="grid gap-1">
            <label htmlFor="welcome-language" className="text-xs text-muted-foreground">
              {t('settings.general.language')}
            </label>
            <LanguageSelect id="welcome-language" className="w-full" />
          </div>
          <ol
            className="flex flex-wrap items-center gap-1.5 md:grid md:gap-1"
            aria-label={t('welcome.title')}
          >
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
                      'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs disabled:opacity-40 md:w-full md:gap-2.5 md:text-sm',
                      i === index
                        ? 'bg-card text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <span
                      className={cn(
                        'grid size-5 shrink-0 place-items-center rounded-full border text-[11px]',
                        ok
                          ? 'border-success bg-success/15 text-success'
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
          className="grid min-w-0 content-start gap-4 rounded-md border bg-card/92 p-4 shadow-xl sm:p-5"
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
