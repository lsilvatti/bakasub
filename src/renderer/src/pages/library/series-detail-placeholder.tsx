import { Link, useParams } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'

/** Placeholder detail route created for #211; full series detail content is implemented in #212. */
export function SeriesDetailPlaceholder(): React.JSX.Element {
  const { t } = useTranslation()
  const { seriesId } = useParams({ from: '/shell/series/$seriesId' })
  return (
    <div className="grid gap-3 px-8 py-7">
      <div>
        <Button variant="outline" size="sm" asChild>
          <Link to="/series">
            <ArrowLeft aria-hidden />
            {t('actions.back')}
          </Link>
        </Button>
      </div>
      <h1 className="text-xl font-semibold tracking-tight">
        {t('pages.series.title')} <span className="data text-muted-foreground">#{seriesId}</span>
      </h1>
      <p className="text-sm text-muted-foreground">{t('pages.notBuilt')}</p>
    </div>
  )
}
