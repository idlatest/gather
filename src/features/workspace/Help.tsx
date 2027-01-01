import type { Page } from '../../components/common'
import { useChurch } from '../../components/common'
const tips: Record<Page, string> = {
  Overview:
    'Choose Customize overview to show the sections you use most. Select a figure to open the related list or report.',
  Members:
    'Find a profile by name or membership number. Combine status and unit filters to narrow the list. Open View profile to review the details available to you.',
  Attendance:
    'Check the service name and date before reviewing visits. Service dates and times use Lagos time.',
  Services:
    'Each service has a separate attendance register, even when two services fall on the same day. Open the matching date and time.',
  Reports:
    'Check the period and service before using a figure. Review the definitions and recorded services alongside each trend.',
  'Follow-up':
    'Review open tasks and due dates. Record the outcome after contact and keep private details out of shared summaries.',
  'Activity log':
    'Review pending requests and recent actions here. Check the original profile or attendance record before deciding on a correction.',
  'My profile':
    'Review your own details here and send any corrections for review. Keep your membership card private. Contact an administrator if you lose it.',
  Administration:
    'Give each officer an individual account with the minimum access needed for their work. Review assignments when someone changes responsibilities.',
  Organization:
    'Create branches before linking units. Open a unit to add people, manage appointments and inspect membership history.',
  Families:
    'Open a household to review its members, their relationships and the head of the family. A person can belong to one household.',
  Calendar:
    'Check calendar dates against the member profile. Verify consent before sharing anyone’s personal information.',
  Messages:
    'Check the audience preview, exclusions and delivery mode before scheduling a message. Use only approved communications.',
}
export function CurrentPageHelp({ page }: { page: Page }) {
  const { admin, data } = useChurch()
  return (
    <>
      <h3>Using {page}</h3>
      <p>{tips[page]}</p>
      {page === 'Members' && admin && (
        <p>
          Use Data quality to review gaps. Select members across filters and use Show selected to review
          everyone before a group change, export or print run.
        </p>
      )}
      {data.user.role !== 'member' && (
        <p>Press Ctrl + K or ⌘ + K to search your workspace. Escape closes the dialog.</p>
      )}
      <p>Open your account to change display and accessibility preferences on this device.</p>
    </>
  )
}
