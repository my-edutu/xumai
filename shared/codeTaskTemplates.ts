export const codingCategories: Record<string,string> = {
    generation:'Code generation', debugging:'Debugging', review:'Code review', test_generation:'Test generation',
    documentation:'Documentation', optimization:'Code optimization', comparison:'AI coding evaluation', repository:'Repository issue',
};

export function codingTemplate(category: string) {
    const starter='function sum(a, b) {\n  return a - b;\n}';
    const correct='function sum(a, b) {\n  return a + b;\n}';
    const language='javascript', entry_point='sum';
    const tests=[{args:[2,3],expected:5},{args:[2,-3],expected:-1}];
    switch (category) {
        case 'documentation':
        case 'review': return {config:{language,coding_mode:category,starter_code:category==='review'?starter:correct},rules:{}};
        case 'comparison': return {config:{language,coding_mode:'comparison',candidates:[{id:'A',source:starter},{id:'B',source:correct}]},rules:{}};
        case 'test_generation': return {config:{language,entry_point,coding_mode:'test_generation',
            contract:'Return the sum of two signed numbers.'},rules:{reference_source:correct,
                alternatives:[starter,'function sum(a, b) { return Math.abs(a) + Math.abs(b); }']}};
        case 'repository': return {config:{language,entry_point,coding_mode:'repository',starter_code:'',
            repository:{url:'',commit:'',file:'',issue:'',license:''}},rules:{tests:[]}};
        default: return {config:{language,entry_point,coding_mode:'implementation',
            starter_code:category==='generation'?'':category==='optimization'?correct:starter},rules:{tests}};
    }
}
