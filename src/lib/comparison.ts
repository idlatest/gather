import type { Bootstrap } from '../../shared/types'
import type { Question } from '../../shared/questions'
import { dayOffset, displayDate, type Summary } from './analytics'

type Period = 'days' | 'week' | 'month' | 'quarter' | 'year'
const range = (start: string, end: string) => displayDate(start, true) + ' – ' + displayDate(end, true)

function startOf(today: string, period: Exclude<Period, 'days'>, move: number) {
  const d = new Date(today)
  if (period === 'week') return dayOffset(today, 7 * move - ((d.getUTCDay() + 6) % 7))
  const months = period === 'year' ? 12 : period === 'quarter' ? 3 : 1
  d.setUTCMonth((Math.floor(d.getUTCMonth() / months) + move) * months, 1)
  return d.toISOString().slice(0, 10)
}

export function comparisonPeriods(
  period: Period,
  today: string,
  options: Pick<Question, 'previous' | 'count'>,
) {
  if (period === 'days') {
    const days = options.count ?? 30
    return {
      start: dayOffset(today, -days),
      end: dayOffset(today, -1),
      priorStart: dayOffset(today, -2 * days),
      priorEnd: dayOffset(today, -days - 1),
    }
  }
  const offset = options.previous ? -1 : 0
  const start = startOf(today, period, offset)
  const priorStart = startOf(today, period, offset - 1)
  const end = dayOffset(options.previous ? startOf(today, period, 0) : today, -1)
  const elapsed = (Date.parse(end) - Date.parse(start)) / 86400000
  const matched = dayOffset(priorStart, elapsed)
  return {
    start,
    end,
    priorStart,
    priorEnd: options.previous || matched >= start ? dayOffset(start, -1) : matched,
  }
}

export function attendanceComparison(
  data: Bootstrap,
  stats: Summary,
  today: string,
  period: Period,
  question: Question,
) {
  const { start, end, priorStart, priorEnd } = comparisonPeriods(period, today, question)
  const trends = question.intent === 'monthlyTrends'
  const title = trends
    ? 'This month’s attendance trends'
    : period === 'days'
      ? question.count === 1
        ? 'Last complete day'
        : 'Last ' + question.count + ' complete days'
      : (question.previous ? 'Last ' : 'This ') + period
  if (end < start)
    return {
      title,
      answer: 'This ' + period + ' has no complete days yet. Try asking about last ' + period + '.',
      evidence: 'Today is excluded in Lagos time.',
    }
  function count(from: string, to: string) {
    let scheduled = 0,
      recorded = 0,
      total = 0
    const participants = new Set<string>()
    for (const event of data.events) {
      if (event.date < from || event.date > to) continue
      scheduled++
      const ids = stats.confirmedByEvent.get(event.id)
      const size = ids?.size ?? 0
      if (trends && ids) for (const id of ids) participants.add(id)
      if (size) recorded++
      total += size
    }
    return {
      scheduled,
      recorded,
      total,
      people: participants.size,
      detail: range(from, to) + ' · ' + recorded + ' of ' + scheduled + ' registers recorded',
    }
  }
  const current = count(start, end),
    prior = count(priorStart, priorEnd)
  const evidence =
    current.detail +
    '\n' +
    prior.detail +
    '\nEach person counts once per service. Today and pending scans are excluded.' +
    (Date.parse(end) - Date.parse(start) !== Date.parse(priorEnd) - Date.parse(priorStart)
      ? ' The calendar periods differ in length.'
      : '')
  const label = (n: number) => n + ' confirmed check-in' + (n === 1 ? '' : 's')
  const totals = label(current.total) + ' compared with ' + label(prior.total) + '. '
  if (
    !current.recorded ||
    !prior.recorded ||
    current.scheduled !== current.recorded ||
    prior.scheduled !== prior.recorded
  )
    return {
      title,
      answer:
        totals +
        'Coverage is incomplete. Check the schedule and synchronize attendance before drawing conclusions.',
      evidence,
    }
  const delta = current.total - prior.total
  const change =
    delta === 0
      ? 'The total stayed the same.'
      : 'The total ' +
        (delta > 0 ? 'rose' : 'fell') +
        ' by ' +
        Math.abs(delta) +
        ' (' +
        ((Math.abs(delta) * 100) / prior.total).toFixed(1) +
        '%).'
  if (trends)
    return {
      title,
      answer: [
        '1. Check-ins · ' + totals + change,
        '2. Distinct people · ' +
          current.people +
          ' compared with ' +
          prior.people +
          ' including visitors.',
        '3. Average per service · ' +
          (current.total / current.recorded).toFixed(1) +
          ' across ' +
          current.recorded +
          ' services compared with ' +
          (prior.total / prior.recorded).toFixed(1) +
          ' across ' +
          prior.recorded +
          '.',
      ].join('\n'),
      evidence: evidence + ' Each person counts once per period in the distinct total.',
    }
  const context =
    current.recorded === prior.recorded
      ? ''
      : ' The service counts differ. Average check-ins per service were ' +
        (current.total / current.recorded).toFixed(1) +
        ' versus ' +
        (prior.total / prior.recorded).toFixed(1) +
        '.'
  return { title, answer: totals + change + context, evidence }
}
