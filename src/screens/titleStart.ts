import type { TFunction } from 'i18next'
import { posterUrl, type PosterSize, type Title } from '../api/tmdb'
import type { DeepLinkState } from '../lib/deepLink'
import type { TitleMatch } from '../torrents/titleLookup'

/** What a link knows of its title: all of it from TMDB's lists, only what a row shows from Downloads. */
export type TitleStart = TitleMatch & Partial<Title>

/**
 * What a title page's history entry keeps: what the link that opened it knew of the title (#900), so
 * the page starts from that rather than from a skeleton while TMDB answers. It stays with the entry,
 * so Back, Forward and a reload start from it too; an address opened by itself has none.
 */
export interface TitleLocationState extends DeepLinkState {
  start?: TitleStart
  /** The size of the poster shown where the link was: the page shows it until its own is in. */
  startPoster?: PosterSize
}

/** The navigation state for a link to a title's page, which every such link in the app passes. */
export function titleState(title: TitleStart, startPoster: PosterSize): TitleLocationState {
  return { start: title, startPoster }
}

/** "2024 · Movie": the year first, as the page's own line has it, so it stays in place as the rest comes. */
export function startLine(t: TFunction, start: TitleStart): string {
  return [start.year, t(start.type === 'movie' ? 'title.movie' : 'title.series')].filter(Boolean).join(' · ')
}

/** The poster the link showed, in its size, unless that's the page's own (`size`). */
export function startPosterUrl(state: TitleLocationState | null, size: PosterSize): string | undefined {
  return state?.start && state.startPoster && state.startPoster !== size ? posterUrl(state.start.posterPath, state.startPoster) : undefined
}
