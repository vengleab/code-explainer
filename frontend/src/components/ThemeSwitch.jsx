import { useSlidingIndicator } from '../hooks/useSlidingIndicator.js'

/**
 * ThemeSwitch — Dark / Light pill toggle, shared by the header and the toolbar.
 *
 * Props:
 *   theme    — current theme key ('dark' | 'light')
 *   onChange — callback(newTheme: string)
 */
export default function ThemeSwitch({ theme, onChange }) {
  const { containerRef, indicatorStyle } = useSlidingIndicator(theme)
  return (
    <div className="theme-switch" role="group" aria-label="Theme toggle" ref={containerRef}>
      <div className="segment-indicator segment-indicator--pill" style={indicatorStyle} aria-hidden="true" />
      <button
        type="button"
        data-key="dark"
        className={`theme-btn ${theme === 'dark' ? 'active' : ''}`}
        onClick={() => onChange('dark')}
        title="Dark Theme"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
        </svg>
        Dark
      </button>
      <button
        type="button"
        data-key="light"
        className={`theme-btn ${theme === 'light' ? 'active' : ''}`}
        onClick={() => onChange('light')}
        title="Light Theme"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="5" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 1v2m0 18v2M4.22 4.22l1.42 1.42m12.72 12.72l1.42 1.42M1 12h2m18 0h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
        </svg>
        Light
      </button>
    </div>
  )
}
