import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'common/vendor/'] }, // vendor: other people's code, kept as it came
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: 'module' },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-shadow': ['error', { builtinGlobals: false }],
      'no-use-before-define': ['error', { functions: false, classes: true, variables: false }],
      'no-implicit-globals': 'error',
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }],
      'no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      'no-constant-binary-expression': 'error',
      'no-self-compare': 'error',
      'no-unmodified-loop-condition': 'error',
      'no-unreachable-loop': 'error',
      'no-template-curly-in-string': 'error',
      'no-promise-executor-return': 'error',
      'array-callback-return': ['error', { checkForEach: false }],
      'default-case-last': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-properties': [
        'error',
        { property: 'outerHTML', message: 'Build HTML in ui.js and pass player text through esc().' },
        { property: 'insertAdjacentHTML', message: 'Build HTML in ui.js and pass player text through esc().' },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.object.name='document'][callee.property.name='write']", message: 'No document.write.' },
      ],
    },
  },
  {
    // Pages and shared browser code
    files: ['common/*.js', '*/js/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // The service worker, for notifications on phones (common/notify.js)
    files: ['sw.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.serviceworker } },
  },
  {
    // Rules must stay pure: no DOM, no network, no storage. They run in Node tests and on the host.
    files: ['*/js/rules.js', '*/js/words.js'],
    languageOptions: { globals: { ...globals.es2024 } },
    rules: {
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'location', 'fetch', 'Peer'],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/common/net.js', '**/common/dom.js', '**/common/storage.js', '**/common/sound.js', './ui.js', './main.js'],
              message: 'rules.js must not depend on the page or the network.',
            },
          ],
        },
      ],
    },
  },
  {
    // Node: tests and the fake PeerJS
    files: ['**/test/**/*.js', 'common/testing/**/*.js', 'eslint.config.js'],
    languageOptions: { globals: { ...globals.node, window: 'writable' } },
  },
];
