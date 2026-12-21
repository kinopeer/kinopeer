import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  QbittorrentError,
  createCategory,
  getFolders,
  prepareFolder,
  removeCategories,
  setAutoTmm,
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
import { Input } from '../components/Input'
import { IconButton } from '../components/IconButton'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { Toggle } from '../components/Toggle'
import { qbtFailedText, unreachableText } from '../lib/unreachable'
import { useRequest } from '../lib/useRequest'
import { useSaves } from '../lib/useSaves'
import { forgetCategoryDefaults, type SharedOutcome } from '../settings/settings'
import { categoryFolder, isAbsolute, knownFolders, sameFolder } from '../torrents/folders'
import { FolderField } from './FolderField'
import { categoryFailure, folderFailure, type FolderFailure } from './folderFailure'
import './FoldersSheet.css'

/**
 * What the sheet shows past its list: the folder being changed, qBittorrent's default save path or
 * a category's, as the list had it, or the form of a new category.
 */
type Editing = { category?: Category; creating?: boolean }

/** What the sheet shows: the list, a folder by its `keyOf`, the new category's form, or nothing while it's closed. */
const LIST = 'list'
const CLOSED = 'closed'
const NEW = 'new'

function keyOf(category?: Category): string {
  return category ? `category:${category.name}` : 'default'
}

function shownOf(editing: Editing | null): string {
  if (!editing) return LIST
  return editing.creating ? NEW : keyOf(editing.category)
}

/** The saves of qBittorrent's folders (`useSaves`), by `keyOf`, with the folder sent. */
const FOLDER_SAVES = 'folder'
/** The save of automatic management for new torrents (`useSaves`), its one target, with the value sent. */
const AUTO_TMM_SAVES = 'autoTmm'
const AUTO_TMM = 'qbittorrent'
/** The save of a new category (`useSaves`), its one target `NEW`, with its name and folder. */
const CREATE_SAVES = 'createCategory'
/** The deletes of categories (`useSaves`), by the category's `keyOf`, with every name sent. */
const DELETE_SAVES = 'deleteCategory'

/** Why qBittorrent didn't create a category: its name, refused at the field, or as for a folder. */
type CreateFailure = 'folders.nameRefused' | FolderFailure

interface NewCategory {
  name: string
  folder: string
}

/** Creates a category, its folder made first, and says why qBittorrent didn't, if it didn't. */
async function saveNewCategory({ name, folder }: NewCategory): Promise<CreateFailure | undefined> {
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
async function saveFolder(category: Category | undefined, folder: string): Promise<FolderFailure | undefined> {
  // The category's own step: its folder is made by then.
  let categoryStep = false
  try {
    // A category's own folder emptied is the default save path and its name, which qBittorrent
    // makes itself; any other is made now, so one it can't make is said here and not saved.
    if (folder) await prepareFolder(folder)
    categoryStep = category !== undefined
    if (category) await setCategoryFolder(category, folder)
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

  // What a save of automatic management settled to, over the folders it was saved on: the list
  // stays as it is rather than loading again, and the next load says what qBittorrent has.
  const [autoTmmSaved, setAutoTmmSaved] = useState<{ on: boolean; over: Folders }>()
  const loaded = useRef(folders.data)
  useEffect(() => {
    loaded.current = folders.data
  })
  const autoTmmSaving = useSaves<boolean>(AUTO_TMM_SAVES, (outcome, on) => {
    // Settled while the folders load, it may be newer than their answer: they're asked again
    // (closed, nothing is: opened again, they load anew).
    if (outcome.ok) {
      if (loaded.current) setAutoTmmSaved({ on, over: loaded.current })
      else folders.retry()
    }
    // A switch has no place to say a failure: its caller says it in a toast.
    return false
  })
  const switchAutoTmm = async (on: boolean) => {
    const settled = await autoTmmSaving.send(AUTO_TMM, on, () => setAutoTmm(on))
    if (settled && !settled.ok) toast.show(qbtFailedText(t, settled.error), { icon: 'alert' })
  }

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
    else if (said === 'folders.nameRefused') toast.show(t('folders.nameRefusedNamed', { name: category.name }), { icon: 'alert' })
    else if (said === 'move.cantCreate') toast.show(t('folders.cantCreateNamed', { folder: category.folder }), { icon: 'alert' })
    else toast.show(t(said), { icon: 'alert' })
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

  const save = async (category: Category | undefined, folder: string) => {
    setFailure(undefined)
    const settled = await saving.send(keyOf(category), folder, () => saveFolder(category, folder))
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
  const sendingAutoTmm = autoTmmSaving.pending(AUTO_TMM)
  const autoTmm = sendingAutoTmm ?? (autoTmmSaved && autoTmmSaved.over === data ? autoTmmSaved.on : data?.autoTmm)
  // qBittorrent puts new torrents in the default folder whatever their category's says.
  const unused = !!data && data.categories.length > 0 && !autoTmm && !data.categoryPathsInManualMode
  return (
    <SheetPresence>
      <Sheet
        open={open}
        onClose={close}
        title={editing ? (editing.creating ? t('folders.newCategory') : (editing.category?.name ?? t('folders.default'))) : t('move.known')}
        leading={editing && <IconButton icon="chevron-left" label={t('common.back')} iconSize={24} onClick={back} />}
      >
        {editing?.creating && data ? (
          <NewCategoryForm folders={data} sending={creating.pending(NEW)} failure={failure} onCreate={(category) => void create(category)} />
        ) : editing && data ? (
          <FolderForm
            folders={data}
            category={editing.category}
            sending={saving.pending(key)}
            deleting={deleting.pending(key) !== undefined}
            failure={failure as FolderFailure | undefined}
            onSave={(folder) => void save(editing.category, folder)}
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
            {data && <AutoTmmSwitch on={!!autoTmm} unused={unused} busy={sendingAutoTmm !== undefined} onChange={(on) => void switchAutoTmm(on)} />}
            {data && (
              <ul className="folders-list">
                <FolderRow label={t('folders.default')} folder={data.defaultPath} onClick={() => show({})} />
                {data.categories.map((category) => (
                  <FolderRow
                    key={category.name}
                    label={category.name}
                    folder={categoryFolder(category.name, data)}
                    onClick={() => show({ category })}
                  />
                ))}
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

/**
 * qBittorrent's automatic management for new torrents, in words of what it does: their category's
 * folder. First in the sheet, since it decides what the folders under it do; while categories'
 * folders go unused, its hint says so.
 */
function AutoTmmSwitch({ on, unused, busy, onChange }: { on: boolean; unused: boolean; busy: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation()
  const hintId = useId()
  return (
    <div className="folders-toggle">
      <span className="folders-toggle-text">
        <span className="t-body">{t('folders.autoTmm')}</span>
        <span id={hintId} className={unused ? 't-cap c-warn' : 't-cap c3'}>
          {t(unused ? 'folders.unused' : 'folders.autoTmmHint')}
        </span>
      </span>
      <Toggle label={t('folders.autoTmm')} checked={on} disabled={busy} aria-describedby={hintId} onChange={onChange} />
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
function FolderForm({ folders, category, sending, deleting, failure, onSave, onDelete }: FolderFormProps) {
  const { t } = useTranslation()
  const current = category ? categoryFolder(category.name, folders) : folders.defaultPath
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

  const relocates = category ? folders.relocateOnCategoryPathChange : folders.relocateOnDefaultPathChange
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
      <p className="t-cap c2">{t(relocates ? 'folders.relocates' : 'folders.toManual')}</p>
      {category && <p className="t-cap c3">{t('folders.inDefaultNote', { folder: inDefault })}</p>}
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

interface NewCategoryFormProps {
  folders: Folders
  /** The category being created, while it's sent. */
  sending?: NewCategory
  failure?: CreateFailure
  onCreate: (category: NewCategory) => void
}

/** A new category: its name, and a folder of its own or none, which keeps it in the default one. */
function NewCategoryForm({ folders, sending, failure, onCreate }: NewCategoryFormProps) {
  const { t } = useTranslation()
  // Opened again while it's on its way, it starts from what's sent.
  const [name, setName] = useState(sending?.name ?? '')
  const [folder, setFolder] = useState(sending?.folder ?? '')
  // The failure is said until either field changes.
  const [said, setSaid] = useState(failure)
  const [lastFailure, setLastFailure] = useState(failure)
  if (lastFailure !== failure) {
    setLastFailure(failure)
    setSaid(failure)
  }
  const busy = sending !== undefined
  const target = { name: name.trim(), folder: folder.trim() }
  // Said before anything is sent, so no folder is made for it; qBittorrent tells names apart by case.
  const taken = folders.categories.some((category) => category.name === target.name)
  const inDefault = target.name ? categoryFolder(target.name, folders) : ''
  return (
    <form
      className="folders-body"
      onSubmit={(event) => {
        event.preventDefault()
        onCreate(target)
      }}
    >
      <Input
        label={t('fields.name')}
        value={name}
        error={taken ? t('folders.nameTaken', { name: target.name }) : said === 'folders.nameRefused' ? t(said) : undefined}
        autoCapitalize="words"
        readOnly={busy}
        onChange={(event) => {
          setName(event.target.value)
          setSaid(undefined)
        }}
      />
      <FolderField
        value={folder}
        onChange={(next) => {
          setFolder(next)
          setSaid(undefined)
        }}
        folders={knownFolders(folders)}
        readOnly={busy}
      />
      <p className="t-cap c3">{t('folders.creates')}</p>
      {inDefault && !target.folder && <p className="t-cap c3">{t('folders.inDefaultNote', { folder: inDefault })}</p>}
      {said && said !== 'folders.nameRefused' && <Banner tone="error">{t(said)}</Banner>}
      <div className="folders-actions">
        <Button type="submit" size="lg" block loading={busy} disabled={!target.name || taken || (!!target.folder && !isAbsolute(target.folder)) || busy}>
          {t('folders.create')}
        </Button>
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
