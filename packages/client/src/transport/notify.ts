const ignoreListenerError = (): void => undefined

const callListener = async <Args extends unknown[]>(
  listener: ((...args: Args) => void) | undefined,
  ...args: Args
): Promise<void> => listener?.(...args)

export const notify = <Args extends unknown[]>(
  listener: ((...args: Args) => void) | undefined,
  ...args: Args
): void => {
  callListener(listener, ...args).catch(ignoreListenerError)
}
