import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { QbittorrentError, createCategory, prepareFolder, type SaveLocations } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { IconButton } from '../components/IconButton'
import { Input } from '../components/Input'
import { Sheet } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { useSaves, type SaveOutcome } from '../lib/useSaves'
import { categoryFolder, isAbsolute, knownFolders } from '../torrents/folders'
import { FolderField } from './FolderField'
import { folderFailure, type FolderFailure } from './folderFailure'
import './FoldersSheet.css'

/** Why qBittorrent didn't create a category: its name, refused at the field, or as for a folder. */
export type CreateFailure = 'folders.nameRefused' | FolderFailure

export interface NewCategory {
  name: string
  folder: string
}

/** Creates a category, its folder made first, and says why qBittorrent didn't, if it didn't. */
export async function saveNewCategory({ name, folder }: NewCategory): Promise<CreateFailure | undefined> {
  try {
    // An empty folder is the default save path and the name, which qBittorrent makes itself.
    if (folder) await prepareFolder(folder)
  } catch (error) {
    return folderFailure(error)
  }
  try {
    await createCategory(name, folder)
    return undefined
  } catch (error) {
    // qBittorrent answers 409 to a name it has and to one it doesn't allow (`a//b`), and says which
    // only in a text Kinopeer doesn't read.
    if (folderFailure(error) !== 'common.qbtFailed_kinopeer' && error instanceof QbittorrentError && error.status === 409) return 'folders.nameRefused'
    return folderFailure(error)
  }
}

/** The categories for movies and series, as far as qBittorrent created them, and the first it didn't. */
export interface StartersOutcome {
  created: string[]
  failed?: CreateFailed
}

/** A category qBittorrent didn't create, and why. */
export interface CreateFailed extends NewCategory {
  said: CreateFailure
}

/** Creates the categories for movies and series one after the other, stopping at the first that fails. */
export async function saveStarterCategories(starters: NewCategory[]): Promise<StartersOutcome> {
  const created: string[] = []
  for (const starter of starters) {
    const said = await saveNewCategory(starter)
    if (said) return { created, failed: { ...starter, said } }
    created.push(starter.name)
  }
  return { created }
}

/** A toast's text for the categories for movies and series, once some were created. */
export function startersCreatedText(t: TFunction, outcome: StartersOutcome): string {
  if (!outcome.failed) return t('folders.startersCreated')
  return `${t('folders.startersPartly', { created: outcome.created[0], failed: outcome.failed.name })} ${createFailedText(t, outcome.failed)}`
}

/** Why a category wasn't created, where its form isn't shown: naming it, or its folder. */
export function createFailedText(t: TFunction, failed: CreateFailed): string {
  if (failed.said === 'folders.nameRefused') return t('folders.nameRefusedNamed', { name: failed.name })
  if (failed.said === 'move.cantCreate') return t('folders.cantCreateNamed', { folder: failed.folder })
  return t(failed.said)
}

interface NewCategoryFormProps {
  folders: SaveLocations
  /** The category being created, while it's sent. */
  sending?: NewCategory
  failure?: CreateFailure
  onCreate: (category: NewCategory) => void
}

/** A new category: its name, and a folder of its own or none, which keeps it in the default one. */
export function NewCategoryForm({ folders, sending, failure, onCreate }: NewCategoryFormProps) {
  const { t } = useTranslation()
  // Opened again while it's on its way, it starts from what's sent.
  const [category, setCategory] = useState(sending ?? { name: '', folder: '' })
  // The failure is said until either field changes.
  const said = useFailure(failure, category)
  const busy = sending !== undefined
  const target = trimmed(category)
  return (
    <form
      className="folders-body"
      onSubmit={(event) => {
        event.preventDefault()
        onCreate(target)
      }}
    >
      <CategoryFields folders={folders} value={category} said={said} busy={busy} onChange={setCategory}>
        <p className="t-cap c3">{t('folders.creates')}</p>
      </CategoryFields>
      {said && said !== 'folders.nameRefused' && <Banner tone="error">{t(said)}</Banner>}
      <div className="folders-actions">
        <Button type="submit" size="lg" block loading={busy} disabled={!creatable(target, folders) || busy}>
          {t('folders.create')}
        </Button>
      </div>
    </form>
  )
}

interface StarterCategoriesFormProps {
  folders: SaveLocations
  /** The categories being created, while they're sent. */
  sending?: NewCategory[]
  /** The first that qBittorrent didn't create, when it created neither. */
  failure?: CreateFailed
  onCreate: (starters: NewCategory[]) => void
}

/**
 * The categories for movies and series, for a qBittorrent with none: named as Automatic in the
 * download defaults recognizes them, in the default save path unless given a folder, created in one
 * step once confirmed.
 */
export function StarterCategoriesForm({ folders, sending, failure, onCreate }: StarterCategoriesFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [starters, setStarters] = useState(
    sending ?? [
      { name: t('folders.starterMovies'), folder: '' },
      { name: t('folders.starterSeries'), folder: '' },
    ],
  )
  const said = useFailure(failure, starters)
  const busy = sending !== undefined
  const targets = starters.map(trimmed)
  const distinct = targets[0].name !== targets[1].name
  return (
    <form
      className="folders-body"
      onSubmit={(event) => {
        event.preventDefault()
        onCreate(targets)
      }}
    >
      <p className="t-body c2">{t('folders.startersNote')}</p>
      {starters.map((starter, index) => (
        <div key={index} role="group" aria-labelledby={`${id}-${index}`} className="folders-body">
          <h3 id={`${id}-${index}`} className="t-label">
            {t(index === 0 ? 'folders.forMovies' : 'folders.forSeries')}
          </h3>
          <CategoryFields
            folders={folders}
            value={starter}
            said={said && said.name === targets[index].name ? said.said : undefined}
            busy={busy}
            onChange={(next) => setStarters((all) => all.map((one, at) => (at === index ? next : one)))}
          />
        </div>
      ))}
      <p className="t-cap c3">{t('folders.creates')}</p>
      {said && said.said !== 'folders.nameRefused' && <Banner tone="error">{t(said.said)}</Banner>}
      <div className="folders-actions">
        <Button type="submit" size="lg" block loading={busy} disabled={!distinct || !targets.every((one) => creatable(one, folders)) || busy}>
          {t('folders.create')}
        </Button>
      </div>
    </form>
  )
}

function trimmed(category: NewCategory): NewCategory {
  return { name: category.name.trim(), folder: category.folder.trim() }
}

function creatable(target: NewCategory, folders: SaveLocations): boolean {
  return !!target.name && !taken(target.name, folders) && (!target.folder || isAbsolute(target.folder))
}

// Said before anything is sent, so no folder is made for it; qBittorrent tells names apart by case.
function taken(name: string, folders: SaveLocations): boolean {
  return folders.categories.some((category) => category.name === name)
}

/** A failure as it's said: from when it comes until what it was about changes. */
function useFailure<Failure>(failure: Failure | undefined, value: unknown): Failure | undefined {
  const [said, setSaid] = useState({ failure, value })
  if (said.failure !== failure) setSaid({ failure, value })
  return said.value === value ? said.failure : undefined
}

interface CategoryFieldsProps {
  folders: SaveLocations
  value: NewCategory
  said?: CreateFailure
  busy: boolean
  onChange: (value: NewCategory) => void
  /** Said about the folder, before where the category keeps its torrents without one. */
  children?: ReactNode
}

/** A category's name and folder, with where it keeps its torrents without a folder of its own. */
function CategoryFields({ folders, value, said, busy, onChange, children }: CategoryFieldsProps) {
  const { t } = useTranslation()
  const target = trimmed(value)
  const inDefault = target.name ? categoryFolder(target.name, folders) : ''
  return (
    <>
      <Input
        label={t('fields.name')}
        value={value.name}
        error={taken(target.name, folders) ? t('folders.nameTaken', { name: target.name }) : said === 'folders.nameRefused' ? t(said) : undefined}
        autoCapitalize="words"
        readOnly={busy}
        onChange={(event) => onChange({ ...value, name: event.target.value })}
      />
      <FolderField value={value.folder} onChange={(folder) => onChange({ ...value, folder })} folders={knownFolders(folders)} readOnly={busy} />
      {children}
      {inDefault && !target.folder && <p className="t-cap c3">{t('folders.inDefaultNote', { folder: inDefault })}</p>}
    </>
  )
}

/** The creates over the add sheet (`useSaves`), by the form, with what each sends. */
export const ADD_SHEET_CATEGORY_SAVES = 'addSheetCategory'

export interface CategorySheetProps {
  open: boolean
  /** A new category, or the categories for movies and series. */
  starters: boolean
  folders: SaveLocations
  /**
   * The categories qBittorrent created, in the order sent, and what was sent, while the sheet is
   * open: its caller picks one and closes it.
   */
  onCreated: (created: string[], sent: string[]) => void
  onClose: () => void
}

/**
 * A new category, or the categories for movies and series, over the add sheet, a new one for each
 * opening. Each form's create outlives the sheet (`useSaves`, by the form): the same form opened
 * again while it's on its way, in this add sheet or another, is busy with what's sent and takes its
 * outcome; with no sheet of that form open, nothing is picked and a failure is said in a toast. The
 * add sheet shown lists what was created (`useCategoriesCreated`).
 */
export function CategorySheet({ open, starters, folders, onCreated, onClose }: CategorySheetProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const target = starters ? 'starters' : 'new'
  const [failure, setFailure] = useState<CreateFailed>()
  // Whether the outcome has this sheet to say it in, as it settles.
  const shown = useRef(open)
  useEffect(() => {
    shown.current = open
  })
  const creating = useSaves<NewCategory[]>(ADD_SHEET_CATEGORY_SAVES, (outcome, sent, settledFor) => {
    if (settledFor !== target || !shown.current) return false
    const result = outcomeOf(outcome, sent)
    if (result.created.length === 0) setFailure(result.failed)
    else
      onCreated(
        result.created,
        sent.map((category) => category.name),
      )
    return true
  })
  const sending = creating.pending(target)
  const create = async (categories: NewCategory[]) => {
    setFailure(undefined)
    const settled = await creating.send(target, categories, () => saveStarterCategories(categories))
    if (!settled) return
    const result = outcomeOf(settled, categories)
    if (result.created.length > 0) {
      toast.show(starters ? startersCreatedText(t, result) : t('folders.created'), { icon: result.failed ? 'alert' : 'folder' })
    } else if (!settled.taken && result.failed) toast.show(createFailedText(t, result.failed), { icon: 'alert' })
  }
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t(starters ? 'folders.starters' : 'folders.newCategory')}
      leading={<IconButton icon="chevron-left" label={t('common.back')} iconSize={24} onClick={onClose} />}
    >
      {starters ? (
        <StarterCategoriesForm folders={folders} sending={sending} failure={failure} onCreate={(all) => void create(all)} />
      ) : (
        <NewCategoryForm folders={folders} sending={sending?.[0]} failure={failure?.said} onCreate={(one) => void create([one])} />
      )}
    </Sheet>
  )
}

/** Calls `listed` whenever a create over an add sheet created a category, wherever it was sent. */
export function useCategoriesCreated(listed: () => void) {
  useSaves<NewCategory[]>(ADD_SHEET_CATEGORY_SAVES, (outcome, sent) => {
    if (outcomeOf(outcome, sent).created.length > 0) listed()
    return false
  })
}

/** What a create over the add sheet settled to: none created when the request itself threw. */
function outcomeOf(outcome: SaveOutcome, sent: NewCategory[]): StartersOutcome {
  return outcome.ok ? (outcome.result as StartersOutcome) : { created: [], failed: { ...sent[0], said: 'common.qbtFailed' } }
}
