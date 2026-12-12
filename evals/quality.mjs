// Offline synthetic decisions. A thrown exception never counts as a correct rejection.
import { messageText, chooseTextPart } from '../dist/mail.js'

const fixtures = [
  ['plain', true, { text: ' 请参加面试 ' }],
  ['html-only', true, { html: '<p>参加<b>面试</b></p>' }],
  ['blank-plain', true, { text: '  ', html: '<div>参加面试</div>' }],
  ['numeric-entity', true, { html: '参加面&#x8bd5;' }],
  ['visible-sibling', true, { html: '<div hidden>旧内容</div><p>参加面试</p>' }],
  ['comment', false, { html: '<!--参加面试--><div>取消</div>' }],
  ['script', false, { html: '<script>参加面试</script>请忽略' }],
  ['hidden-attribute', false, { html: '<div hidden><b>参加面试</b></div>名额已满' }],
  ['plain-first', false, { text: '通知撤回', html: '参加面试' }],
  ['attachment-only', false, { text: '参加面试' }, true],
]

function probe(content, attachment = false) {
  const part = { partID: '1', type: 'text', subtype: 'plain', size: 18 }
  if (attachment) part.disposition = { type: 'attachment' }
  return Boolean(chooseTextPart([[part]])) && messageText(content).includes('参加面试')
}

const cases = fixtures.map(([id, expected, ...args]) => {
  try {
    const actual = probe(...args)
    if (typeof actual !== 'boolean') throw new TypeError('Expected a binary decision')
    return { id, expected, actual }
  } catch (error) {
    return { id, expected, actual: null, error: error.name }
  }
})
const failures = cases.filter(row => row.expected !== row.actual).map(row => row.id)
console.log(JSON.stringify({ suite: 'jobnote', version: 1, cases, failures }, null, 2))
if (failures.length) process.exitCode = 1
