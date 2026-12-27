import noEnumRule from './no-enum.js'
import noSdkTsBarrelRule from './no-sdk-ts-barrel.js'

export default {
  meta: { name: 'custom' },
  rules: {
    'no-enum': noEnumRule,
    'no-sdk-ts-barrel': noSdkTsBarrelRule,
  },
}
