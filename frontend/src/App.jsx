import { useState, useRef, useEffect } from 'react'
import DataFlow from './pages/DataFlow.jsx'
import NumpyVisualizer from './pages/NumpyVisualizer.jsx'
import PandasVisualizer from './pages/PandasVisualizer.jsx'
import Walkthrough from './pages/Walkthrough.jsx'
import Icon from './components/Icon.jsx'
import './styles/studio.css'

const pages = [
  ['explainer', 'Code explainer', 'code', Walkthrough],
  ['dataflow', 'Data flow', 'flow', DataFlow],
  ['numpy', 'NumPy', 'grid', NumpyVisualizer],
  ['pandas', 'Pandas', 'table', PandasVisualizer],
]

function currentPage() {
  return pages.find(([key]) => location.pathname === '/' + key || location.hash === '#' + key) || pages[0]
}

export default function App() {
  const [[route, title, , Page], setPage] = useState(currentPage)
  const [theme, setTheme] = useState(() => localStorage.getItem('app_theme') || 'light')
  const [layout, setLayout] = useState(() => localStorage.getItem('layout_mode') || 'split')
  const [isResizing, setResizing] = useState(false)
  const [splitRatio, setRatio] = useState(() => Number(localStorage.getItem('split_ratio')) || 40)
  const splitContainerRef = useRef(null)
  const studio = route === 'explainer'
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    function change() { setPage(currentPage()); setExporting(false) }
    window.addEventListener('popstate', change)
    window.addEventListener('hashchange', change)
    return () => {
      window.removeEventListener('popstate', change)
      window.removeEventListener('hashchange', change)
    }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('app_theme', theme)
    localStorage.setItem('layout_mode', layout)
    localStorage.setItem('split_ratio', splitRatio)
  }, [theme, layout, splitRatio])

  useEffect(() => {
    if (!isResizing) return
    function move(e) {
      const bounds = splitContainerRef.current?.getBoundingClientRect()
      if (bounds) setRatio(Math.round(Math.min(65, Math.max(20, (e.clientX - bounds.left) / bounds.width * 100))))
    }
    function stop() { setResizing(false) }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', stop)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', stop)
    }
  }, [isResizing])

  const layoutButton = <button className="tool" title={layout === 'split' ? 'Stack panels' : 'Split panels'}
    onClick={() => setLayout(layout === 'split' ? 'stacked' : 'split')}><Icon name={layout}/></button>
  return <div className="studio" data-theme={theme}>
    <header className="studio-header">
      <div className="studio-width">
        <a className="wordmark" href="/" title="Learn Code With Vengleab">
          <span><Icon name="code" size={23}/></span>Code Studio
        </a>
        <nav aria-label="Visualizers">
          {pages.map(page => {
            const [key, name, icon] = page
            const link = key === 'explainer' ? '/' : '/' + key
            return <a key={key} href={link} aria-current={route === key ? 'page' : undefined}
              onClick={e => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                e.preventDefault()
                if (route !== key) {
                  history.pushState({}, '', link)
                  setPage(page)
                }
              }}><Icon name={icon} size={17}/>{name}</a>
          })}
        </nav>
        <div className="studio-actions">
          <button className="tool" title={theme === 'light' ? 'Dark theme' : 'Light theme'}
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={20}/>
          </button>
          {studio && <button className="tool outline" onClick={() => setExporting(true)}><Icon name="download" size={16}/>Export GIF</button>}
        </div>
      </div>
    </header>
    <div className={studio ? 'studio-width' : 'app-container'}>
      {!studio && <div className="toolbar"><h1>{title} visualizer</h1>{layoutButton}</div>}
      <Page theme={theme} layout={layout} splitRatio={splitRatio} isResizing={isResizing}
        splitContainerRef={splitContainerRef} onMouseDown={e => { e.preventDefault(); setResizing(true) }}
        onResetSplit={() => setRatio(studio ? 40 : 33)} layoutButton={layoutButton}
        exporting={exporting} onCloseExport={() => setExporting(false)} />
    </div>
  </div>
}
