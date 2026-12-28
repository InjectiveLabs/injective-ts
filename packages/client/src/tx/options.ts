import * as v from 'valibot'
import { parseUserInput } from '../errors/index.js'
import type { WaitForTxOptions } from '../types/index.js'

export const createPositiveNumberSchema = () =>
  v.pipe(v.number(), v.finite(), v.gtValue(0))

export const createWaitOptionsEntries = () => ({
  timeout: v.optional(createPositiveNumberSchema()),
  pollIntervalMs: v.optional(createPositiveNumberSchema()),
})

export const assertWaitOptions = (options: WaitForTxOptions = {}): void => {
  parseUserInput(v.object(createWaitOptionsEntries()), options)
}
