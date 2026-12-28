type ErrorClass = abstract new (...args: never[]) => Error

type ErrorOf<Classes> = Classes extends readonly (infer Class)[]
  ? Class extends abstract new (...args: never[]) => infer Instance
    ? Instance
    : never
  : never

export type ErrorGuard<Errors> = {
  isError(error: unknown): error is Errors
}

/**
 * Creates the runtime guard paired with an action's error union.
 *
 * @example
 * ```ts
 * export type SendError = ValidationError | ChainError
 * export const SendError = makeErrorGuard(ValidationError, ChainError)
 *
 * if (SendError.isError(error)) {
 *   console.log(error.code)
 * }
 * ```
 */
export const makeErrorGuard = <const Classes extends readonly ErrorClass[]>(
  ...classes: Classes
): ErrorGuard<ErrorOf<Classes>> => ({
  isError: (error: unknown): error is ErrorOf<Classes> =>
    classes.some((errorClass) => error instanceof errorClass),
})
