import Icon from './Icon.jsx'
import FunctionFlow, { CallExplanation, FunctionDefinition, callContext } from './FunctionFlow.jsx'

function display(value) {
  if (value.items) return (value.start ? '[…, ' : '[') + value.items.join(', ') + ((value.start || 0) + value.items.length < value.length ? ', …' : '') + ']'
  if (value.shape) return value.shape.join(' × ') + ' ' + value.type
  return value.text
}

function Explanation({step, previous, line, changes, context}) {
  const {loop, calculation: calc, variables: vars, error} = step
  const sequence = vars[loop?.name]
  const printed = step.stdout !== (previous?.stdout || '')
  const output = printed && step.stdout.slice(previous?.stdout.length || 0).trimEnd()
  if (error) return <><b>Execution stopped</b><p>{error}</p></>
  if (context) return <CallExplanation {...{context, step, previous, changes}}/>
  if (step.definition) return <><b>Define {step.definition.name}</b>
    <p>Python remembers <code>{step.definition.name}({step.definition.parameters})</code>. The function body runs when it’s called.</p></>
  if (calc && vars[calc.out]) {
    const [a,b] = calc.operands
    const result = vars[calc.out].text
    return <>
      <b>{calc.symbol === '+' && a.label === calc.out ? 'Add ' + b.value + ' to ' + calc.out : 'Calculate ' + calc.out}</b>
      <p>{line.includes('+=') ? <><code>+=</code> adds <code>{b.value}</code> to the previous value of <code>{calc.out}</code> and saves the result, <code>{result}</code>.</> :
        <>Python evaluates <code>{a.value} {calc.symbol} {b.value}</code> and stores <code>{result}</code> in <code>{calc.out}</code>.</>}</p>
    </>
  }
  if (loop && loop.header === step.line && sequence?.items) {
    if (loop.index >= sequence.length) return <><b>The loop is complete</b><p>There are no more items in <code>{loop.name}</code>. {step.nextLine ? 'Continue on line ' + step.nextLine + '.' : 'The program ends here.'}</p></>
    return <><b>Pick up item {loop.index + 1}</b><p>Python takes the value at index {loop.index} in <code>{loop.name}</code> and assigns it to <code>{loop.variable}</code>.</p></>
  }
  if (printed) return <><b>Print to the output</b><p>{output ? <>Python writes <code>{output}</code> to the console.</> : 'The console output changed.'} {step.nextLine && 'Next up is line ' + step.nextLine + '.'}</p></>
  if (changes.length) {
    const key = changes[0]
    const val = vars[key]
    return <><b>{previous?.variables[key] ? 'Update ' : 'Create '}{key}</b>
      <p>{val.items ? <>This {val.type} contains {val.length} items. {val.length > 0 && "Counting starts at index 0."}</> :
        val.rows ? <>The result has {val.shape[0]} rows and {val.shape[1]} columns.</> :
        <><code>{key}</code> now holds <code>{display(val)}</code>.</>}
      </p></>
  }
  if (/^(from|import) /.test(line)) return <><b>Import a library</b><p>This makes the imported names available to the lines below.</p></>
  if (/^def /.test(line)) return <><b>Define a function</b><p>Python saves the instructions to run when the function is called.</p></>
  if (/^(if |elif |while )/.test(line)) return <><b>Check the condition</b><p>The condition determines which line runs next. {step.nextLine && 'Execution continues on line ' + step.nextLine + '.'}</p></>
  return <><b>{step.nextLine ? 'Continue to line ' + step.nextLine : 'Program finished'}</b><p>{step.nextLine ? 'The visible variables and output stayed the same.' : 'This was the last step. Restart to follow the code again.'}</p></>
}

function Variables({vars, previous, changes}) {
  return <div className="values">
    {Object.entries(vars).map(([key, value]) => <section key={key}>
      <div><b>{key}</b> <small>{value.type}</small>
        {changes.includes(key) && <em>{previous?.variables[key] ? 'Updated' : 'New'}</em>}</div>
      {value.rows ? <><table><thead><tr>{value.columns.map((col,i) => <th key={i}>{col}</th>)}</tr></thead>
        <tbody>{value.rows.map((row,i) => <tr key={i}>{row.map((cell,j) => {
          const old = previous?.variables[key]?.rows
          return <td key={j} className={old && old[i]?.[j] !== cell ? 'updated' : ''}>{cell}</td>
        })}</tr>)}</tbody></table>
        <small>{value.shape.join(' × ')} {value.shape.some(n => n > 6) && '· Preview up to 6 × 6'}</small></> :
        <code>{changes.includes(key) && previous?.variables[key] && <span>{display(previous.variables[key])} → </span>}{display(value)}</code>}
    </section>)}
  </div>
}

function ValueCard({label, value, color=''}) {
  return <div className={'value-card ' + color}><span>{label}</span><b className={value?.length > 5 ? 'long' : ''}>{value}</b></div>
}

function Equation({calc, vars}) {
  const [a,b] = calc.operands
  return <div className="equation">
    <ValueCard label={a.label === calc.out ? 'old ' + a.label : a.label} value={a.value}/>
    <strong>{calc.symbol}</strong>
    <ValueCard color="purple" {...b}/>
    <strong>=</strong>
    <ValueCard color="mint" label={'new ' + calc.out} value={vars[calc.out].text}/>
  </div>
}

function ListDiagram({name, list, step, steps, seek}) {
  const {loop, variables: vars, calculation: calc} = step
  const current = loop?.index ?? -1
  const done = current >= list.length
  const length = Math.min(5,list.items.length)
  const start = list.start || 0
  const offset = Math.max(0, Math.min(current-start-2, list.items.length-length))
  const hasCurrent = !done && current >= 0 && vars[loop.variable]
  const connected = hasCurrent && current < start + list.items.length && (!calc || calc.operands[1].label === loop.variable)
  const origin = 100 * (current-start-offset+0.5)/length
  const others = Object.entries(vars).filter(([key]) => key !== name && key !== loop?.variable)
  const paired = hasCurrent && !calc && others.length === 1
  const end = paired ? 25 : 50
  return <div className="list-scene">
    <div className="list-label"><b>{name}</b>
      <span>{loop && <Icon name="repeat" size={15}/>}
        {loop ? done ? 'Loop complete' : 'Iteration ' + (current+1) + ' of ' + list.length : list.length + ' items'}
      </span>
    </div>
    <div className="cells">
      {list.items.slice(offset,offset+length).map((item,i) => {
        const pos = i + start + offset
        const target = steps.findIndex(s =>
          s.loop?.name === name && s.loop.index === pos &&
          s.line === (loop ? step.line : s.loop.header) && (!loop || s.loop.header === loop.header)
        )
        return <button key={pos} disabled={target<0} onClick={() => seek(target)}
          title={target<0 ? item : 'Go to iteration ' + (pos+1)} className={pos === current ? 'selected' : pos < current ? 'visited' : ''}>
          <small>{pos}</small><b className={item.length > 4 ? 'long' : ''}>{item}</b>{pos < current && <i><Icon name="check" size={12}/></i>}
        </button>
      })}
    </div>
    {connected ? <div className="connector" aria-hidden="true" style={{'--end':end + '%'}}>
      <svg viewBox="0 0 100 60" preserveAspectRatio="none">
        <path vectorEffect="non-scaling-stroke" d={'M'+origin+' 0 V10 Q'+origin+' 28 '+(origin+end)/2+' 28 T'+end+' 46 V59'}/>
      </svg><span style={{left: origin+'%'}}/><i/>
    </div> : (others.length > 0 || calc || hasCurrent) && <div className="connector"/>}
    {calc && vars[calc.out] ? <Equation calc={calc} vars={vars}/> :
      <div className={'plain-values' + (paired ? ' paired' : '')}>
        {hasCurrent && <ValueCard color="purple" label={loop.variable} value={display(vars[loop.variable])}/>}
        {others.map(([key,v]) => <ValueCard key={key} label={key} value={display(v)}/>)}
      </div>}
  </div>
}

export default function Diagram({step, code, index, steps, variables, seek}) {
  const context = callContext(steps, index)
  const previous = steps[index - 1]
  const sameScope = previous?.scope === step.scope ? previous :
    steps.slice(0, index).findLast(s => s.scope === step.scope)
  const vars = step.variables
  const changes = Object.keys(vars).filter(k => JSON.stringify(sameScope?.variables[k]) !== JSON.stringify(vars[k]))
  const line = code.split('\n')[step.line-1]?.trim() || ''
  const listName = step.loop?.name || Object.keys(vars).find(k => vars[k].items && !vars[k].shape)
  const list = vars[listName]
  const calc = step.calculation
  const changed = Object.fromEntries(changes.map(key => [key, vars[key]]))
  const focus = changes.length && Object.values(vars).some(v => v.rows) ? changed : vars
  return <>
    <div className="diagram-area" key={variables ? 'variables' : index}>
      {variables ? <Variables vars={vars} previous={sameScope} changes={changes}/> :
        context ? <FunctionFlow {...{context, seek, code}}/> :
        step.definition ? <FunctionDefinition {...{steps, index, seek}}/> :
        list?.items?.length && listName && !Object.values(vars).some(v => v.rows) ?
          <ListDiagram name={listName} {...{list, step, steps, seek}}/> :
        calc && vars[calc.out] ? <Equation calc={calc} vars={vars}/> :
        <Variables vars={focus} previous={sameScope} changes={changes}/>}
      {(variables || (!context && !step.definition)) && !Object.keys(vars).length && <div className="no-values">{step.error ? 'Execution stopped on line ' + step.line : step.stdout || 'No variables yet'}</div>}
    </div>
    <div className={'explanation' + (step.error ? ' failed' : '')} aria-live="polite">
      <span className="hint-icon"><Icon name="bulb" size={21}/></span>
      <div><span className="line-label">Line {step.line}</span><Explanation {...{step,previous,line,changes,context}}/></div>
    </div>
  </>
}
