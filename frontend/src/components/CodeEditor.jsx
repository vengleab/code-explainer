import { useRef, useEffect, useCallback } from 'react'

// ── Syntax highlighter (Python regex tokenizer) ─────────────────────────
// Token categories + colors match VSCode's built-in "Monokai" (dark card) and
// JupyterLab's default CodeMirror theme (light card) — see ../styles/code-theme.css
// and backend/render/pysyntax.py, which mirror this classification for the GIF.
const PY_STORAGE = new Set(['def', 'class'])          // storage.type — cyan (dark)
const PY_CONSTANTS = new Set(['True', 'False', 'None']) // constant.language
const PY_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'continue', 'del',
  'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if',
  'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass',
  'raise', 'return', 'try', 'while', 'with', 'yield',
])
const PY_BUILTINS = new Set([
  'print', 'len', 'range', 'int', 'str', 'float', 'list', 'dict', 'set',
  'tuple', 'bool', 'abs', 'all', 'any', 'enumerate', 'zip', 'map',
  'filter', 'sorted', 'reversed', 'sum', 'min', 'max', 'open', 'input',
  'isinstance', 'type', 'super', 'self',
])
// Groups: 1 comment | 2 string | 3 number | 4 decorator | 5 identifier | 6 operator.
// Operators exclude brackets/comma/colon/dot (Python punctuation → default color).
const TOKEN_RE =
  /(#.*)|([rbfuRBFU]{0,3}(?:'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"))|(0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[jJ]?)|(@[A-Za-z_]\w*)|([A-Za-z_]\w*)|(\*\*=?|\/\/=?|<<=?|>>=?|==|!=|<=|>=|:=|->|[-+*/%&|^@~]=?|[=<>])/g

function escHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function highlightPython(code) {
  let out = '', last = 0, prevWord = '', m
  TOKEN_RE.lastIndex = 0
  while ((m = TOKEN_RE.exec(code))) {
    out += escHtml(code.slice(last, m.index))
    const [, comment, string, number, decorator, ident, operator] = m
    if (comment)   out += `<span class="tok-com">${escHtml(comment)}</span>`
    else if (string)    out += `<span class="tok-str">${escHtml(string)}</span>`
    else if (number)    out += `<span class="tok-num">${number}</span>`
    else if (decorator) out += `<span class="tok-dec">${escHtml(decorator)}</span>`
    else if (operator)  out += `<span class="tok-op">${escHtml(operator)}</span>`
    else if (ident) {
      if (PY_KEYWORDS.has(ident))               out += `<span class="tok-kw">${ident}</span>`
      else if (PY_STORAGE.has(ident))           out += `<span class="tok-storage">${ident}</span>`
      else if (PY_CONSTANTS.has(ident))         out += `<span class="tok-const">${ident}</span>`
      else if (prevWord === 'def' || prevWord === 'class') out += `<span class="tok-def">${ident}</span>`
      else if (PY_BUILTINS.has(ident))          out += `<span class="tok-builtin">${ident}</span>`
      // A bare identifier immediately followed by "(" is a function call
      // (e.g. "fruite(a, b)") — reuse the .tok-def color so calls match
      // definitions and stay in sync with the backend GIF renderer.
      else if (code[TOKEN_RE.lastIndex] === '(') out += `<span class="tok-def">${ident}</span>`
      else                                       out += ident
      prevWord = ident
    }
    last = TOKEN_RE.lastIndex
  }
  out += escHtml(code.slice(last))
  return out
}

// ── Tab / Shift+Tab indent helpers ──────────────────────────────────────
const TAB = '    '

function applyTab(textarea, shiftKey) {
  const { value, selectionStart: start, selectionEnd: end } = textarea

  if (start === end && !shiftKey) {
    // Simple insertion at cursor
    textarea.setRangeText(TAB, start, end, 'end')
    return
  }

  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  let lineEnd = end > start && value[end - 1] === '\n' ? end - 1 : value.indexOf('\n', end)
  if (lineEnd === -1) lineEnd = value.length

  const block = value.slice(lineStart, lineEnd)
  const lines = block.split('\n')

  if (shiftKey) {
    let firstDelta = 0
    const newLines = lines.map((line, i) => {
      let removed = 0
      if (line.startsWith(TAB))  removed = TAB.length
      else if (line.startsWith('\t')) removed = 1
      else { const mx = line.match(/^ {1,3}/); if (mx) removed = mx[0].length }
      if (i === 0) firstDelta = -removed
      return line.slice(removed)
    })
    const newBlock = newLines.join('\n')
    textarea.setRangeText(newBlock, lineStart, lineEnd, 'select')
    textarea.selectionStart = Math.max(lineStart, start + firstDelta)
    textarea.selectionEnd   = end + (newBlock.length - block.length)
  } else {
    const newBlock = lines.map(l => TAB + l).join('\n')
    textarea.setRangeText(newBlock, lineStart, lineEnd, 'select')
    textarea.selectionStart = start + TAB.length
    textarea.selectionEnd   = end + (newBlock.length - block.length)
  }
}

// ── Component ────────────────────────────────────────────────────────────
/**
 * CodeEditor — textarea with a syntax-highlight overlay and Tab-indent support,
 * wrapped in a macOS-style code window (traffic-light dots + filename).
 *
 * Props:
 *   value    — controlled code string
 *   onChange — callback(newCode: string)
 *   filename — label shown in the window title bar
 *   palette  — "dark" | "light"; picks the code card palette
 */
export default function CodeEditor({ value, onChange, filename = 'main.py', palette = 'dark', presets = [], onKeyDown, activeLine, numbered = false }) {
  const gutter = useRef(null)
  const marker = useRef(null)
  const preRef      = useRef(null)
  const textareaRef = useRef(null)

  // Update highlight overlay whenever value changes
  useEffect(() => {
    if (preRef.current) {
      preRef.current.innerHTML = highlightPython(value) + '\n'
    }
  }, [value])

  const handleScroll = useCallback(() => {
    if (preRef.current && textareaRef.current) {
      const top = textareaRef.current.scrollTop
      if (gutter.current) gutter.current.style.transform = 'translateY(-' + top + 'px)'
      if (marker.current) marker.current.style.transform = 'translateY(-' + top + 'px)'
      preRef.current.scrollTop = top
      preRef.current.scrollLeft = textareaRef.current.scrollLeft
    }
  }, [])

  useEffect(() => {
    const editor = textareaRef.current
    if (activeLine && editor) {
      const height = parseFloat(getComputedStyle(editor).lineHeight)
      const offset = (activeLine - 1) * height
      if (offset < editor.scrollTop || offset + height + 42 > editor.scrollTop + editor.clientHeight)
        editor.scrollTop = Math.max(0, offset - height)
    }
    handleScroll()
  }, [activeLine, value, handleScroll])

  const handleKeyDown = useCallback((e) => {
    if (onKeyDown) onKeyDown(e)
    if (e.defaultPrevented) return
    if (e.key !== 'Tab') return
    e.preventDefault()
    applyTab(e.target, e.shiftKey)
    // Notify React of the new value via a synthetic input event
    onChange(e.target.value)
  }, [onChange, onKeyDown])

  const lineCount = value.split('\n').length
  const charCount = value.length

  return (
    <div className={'code-window' + (palette === 'light' ? ' is-light' : '')}>
      {!numbered && <div className="code-titlebar">
        <div className="titlebar-left">
          <span className="dots">
            <span className="dot red" />
            <span className="dot yellow" />
            <span className="dot green" />
          </span>
          <span className="filename">{filename}</span>
        </div>

        {presets && presets.length > 0 && (
          <div className="preset-chips">
            <span className="preset-label">Templates:</span>
            {presets.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className={`preset-chip ${value === preset.code ? 'active' : ''}`}
                onClick={() => onChange(preset.code)}
                title={`Load ${preset.name}`}
              >
                {preset.name}
              </button>
            ))}
          </div>
        )}

        <span className="stats-tag">
          {lineCount} {lineCount === 1 ? 'line' : 'lines'} • {charCount} chars
        </span>
      </div>}
      <div className="code-wrap">
        {numbered && <>
          <div ref={marker} className="current-row" hidden={!activeLine} style={{'--row': (activeLine || 1) - 1}}/>
          <div ref={gutter} className="line-gutter" aria-hidden="true">
            {Array.from({length: lineCount}, (_, i) => <div className={i + 1 === activeLine ? 'current' : ''} key={i}>{i+1}</div>)}
          </div>
        </>}
        <pre ref={preRef} aria-hidden="true"><code /></pre>
        <textarea
          ref={textareaRef}
          aria-label={filename + " source code"}
          value={value}
          onChange={e => onChange(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
        />
      </div>
    </div>
  )
}
