import type { ImgHTMLAttributes } from 'react'

/**
 * A picture that loads fast on a phone: give its real width and height (so the page does not jump), and it loads only when it is about to be seen.
 * `alt` is required: say what the picture shows, or alt="" when it is only decoration.
 * Mark the one big picture at the top of the first page with priority (it then loads at once).
 *
 *   <Img src="/team.webp" alt="Our team at the science fair" width={1200} height={800} />
 */
export function Img({ alt, width, height, priority = false, className = '', ...rest }: ImgHTMLAttributes<HTMLImageElement> & { alt: string; width: number; height: number; priority?: boolean }) {
  return (
    <img
      alt={alt}
      width={width}
      height={height}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      {...(priority ? { fetchpriority: 'high' } : {})}
      className={`ui-img ${className}`.trim()}
      {...rest}
    />
  )
}
