import { useEffect, useRef, useState } from 'react'
import { MODES, CODE_PRESETS } from '../constants.js'
import { fetchWalkthrough } from '../services/api.js'
import CodeEditor from '../components/CodeEditor.jsx'
import Diagram from '../components/Diagram.jsx'
import ExportDialog from '../components/ExportDialog.jsx'
import Icon from '../components/Icon.jsx'

function initialCode(mode) {
  return localStorage.getItem('app_code_' + mode) || MODES[mode].defaultCode
}

function Select({label, children, value, onChange, options, className=''}) {
  return <label className={'studio-select ' + className}>
    {children}<Icon name="down" size={16}/>
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  </label>
}

function Editor({code, onChange, step, mode, changeMode}) {
  const [copied, setCopied] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const stdout = useRef(null)
  useEffect(() => {
    if (stdout.current) stdout.current.scrollTop = stdout.current.scrollHeight
  }, [step, collapsed])
  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(id)
  }, [copied])

  return <section className="source-panel" aria-label="Code editor">
    <header>
      <Select label="Language" value={mode} onChange={changeMode} options={[['python','Python'],['pandas','Python with pandas']]}>
        <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#69baff" d="M6 7V4Q6 1 12 1t6 3v4q0 3-3 3H9q-4 0-4 4v2H4Q1 17 1 12t3-5h8V6H6Z"/>
          <path fill="#ffd454" d="M18 17v3q0 3-6 3t-6-3v-4q0-3 3-3h6q4 0 4-4V7h1q3 0 3 5t-3 5h-8v1h6Z"/>
          <circle cx="9" cy="4" r="1" fill="#213045"/><circle cx="15" cy="20" r="1" fill="#213045"/>
        </svg>{mode === 'python' ? 'Python' : 'Python + pandas'}
      </Select>
      <button className="tool" title="Copy code" onClick={async () => {
        try { await navigator.clipboard.writeText(code); setCopied('Copied') }
        catch { setCopied('Copy unavailable') }
      }}>{copied || <Icon name="copy" size={17}/>}</button>
    </header>
    <CodeEditor numbered value={code} onChange={onChange} activeLine={step?.line}/>
    <section className={'console ' + (collapsed ? 'folded' : '')}>
      <button aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
        <Icon name="terminal"/>Output<Icon name="down" size={16}/>
      </button>
      {!collapsed && <pre ref={stdout}>{step?.stdout || (!step?.error && <span>{step?.nextLine === null ? 'Nothing printed' : 'No output yet'}</span>)}
        {step?.error && <strong>{step.error}</strong>}</pre>}
    </section>
  </section>
}

function Playback({index, count, playing, seek, toggle, speed, setSpeed}) {
  const last = count - 1
  return <section className="playback" aria-label="Playback controls">
    <div className="transport">
      <button className="tool" title="Restart (Home)" onClick={() => seek(0)} disabled={!count}><Icon name="restart" size={19}/></button>
      <button className="tool" title="Previous step (←)" onClick={() => seek(index-1)} disabled={index === 0}><Icon name="prev" size={17}/></button>
      <button className="tool play" title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={toggle} disabled={count < 2}><Icon name={playing ? 'pause' : 'play'} size={19}/></button>
      <button className="tool" title="Next step (→)" onClick={() => seek(index+1)} disabled={index >= last}><Icon name="next" size={17}/></button>
    </div>
    <div className="timeline">
      <span>Step <b>{count ? index+1 : 0}</b> of {count}</span>
      <input aria-label="Execution step" aria-valuetext={'Step ' + (index+1) + ' of ' + count}
        type="range" min="0" max={Math.max(0,last)} value={index} disabled={count<2}
        style={{'--progress': (last > 0 ? index / last * 100 : 0) + '%'}}
        onChange={e => seek(Number(e.target.value))}/>
    </div>
    <Select label="Playback speed" className="speed" value={speed} onChange={value => setSpeed(Number(value))}
      options={[0.5, 0.75, 1, 1.5, 2].map(n => [n, n + '×'])}>{speed}×</Select>
  </section>
}

export default function Walkthrough({theme, layout, layoutButton, splitRatio, splitContainerRef,
  onMouseDown, onResetSplit, exporting, onCloseExport}) {
  const [mode, setMode] = useState(() => localStorage.getItem('app_mode') || 'python')
  const [code, setCode] = useState(() => initialCode(mode))
  const presets = CODE_PRESETS[mode]
  const example = presets.find(p => p.code === code)
  const [steps, setSteps] = useState([])
  const [error, setError] = useState('')
  const [index, setIndex] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [variables, setVariables] = useState(false)
  const pending = useRef(null)
  const step = steps[index]
  const last = steps.length - 1

  function reset() {
    pending.current?.abort()
    setSteps([])
    setIndex(0)
    setError('')
    setPlaying(false)
    setLoading(false)
  }

  async function run(source, preview=false) {
    reset()
    if (!source.trim()) return
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    try {
      const trace = await fetchWalkthrough(MODES[mode].endpoint, source, controller.signal)
      if (controller.signal.aborted) return
      setSteps(trace)
      // Open the starter on the second addition so students can see both inputs.
      const addition = trace.findIndex(s => s.calculation && s.loop?.index === 1)
      if (preview && addition > 0) setIndex(addition)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof SyntaxError ? 'Cannot reach the Python server. Try running the code again.' : err.message)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    // Only built-in examples run on load. Saved student code requires Run.
    if (example) run(code, code === MODES.python.defaultCode)
    return () => pending.current?.abort()
  }, [mode])
  useEffect(() => {
    localStorage.setItem('app_mode', mode)
    localStorage.setItem('app_code_' + mode, code)
  }, [mode, code])
  useEffect(() => {
    if (exporting) setPlaying(false)
  }, [exporting])
  useEffect(() => {
    if (!playing) return
    if (index >= last) { setPlaying(false); return }
    const id = setTimeout(() => setIndex(index+1), 1750 / speed)
    return () => clearTimeout(id)
  }, [playing, index, last, speed])
  useEffect(() => {
    function pause() { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange', pause)
    return () => document.removeEventListener('visibilitychange', pause)
  }, [])
  function seek(n) {
    setPlaying(false)
    setIndex(Math.max(0, Math.min(n, last)))
  }
  function toggle() {
    if (last < 1) return
    if (index === last) setIndex(0)
    setPlaying(!playing)
  }
  useEffect(() => {
    function keys(e) {
      if (exporting) return
      if (e.key === 'Escape') setExpanded(false)
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); run(code); return }
      if (e.target.matches('textarea, input, select') || e.altKey || e.metaKey || e.ctrlKey || !step) return
      if (e.key === 'ArrowRight') seek(index+1)
      else if (e.key === 'ArrowLeft') seek(index-1)
      else if (e.key === 'Home') seek(0)
      else if (e.key === 'End') seek(last)
      else if (e.key === ' ' && !e.target.closest('button')) toggle()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  return <main className={'lesson' + (expanded ? ' focused' : '')}>
    <div className="lesson-head">
      <div className="lesson-title">
        <h1>{example?.name || 'Your code'}</h1>
        <p>{example?.description || (code === MODES.python.defaultCode ? 'See how a for loop adds each number to a running total.' : 'Step through the code to see how each line changes the program.')}</p>
      </div>
      <div className="lesson-buttons">
        <Select label="Load example" className="outline" value="" options={[['','Choose an example'], ...presets.map(p => [p.name, p.name])]}
          onChange={name => {
            const preset = presets.find(p => p.name === name)
            if (preset) { setCode(preset.code); run(preset.code); setVariables(false) }
          }}><Icon name="book"/>Examples</Select>
        <button className="tool run" title="Run code (Ctrl or ⌘ + Enter)" disabled={loading || !code.trim()}
          onClick={() => run(code)}><Icon name="play" size={15}/>{loading ? 'Running…' : 'Run code'}</button>
      </div>
    </div>
    <div ref={splitContainerRef} className={'workbench ' + layout}
      style={{'--split': Math.max(30, Math.min(60, splitRatio)) + '%'}}>
      <Editor code={code} mode={mode} step={step} changeMode={value => {
        reset(); setMode(value); setCode(initialCode(value)); setVariables(false)
      }} onChange={text => {reset(); setCode(text)}}/>
      <div className="dragbar" title="Drag to resize · Double-click to reset" onMouseDown={onMouseDown} onDoubleClick={onResetSplit}/>
      <section className="diagram-panel">
        <header>
          <button aria-pressed={!variables} onClick={() => setVariables(false)}><Icon name="layers"/>Visualization</button>
          <button aria-pressed={variables} onClick={() => setVariables(true)}><Icon name="braces"/>Variables</button>
          <button className="tool" title={expanded ? 'Exit focus mode' : 'Focus visualization'} onClick={() => setExpanded(!expanded)}><Icon name={expanded ? 'close' : 'expand'}/></button>
        </header>
        {step ? <Diagram {...{step, code, index, steps, variables, seek}}/> :
          <div className="diagram-empty" role="status">
            <Icon name="layers" size={32}/><strong>{loading ? 'Tracing your code…' : error ? 'Check your code' : 'Ready to run'}</strong>
            {error || (!loading && 'Run the code to see each step here.')}
          </div>}
      </section>
    </div>
    <Playback {...{playing, index, seek, toggle, speed, setSpeed}} count={steps.length}/>
    <footer>
      <span><Icon name="keys" size={17}/><kbd>←</kbd><kbd>→</kbd> Step <kbd>Space</kbd> Play / pause <kbd>Home</kbd> Restart</span>
      <div>{layoutButton}<small>Learn Code with Vengleab</small></div>
    </footer>
    {exporting && <ExportDialog code={code} cfg={MODES[mode]} theme={theme} onClose={onCloseExport}/>}
  </main>
}
