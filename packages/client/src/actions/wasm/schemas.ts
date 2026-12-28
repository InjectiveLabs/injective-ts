import * as v from 'valibot'
import { createCoinSchema } from '../bank/coins.js'

const MAX_UINT64 = 2n ** 64n - 1n

const isPlainObject = (value: unknown): boolean =>
  Object.prototype.toString.call(value) === '[object Object]'

export const createJsonTextSchema = () =>
  v.pipe(
    v.custom<object>(isPlainObject, 'Expected an object'),
    v.rawTransform<object, string>(({ dataset, addIssue, NEVER }) => {
      try {
        return JSON.stringify(dataset.value, (_key, entry: unknown) =>
          typeof entry === 'bigint' ? entry.toString() : entry,
        )
      } catch {
        addIssue({ message: 'Expected an object that JSON can represent' })

        return NEVER
      }
    }),
  )

export const createCodeIdSchema = () =>
  v.pipe(v.bigint(), v.minValue(1n), v.maxValue(MAX_UINT64))

export const createFundsSchema = () =>
  v.optional(v.array(createCoinSchema()), [])
