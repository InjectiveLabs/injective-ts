import { invalid, ValidationError } from '../../errors/index.js'

export const joinPath = (parent: string | undefined, field: string): string =>
  parent ? `${parent}.${field}` : field

export const withPath = <T>(path: string, run: () => T): T => {
  try {
    return run()
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error
    }

    throw invalid(path, error.message, error)
  }
}
