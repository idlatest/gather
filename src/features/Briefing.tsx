import { useReportExport } from './insights/useReportExport'
import { useMemo, useState } from 'react'
import { ArrowRight, Download, ShieldCheck } from 'lucide-react'
import { Button, Dialog, useChurch } from '../components/common'
import { leadershipBrief } from '../lib/briefing'
import { displayDate, download, today } from '../lib/analytics'
import type { useIntelligence } from '../lib/use-intelligence'

type Props = { onClose: () => void; initial: string; intelligence: ReturnType<typeof useIntelligence> }

export function Briefing({ onClose, initial, intelligence }: Props) {
  const { stats, station, manageCare, go } = useChurch()
  const day = today()
  const report = useMemo(
    () => leadershipBrief(station.data!, stats, day, intelligence.report),
    [station.data, stats, day, intelligence.report],
  )
  const { busy, run } = useReportExport('Leadership summary', report)
  const [query, setQuery] = useState(initial)
  const [question, setQuestion] = useState(initial)
  const section = useMemo(() => (question ? report.answer(question) : undefined), [report, question])
  const pending = intelligence.loading && !section
  return (
    <Dialog title="Ask reports" onClose={onClose} wide>
      <div className="ask-reports">
        <div className="ask-scope">
          <ShieldCheck size={17} />
          <span>
            {manageCare ? 'Church-wide' : 'Assigned unit only'} · {displayDate(day, true)} WAT
          </span>
        </div>
        <p>
          Ask about participation, comparisons or return rates. Questions stay in this browser. Use
          aggregate questions and leave out names and personal details.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setQuestion(query.trim())
          }}
        >
          <input
            required
            maxLength={240}
            autoComplete="off"
            spellCheck={false}
            placeholder="What changed this month?"
            aria-label="Ask about attendance"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button disabled={!query.trim()}>
            Ask
            <ArrowRight />
          </Button>
        </form>
        {!!station.pending.length && (
          <p className="callout warning">
            Answers exclude {station.pending.length} pending check-ins on this device.
          </p>
        )}
        {intelligence.error && (
          <div className="callout warning" role="alert">
            Intelligence report unavailable. Forecasts, priorities and branches need a fresh report.
            <Button variant="outline" size="sm" onClick={intelligence.retry}>
              Retry
            </Button>
          </div>
        )}
        {question && (
          <div className="ask-answer" role="status" aria-live="polite">
            {section ? (
              <>
                <h3>{section.title}</h3>
                <p>{section.answer}</p>
                <div className="ask-evidence">
                  <strong>How this was calculated</strong>
                  <p>{section.evidence}</p>
                </div>
                {section.action && (
                  <Button
                    size="sm"
                    variant="link"
                    onClick={() => {
                      if (!section.action) return
                      onClose()
                      go(section.action.page, section.action.section)
                    }}
                  >
                    {section.action.label}
                    <ArrowRight />
                  </Button>
                )}
              </>
            ) : pending ? (
              'Checking the latest report…'
            ) : (
              <>
                <p>
                  I can’t answer that from your available aggregate reports. Choose a question below or
                  try a different period.
                </p>
                {manageCare && (
                  <div className="actions">
                    <Button
                      size="sm"
                      variant="link"
                      onClick={() => {
                        onClose()
                        go('Reports', 'engagement')
                      }}
                    >
                      Review engagement
                    </Button>
                    <Button
                      size="sm"
                      variant="link"
                      onClick={() => {
                        onClose()
                        go('Follow-up')
                      }}
                    >
                      Review assignments
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        <section className="ask-samples" aria-label="Suggested questions">
          <h3>Suggested questions</h3>
          <div>
            {report.sections.map((s) => (
              <button
                key={s.title}
                type="button"
                aria-pressed={question === s.title}
                onClick={(e) => {
                  setQuestion(s.title)
                  setQuery(s.title)
                  e.currentTarget.closest('.dialog-inner')?.scrollTo?.(0, 0)
                }}
              >
                {s.title}
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        </section>
        <p className="ask-help">
          Try a week, month, quarter, year or 1–365 complete days. Visitor and new member returns use 30,
          60 or 90 days.
        </p>
        <Button
          variant="outline"
          disabled={intelligence.loading || busy}
          onClick={() =>
            void run('Text', 1, () =>
              download('leadership-' + day + '.txt', report.download, 'text/plain;charset=utf-8'),
            )
          }
        >
          <Download />
          Download leadership summary
        </Button>
      </div>
    </Dialog>
  )
}
