// Controlled, offline input-size comparison. Capture exactly one initial repair
// prompt and one independent test-generation prompt per variant and fixture.
// Never infer output costs, hidden-test results or acceptance from these counts.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { getEncoding } from 'js-tiktoken'
import { runCodingAgentTask } from './src/agent.js'
import { checkProbe } from './src/probes.js'
import { createMeter } from './src/usage.js'
import { TASKS } from './setup-tasks.js'
import { extraTasks } from './extra-tasks.js'
import { unseenTasks } from './unseen-tasks.js'

const encoding = 'o200k_base'
const tokenizer = getEncoding(encoding)
const files = ['v7-paired/v7', 'v7-flash/unseen/v7']
const recorded = files.flatMap(f => JSON.parse(fs.readFileSync('benchmarks/' + f + '.json','utf8')))
const tasks = [...TASKS.filter(t=>!/^0[45]-/.test(t.id)), ...extraTasks,...unseenTasks]
const rows = []
const totals = {v7:{coder:0,probe:0,total:0},v8:{coder:0,probe:0,total:0},v9:{coder:0,probe:0,total:0}}

async function measure(run, tool, allowPlain = false) {
  let count
  const stop = new Error('Input captured')
  await assert.rejects(run(async ({systemInstruction, messages, tools, forceToolName}) => {
    if (!allowPlain) assert.equal(forceToolName, tool)
    const input = [systemInstruction,...messages.map(m=>m.text),...(tools ? [JSON.stringify(tools)] : [])]
    count = input.reduce((sum,t)=>sum+tokenizer.encode(t, [], []).length,0)
    throw stop
  }), e=>e===stop)
  assert.ok(count > 0)
  return count
}
for (const t of tasks) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'hp-input-'))
  try {
    const tests = {'tests/public.test.js':t.publicTest}
    const original = {'src/index.js': t.src}
    for (const [f,body] of Object.entries({...original,...tests})) {
      fs.mkdirSync(path.dirname(path.join(root,f)),{recursive:true})
      fs.writeFileSync(path.join(root,f),body)
    }
    fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({type:'module',scripts:{test:'node --test tests/public.test.js'}}))
    const solved = recorded.find(r=>r.taskId===t.id && r.round===1)
    assert.ok(solved)
    const row = {task:t.id}
    for (const variant of ['v7','v8','v9']) {
      const allowPlain = variant === 'v8' || variant === 'v9'
      const coder = await measure(call=>runCodingAgentTask({
        taskDir:root, taskTitle:t.title,taskSummary:t.summary,variant,call
      }),'apply_patch', allowPlain)
      const probe = await measure(call=>checkProbe({
        mode:variant,root,meter:createMeter({variant,call}), tests,
        files:{'src/index.js':solved.source},spec:t.title+'\n'+t.summary
      }),'run_property_probe', allowPlain)
      row[variant]={coder,probe,total:coder+probe}
      for(const k of Object.keys(totals[variant])) totals[variant][k]+=row[variant][k]
    }
    rows.push(row)
  } finally { fs.rmSync(root,{recursive:true,force:true}) }
}
const output = {encoding, scope:'First coder and probe inputs only. No inference or output tokens.',totals,rows}
console.log(JSON.stringify(output,null,2))
