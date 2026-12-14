import { FeedbackButton } from './platform'
import { contactEmail } from './HelpPage'

/**
 * The app's Feedback button. The button and its form are a PLATFORM part (src/platform/SiteFeedback.tsx, kept current by kit
 * updates): a styled window with a type, the part of the site, a summary, details and page details, in English or Hindi.
 * The platform keeps the messages (it works without a backend or class storage); you and your teacher read them in the portal.
 * Keep this file and keep <FeedbackButton /> in App.tsx (npm run check needs both). Do not write your own feedback form.
 */
export default function AppFeedbackButton() {
  return <FeedbackButton contactEmail={contactEmail} />
}
