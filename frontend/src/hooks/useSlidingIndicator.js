import { useLayoutEffect, useRef, useState } from 'react'

/**
 * Measures the active [data-key] child inside the returned container ref and
 * returns a style for an absolutely-positioned indicator that glides to it —
 * so switching segments reads as one element moving, not two flat states
 * swapping. Re-measures on resize since labels can reflow at narrow widths.
 */
export function useSlidingIndicator(activeKey) {
  const containerRef = useRef(null)
  const [style, setStyle] = useState({ opacity: 0 })

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const measure = () => {
      const active = container.querySelector(`[data-key="${activeKey}"]`)
      if (!active) {
        setStyle((s) => ({ ...s, opacity: 0 }))
        return
      }
      setStyle({
        opacity: 1,
        width: active.offsetWidth,
        height: active.offsetHeight,
        transform: `translate(${active.offsetLeft}px, ${active.offsetTop}px)`,
      })
    }

    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    return () => ro.disconnect()
  }, [activeKey])

  return { containerRef, indicatorStyle: style }
}
