import globals from 'globals';
import js from '@eslint/js';
import pluginVue from 'eslint-plugin-vue';
import vuejsAccessibility from 'eslint-plugin-vuejs-accessibility';
import typescriptEslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';
import configPrettier from 'eslint-config-prettier';

export default [
	{ ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'test-results/**', 'playwright-report/**'] },

	js.configs.recommended,
	...typescriptEslint.configs.recommended,
	...pluginVue.configs['flat/recommended'],
	...vuejsAccessibility.configs['flat/recommended'],
	configPrettier,

	{
		files: ['**/*.ts', '**/*.vue', '**/*.js'],
		languageOptions: {
			ecmaVersion: 'latest',
			sourceType: 'module',
			parser: vueParser,
			parserOptions: {
				parser: typescriptEslint.parser,
				extraFileExtensions: ['.vue'],
				sourceType: 'module',
			},
			globals: {
				...globals.browser,
				...globals.node,
			},
		},
		rules: {
			'@typescript-eslint/no-explicit-any': 'off',
			'@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
			'no-empty': ['error', { allowEmptyCatch: true }],
			'vue/multi-word-component-names': 'off',
			'vue/no-v-html': 'off',
			'vuejs-accessibility/click-events-have-key-events': 'off',
			'vuejs-accessibility/no-static-element-interactions': 'off',
			'vuejs-accessibility/mouse-events-have-key-events': 'off',
			'vuejs-accessibility/label-has-for': 'off',
			'vuejs-accessibility/form-control-has-label': 'off',
		},
	},
];
