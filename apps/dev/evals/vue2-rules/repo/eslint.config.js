import vue from 'eslint-plugin-vue';

export default [...vue.configs['flat/vue2-essential'], { rules: { 'no-unused-vars': 'error' } }];
