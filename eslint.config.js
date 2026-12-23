import typescript from '@typescript-eslint/eslint-plugin'
import typescriptParser from '@typescript-eslint/parser'
import importPlugin from 'eslint-plugin-import'
import perfectionist from 'eslint-plugin-perfectionist'
import prettier from 'eslint-plugin-prettier'
import prettierConfig from 'eslint-config-prettier'
import noEnumRule from './scripts/eslint-rules/no-enum.js'
import noSdkTsBarrelRule from './scripts/eslint-rules/no-sdk-ts-barrel.js'

export default [
  {
    ignores: [
      'protoV2/**',
      '**/proto-ts/**',
      '**/src/generated/**',
      '**/*_pb.ts',
      '**/*_pb.js',
      '**/*_pb.mjs',
      '**/*.d.ts',
      '**/dist/**',
      'deprecated/**',
      'node_modules/**',
      '**/tsdown.config.ts',
      '**/src/utils/ofac.ts',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      parser: typescriptParser,
      parserOptions: {
        project: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      '@typescript-eslint': typescript,
      import: importPlugin,
      perfectionist: perfectionist,
      prettier: prettier,
      custom: {
        rules: {
          'no-enum': noEnumRule,
          'no-sdk-ts-barrel': noSdkTsBarrelRule,
        },
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'separate-type-imports',
          disallowTypeAnnotations: false,
        },
      ],
      '@typescript-eslint/consistent-type-exports': [
        'error',
        {
          fixMixedExportsWithInlineTypeSpecifier: false,
        },
      ],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      // Disable the base import/no-duplicates rule as it conflicts with type imports
      'import/no-duplicates': 'off',
      'perfectionist/sort-imports': [
        'error',
        {
          type: 'line-length',
          order: 'asc',
          groups: [
            ['builtin', 'external'],
            'internal',
            ['parent', 'sibling', 'index'],
            'object',
            'unknown',
            'type',
            'internal-type',
            ['parent-type', 'sibling-type', 'index-type'],
          ],
          newlinesBetween: 'ignore',
          internalPattern: ['^@/', '^~/', '^#'],
        },
      ],
      'perfectionist/sort-named-imports': [
        'error',
        { type: 'line-length', order: 'asc' },
      ],
      'perfectionist/sort-exports': [
        'error',
        { type: 'line-length', order: 'asc' },
      ],
      // Allow .js extensions in TypeScript files (for ESM compatibility)
      'import/extensions': [
        'error',
        'ignorePackages',
        {
          js: 'never',
          ts: 'never',
          tsx: 'never',
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-console': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      'prefer-destructuring': 'off',
      'import/prefer-default-export': 'off',
      'no-console': 'off',
      'no-use-before-define': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-use-before-define': 'off',
      'custom/no-enum': 'error',
      'custom/no-sdk-ts-barrel': 'error',
      'object-curly-spacing': ['error', 'always'],
      'prettier/prettier': 'error',
    },
    settings: {
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          project: './tsconfig.json',
        },
      },
    },
  },
  {
    files: ['**/*.{js,jsx,cjs}'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'commonjs',
    },
    plugins: {
      import: importPlugin,
      perfectionist: perfectionist,
      prettier: prettier,
    },
    rules: {
      'perfectionist/sort-imports': [
        'error',
        {
          type: 'line-length',
          order: 'asc',
          groups: [
            ['builtin', 'external'],
            'internal',
            ['parent', 'sibling', 'index'],
            'object',
            'unknown',
            'type',
            'internal-type',
            ['parent-type', 'sibling-type', 'index-type'],
          ],
          newlinesBetween: 'ignore',
          internalPattern: ['^@/', '^~/', '^#'],
        },
      ],
      'perfectionist/sort-named-imports': [
        'error',
        { type: 'line-length', order: 'asc' },
      ],
      'perfectionist/sort-exports': [
        'error',
        { type: 'line-length', order: 'asc' },
      ],
      'no-console': 'warn',
      'prefer-destructuring': 'off',
      'import/prefer-default-export': 'off',
      'no-use-before-define': 'off',
      'object-curly-spacing': ['error', 'always'],
      'prettier/prettier': 'error',
    },
    settings: {
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          project: './tsconfig.json',
        },
      },
    },
  },
  {
    files: ['**/*.test.ts', '**/*.spec.ts', '**/*.test.js', '**/*.spec.js'],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: {
        // Disable type-aware linting for test files since they're excluded from tsconfig
        project: false,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-console': 'off',
      '@typescript-eslint/consistent-type-imports': 'off',
      '@typescript-eslint/consistent-type-exports': 'off',
      '@typescript-eslint/no-import-type-side-effects': 'off',
    },
  },
  prettierConfig,
]
