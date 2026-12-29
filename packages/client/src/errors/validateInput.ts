import { invalid, ValidationError } from './base.js'

type StandardIssue = {
  readonly message: string
  readonly path?:
    | readonly (PropertyKey | { readonly key: PropertyKey })[]
    | undefined
}

type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly StandardIssue[] }

/** A schema of any library that supports https://standardschema.dev. */
export type StandardSchema<Output> = {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) => StandardResult<Output> | Promise<StandardResult<Output>>
  }
}

const toDottedPath = ({ path = [] }: StandardIssue): string => {
  const keys = path.map((segment) =>
    typeof segment === 'object' ? segment.key : segment,
  )

  return keys.every((key) => typeof key === 'string' || typeof key === 'number')
    ? keys.join('.')
    : ''
}

/**
 * Checks what a caller passed, and returns what the schema makes of it. Takes a
 * schema of Valibot, Zod, or any other library that supports
 * [Standard Schema](https://standardschema.dev).
 *
 * @example
 * ```ts
 * const schema = v.object({ denom: v.string() })
 * const { denom } = validateInput(schema, request)
 * ```
 *
 * @throws `ValidationError` with every issue, or when the schema is asynchronous
 */
export const validateInput = <Output>(
  schema: StandardSchema<Output>,
  input: unknown,
): Output => {
  const result = schema['~standard'].validate(input)

  if (result instanceof Promise) {
    result.catch(() => undefined)

    throw invalid('', 'The schema is asynchronous. Pass one that is not')
  }

  if (!result.issues) {
    return result.value
  }

  const issues = result.issues.map((issue) => ({
    path: toDottedPath(issue),
    message: issue.message,
  }))

  throw new ValidationError(
    issues
      .map(({ path, message }) => (path ? `${path}: ${message}` : message))
      .join('; '),
    { issues },
  )
}
