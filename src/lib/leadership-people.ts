import { leadershipRoster, type LeadershipReport } from '../../shared/leadership'
import type { Bootstrap } from '../../shared/types'
import { participationRows, periodAttendance } from './participation'

// Archived reports cannot identify their historical participants. For a live
// range, only offer lists when the scoped, synced roster agrees with the API.
export function leadershipPeople(
  data: Bootstrap,
  confirmed: Map<string, Set<string>>,
  { current, period }: LeadershipReport,
) {
  if (period.kind !== 'custom' || !['system', 'admin', 'pastor'].includes(data.user.role)) return
  const { start, end } = period
  const { roster, newMembers, newVisitors } = leadershipRoster(data, start, end)
  const services = data.events.filter((s) => s.date >= start && s.date <= end)
  const { count, visits } = periodAttendance(services, confirmed)
  if (
    count !== current.checkIns ||
    visits.size !== current.distinct ||
    services.length !== current.scheduled ||
    roster.length !== current.eligible ||
    roster.filter((m) => visits.has(m.id)).length !== current.reached ||
    newMembers.length !== current.newMembers ||
    newVisitors.length !== current.newVisitors ||
    data.members.filter((m) => visits.has(m.id)).length !== visits.size
  )
    return

  const attendees = () => participationRows(data.members, visits)
  return {
    visits: attendees,
    distinct: attendees,
    reach: () => participationRows(roster, visits, true),
    registered: () => {
      // A visitor can also join in the same period. Show both registrations on one row.
      const categories = new Map(newVisitors.map((m) => [m.id, 'First-time visitor']))
      for (const m of newMembers)
        categories.set(m.id, categories.has(m.id) ? 'First-time visitor and new member' : 'New member')
      return data.members
        .filter((m) => categories.has(m.id))
        .map((member) => ({ member, category: categories.get(member.id) }))
    },
  }
}
