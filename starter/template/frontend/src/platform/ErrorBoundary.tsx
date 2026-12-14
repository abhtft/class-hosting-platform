import { Component, type ErrorInfo, type ReactNode } from 'react'
import { api } from '../api'
import { sendFeedback } from './SiteFeedback'

type Props = { children: ReactNode }
type State = { error: Error | null; reported: boolean }

/**
 * Catches a crash in any page so the visitor sees a calm message instead of a blank screen. Nothing is sent anywhere unless the visitor
 * presses "Report this problem" (it then goes to the app's feedback, with the page address and the error text, and nothing else).
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, reported: false }

  static getDerivedStateFromError(error: Error): State {
    return { error, reported: false }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('The page crashed:', error, info.componentStack)
  }

  private report = async () => {
    const error = this.state.error
    if (!error) return
    this.setState({ reported: true })
    try {
      // the app's own /app-feedback first (an app may collect crash reports itself), else the platform's feedback (works with no backend)
      await api('/app-feedback', {
        method: 'POST',
        body: JSON.stringify({ message: `Problem report: ${error.message}`.slice(0, 600) + ` (page ${window.location.pathname})` }),
      }).catch(() => sendFeedback({ type: 'bug', area: 'Crash screen', summary: `Page crashed: ${error.message}`.slice(0, 140), context: { path: window.location.pathname.slice(0, 120) } }))
    } catch {
      // the feedback route may be off (class storage is off): the visitor already saw the thanks; there is nothing more to do
    }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <section className="shell-notfound" role="alert" aria-labelledby="crash-title">
        <h1 id="crash-title">Something went wrong</h1>
        <p>This page had a problem. Your other pages should still work.</p>
        <div className="row">
          <button type="button" onClick={() => this.setState({ error: null, reported: false })}>
            Try again
          </button>
          <button type="button" className="ghost" disabled={this.state.reported} onClick={() => void this.report()}>
            {this.state.reported ? 'Thank you, reported' : 'Report this problem'}
          </button>
          <a href="/">Go to the home page</a>
        </div>
      </section>
    )
  }
}
