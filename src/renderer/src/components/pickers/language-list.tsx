import { ArrowUp, Plus, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@renderer/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { languageName, TARGET_LANGUAGES } from '@renderer/lib/languages'

/**
 * The chosen languages plus "Add language" (searchable). Shared by Settings → Translation's
 * "Translate from" (ordered: `onMoveUp` numbers the rows) and "Translate into" (`defaultTag` +
 * `onMakeDefault`). Controlled: the parent persists. The last item cannot be removed.
 */
export function LanguageList({
  tags,
  onAdd,
  onRemove,
  onMoveUp,
  defaultTag,
  onMakeDefault,
  disabled
}: {
  tags: readonly string[]
  onAdd: (tag: string) => void
  onRemove: (tag: string) => void
  /** Ordered list: rows are numbered and can move up. */
  onMoveUp?: (index: number) => void
  defaultTag?: string | null
  onMakeDefault?: (tag: string) => void
  disabled?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const name = (tag: string): string => languageName(tag, i18n.language)
  const ordered = !!onMoveUp

  return (
    <div className="grid w-full max-w-72 gap-2 sm:w-72">
      <ol className="grid min-w-0 divide-y border-y">
        {tags.map((tag, i) => (
          <li
            key={tag}
            className="flex min-h-11 min-w-0 items-center gap-2 px-2.5 py-1 text-sm sm:min-h-10 sm:py-0"
          >
            {ordered ? (
              <span className="w-4 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            ) : null}
            <span className="min-w-0 flex-1 truncate">{name(tag)}</span>
            {onMakeDefault ? (
              defaultTag === tag ? (
                <Badge tone="primary">{t('languages.default')}</Badge>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => onMakeDefault(tag)}
                >
                  {t('languages.makeDefault')}
                </Button>
              )
            ) : null}
            {ordered ? (
              <Button
                variant="ghost"
                size="icon"
                className="relative size-9 before:absolute before:-inset-1 before:content-[''] sm:size-7 sm:before:hidden [@media(pointer:coarse)]:size-9 [@media(pointer:coarse)]:before:block"
                disabled={disabled || i === 0}
                aria-label={t('settings.translation.up', { name: name(tag) })}
                onClick={() => onMoveUp(i)}
              >
                <ArrowUp />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="icon"
              className="relative size-9 before:absolute before:-inset-1 before:content-[''] sm:size-7 sm:before:hidden [@media(pointer:coarse)]:size-9 [@media(pointer:coarse)]:before:block"
              disabled={disabled || tags.length <= 1}
              aria-label={t('settings.translation.remove', { name: name(tag) })}
              onClick={() => onRemove(tag)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ol>
      <AddLanguage exclude={tags} onAdd={onAdd} disabled={disabled} />
    </div>
  )
}

/** "Add language": a combobox with search over the curated list, minus what is already chosen. */
function AddLanguage({
  exclude,
  onAdd,
  disabled
}: {
  exclude: readonly string[]
  onAdd: (tag: string) => void
  disabled?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const ui = i18n.language
  const options = useMemo(() => {
    const taken = new Set(exclude)
    return TARGET_LANGUAGES.filter((tag) => !taken.has(tag))
      .map((tag) => ({ tag, name: languageName(tag, ui) }))
      .sort((a, b) => a.name.localeCompare(b.name, ui))
  }, [exclude, ui])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={t('settings.translation.add')}
          disabled={disabled || options.length === 0}
          className="justify-start font-normal text-muted-foreground"
        >
          <Plus className="size-4" />
          {t('settings.translation.add')}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0">
        <Command loop>
          <CommandInput placeholder={t('languages.search')} />
          <CommandList className="max-h-64">
            <CommandEmpty>{t('languages.empty')}</CommandEmpty>
            {options.map(({ tag, name }) => (
              <CommandItem
                key={tag}
                value={`${name} ${tag}`}
                onSelect={() => {
                  onAdd(tag)
                  setOpen(false)
                }}
              >
                <span className="flex-1">{name}</span>
                <span className="font-mono text-xs text-muted-foreground">{tag}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
