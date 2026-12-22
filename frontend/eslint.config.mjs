import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';

export default defineConfig([
  ...nextVitals,
  // Keep new React Compiler migration diagnostics visible for this React 18 app.
  { rules: { 'react-hooks/set-state-in-effect': 'warn', 'react-hooks/purity': 'warn' } },
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts']),
]);
