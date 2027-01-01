import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const simRoot = fileURLToPath(new URL('./src/sim/', import.meta.url));

// Check the resolved directory, not the raw prefix: '../' is legal from a
// nested sim module, and '../../' may or may not leave the sim.
const simImports = {
  create(context) {
    function check(node) {
      const source = node.source ?? node.expression;
      const name = source?.type === 'Literal' ? source.value : null;
      if (typeof name === 'string' && (name.startsWith('./') || name.startsWith('../'))) {
        const path = relative(simRoot, resolve(dirname(context.filename), name));
        if (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path) && !/[?#]/u.test(name)) {
          return;
        }
      }
      context.report({
        node,
        message: 'Simulation imports must be static relative paths inside src/sim.',
      });
    }

    return {
      ImportDeclaration: check,
      'ExportNamedDeclaration[source], ExportAllDeclaration': check,
      ImportExpression: check,
      TSImportType: check,
      TSExternalModuleReference: check,
    };
  },
};

const hostGlobals = Object.keys({ ...globals.browser, ...globals.node })
  .filter((name) => !Object.hasOwn(globals.es2022, name));

export default defineConfig(
  { ignores: [
    'dist/**', 'coverage/**', 'src-tauri/{gen,target}/**',
    'spike/tauri/dist/**', 'spike/tauri/src-tauri/{gen,target}/**',
  ] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/**/*.{js,ts}', 'dev/**/*.{js,ts}', 'controller/**/*.{js,ts}'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['src/sim/**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    plugins: { sim: { rules: { imports: simImports } } },
    rules: {
      'sim/imports': 'error',
      'no-restricted-globals': [
        'error',
        ...new Set([...hostGlobals, 'globalThis', 'Date', 'performance', 'eval', 'Function', 'Intl']),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Identifier[name="Math"]:not(MemberExpression[computed=false][property.name="sqrt"] > Identifier.object)',
          message: 'Only direct Math.sqrt access is allowed in the simulation.',
        },
        {
          selector: '[operator="**"], [operator="**="]',
          message: 'Exponentiation is not allowed in the simulation.',
        },
        {
          selector: 'MetaProperty[meta.name="import"]',
          message: 'Host-specific import metadata is not allowed in the simulation.',
        },
      ],
    },
  },
);
