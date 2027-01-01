import { useMemo } from 'react'
import { directoryMatches } from '../../shared/dedup'
import type { Member } from '../../shared/types'
import { Paginated, Person, useChurch } from '../components/common'
import { membershipId } from '../lib/analytics'

const rank = { 'Very high': 0, High: 1, Medium: 2, Low: 3 }
const tone = { 'Very high': 'red', High: 'amber', Medium: 'grey', Low: 'grey' }

export function DuplicateReview({ members, filters }: { members: Member[]; filters: string }) {
  const { data, admin } = useChurch()
  // Compare against the full directory so searching for one card still shows its counterpart.
  const matches = useMemo(
    () => (admin ? directoryMatches(data.members) : undefined),
    [admin, data.members],
  )
  if (!matches) return null
  const seen = new Set<string>()
  const pairs = members
    .flatMap((person) => {
      const match = matches.get(person.id)
      if (!match) return []
      const key = [person.id, match.person.id].sort().join('/')
      if (seen.has(key)) return []
      seen.add(key)
      return [{ key, person, match }]
    })
    .sort((a, b) => rank[a.match.confidence] - rank[b.match.confidence])
  return (
    <div className="duplicate-review">
      <div className="callout">
        <strong>
          {pairs.length} possible {pairs.length === 1 ? 'duplicate' : 'duplicates'}
        </strong>
        Shows the strongest match per profile at medium confidence or higher. Shared family phones can
        appear here. Open both profiles and verify identity before merging.
      </div>
      <Paginated
        key={filters}
        items={pairs}
        empty="No likely duplicates match these filters."
        render={(rows) =>
          rows.map(({ key, person, match }) => (
            <article key={key}>
              <div>
                <span className={'badge ' + tone[match.confidence]}>{match.confidence} confidence</span>
                <p>{match.detail}</p>
              </div>
              {[person, match.person].map((m) => (
                <Person
                  key={m.id}
                  member={m}
                  showMiddleName
                  subtitle={membershipId(m) + ' · ' + m.status}
                />
              ))}
            </article>
          ))
        }
      />
    </div>
  )
}
