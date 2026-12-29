import { useTranslation } from 'react-i18next'
import { posterUrl, type Title } from '../api/tmdb'
import { PosterCard } from '../components/PosterCard'
import { useRowScrollRestoration } from '../lib/useScrollRestoration'
import { titleKey, type DownloadsMark } from '../torrents/titleDownloads'
import { InDownloadsMark } from './InDownloadsMark'
import './PosterRow.css'
import { titleState } from './titleStart'
import { titleSubtitle } from './titleSubtitle'

export interface PosterRowProps {
  /** Ties the heading to the section, so the row is a region named by it, and names its place for Back. Unique on the page. */
  id: string
  heading: string
  titles: Title[]
  /** The marks of the titles in downloads, by `titleKey` (`useTitlesInDownloads`): their cards show them. */
  inDownloads?: ReadonlyMap<string, DownloadsMark>
}

/** A heading over a row of poster cards that scrolls sideways, each card a link to its title. Back brings it to where it was. */
export function PosterRow({ id, heading, titles, inDownloads }: PosterRowProps) {
  const { t } = useTranslation()
  const list = useRowScrollRestoration<HTMLUListElement>(id)
  return (
    <section className="poster-row" aria-labelledby={id}>
      <h2 id={id} className="t-h3 poster-row-title">
        {heading}
      </h2>
      <ul ref={list} className="poster-row-list ks-hscroll">
        {titles.map((title) => {
          const mark = inDownloads?.get(titleKey(title.type, title.id))
          return (
            <li key={`${title.type}-${title.id}`}>
              <PosterCard
                title={title.title}
                subtitle={titleSubtitle(t, title)}
                posterUrl={posterUrl(title.posterPath, 'w342')}
                to={`/title/${title.type}/${title.id}`}
                state={titleState(title, 'w342')}
                overlay={mark && <InDownloadsMark mark={mark} />}
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
