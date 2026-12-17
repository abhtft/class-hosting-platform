"""One small retry helper for calls that are safe to repeat (standard library only).

  call(fn, retryable, step, attempts, deadline=None, reserve=0) --> fn()'s answer, or fn()'s last error

The rules (docs/TECHNICAL_SPECIFICATION.md, "Retries"):
  * Only what is safe is retried: a read, or a write that carries its own de-duplication key. Student functions, student jobs and Chatwoot replies are
    never passed through here: a second run could do the work twice.
  * `retryable(error)` decides, and says why in a word ("429", "503", "network"); None means the error is final and is raised at once.
  * The wait grows with each try and is random between 0 and min(cap, base * 2^(try-1)) ("full jitter"), so many callers do not retry in step.
  * A provider's Retry-After (an `retry_after` attribute on the error, in seconds) is waited for; one longer than the cap is not: the call gives up.
  * With a `deadline` (a time.monotonic() value) a retry happens only if the wait plus `reserve` (the time one more try may take) still ends before it,
    so a function never runs past its own time limit because of a retry.
  * One log line per retry and one when the helper gives up, in one format:
        retry step=embed attempt=1/2 reason=503 wait=0.7
        retry step=embed gave_up attempt=2/2 reason=503 why=attempts
"""
import logging
import random
import time

BASE_SECONDS = 1
CAP_SECONDS = 4

log = logging.getLogger("retrying")
rand = random.random  # tests: a fixed number


def wait_for(attempt, base=BASE_SECONDS, cap=CAP_SECONDS, retry_after=None):
    """The pause after failed try number `attempt` (1, 2, ...): full jitter, or the provider's Retry-After when it asks for one."""
    if retry_after is not None:
        return float(retry_after)
    return rand() * min(cap, base * 2 ** (attempt - 1))


def _retry_after(error):
    value = getattr(error, "retry_after", None)
    try:
        return max(0.0, float(value)) if value is not None else None
    except (TypeError, ValueError):
        return None


def call(fn, retryable, step, attempts, deadline=None, reserve=0.0, base=BASE_SECONDS, cap=CAP_SECONDS, sleep=time.sleep, clock=time.monotonic):
    """Run fn() up to `attempts` times. Raises the last error when it is final, when the tries are used up, or when the time left is too short."""
    attempts = max(1, int(attempts))
    for attempt in range(1, attempts + 1):
        try:
            return fn()
        except Exception as error:
            reason = retryable(error)
            if not reason:
                raise
            retry_after = _retry_after(error)
            wait = wait_for(attempt, base, cap, retry_after)
            why = None
            if attempt >= attempts:
                why = "attempts"
            elif retry_after is not None and retry_after > cap:
                why = "retry_after"
            elif deadline is not None and clock() + wait + reserve > deadline:
                why = "deadline"
            if why:
                log.warning("retry step=%s gave_up attempt=%d/%d reason=%s why=%s", step, attempt, attempts, reason, why)
                raise
            log.warning("retry step=%s attempt=%d/%d reason=%s wait=%.1f", step, attempt, attempts, reason, wait)
            sleep(wait)
