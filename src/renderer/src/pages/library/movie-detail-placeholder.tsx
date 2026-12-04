import { Link, useParams } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'

/** Placeholder detail route created for #213; full movie detail content is implemented in #214. */
export function MovieDetailPlaceholder(): React.JSX.Element {
  const { t } = useTranslation()
  const { movieId } = useParams({ from: '/shell/movies/$movieId' })
  return (
    <div className="grid gap-3 px-8 py-7">
      <div>
        <Button variant="outline" size="sm" asChild>
          <Link to="/movies">
            <ArrowLeft aria-hidden />
            {t('actions.back')}
          </Link>
        </Button>
      </div>
      <h1 className="text-xl font-semibold tracking-tight">
        {t('pages.movies.title')} <span className="data text-muted-foreground">#{movieId}</span>
      </h1>
      <p className="text-sm text-muted-foreground">{t('pages.notBuilt')}</p>
    </div>
  )
}
