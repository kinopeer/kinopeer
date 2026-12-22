import { useEffect, type RefObject } from 'react'

/**
 * Calls `onSeen` when `ref`'s element, there while `active`, is wholly in view, since a page may
 * open scrolled past it. Pass a stable `onSeen`.
 */
export function useOnScreen(ref: RefObject<Element | null>, active: boolean, onSeen: () => void): void {
  useEffect(() => {
    if (!active || !ref.current) return
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && onSeen(), { threshold: 1 })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref, active, onSeen])
}
