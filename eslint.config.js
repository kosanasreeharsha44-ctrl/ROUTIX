import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'ROUTIX/**/*', '.venv/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
