import Icon from './Icon.jsx'
import '../styles/function-flow.css'

// Keep invocation IDs separate from names. A recursive call has its own locals
// and return value, even when it runs on the same source line as its caller.
export function callContext(steps, index) {
  const event = steps[index].call
  if (!event) return null
  const calls = new Map()
  steps.forEach(({call}, i) => {
    if (call?.kind === 'enter') calls.set(call.id, {...call, start: i})
    if (call?.kind === 'return' && i <= index && calls.has(call.id)) {
      calls.get(call.id).result = {...call, step: i}
    }
  })
  const current = calls.get(event.id)
  if (!current || (event.kind === 'resume' && !current.result)) return null
  const group = [...calls.values()].filter(call => call.group === current.group)
  const inputs = current.inputs.map(id => calls.get(id)).filter(call => call?.result)
  const consumer = group.find(call => call.inputs.includes(current.id))
  const parent = calls.get(current.parent)
  const child = group.findLast(call => call.parent === current.id && call.start <= index)
  const source = inputs.at(-1)
  // Argument evaluation and a suspended caller are different relationships.
  const pair = source ? [source, current] : consumer ? [current, consumer] :
    parent ? [parent, current] : child ? [current, child] : [current]
  const passesValue = pair.length === 2 && pair[1].inputs.includes(pair[0].id)
  return {current, event, group, pair, passesValue, source, consumer, parent, index}
}

export function CallExplanation({context, step, previous, changes}) {
  const {current, event, source, consumer, parent} = context
  const name = <code>{current.name}</code>
  const value = <code>{current.result?.value}</code>
  if (event.kind === 'enter') {
    if (source) return <><b>Pass {source.result.value} to {current.name}</b>
      <p>The return value of <code>{source.name}</code> becomes an argument to {name}.</p></>
    if (consumer) return <><b>Evaluate {current.name} before {consumer.name}</b>
      <p>Python needs the result of {name} before it can call <code>{consumer.name}</code>.</p></>
    return <><b>Call {current.name}</b><p>{parent ? <><code>{parent.name}</code> pauses while {name} runs.</> :
      <>Python starts {name} with its own local variables.</>}</p></>
  }
  if (event.kind === 'return') {
    return <><b>{current.name} returns {event.value}</b>
      <p>{event.formula && <><code>{event.formula}</code> gives {value}. </>}
      {consumer ? <>This value becomes an argument to <code>{consumer.name}</code>.</> :
        <>Python passes the result back to {parent ? <code>{parent.name}</code> : 'line ' + current.line}.</>}</p></>
  }
  if (step.stdout !== (previous?.stdout || '')) return <><b>Print the result</b><p>Python uses the value returned by {name} to produce the console output.</p></>
  if (consumer) return <><b>Pass {current.result.value} to {consumer.name}</b>
    <p>Python has finished {name} and can now use its return value.</p></>
  if (current.standalone) return <><b>Return value · {current.result.value}</b>
    <p><code>return</code> doesn’t print. Try <code>print({current.expression})</code>.</p></>
  if (changes.length) return <><b>Update {changes[0]}</b><p>Python uses {value} from {name} to finish the assignment on line {step.line}.</p></>
  return <><b>Back on line {step.line}</b><p>{name} returned {value}. Python continues with that value.</p></>
}

function CallCard({call, context, seek}) {
  const {current, index, group} = context
  const waiting = call.start > index
  const active = current.id === call.id
  const target = call.result && call.result.step !== index ? call.result.step : call.start
  const args = Object.entries(call.arguments)
  return <button className={'call-card' + (active ? ' active' : '') + (waiting ? ' waiting' : '')}
    aria-current={active ? 'step' : undefined}
    onClick={() => seek(target)} title={'Go to ' + call.name + ' · step ' + (target+1)}>
    <span className="call-name">
      <span className="call-order">{group.indexOf(call)+1}</span>
      <b>{call.name}</b>
      {call.result && <span className="call-check"><Icon name="check" size={14}/></span>}
    </span>
    <span className="call-args">
      {args.length ? args.map(([name, value]) => <code key={name}>{name} = <b>{waiting ? '?' : value}</b></code>) : 'No arguments'}
    </span>
    <span className="call-math">{call.result?.formula || (waiting ? 'Waiting for input' : call.result ? 'Finished' : active ? 'Running' : 'Paused')}</span>
    <span className={'call-return' + (call.result ? ' ready' : '')}>
      <span>return</span><b>{call.result?.value ?? '…'}</b>
    </span>
  </button>
}

export default function FunctionFlow({context, seek, code}) {
  const {group, pair, passesValue, index, current} = context
  const [left, right] = pair
  const returning = !passesValue && right?.result
  const root = group.find(call => call.id === current.group) || group[0]
  const line = code.split('\n')[root.line - 1]?.trim()
  const expression = line?.endsWith('(') ? root.expression : line
  const history = group.filter(call => call.start <= index)
  return <div className="function-flow">
    <div className="call-expression"><span>Line {root.line}</span><code>{expression}</code></div>
    <div className="call-pair">
      <CallCard call={left} {...{context,seek}}/>
      {right && <>
        <div className={'call-bridge' + (returning ? ' reverse' : '')}>
          <b>{passesValue ? left.result?.value ?? '?' : returning ? right.result.value : 'calls'}</b>
          <span aria-hidden="true"/>
        </div>
        <CallCard call={right} {...{context,seek}}/>
      </>}
    </div>
    {history.length > 2 && <div className="call-history" aria-label="Call order">
      {history.map(call =>
        <button key={call.id} aria-current={call.id === current.id ? 'step' : undefined}
          onClick={() => seek(call.start)}>{call.name}({Object.values(call.arguments).join(', ')})</button>)}
    </div>}
  </div>
}

export function FunctionDefinition({steps, index, seek}) {
  return <div className="function-definitions">
    <strong>Functions defined so far</strong>
    {steps.slice(0, index + 1).map(({definition, line}, i) => definition &&
      <button key={i} aria-current={i === index ? 'step' : undefined} onClick={() => seek(i)}>
        <span className="call-order">ƒ</span>
        <code><b>{definition.name}</b>({definition.parameters})</code>
        <small>Line {line}</small>
      </button>)}
  </div>
}
