// Wenige Regeln, die Fehler finden (keine Geschmacksfragen). Aufruf: npm install --no-save eslint@9.39.5 globals@17.15.1 && npx eslint .
import globals from 'globals';

const rules = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { args: 'after-used' }],
  'no-useless-assignment': 'error',
  'no-unreachable': 'error',
  'no-duplicate-imports': 'error',
  'no-self-assign': 'error',
  'no-dupe-keys': 'error',
  'no-const-assign': 'error',
  'no-empty': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  eqeqeq: ['error', 'always', { null: 'ignore' }],
};
const all = { ...globals.browser, ...globals.node };

export default [
  { ignores: ['vendor/', '_site/', 'tests/out/', '.wrangler/', 'cloudflare/.wrangler/', 'node_modules/'] },
  { files: ['js/**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, ...globals.worker, setImmediate: 'readonly' } }, rules },
  { files: ['sw.js', 'js/files.js', 'js/theme-boot.js', 'js/start-guard.js'], languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...globals.serviceworker } }, rules },
  { files: ['cloudflare/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: globals.worker }, rules },
  { files: ['cloudflare/seiten/*.js', 'umzug/sw.js'], languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...globals.serviceworker } }, rules },
  { files: ['cloudflare/seiten/radar.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module' }, rules },
  { files: ['tests/**', 'tools/**', '*.mjs'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: all }, rules },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } },
];
