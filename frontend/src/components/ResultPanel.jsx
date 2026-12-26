import { useState, useRef, useEffect, useImperativeHandle, forwardRef, useCallback } from 'react'
import { codeToB64Url, frameToPngBlob } from '../constants.js'

function b64ToBlob(b64Data, contentType = 'image/gif') {
  const byteCharacters = atob(b64Data)
  const byteNumbers = new Array(byteCharacters.length)
  for (let i = 0; i < byteCharacters.length; i++) {
    byteNumbers[i] = byteCharacters.charCodeAt(i)
  }
  const byteArray = new Uint8Array(byteNumbers)
  return new Blob([byteArray], { type: contentType })
}

/**
 * ResultPanel — fetches GIF + frame steps from the backend, displays an
 * interactive slide-controller player, and provides Copy/Download actions.
 *
 * Exposed via ref.generate(code, ms, endpoint, palette, quality)
 */
const ResultPanel = forwardRef(function ResultPanel({ onStatus, onLoading }, ref) {
  const [gifUrl, setGifUrl]         = useState(null)
  const [gifBlob, setGifBlob]       = useState(null)
  const [frames, setFrames]         = useState(null)     // string[] data URLs
  const [durations, setDurations]   = useState(null)     // number[] ms per frame
  const [frameIndex, setFrameIndex] = useState(0)
  const [isPlaying, setIsPlaying]   = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [lastParams, setLastParams] = useState(null)     // { code, ms, endpoint, palette, quality }
  const [isLaserActive, setIsLaserActive] = useState(false)
  const [laserPos, setLaserPos] = useState({ x: 50, y: 50, visible: false })
  const cardRef = useRef(null)
  const wrapperRef = useRef(null)
  const imgRef  = useRef(null)

  useEffect(() => {
    if (gifUrl) return () => URL.revokeObjectURL(gifUrl)
  }, [gifUrl])

  // ── Frame Auto-Play Effect ───────────────────────────────────────────
  useEffect(() => {
    if (!isPlaying || !frames || frames.length <= 1) return

    const currentDur = durations?.[frameIndex] ?? 900
    const timer = setTimeout(() => {
      setFrameIndex(prev => (prev >= frames.length - 1 ? 0 : prev + 1))
    }, currentDur)

    return () => clearTimeout(timer)
  }, [isPlaying, frameIndex, frames, durations])

  // ── Exposed API ──────────────────────────────────────────────────────
  useImperativeHandle(ref, () => ({
    async generate(code, ms, endpoint, palette = 'light', quality = 'medium') {
      setGifUrl(null)
      setGifBlob(null)
      setFrames(null)
      setDurations(null)
      setFrameIndex(0)
      setIsPlaying(true)
      setLastParams({ code, ms, endpoint, palette, quality })
      onStatus({ text: 'Generating visualization…', type: 'dim' })
      onLoading(true)

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, ms, palette, quality, format: 'json' }),
        })

        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: 'unknown error' }))
          onStatus({ text: err.error || `Request failed (${res.status})`, type: 'error' })
          return
        }

        const data = await res.json()
        
        // Parse GIF blob
        let blob = null
        if (data.gif) {
          blob = b64ToBlob(data.gif, 'image/gif')
          setGifBlob(blob)
          setGifUrl(URL.createObjectURL(blob))
        }

        // Parse frames
        if (data.frames && Array.isArray(data.frames)) {
          const parsedFrames = data.frames.map(f =>
            f.startsWith('data:') ? f : `data:image/gif;base64,${f}`
          )
          setFrames(parsedFrames)
          setDurations(data.durations || null)
          onStatus({ text: 'GIF & interactive step player ready ✓', type: 'ok' })
        } else {
          onStatus({ text: 'GIF animation ready ✓', type: 'ok' })
        }
      } catch (e) {
        onStatus({ text: String(e), type: 'error' })
      } finally {
        onLoading(false)
      }
    },
  }))

  // ── Fullscreen ONLY for GIF Image Wrapper ────────────────────────────
  const toggleFullscreen = async () => {
    if (!document.fullscreenElement && !isFullscreen) {
      setIsFullscreen(true)
      try {
        if (wrapperRef.current?.requestFullscreen) {
          await wrapperRef.current.requestFullscreen()
        } else if (wrapperRef.current?.webkitRequestFullscreen) {
          await wrapperRef.current.webkitRequestFullscreen()
        }
      } catch (e) {}
    } else {
      setIsFullscreen(false)
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen()
        } else if (document.webkitExitFullscreen) {
          await document.webkitExitFullscreen()
        }
      } catch (e) {}
    }
  }

  useEffect(() => {
    function handleFSChange() {
      const activeFS = !!(document.fullscreenElement || document.webkitFullscreenElement)
      setIsFullscreen(activeFS)
    }
    document.addEventListener('fullscreenchange', handleFSChange)
    document.addEventListener('webkitfullscreenchange', handleFSChange)
    return () => {
      document.removeEventListener('fullscreenchange', handleFSChange)
      document.removeEventListener('webkitfullscreenchange', handleFSChange)
    }
  }, [])

  // ── Slide Controls ───────────────────────────────────────────────────
  const handleStepPrev = useCallback(() => {
    if (!frames) return
    setIsPlaying(false)
    setFrameIndex(prev => Math.max(0, prev - 1))
  }, [frames])

  const handleStepNext = useCallback(() => {
    if (!frames) return
    setIsPlaying(false)
    setFrameIndex(prev => Math.min(frames.length - 1, prev + 1))
  }, [frames])

  const handleJumpFirst = useCallback(() => {
    setIsPlaying(false)
    setFrameIndex(0)
  }, [])

  const handleJumpLast = useCallback(() => {
    setIsPlaying(false)
    if (frames) setFrameIndex(frames.length - 1)
  }, [frames])

  const handleTogglePlay = useCallback(() => {
    setIsPlaying(prev => !prev)
  }, [])

  const handleSliderChange = (e) => {
    setIsPlaying(false)
    setFrameIndex(Number(e.target.value))
  }

  // ── Slide-style pointer navigation ───────────────────────────────────
  // Clicking the frame advances to the next step, like clicking through a
  // slide deck (does nothing once the last step is reached).
  const handleFrameClick = (e) => {
    if (e.target !== imgRef.current || !frames || frames.length <= 1) return
    handleStepNext()
  }

  // Laser Pointer Mouse Tracker
  const handleMouseMove = (e) => {
    if (!isLaserActive || !wrapperRef.current) return
    const rect = wrapperRef.current.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * 100
    const y = ((e.clientY - rect.top) / rect.height) * 100
    setLaserPos({ x, y, visible: true })
  }

  const handleMouseLeave = () => {
    setLaserPos(prev => ({ ...prev, visible: false }))
  }

  // Slide presenter / clicker keyboard navigation & shortcuts
  useEffect(() => {
    function handleKeyDown(e) {
      const tag = document.activeElement?.tagName?.toLowerCase()
      if (!frames || tag === 'textarea' || tag === 'input' || tag === 'select' || (tag === 'button' && e.key === ' ')) return

      const key = e.key
      // Next slide keys (Right Arrow, Down Arrow, PageDown, 'n')
      if (['ArrowRight', 'ArrowDown', 'PageDown', 'n'].includes(key)) {
        e.preventDefault()
        handleStepNext()
      }
      // Prev slide keys (Left Arrow, Up Arrow, PageUp, 'p')
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'p'].includes(key)) {
        e.preventDefault()
        handleStepPrev()
      }
      // Jump to first (Home)
      else if (key === 'Home') {
        e.preventDefault()
        handleJumpFirst()
      }
      // Jump to last (End)
      else if (key === 'End') {
        e.preventDefault()
        handleJumpLast()
      }
      // Play/Pause toggle (Space)
      else if (key === ' ') {
        e.preventDefault()
        handleTogglePlay()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleTogglePlay, handleStepPrev, handleStepNext])

  // ── Copy / Download Actions ──────────────────────────────────────────
  async function handleCopyGif() {
    if (!gifBlob) return
    if (!navigator.clipboard || !window.ClipboardItem) {
      onStatus({ text: 'Clipboard copy is not supported in this browser', type: 'error' })
      return
    }
    try {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/gif': gifBlob })])
        onStatus({ text: 'GIF copied to clipboard!', type: 'ok' })
      } catch {
        const pngBlob = await frameToPngBlob(imgRef.current)
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
        onStatus({
          text: "Browser doesn't support copying animated GIFs — copied current frame as PNG",
          type: 'ok',
        })
      }
    } catch (e) {
      onStatus({ text: 'Copy failed: ' + e, type: 'error' })
    }
  }

  async function handleCopySlidesUrl() {
    if (!lastParams) return
    const { code, ms, endpoint, palette, quality = 'medium' } = lastParams
    const url = `${location.origin}${endpoint}?c=${codeToB64Url(code)}&ms=${ms}&pal=${palette || 'light'}`
    try {
      await navigator.clipboard.writeText(url)
      onStatus({
        text: 'URL copied — In Google Slides: Insert → Image → By URL, then paste',
        type: 'ok',
      })
    } catch (e) {
      onStatus({ text: 'Copy failed: ' + e, type: 'error' })
    }
  }

  if (!gifUrl && (!frames || frames.length === 0)) {
    return (
      <div className="result-card empty-result">
        <div className="empty-result-content">
          <div className="empty-icon-ring">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h3>Execution Trace Canvas</h3>
          <p>Choose a speed and quality, then generate the GIF to preview, copy or download it.</p>
        </div>
      </div>
    )
  }

  const hasStepper = frames && frames.length > 1
  const displaySrc = hasStepper ? frames[frameIndex] : gifUrl

  return (
    <div className="result-card">
      <div
        ref={wrapperRef}
        className={`result-image-wrapper ${isFullscreen ? 'is-fullscreen' : ''} ${isLaserActive ? 'laser-mode' : ''} ${hasStepper ? 'clickable' : ''}`}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onClick={hasStepper ? handleFrameClick : undefined}
        title={hasStepper ? 'Click to advance to the next step (← → keys also work)' : undefined}
      >
        <img ref={imgRef} src={displaySrc} alt="execution step frame" />

        {isLaserActive && laserPos.visible && (
          <div
            className="virtual-laser-pointer"
            style={{ left: `${laserPos.x}%`, top: `${laserPos.y}%` }}
          />
        )}

        {isFullscreen && (
          <>
            <button
              type="button"
              className="fullscreen-exit-btn"
              onClick={toggleFullscreen}
              title="Exit Fullscreen (Esc)"
            >
              ✕
            </button>

            {hasStepper && (
              <div className="fullscreen-controls-bar">
                <div className="fs-controls-left">
                  <button
                    type="button"
                    className="player-btn fs-btn"
                    onClick={handleStepPrev}
                    disabled={frameIndex === 0}
                    title="Previous Step (←)"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    className="player-btn fs-btn play-pause-btn"
                    onClick={handleTogglePlay}
                    title={isPlaying ? "Pause (Space)" : "Play (Space)"}
                  >
                    {isPlaying ? (
                      <svg viewBox="0 0 24 24" fill="currentColor">
                        <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="currentColor">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    )}
                  </button>

                  <button
                    type="button"
                    className="player-btn fs-btn"
                    onClick={handleStepNext}
                    disabled={frameIndex === frames.length - 1}
                    title="Next Step (→)"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
                    </svg>
                  </button>

                  <span className="fs-step-indicator">
                    Step <strong>{frameIndex + 1}</strong> of {frames.length}
                  </span>
                </div>

                <div className="fs-controls-scrubber">
                  <input
                    type="range"
                    className="player-slider fs-slider"
                    min={0}
                    max={frames.length - 1}
                    value={frameIndex}
                    onChange={handleSliderChange}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Slide & Frame Stepper Controller */}
      {hasStepper && (
        <div className="slide-controller">
          <div className="player-toolbar">
            <button
              type="button"
              className="player-btn"
              onClick={handleJumpFirst}
              disabled={frameIndex === 0}
              title="First Step"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" />
              </svg>
            </button>

            <button
              type="button"
              className="player-btn"
              onClick={handleStepPrev}
              disabled={frameIndex === 0}
              title="Previous Step (←)"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
              </svg>
            </button>

            <button
              type="button"
              className="player-btn play-pause-btn"
              onClick={handleTogglePlay}
              title={isPlaying ? "Pause (Space)" : "Play (Space)"}
            >
              {isPlaying ? (
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              className="player-btn"
              onClick={handleStepNext}
              disabled={frameIndex === frames.length - 1}
              title="Next Step (→)"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
              </svg>
            </button>

            <button
              type="button"
              className="player-btn"
              onClick={handleJumpLast}
              disabled={frameIndex === frames.length - 1}
              title="Last Step"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" />
              </svg>
            </button>
          </div>

          <div className="player-scrubber">
            <span className="step-counter">
              Step <strong>{frameIndex + 1}</strong> of {frames.length}
            </span>
            <input
              type="range"
              className="player-slider"
              min={0}
              max={frames.length - 1}
              value={frameIndex}
              onChange={handleSliderChange}
            />
          </div>
        </div>
      )}

      {/* Export / Copy Actions */}
      <div className="actions-row">
        <button type="button" className="secondary" onClick={handleCopyGif}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
          Copy GIF
        </button>

        {gifUrl && (
          <a
            className="secondary"
            href={gifUrl}
            download="code-explainer.gif"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Download GIF
          </a>
        )}

        <button type="button" className="secondary" onClick={handleCopySlidesUrl}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
          </svg>
          Copy URL for Google Slides
        </button>

        <button
          type="button"
          className={`secondary ${isLaserActive ? 'active-laser' : ''}`}
          onClick={() => setIsLaserActive(prev => !prev)}
          title="Toggle Virtual Laser Pointer for Presentations (Key: L)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="3" fill="currentColor" />
            <circle cx="12" cy="12" r="8" strokeDasharray="3 3" />
          </svg>
          {isLaserActive ? 'Laser Pointer ON' : 'Laser Pointer'}
        </button>

        <button type="button" className="secondary" onClick={toggleFullscreen} title="Toggle YouTube-style Fullscreen (Esc to exit)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            {isFullscreen ? (
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
            )}
          </svg>
          {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
        </button>
      </div>
    </div>
  )
})

export default ResultPanel
