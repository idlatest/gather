// Questions can only select a report and a bounded period. They never become
// queries, filters, labels, training data or instructions to another service.
export type Intent =
  | 'sundays'
  | 'days'
  | 'week'
  | 'month'
  | 'quarter'
  | 'year'
  | 'departments'
  | 'branches'
  | 'visitors'
  | 'retention'
  | 'engagement'
  | 'care'
  | 'absence'
  | 'forecast'
  | 'priorities'
  | 'fellowships'
  | 'monthlyTrends'

export type Question = { intent: Intent; count?: number; previous?: boolean }

// A small nearest-neighbour text classifier. The vocabulary is deliberately
// closed. Unknown words could name a person or specify an unsupported filter.
const examples: Record<Intent, string[]> = {
  sundays: [
    'Sunday attendance',
    'How many members attended Sunday services?',
    'Compare Sundays',
    'What changed in Sunday turnout?',
    'How many people came to worship on Sunday?',
  ],
  days: ['Check-ins over the last 30 days', 'What changed in 7 days?', 'Compare daily attendance'],
  week: ['Weekly attendance', 'Compare this week with last week', 'What changed this week?'],
  month: [
    'What changed in attendance this month?',
    'Monthly attendance',
    'Compare this month with last month',
    'What changed this month?',
  ],
  quarter: ['Quarterly attendance', 'Compare quarters', 'What changed this quarter?'],
  year: ['Yearly attendance', 'Compare this year with last year', 'What changed this year?'],
  departments: [
    'Which departments saw a decline?',
    'Compare attendance by department',
    'Which departments lost the most members on Sundays?',
    'Department participation',
  ],
  branches: [
    'Compare attendance across branches',
    'Which branches have lower participation?',
    'Branch participation',
    'Compare Sunday attendance at each campus',
    'Which branches improved?',
  ],
  visitors: [
    'What is the visitor return rate?',
    'Visitor retention',
    'How many first-time visitors came back within 30 days?',
    'Returning visitors',
  ],
  retention: [
    'What is new member retention?',
    'How many new members returned within 60 days?',
    'How many new members attended within 30 days of joining?',
    'Member retention',
  ],
  engagement: [
    'How many members have declining attendance?',
    'Is member engagement improving?',
    'How many members have declining or improving attendance?',
    'Member engagement',
  ],
  care: [
    'How many follow-ups are overdue?',
    'Open cases',
    'Escalations awaiting review',
    'How many pending escalations are there?',
    'Unresolved pastoral care assignments',
    'How many follow-ups need supervisor review?',
  ],
  absence: [
    'How many members missed six Sundays?',
    'Extended absence',
    'How many have stopped attending?',
    'How many members have not attended in the last six Sundays?',
    'How many are absent?',
  ],
  forecast: [
    'Forecast attendance',
    'How many people should we expect next Sunday?',
    'What will Sunday turnout look like?',
    'Predict next Sunday attendance',
    'How many people will be there next Sunday?',
    'How many seats do we need on Sunday?',
    'How many seats should we plan for on Sunday?',
  ],
  fellowships: [
    'Which fellowship has the highest attendance consistency?',
    'Compare attendance consistency across fellowships',
    'Which fellowship is the most consistent?',
  ],
  monthlyTrends: [
    'What are our top three attendance trends this month?',
    'What are the three most important attendance trends leadership should know this month?',
  ],
  priorities: [
    'What are the top three attendance trends?',
    'What are the three most important attendance trends leadership should know?',
    'What needs attention?',
    'Give me the leadership briefing',
    'What should leaders focus on?',
    'Recommend next steps',
    'What are your recommendations?',
  ],
}

const aliases: Record<string, string> = {
  attendance:
    'turnout attended attend attending came come participation participated checkins checkin performed perform performing performance',
  member: 'members attendees attendee people persons participants worshippers congregants',
  service: 'services worship',
  engagement: 'engaged engaging',
  plan: 'prepare',
  awaiting: 'waiting',
  attention: 'focus priorities priority prioritise prioritize',
  sunday: 'sundays',
  day: 'days daily',
  week: 'weeks weekly',
  month: 'months monthly',
  year: 'years yearly annual annually',
  quarter: 'quarters quarterly',
  change:
    'changed changes difference differences different compare comparing comparison versus vs happened',
  decline:
    'declined declining declines fell fall falling decrease decreased decreasing dropped drop lost lower down',
  improve: 'improving improved rising increase increased grew growth up',
  visitor: 'visitors guests guest',
  return: 'returned returning returns back',
  newcomer: 'joining joined',
  department: 'departments units unit ministries ministry',
  fellowship: 'fellowships',
  consistency: 'consistent',
  branch: 'branches campuses campus',
  followup: 'followups assignments assignment tasks task cases case',
  overdue: 'unresolved late outstanding pending',
  escalation: 'escalations escalated',
  absence: 'absent absences missed inactive stopped missing',
  forecast:
    'predict predicted predictions prediction projection projected expected expecting estimate estimated forecasting likely',
  next: 'upcoming coming',
  briefing: 'brief summary insights highlights overview',
  recommend: 'recommendations recommendation suggest suggested suggestions',
  trend: 'trends patterns pattern',
  leadership: 'leaders leader',
}
const canonical = new Map<string, string>()
for (const [key, words] of Object.entries(aliases))
  for (const word of words.split(' ')) canonical.set(word, key)

const fillers = new Set(
  (
    'a an the how many much what which is was were have has had do did does can could should would ' +
    'our us we it i you please give me show tell get report calculate count number total summarize about ' +
    'of for from between by and or to in at within during over per on across with against since each ' +
    'last latest past previous preceding prior recent this current complete completed recorded confirmed ' +
    'are saw experienced largest biggest most important distinct unique all church data ' +
    'so far compared period calendar vs together than going like look top key main know now rate rates percentage ' +
    'more fewer there any think your be results overall numbers'
  ).split(' '),
)

const numberWords = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ')
const quantities = new Map(numberWords.map((word, n) => [word, n]))
for (const [n, word] of ['thirty', 'sixty', 'ninety'].entries()) quantities.set(word, (n + 1) * 30)

function normalize(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[\s,]+/g, ' ')
    .replace(/[?!.]+$/, '')
    .replace(/[‐‑–-]/g, '-')
    .replace(/[’']s\b/g, '')
    .replace(/\bfirst(?:[- ]time)? (?=(?:visitors?|guests?)\b)/g, '')
    .replace(/\b(check|follow)[- ](ins?|ups?)\b/g, '$1$2')
    .replace(/\b(\d+)-day\b/g, '$1 day')
    .replace(/\bnew (?:members?|joiners?)\b/g, 'newcomer')
    .replace(/\b(?:checked in|showed up|turned up)\b/g, 'attended')
    .replace(/\b(?:stopped coming|no longer attending|less engaged)\b/g, (phrase) =>
      phrase === 'less engaged' ? 'declining engagement' : 'absent',
    )
    .replace(/\b(?:came|come) back\b/g, 'return')
    .replace(/\bpast due\b/g, 'overdue')
    .replace(/\bwhat should we do next\b/g, 'recommend next steps')
    .replace(/\byesterday\b/g, '1 day')
    .replace(/\b[a-z]+\b/g, (word) => String(quantities.get(word) ?? word))
}

function features(query: string) {
  const terms = new Set<string>()
  for (const word of query.split(' ')) {
    if (/^\d+$/.test(word) || fillers.has(word)) continue
    terms.add(canonical.get(word) ?? word)
  }
  if (
    terms.has('trend') &&
    !query.includes('this month') &&
    ['week', 'month', 'year', 'quarter', 'day'].some((t) => terms.has(t))
  ) {
    terms.delete('trend')
    terms.add('change')
  }
  return terms
}

// Binary term frequency with inverse document frequency. A rare word such
// as "escalation" is more informative than "attendance" or "member".
function train() {
  const samples = (Object.keys(examples) as Intent[]).flatMap((intent) =>
    examples[intent].map((text) => ({ intent, terms: features(normalize(text)) })),
  )
  const weights = new Map<string, number>()
  for (const { terms } of samples)
    for (const word of terms) weights.set(word, 1 + (weights.get(word) ?? 0))
  for (const [word, count] of weights) weights.set(word, Math.log(1 + samples.length / count) ** 2)
  const mass = (terms: Set<string>) => Array.from(terms).reduce((sum, w) => sum + weights.get(w)!, 0)
  const trained = samples.map((sample) => ({ ...sample, norm: Math.sqrt(mass(sample.terms)) }))
  return (terms: Set<string>) => {
    if (!terms.size || [...terms].some((word) => !weights.has(word))) return
    const norm = Math.sqrt(mass(terms))
    const similarities = new Map<Intent, number>()
    for (const sample of trained) {
      let dot = 0
      for (const word of sample.terms) if (terms.has(word)) dot += weights.get(word)!
      const score = dot / (norm * sample.norm)
      if (score > (similarities.get(sample.intent) ?? 0)) similarities.set(sample.intent, score)
    }
    const [best, runner] = [...similarities].sort((a, b) => b[1] - a[1])
    if (best && best[1] >= 0.5 && best[1] - (runner?.[1] ?? 0) > 0.06) return best[0]
  }
}

const classify = train()
const periods = ['sunday', 'day', 'week', 'month', 'quarter', 'year']
const scopedTerms: Partial<Record<Intent, string[]>> = {
  departments: ['department'],
  fellowships: ['fellowship', 'consistency'],
  branches: ['branch'],
  visitors: ['visitor'],
  retention: ['newcomer'],
  absence: ['absence', 'not'],
  engagement: ['engagement'],
  care: ['followup', 'overdue', 'escalation', 'care', 'pastoral', 'review'],
  forecast: ['will', 'expect', 'forecast', 'plan', 'seats'],
  priorities: ['attention', 'recommend', 'briefing'],
}

export function interpretQuestion(text: string): Question | undefined {
  if (!text || text.length > 240) return
  const query = normalize(text)
  if (!/^[a-z0-9 ]+$/.test(query)) return
  // Reject requests for people even when their qualifying activity exactly
  // matches a supported aggregate, e.g. "Which visitors returned?".
  if (
    /\b(?:which|what) (?:of )?(?:the |our )?(?:newcomer|members?|visitors?|people|attendees|guests?|persons?)\b/.test(
      query,
    )
  )
    return
  if (
    /\b(?:show|give|tell) (?:me )?(?:all )?(?:the |our )?(?:members|visitors|people|attendees|guests|persons|newcomer(?! retention))\b/.test(
      query,
    )
  )
    return
  if (/\bhow many (?:church |sunday )?services\b/.test(query)) return
  const terms = features(query)
  const intent = classify(terms)
  if (!intent) return
  const units = periods.filter((unit) => terms.has(unit))
  const numbers = query.match(/\b\d+\b/g) ?? []
  const n = numbers.length ? Number(numbers[0]) : undefined
  if (units.length > 1 || numbers.length > 1 || n === 0) return
  const unit = units[0]
  if (
    n !== undefined &&
    !/\b\d+ (?:recorded |complete |completed )?(?:sundays?|days?)\b/.test(query) &&
    !((intent === 'priorities' || intent === 'monthlyTrends') && n === 3)
  )
    return
  // One supported question at a time. A high similarity to one request
  // must not hide a second subject or an incompatible date range.
  for (const [target, words] of Object.entries(scopedTerms)) {
    if (intent !== target && words.some((word) => terms.has(word))) return
  }
  if (terms.has('next') && intent !== 'forecast' && intent !== 'priorities') return
  if (terms.has('retention') || terms.has('return')) {
    if (intent !== 'retention' && intent !== 'visitors') return
  }

  switch (intent) {
    case 'sundays':
      if (unit !== 'sunday' || (n && n > 12) || /\bthis sunday\b/.test(query)) return
      return {
        intent,
        count:
          n ?? (/\b(?:last|previous|latest|most recent) (?:recorded )?sunday\b/.test(query) ? 1 : 4),
      }
    case 'days':
      if (unit === 'day' && n && n <= 365) return { intent, count: n }
      return
    case 'week':
    case 'month':
    case 'quarter':
    case 'year': {
      if (unit !== intent || n || /\b(?:weeks|months|quarters|years)\b/.test(query)) return
      const previous =
        /\b(last|previous|past|prior|preceding|completed)\b/.test(query) &&
        !/\b(this|current)\b/.test(query)
      return previous ? { intent, previous: true } : { intent }
    }
    case 'retention':
    case 'visitors':
      // A return window is measured from each first visit or joining date,
      // never a single recent calendar interval for all visitors.
      if (/\b(?:past|last|previous|prior|latest) \d+ days?\b/.test(query)) return
      if (unit && (unit !== 'day' || !n || ![30, 60, 90].includes(n))) return
      if (
        intent === 'visitors' &&
        !(terms.has('visitor') && (terms.has('return') || terms.has('retention')))
      )
        return
      if (
        intent === 'retention' &&
        !terms.has('retention') &&
        !(terms.has('newcomer') && (terms.has('return') || (terms.has('attendance') && unit === 'day')))
      )
        return
      return { intent, count: n ?? 30 }
    case 'departments':
    case 'branches':
      if (unit && (unit !== 'sunday' || n !== 4)) return
      if (!terms.has(intent === 'branches' ? 'branch' : 'department')) return
      break
    case 'absence':
      if (unit && (unit !== 'sunday' || n !== 6)) return
      if (!terms.has('absence') && !terms.has('not')) return
      break
    case 'forecast':
      if (n || (unit && unit !== 'sunday') || /\b(last|past|previous|prior|recorded)\b/.test(query))
        return
      if (!terms.has('next') && !scopedTerms.forecast!.some((t) => terms.has(t))) return
      break
    case 'fellowships':
      if (unit || n || !terms.has('fellowship') || !terms.has('consistency')) return
      break
    case 'monthlyTrends':
      if (unit !== 'month' || !terms.has('trend') || !/\bthis month\b/.test(query) || (n && n !== 3))
        return
      break
    case 'priorities':
      if (unit || (n && n !== 3) || (terms.size === 1 && terms.has('next'))) return
      break
    default:
      if (unit || n) return
  }
  return { intent }
}
