import { invalid } from '../errors/index.js'
import type { ValidationError } from '../errors/index.js'

export const missingSession = (): ValidationError =>
  invalid('signWith', 'Only a client with `autosign` has a session')
