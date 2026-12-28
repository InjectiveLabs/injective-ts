/**
 * A live stream of items, read with `for await`. It connects when the first
 * item is requested and can be read once: concurrent readers share the items.
 *
 * Leaving the loop, `close()` and aborting the `signal` all disconnect it.
 */
export type Subscription<T> = AsyncIterable<T> & {
  /** Disconnects, drops unread items and ends the loop. Safe to repeat. */
  close(): Promise<void>
}

export type SubscribeOptions = {
  /** Closes the subscription when aborted. The loop ends without an error. */
  readonly signal?: AbortSignal
  /** Sent with every connection, including reconnects. */
  readonly headers?: Record<string, string>
  /**
   * Reconnects when nothing was received for this long, in milliseconds. Off by
   * default, because a quiet market is not a broken connection. `0` turns it
   * off too.
   */
  readonly idleTimeoutMs?: number
  /**
   * Consecutive reconnects without a working connection before the subscription
   * fails. Unlimited by default. A connection worked when it was open for 30
   * seconds, or received something before failing. A clean close by the server
   * counts only after 30 seconds; one that `idleTimeoutMs` ended counts when
   * the server had answered.
   */
  readonly maxReconnectAttempts?: number
  /**
   * Unread items to keep. The oldest ones are dropped above it. Defaults to
   * `256`, and to `1` for an orderbook, where only the latest one matters.
   */
  readonly maxBufferSize?: number
  /**
   * Called right before each reconnect. Items may have been missed since the
   * connection was lost. What it throws is ignored.
   */
  readonly onReconnect?: (attempt: number) => void
}
