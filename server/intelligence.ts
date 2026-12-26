import { average, dayOffset, pct, summarize } from '../shared/analytics'
import { needsAcknowledgement } from '../shared/care'
import { forecastAttendance } from '../shared/forecast'
import type { IntelligenceReport, Priority } from '../shared/intelligence'
import { retention } from '../shared/retention'
import { participationGroups, sundayHistory } from '../shared/sunday-comparison'
import type { Bootstrap } from '../shared/types'

// Only the explicitly projected aggregates below cross the API boundary.
// No free-form case, event, attendance, account or member fields are returned.
export function buildIntelligence(data: Bootstrap, today: string): IntelligenceReport {
  const stats = summarize(data, today)
  const through = dayOffset(today, -1)
  const history = sundayHistory(data, stats, today)
  const forecast = forecastAttendance(history, today)
  if (
    forecast.estimate !== null &&
    !data.events.some((event) => event.type === 'Sunday' && event.date === forecast.date)
  )
    forecast.note += ' No Sunday service has been scheduled for the forecast date.'
  const groups = participationGroups(data, stats, history)
  const { scored, absent, declining, improving } = stats.engagementTotals
  const comparable = stats.engagement.filter((r) => r.previous !== null).length
  const engagement = { scored, absent, declining, improving, comparable }
  const waiting = stats.open.filter(needsAcknowledgement).length
  const overdue = stats.open.filter((t) => t.due < today).length
  const priorities: Priority[] = []
  if (!groups.comparable) {
    priorities.push({
      title: 'Check attendance coverage',
      evidence: groups.coverageNote,
      action: 'Reconcile missing registers before using changes in turnout to schedule volunteers.',
      target: 'services',
    })
  } else {
    const current = average(history.slice(-4).map((d) => d.total))
    const prior = average(history.slice(-8, -4).map((d) => d.total))
    const change = current - prior
    priorities.push({
      title:
        change > 0
          ? 'Plan for higher turnout'
          : change < 0
            ? 'Review the change in turnout'
            : 'Review Sunday capacity',
      evidence:
        'Average Sunday attendance moved from ' +
        prior +
        ' to ' +
        current +
        ' people across the latest two four-week periods, including visitors.',
      action:
        change < 0
          ? 'Check programme dates and registration coverage before adjusting outreach.'
          : 'Compare available seats and check-in capacity with recent turnout before the next service.',
      target: 'participation',
    })
  }
  if (waiting || overdue)
    priorities.push({
      title: 'Review unresolved care',
      evidence:
        stats.open.length +
        ' open follow-ups · ' +
        overdue +
        ' overdue · ' +
        waiting +
        ' awaiting acknowledgement.',
      action: waiting
        ? 'Acknowledge pending escalations and agree who will act next.'
        : 'Agree a next step and due date with each assigned officer.',
      target: 'care',
    })
  if (scored && (declining || absent))
    priorities.push({
      title: 'Check participation changes',
      evidence:
        absent +
        ' of ' +
        scored +
        ' eligible members missed six recorded Sundays. ' +
        (comparable
          ? declining + ' of ' + comparable + ' with longer histories met the decline rule.'
          : 'No members have the 18 recorded Sundays needed to compare engagement.'),
      action:
        'Check leave, service changes and missing scans. Confirm permission before offering support.',
      target: 'engagement',
    })
  const { visitors } = retention(data, through)
  if (visitors.total >= 5)
    priorities.push({
      title: 'Review the welcome process',
      evidence:
        visitors.retained +
        ' of ' +
        visitors.total +
        ' first-time visitors (' +
        pct(visitors.retained, visitors.total) +
        ') returned within 30 days across complete observation windows.',
      action: 'Compare visitor cohorts and review how invitations to return are offered.',
      target: 'retention',
    })
  if (forecast.high !== null)
    priorities.push({
      title: 'Prepare for Sunday arrivals',
      evidence:
        'The planning range is ' +
        forecast.low +
        '–' +
        forecast.high +
        ' people based on ' +
        forecast.sampleSize +
        ' Sundays.',
      action:
        'Check available seats and staffing against the upper estimate and any special programme plans.',
      target: 'services',
    })
  return { today, through, history, forecast, priorities: priorities.slice(0, 3), ...groups, engagement }
}
