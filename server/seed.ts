import type { Member, Service, Task } from '../shared/types'
import type { Query } from './database'
import { audit, insertMember, lagosDay, memberId, saveAttendance } from './store'

const firstNames =
  'Emmanuel Amara Chinedu Grace Oluwaseun Esther Tunde Blessing Joshua Chiamaka Samuel Aisha Femi Hannah Joseph Ruth David Kemi Ebuka Funke Peter Ada Daniel Ngozi Ifeanyi Temi Benjamin Elizabeth Victor Folake Chidi Nkechi Uche Tosin Adewale Chioma Michael Adaeze Ibrahim Joy'.split(
    ' ',
  )
const surnames =
  'Sunday Bello Eze Okafor Adebayo Ibrahim Okeke Lawal Nwosu Akpan Williams Adeyemi Musa Obi Oladipo Ajayi Okoro Essien Adekunle Danjuma Hassan Chukwu Ekanem Nwachukwu Nnamdi Balogun James Aliyu Umeh Ojo Okechukwu Osagie Suleiman Usman Nweke Amadi Adeola Ezeani Udo Johnson'.split(
    ' ',
  )
const units = [
  'Choir',
  'Ushering',
  'Media',
  'Hospitality',
  'Children’s Ministry',
  'Protocol',
  'Prayer',
  'Outreach',
]

export async function seed(sql: Query, secret: string) {
  const day = Date.parse(lagosDay() + 'T08:00:00Z')
  const weekday = new Date(day).getUTCDay()
  const offset = (n: number) => lagosDay(day + n * 86400000)
  let state = 20261220
  const rand = () => (state = (state * 48271) % 2147483647) / 2147483647
  const people: Member[] = []
  for (let i = 0; i < 278; i++) {
    const visitor = i >= 260
    const firstName = firstNames[i % firstNames.length]!
    const surname = surnames[((i % 40) + Math.floor(i / 40) * 7) % 40]!
    const registrationDate = visitor
      ? offset(-1 - ((i * 7) % 43))
      : i >= 240
        ? offset(-1 - ((i * 3) % 30))
        : i >= 200 && i < 220
          ? offset(-45 - (i - 200) * 6)
          : offset(-145 - Math.floor(rand() * 1500))
    const profile: Member = {
      id: memberId(i + 1),
      firstName,
      surname,
      registrationDate,
      // Include past intakes that are now active, alongside this month's arrivals.
      registrationType: visitor
        ? 'First-Time Visitor'
        : i >= 240 || (i >= 200 && i < 220)
          ? 'New Member'
          : 'Existing Member',
      status: visitor
        ? 'Visitor'
        : i >= 240
          ? 'New Member'
          : i > 230
            ? 'On Leave'
            : i % 17 === 5
              ? 'Student'
              : 'Active Member',
      gender: i % 2 ? 'Female' : 'Male',
      phone: '0800000' + String(i + 1).padStart(4, '0'),
      email: firstName.toLowerCase() + '.' + (i + 1) + '@example.invalid',
      city: 'Lagos',
      state: 'Lagos',
      country: 'Nigeria',
      preferredChannel: i % 3 === 1 ? 'Email' : i % 3 === 2 ? 'SMS' : 'Phone Call',
      consent: true,
      contactConsent: i % 13 !== 7,
      signedDate: registrationDate,
      signature: firstName + ' ' + surname,
      ...(!visitor && {
        branch: ['Central', 'Riverside', 'Hillside'][i % 3],
        department: units[i % units.length],
        zone: ['North', 'South', 'East', 'West'][i % 4],
        fellowship: ['Young Adults', 'Men’s Fellowship', 'Women’s Fellowship', 'Family Fellowship'][
          i % 4
        ],
        household: surname + ' Family',
        relationship: 'Adult',
        dob:
          String(1960 + ((i * 7) % 45)) +
          '-' +
          String((i % 12) + 1).padStart(2, '0') +
          '-' +
          String((i % 28) + 1).padStart(2, '0'),
      }),
    }
    people.push(await insertMember(sql, secret, profile))
  }

  async function event(
    delta: number,
    name: string,
    type: Service['type'],
    time: string,
    chance: number,
  ) {
    const date = offset(delta)
    const service: Service = {
      id: 'service-' + date + '-' + time.replace(':', ''),
      date,
      name,
      type,
      time,
    }
    await sql.run('INSERT INTO events (id,data) VALUES (?,?)', [service.id, JSON.stringify(service)])
    if (delta > 0) return
    for (const [i, person] of people.entries()) {
      if (person.registrationDate > date || person.status === 'On Leave') continue
      const threshold =
        i < 3 && delta === 0
          ? 0
          : i >= 3 && i < 10 && delta >= -42
            ? 0
            : i >= 10 && i < 20 && delta >= -42
              ? 0.17
              : person.status === 'Visitor'
                ? 0.28
                : chance
      if (rand() >= threshold) continue
      const eventTime = Date.parse(date + 'T' + time + ':00+01:00')
      const at = new Date(eventTime + (Math.floor(rand() * 45) - 25) * 60000)
      if (at.getTime() > Date.now()) continue
      await saveAttendance(sql, {
        id: 'scan-' + service.id + '-' + person.id,
        eventId: service.id,
        memberId: person.id,
        at: at.toISOString(),
        station: i % 3 === 2 ? 'Side entrance' : 'Main entrance',
        method: rand() < 0.83 ? 'QR' : 'Manual',
      })
    }
  }
  const weekRates = [
    0.67, 0.73, 0.62, 0.71, 0.82, 0.74, 0.78, 0.85, 0.68, 0.73, 0.76, 0.82, 0.69, 0.76, 0.8, 0.72, 0.68,
    0.83, 0.8, 0.73, 0.78, 0.87, 0.74, 0.86, 0.83, 0.91,
  ]
  for (let k = weekRates.length - 1; k >= 0; k--) {
    const sunday = -weekday - k * 7
    await event(sunday, 'Sunday Worship', 'Sunday', '09:00', weekRates[weekRates.length - 1 - k]!)
    if (sunday + 3 < 0) await event(sunday + 3, 'Bible Study', 'Midweek', '18:00', 0.23 + rand() * 0.17)
  }
  if (weekday !== 0)
    await event(0, weekday === 3 ? 'Bible Study' : 'Prayer Meeting', 'Midweek', '18:00', 0)
  await event(7 - weekday, 'Sunday Worship', 'Sunday', '09:00', 0)
  await event(10 - weekday, 'Bible Study', 'Midweek', '18:00', 0)
  await event(13 - weekday, 'Community Outreach', 'Special', '10:00', 0)

  for (const [i, n] of [4, 6, 8, 12, 242, 262, 267, 271].entries()) {
    const task: Task = {
      id: 'care-' + n,
      memberId: memberId(n),
      officer: ['care', 'care2', 'care3'][i % 3]!,
      due: offset(i === 0 ? -4 : i - 2),
      reason: n > 260 ? 'Visitor welcome' : n > 240 ? 'New member integration' : 'Attendance change',
      status: i === 7 ? 'Completed' : i % 3 === 0 ? 'In progress' : 'Open',
      history:
        i % 3 === 0 || i === 7
          ? [
              {
                at: new Date(day - 86400000).toISOString(),
                by: i === 7 ? 'Daniel Okeke' : 'Grace Bello',
                outcome: i === 7 ? 'Welcomed by phone' : 'Visit arranged',
              },
            ]
          : [],
    }
    await sql.run('INSERT INTO tasks (id,member_id,data) VALUES (?,?,?)', [
      task.id,
      task.memberId,
      JSON.stringify(task),
    ])
  }
  await audit(
    sql,
    { id: 'demo', name: 'Demo setup', role: 'system' },
    'Demo created',
    'Fictional demonstration records',
  )
}
