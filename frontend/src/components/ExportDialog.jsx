import { useEffect, useRef, useState } from 'react'
import Controls from './Controls.jsx'
import ResultPanel from './ResultPanel.jsx'
import StatusBar from './StatusBar.jsx'
import Icon from './Icon.jsx'

export default function ExportDialog({code, cfg, theme, onClose}) {
  const dialog = useRef(null)
  const result = useRef(null)
  const [ms, setMs] = useState(() => Number(localStorage.getItem('app_ms')) || cfg.ms)
  const [quality, setQuality] = useState(() => localStorage.getItem('app_quality') || 'medium')
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState(null)
  function render() {
    localStorage.setItem('app_ms', ms)
    localStorage.setItem('app_quality', quality)
    result.current.generate(code, ms, cfg.endpoint, theme, quality)
  }
  useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={dialog} className="export-dialog" onCancel={onClose} aria-label="Export GIF">
    <header><h2>Export GIF</h2><button className="tool" title="Close" onClick={onClose}><Icon name="close"/></button></header>
    <Controls {...{ms, quality, loading}} onMsChange={setMs} onQuality={setQuality} onGenerate={render}/>
    <StatusBar status={status}/>
    <ResultPanel ref={result} onStatus={setStatus} onLoading={setLoading}/>
  </dialog>
}
