import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

// ESLint does not notice a component that is used but never imported, and that
// blanks the whole screen when it is drawn.
const jsxImported = {
  create: (context) => ({
    JSXOpeningElement(node) {
      let name = node.name
      while (name.type === 'JSXMemberExpression') name = name.object
      if (name.type !== 'JSXIdentifier' || (node.name === name && /^[a-z]/.test(name.name))) return
      let scope = context.sourceCode.getScope(node)
      while (scope && !scope.set.has(name.name)) scope = scope.upper
      if (!scope) context.report({ node, message: `<${name.name}> is used but never imported.` })
    },
  }),
}

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx,mjs}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    plugins: { kiosk: { rules: { 'jsx-imported': jsxImported } } },
    rules: {
      'kiosk/jsx-imported': 'error',
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
  {
    files: ['functions/**/*.{js,mjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['playwright.config.js', 'e2e/**/*.js', 'test/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
])
