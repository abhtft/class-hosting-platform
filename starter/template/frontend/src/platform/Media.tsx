import type { CSSProperties, ReactNode } from 'react'
import generatedCatalog from '../media.gen.json'

export type MediaEntry = {
  src: string
  alt: string
  width: number | null
  height: number | null
  kind: 'image' | 'video' | 'audio' | 'doc'
  title: string
  decorative?: boolean
}

const entries = generatedCatalog as Record<string, MediaEntry>

/** Look up an approved media item by id from `resources/catalog.json` (built into `media.gen.json`). */
export function media(id: string): MediaEntry | undefined {
  return entries[id]
}

export type MediaProps = {
  id: string
  alt?: string
  width?: number
  height?: number
  priority?: boolean
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

/**
 * Render an approved item from `resources/` by its catalog id.
 * Always use `<Media id="..." />` (or `media('...')`) instead of hard-coding `/media/...` paths.
 */
export function Media({ id, alt, width, height, priority = false, className = '', style, children }: MediaProps) {
  const entry = media(id)
  if (!entry) {
    return (
      <span className={`ui-media-missing ${className}`.trim()} style={style} data-media-id={id}>
        Missing media: {id}
      </span>
    )
  }
  if (entry.kind === 'video') {
    return (
      <video
        controls
        preload="metadata"
        src={entry.src}
        width={width ?? entry.width ?? undefined}
        height={height ?? entry.height ?? undefined}
        aria-label={alt ?? (entry.title || undefined)}
        className={`ui-media-video ${className}`.trim()}
        style={style}
      />
    )
  }
  if (entry.kind === 'audio') {
    return (
      <audio
        controls
        preload="metadata"
        src={entry.src}
        aria-label={alt ?? (entry.title || undefined)}
        className={className || undefined}
        style={style}
      />
    )
  }
  if (entry.kind === 'doc') {
    return (
      <a href={entry.src} target="_blank" rel="noopener noreferrer" className={className || undefined} style={style}>
        {children ?? (entry.title || id)}
      </a>
    )
  }
  const resolvedAlt = alt !== undefined ? alt : entry.decorative ? '' : entry.alt
  return (
    <img
      src={entry.src}
      alt={resolvedAlt}
      width={width ?? entry.width ?? undefined}
      height={height ?? entry.height ?? undefined}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      {...(priority ? { fetchpriority: 'high' } : {})}
      className={`ui-img ${className}`.trim()}
      style={style}
    />
  )
}
