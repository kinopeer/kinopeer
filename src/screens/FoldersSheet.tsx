import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  getFolders,
  prepareFolder,
  removeCategories,
  setAutoTmm,
  setIncompleteApart,
  setIncompleteFolder,
  setCategoryFolder,
  setDefaultSavePath,
  unreachable,
  type Category,
  type Folders,
} from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { IconButton } from '../components/IconButton'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { Toggle } from '../components/Toggle'
import { qbtFailedText, unreachableText } from '../lib/unreachable'
import { useRequest, type RequestState } from '../lib/useRequest'
import { useSaves } from '../lib/useSaves'
import { forgetCategoryDefaults, type SharedOutcome } from '../settings/settings'
import { categoryFolder, isAbsolute, knownFolders, sameFolder } from '../torrents/folders'
import { FolderField } from './FolderField'
import { categoryFailure, folderFailure, type FolderFailure } from './folderFailure'
import {
  NewCategoryForm,
  StarterCategoriesForm,
  createFailedText,
  saveNewCategory,
  saveStarterCategories,
  startersCreatedText,
  type CreateFailure,
  type NewCategory,
  type StartersOutcome,
} from './NewCategory'
import './FoldersSheet.css'

/**
 * What the sheet shows past its list: the folder being changed, qBittorrent's default save path, a
 * category's, as the list had it, or the one for incomplete downloads, or the form of a new category.
 */
type Editing = { category?: Category; incomplete?: boolean; creating?: boolean; starters?: boolean }

/** What the sheet shows: the list, a folder by its `keyOf`, the new category's form, or nothing while it's closed. */
const LIST = 'list'
const CLOSED = 'closed'
const NEW = 'new'
const STARTERS = 'starters'
const INCOMPLETE = 'incomplete'

function keyOf(category?: Category): string {
  return category ? `category:${category.name}` : 'default'
}

function shownOf(editing: Editing | null): string {
  if (!editing) return LIST
  if (editing.starters) return STARTERS
  if (editing.incomplete) return INCOMPLETE
  return editing.creating ? NEW : keyOf(editing.category)
}

/** The saves of qBittorrent's folders (`useSaves`), by `shownOf`, with the folder sent. */
const FOLDER_SAVES = 'folder'
/** The save of automatic management for new torrents (`useSaves`), its one target, with the value sent. */
const AUTO_TMM_SAVES = 'autoTmm'
/** The save of incomplete downloads kept apart (`useSaves`), its one target, with the value sent. */
const INCOMPLETE_APART_SAVES = 'incompleteApart'
/** A switch's one target. */
const SWITCH = 'qbittorrent'
/** The save of a new category (`useSaves`), its one target `NEW`, with its name and folder. */
const CREATE_SAVES = 'createCategory'
/** The save of the categories for movies and series (`useSaves`), its one target `STARTERS`, with both. */
const STARTERS_SAVES = 'starterCategories'
/** The deletes of categories (`useSaves`), by the category's `keyOf`, with every name sent. */
const DELETE_SAVES = 'deleteCategory'

/**
 * Deletes a category with its subcategories, which qBittorrent deletes with it while subcategories
 * are on; then the download defaults that named one go back to Automatic.
 */
async function deleteCategories(names: string[]): Promise<SharedOutcome> {
  await removeCategories(names)
  return forgetCategoryDefaults(names)
}

/**
 * The category and its subcategories, as qBittorrent lists them; with subcategories off (up to
 * 5.1), `a/b` is a category of its own, which stays.
 */
function withSubcategories(name: string, folders: Folders): string[] {
  if (!folders.subcategoryTree) return [name]
  return [name, ...folders.categories.map((category) => category.name).filter((other) => other.startsWith(`${name}/`))]
}

/** Saves a folder, made first, and says why qBittorrent didn't take it, if it didn't. */
async function saveFolder({ category, incomplete }: Editing, folder: string): Promise<FolderFailure | undefined> {
  // The category's own step: its folder is made by then.
  let categoryStep = false
  try {
    // A category's own folder emptied is the default save path and its name, which qBittorrent
    // makes itself; any other is made now, so one it can't make is said here and not saved.
    if (folder) await prepareFolder(folder)
    categoryStep = category !== undefined
    if (category) await setCategoryFolder(category, folder)
    else if (incomplete) await setIncompleteFolder(folder)
    else await setDefaultSavePath(folder)
    return undefined
  } catch (error) {
    return categoryStep ? categoryFailure(error) : folderFailure(error)
  }
}

export interface FoldersSheetProps {
  open: boolean
  onClose: () => void
  /** A category was created or deleted: what lists them asks again. */
  onCategoriesChanged?: () => void
}

/**
 * qBittorrent's folders, from Settings: the default save path and each category's, loaded when the
 * sheet opens. Picking one changes it in the same sheet. A save outlives its form and the sheet
 * (`useSaves`): the folder stays busy if it's opened again, and its outcome moves the sheet only
 * while that folder is shown, else it's a toast.
 */
export function FoldersSheet({ open, onClose, onCategoriesChanged }: FoldersSheetProps) {
  const { t } = useTranslation()
  const toast = useToast()
  // Opened again, it shows nothing from before until qBittorrent answers: a change that settled
  // while it was closed would otherwise show as it was.
  const folders = useRequest(open ? 'qbt|folders' : null, (signal) => getFolders(signal), { forgetOnLeave: true })
  const [editing, setEditing] = useState<Editing | null>(null)
  // The last save's failure, said while its folder is shown: any move in the sheet clears it.
  const [failure, setFailure] = useState<CreateFailure>()
  // Delete's confirmation, over the category shown, and why its last delete failed.
  const [confirming, setConfirming] = useState(false)
  const [deleteFailure, setDeleteFailure] = useState<unknown>()
  const shown = useRef(CLOSED)
  useEffect(() => {
    shown.current = open ? shownOf(editing) : CLOSED
  }, [open, editing])
  // A save settled while another folder was shown: the list asks again when it's back.
  const stale = useRef(false)

  // A save that settles moves the sheet only while its folder is shown; the list shows what
  // qBittorrent has now, at once when it's shown, else when it's back.
  const saving = useSaves<string>(FOLDER_SAVES, (outcome, _sent, key) => {
    const where = shown.current
    const said = outcome.ok ? (outcome.result as FolderFailure | undefined) : 'common.qbtFailed'
    if (where === key) {
      if (said !== undefined) {
        setFailure(said)
        if (said === 'folders.categoryGone') stale.current = true
      } else {
        stale.current = false
        setEditing(null)
        folders.retry()
      }
      return true
    }
    if (said === undefined || said === 'folders.categoryGone') {
      if (where === LIST) folders.retry()
      else if (where !== CLOSED) stale.current = true
    }
    return false
  })

  // The switches: what a save settled to, over the folders it was saved on.
  const loaded = useRef(folders.data)
  useEffect(() => {
    loaded.current = folders.data
  })
  const autoTmm = useFolderSwitch(AUTO_TMM_SAVES, setAutoTmm, (data) => data.autoTmm, folders, loaded)
  const incompleteApart = useFolderSwitch(INCOMPLETE_APART_SAVES, setIncompleteApart, (data) => data.downloadPath, folders, loaded)

  // A category created or deleted: the list shows what qBittorrent has now, at once when it's
  // shown, else when it's back, and what else lists them asks again.
  const categoriesChanged = () => {
    const where = shown.current
    if (where === LIST) folders.retry()
    else if (where !== CLOSED) stale.current = true
    onCategoriesChanged?.()
  }
  const creating = useSaves<NewCategory>(CREATE_SAVES, (outcome) => {
    const said = outcome.ok ? (outcome.result as CreateFailure | undefined) : 'common.qbtFailed'
    if (shown.current === NEW) {
      if (said !== undefined) {
        setFailure(said)
        return true
      }
      stale.current = false
      setEditing(null)
      folders.retry()
      onCategoriesChanged?.()
      return true
    }
    if (said === undefined) categoriesChanged()
    return false
  })
  const create = async (category: NewCategory) => {
    setFailure(undefined)
    const settled = await creating.send(NEW, category, () => saveNewCategory(category))
    if (!settled) return
    const said = settled.ok ? settled.result : 'common.qbtFailed'
    if (said === undefined) toast.show(t('folders.created'), { icon: 'folder' })
    else if (settled.taken) return
    else toast.show(createFailedText(t, { ...category, said }), { icon: 'alert' })
  }

  // The categories for movies and series: shown, created ones close the form, none says why at the field.
  const [startersFailure, setStartersFailure] = useState<StartersOutcome['failed']>()
  const creatingStarters = useSaves<NewCategory[]>(STARTERS_SAVES, (outcome, starters) => {
    const result = outcome.ok ? (outcome.result as StartersOutcome) : { created: [], failed: { ...starters[0], said: 'common.qbtFailed' as const } }
    if (shown.current === STARTERS) {
      if (result.created.length === 0) {
        setStartersFailure(result.failed)
        return true
      }
      stale.current = false
      setEditing(null)
      folders.retry()
      onCategoriesChanged?.()
      return true
    }
    if (result.created.length > 0) categoriesChanged()
    return false
  })
  const createStarters = async (starters: NewCategory[]) => {
    setStartersFailure(undefined)
    const settled = await creatingStarters.send(STARTERS, starters, () => saveStarterCategories(starters))
    if (!settled) return
    const result = settled.ok ? settled.result : { created: [], failed: { ...starters[0], said: 'common.qbtFailed' as const } }
    if (result.created.length > 0) toast.show(startersCreatedText(t, result), { icon: result.failed ? 'alert' : 'folder' })
    else if (!settled.taken && result.failed) toast.show(createFailedText(t, result.failed), { icon: 'alert' })
  }

  const deleting = useSaves<string[]>(DELETE_SAVES, (outcome, _names, key) => {
    if (shown.current === key) {
      // Said in the confirmation, open again if it was closed meanwhile.
      if (!outcome.ok) {
        setDeleteFailure(outcome.error)
        setConfirming(true)
        return true
      }
      // The confirmation goes with its category; any next folder shown starts without it.
      stale.current = false
      setEditing(null)
      folders.retry()
      onCategoriesChanged?.()
      return true
    }
    if (outcome.ok) categoriesChanged()
    return false
  })
  const remove = async (category: Category, folders: Folders) => {
    setDeleteFailure(undefined)
    const names = withSubcategories(category.name, folders)
    const settled = await deleting.send(keyOf(category), names, () => deleteCategories(names))
    if (!settled) return
    if (settled.ok) {
      toast.show(t('folders.deleted'), { icon: 'trash' })
      if (settled.result === 'store-full') toast.show(t('webui.defaultsStoreFull'), { icon: 'alert' })
    } else if (!settled.taken) toast.show(qbtFailedText(t, settled.error), { icon: 'alert' })
  }

  const show = (next: Editing | null) => {
    setEditing(next)
    setFailure(undefined)
    setStartersFailure(undefined)
    setConfirming(false)
  }
  const back = () => {
    show(null)
    if (!stale.current) return
    stale.current = false
    folders.retry()
  }
  // Opened again, it loads anew.
  const close = () => {
    show(null)
    stale.current = false
    onClose()
  }

  const save = async (target: Editing, folder: string) => {
    const { category } = target
    setFailure(undefined)
    const settled = await saving.send(shownOf(target), folder, () => saveFolder(target, folder))
    if (!settled) return
    const said = settled.ok ? settled.result : 'common.qbtFailed'
    if (said === undefined) toast.show(t('folders.saved'), { icon: 'folder' })
    // Not shown, the toast names what failed.
    else if (settled.taken) return
    else if (said === 'move.cantCreate') toast.show(t('folders.cantCreateNamed', { folder }), { icon: 'alert' })
    else if (said === 'folders.categoryGone') toast.show(t('folders.categoryGoneNamed', { name: category?.name }), { icon: 'alert' })
    else toast.show(t(said), { icon: 'alert' })
  }

  const data = folders.data
  const key = shownOf(editing)
  // qBittorrent puts new torrents in the default folder whatever their category's says.
  const unused = !!data && data.categories.length > 0 && !autoTmm.on && !data.categoryPathsInManualMode
  return (
    <SheetPresence>
      <Sheet
        open={open}
        onClose={close}
        title={editing ? titleOf(editing, t) : t('move.known')}
        leading={editing && <IconButton icon="chevron-left" label={t('common.back')} iconSize={24} onClick={back} />}
      >
        {editing?.starters && data ? (
          <StarterCategoriesForm
            folders={data}
            sending={creatingStarters.pending(STARTERS)}
            failure={startersFailure}
            onCreate={(starters) => void createStarters(starters)}
          />
        ) : editing?.creating && data ? (
          <NewCategoryForm folders={data} sending={creating.pending(NEW)} failure={failure} onCreate={(category) => void create(category)} />
        ) : editing && data ? (
          <FolderForm
            folders={data}
            category={editing.category}
            incomplete={editing.incomplete}
            sending={saving.pending(key)}
            deleting={deleting.pending(key) !== undefined}
            failure={failure as FolderFailure | undefined}
            onSave={(folder) => void save(editing, folder)}
            onDelete={() => {
              setDeleteFailure(undefined)
              setConfirming(true)
            }}
          />
        ) : (
          <div className="folders-body">
            {folders.error !== undefined && (
              <Banner tone="error" actionLabel={t('common.retry')} onAction={folders.retry}>
                {t(unreachableText(unreachable(folders.error)) === 'kinopeer' ? 'common.qbtFailed_kinopeer' : 'folders.loadFailed')}
              </Banner>
            )}
            {folders.loading && <span className="ks-spin folders-loading" role="status" aria-label={t('folders.loading')} />}
            {data && (
              <FolderSwitch
                label={t('folders.autoTmm')}
                hint={t(unused ? 'folders.unused' : 'folders.autoTmmHint')}
                warn={unused}
                {...autoTmm}
              />
            )}
            {data && <FolderSwitch label={t('folders.incompleteApart')} hint={t('folders.incompleteApartHint')} {...incompleteApart} />}
            {data && (
              <ul className="folders-list">
                <FolderRow label={t('folders.default')} folder={data.defaultPath} onClick={() => show({})} />
                {incompleteApart.on && (
                  <FolderRow label={t('folders.incomplete')} folder={data.incompleteFolder} onClick={() => show({ incomplete: true })} />
                )}
                {data.categories.map((category) => (
                  <FolderRow
                    key={category.name}
                    label={category.name}
                    folder={categoryFolder(category.name, data)}
                    onClick={() => show({ category })}
                  />
                ))}
                {data.categories.length === 0 && (
                  <li>
                    <button type="button" className="ks-row-btn folders-row" onClick={() => show({ starters: true })}>
                      <Icon name="plus" className="c2" />
                      <span className="ks-row-text folders-row-text">{t('folders.starters')}</span>
                    </button>
                  </li>
                )}
                <li>
                  <button type="button" className="ks-row-btn folders-row" onClick={() => show({ creating: true })}>
                    <Icon name="plus" className="c2" />
                    <span className="ks-row-text folders-row-text">{t('folders.newCategory')}</span>
                  </button>
                </li>
              </ul>
            )}
          </div>
        )}
      </Sheet>
      {editing?.category && data && (
        <DeleteCategoryDialog
          open={open && confirming}
          names={withSubcategories(editing.category.name, data)}
          busy={deleting.pending(key) !== undefined}
          failure={deleteFailure}
          onClose={() => setConfirming(false)}
          onConfirm={() => editing.category && void remove(editing.category, data)}
        />
      )}
    </SheetPresence>
  )
}

function titleOf(editing: Editing, t: TFunction): string {
  if (editing.starters) return t('folders.starters')
  if (editing.creating) return t('folders.newCategory')
  if (editing.incomplete) return t('folders.incomplete')
  return editing.category?.name ?? t('folders.default')
}

/**
 * One of qBittorrent's preferences the sheet switches, saved through `useSaves` by its kind, so it
 * stays busy while it's sent wherever the sheet is opened: what a save settled to shows over the
 * folders it was saved on, rather than the list loading again, and the next load says what
 * qBittorrent has. A failure is a toast, since a switch has no place to say it.
 */
function useFolderSwitch(
  kind: string,
  set: (on: boolean) => Promise<void>,
  read: (folders: Folders) => boolean,
  folders: RequestState<Folders>,
  loaded: RefObject<Folders | undefined>,
) {
  const { t } = useTranslation()
  const toast = useToast()
  const [saved, setSaved] = useState<{ on: boolean; over: Folders }>()
  const saving = useSaves<boolean>(kind, (outcome, on) => {
    // Settled while the folders load, it may be newer than their answer: they're asked again
    // (closed, nothing is: opened again, they load anew).
    if (outcome.ok) {
      if (loaded.current) setSaved({ on, over: loaded.current })
      else folders.retry()
    }
    return false
  })
  const sending = saving.pending(SWITCH)
  const data = folders.data
  const on = sending ?? (saved && saved.over === data ? saved.on : data !== undefined && read(data))
  return {
    on,
    busy: sending !== undefined,
    onChange: async (next: boolean) => {
      const settled = await saving.send(SWITCH, next, () => set(next))
      if (settled && !settled.ok) toast.show(qbtFailedText(t, settled.error), { icon: 'alert' })
    },
  }
}

/**
 * A switch over the folders, first in the sheet, since it decides what the folders under it do:
 * automatic management for new torrents, in words of what it does (their category's folder), and
 * incomplete downloads in a folder of their own. A hint says what it does; `warn` when it's why
 * something goes unused.
 */
function FolderSwitch({
  label,
  hint,
  warn = false,
  on,
  busy,
  onChange,
}: {
  label: string
  hint: string
  warn?: boolean
  on: boolean
  busy: boolean
  onChange: (on: boolean) => void
}) {
  const hintId = useId()
  return (
    <div className="folders-toggle">
      <span className="folders-toggle-text">
        <span className="t-body">{label}</span>
        <span id={hintId} className={warn ? 't-cap c-warn' : 't-cap c3'}>
          {hint}
        </span>
      </span>
      <Toggle label={label} checked={on} disabled={busy} aria-describedby={hintId} onChange={onChange} />
    </div>
  )
}

function FolderRow({ label, folder, onClick }: { label: string; folder: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" className="ks-row-btn folders-row" onClick={onClick}>
        <Icon name="folder" className="c2" />
        <span className="ks-row-text folders-row-text">
          <span>{label}</span>
          <span className="ks-row-hint folders-path">{folder}</span>
        </span>
        <Icon name="chevron-right" className="c3" />
      </button>
    </li>
  )
}

interface FolderFormProps {
  folders: Folders
  /** The category whose folder this is; none for the default save path. */
  category?: Category
  /** The folder for incomplete downloads, in place of the default save path. */
  incomplete?: boolean
  /** The folder being saved for it, while it's sent. */
  sending?: string
  /** While the category is being deleted. */
  deleting: boolean
  failure?: FolderFailure
  onSave: (folder: string) => void
  /** Asks to delete the category; none for the default save path. */
  onDelete?: () => void
}

/** One folder, typed in full or picked from the ones qBittorrent knows, and saved to qBittorrent. */
function FolderForm({ folders, category, incomplete = false, sending, deleting, failure, onSave, onDelete }: FolderFormProps) {
  const { t } = useTranslation()
  const current = category ? categoryFolder(category.name, folders) : incomplete ? folders.incompleteFolder : folders.defaultPath
  // Where the category's torrents go without a folder of its own.
  const inDefault = category
    ? categoryFolder(category.name, {
        ...folders,
        categories: folders.categories.map((other) => (other.name === category.name ? { ...other, savePath: '' } : other)),
      })
    : ''
  // Opened again while its save is on its way, it starts from what's sent.
  const [value, setValue] = useState(sending ?? current)
  const busy = sending !== undefined || deleting
  const target = value.trim()

  // A new folder for incomplete torrents follows the default save path's setting: moved, the
  // incomplete ones in it; switched to manual mode, every torrent in no category or in one that
  // follows this folder, finished ones too (qBittorrent's `SessionImpl::setDownloadPath`).
  const relocates = category ? folders.relocateOnCategoryPathChange : folders.relocateOnDefaultPathChange
  const toManual = incomplete ? 'folders.incompleteToManual' : 'folders.toManual'
  return (
    <form
      className="folders-body"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(target)
      }}
    >
      <FolderField value={value} onChange={setValue} folders={knownFolders(folders)} readOnly={busy} />
      <p className="t-cap c3">{t('folders.creates')}</p>
      <p className="t-cap c2">{t(relocates ? 'folders.relocates' : toManual)}</p>
      {category && <p className="t-cap c3">{t('folders.inDefaultNote', { folder: inDefault })}</p>}
      {/* Only finished files for a media server whose library is outside this folder, not around it. */}
      {incomplete && <p className="t-cap c3">{t('folders.incompleteNote')}</p>}
      {failure && <Banner tone="error">{t(failure)}</Banner>}
      <div className="folders-actions">
        <Button
          type="submit"
          size="lg"
          block
          loading={sending !== undefined}
          disabled={!isAbsolute(target) || sameFolder(target) === sameFolder(current) || busy}
        >
          {t('common.save')}
        </Button>
        {category && (
          <Button type="button" variant="secondary" size="lg" block disabled={!category.savePath || busy} onClick={() => onSave('')}>
            {t('folders.useDefault')}
          </Button>
        )}
        {category && onDelete && (
          <Button type="button" variant="danger-ghost" size="lg" block loading={deleting} disabled={busy} onClick={onDelete}>
            {t('folders.delete')}
          </Button>
        )}
      </div>
    </form>
  )
}

interface DeleteCategoryDialogProps {
  open: boolean
  /** The category first, then its subcategories. */
  names: string[]
  busy: boolean
  failure?: unknown
  onClose: () => void
  onConfirm: () => void
}

/** Asks before deleting a category, saying what becomes of its torrents and its subcategories. */
function DeleteCategoryDialog({ open, names, busy, failure, onClose, onConfirm }: DeleteCategoryDialogProps) {
  const { t } = useTranslation()
  const [name, ...subcategories] = names
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('folders.deleteTitle')}
      icon="trash"
      tone="danger"
      actions={
        <>
          <Button variant="secondary" block onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" block loading={busy} disabled={busy} onClick={onConfirm}>
            {t('torrent.delete')}
          </Button>
        </>
      }
    >
      <p className="t-body c2">{t('folders.deleteBody', { name })}</p>
      {subcategories.length > 0 && <p className="t-body c2">{t('folders.deleteSubcategories', { names: subcategories.join(', ') })}</p>}
      {failure !== undefined && <Banner tone="error">{qbtFailedText(t, failure)}</Banner>}
    </Dialog>
  )
}
