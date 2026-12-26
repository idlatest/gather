import type { AttendanceForecast, SundayObservation } from './forecast'

export type GroupComparison = { name: string; eligible: number; recent: number; prior: number }
export type Priority = {
  title: string
  evidence: string
  action: string
  target: 'care' | 'engagement' | 'retention' | 'attendance' | 'services' | 'participation'
}
export type IntelligenceReport = {
  today: string
  through: string
  history: SundayObservation[]
  forecast: AttendanceForecast
  priorities: Priority[]
  committees?: GroupComparison[]
  zones?: GroupComparison[]
  fellowships?: GroupComparison[]
  branches: GroupComparison[]
  departments: GroupComparison[]
  recentDates: string[]
  priorDates: string[]
  comparable: boolean
  coverageNote: string
  engagement: {
    declining: number
    absent: number
    improving: number
    scored: number
    comparable: number
  }
}
