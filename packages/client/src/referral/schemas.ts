import * as v from 'valibot'

export const createCodeSchema = () =>
  v.pipe(
    v.string(),
    v.regex(
      /^[a-z0-9]{5,32}$/i,
      'Expected a code of 5 to 32 letters and digits',
    ),
  )
