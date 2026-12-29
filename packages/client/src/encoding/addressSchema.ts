import * as v from 'valibot'
import { normalizeAddress } from './address.js'
import type { InjectiveAddress } from '../types/index.js'

/**
 * A Valibot schema that takes an `inj1` or `0x` address, and returns it as
 * `inj1`.
 *
 * @example
 * ```ts
 * const schema = v.object({ creator: createAddressSchema() })
 * const { creator } = validateInput(schema, request)
 * ```
 */
export const createAddressSchema = () =>
  v.pipe(
    v.string(),
    v.rawTransform<string, InjectiveAddress>(({ dataset, addIssue, NEVER }) => {
      try {
        return normalizeAddress(dataset.value)
      } catch {
        addIssue({ message: `Invalid address: ${dataset.value}` })

        return NEVER
      }
    }),
  )
