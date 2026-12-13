// BR19 is a soft warning (issue #40)
//
// ICT gives BR19 (forbidden processes on raw commodities) severity ERROR.
// EFSA's FoodEx2 guidance asks only that such a code "should be checked"
// (revision 2, section 5.14.4), and EFSA's chemical monitoring reporting
// guidance prints A0D9D#F28.A07KG as an example. So by default BR19 and BR19+
// are LOW: the code validates and the coder is told to check for a derivative
// base term. STRICT_ICT_PARITY=1 keeps ICT's ERROR.
const FoodEx2Service = require('../server/foodex2-service');

let failed = 0;
const check = (name, ok, detail = '') => {
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`);
};
const br19 = result => result.warnings.filter(w => w.rule === 'BR19' || w.rule === 'BR19+');
const summary = result =>
    `valid=${result.valid} severity=${result.severity} ${br19(result).map(w => `${w.rule}:${w.severity}`).join(',')}`;

// The three codes named in the issue
const codes = [
    'A0D9D#F28.A07KG', // dry camomile flowers, printed in EFSA's reporting guidance
    'A00VA#F28.A07KG', // algae + drying: no derivative group of its own
    'A000L#F28.A07LG'  // the documented BR19 example
];

async function withService(strict, run) {
    if (strict) process.env.STRICT_ICT_PARITY = '1';
    const service = new FoodEx2Service();
    try {
        await service.initialize();
        await run(service);
    } finally {
        delete process.env.STRICT_ICT_PARITY;
        await service.close();
    }
}

(async () => {
    await withService(false, async service => {
        for (const code of codes) {
            const result = await service.validateCode(code);
            const hits = br19(result);
            check(`default: ${code} validates with a BR19 soft warning`,
                result.valid === true && hits.length === 1 && hits[0].rule === 'BR19'
                && hits[0].severity === 'LOW' && result.severity === 'LOW'
                && result.softWarnings.some(w => w.rule === 'BR19')
                && !result.hardWarnings.some(w => w.rule === 'BR19'),
                summary(result));
            check(`default: ${code} message asks for a check and does not say forbidden`,
                /Check the code: a derivative base term probably exists/.test(hits[0]?.message || '')
                && !/forbidden/.test(hits[0]?.message || ''), hits[0]?.message);
        }

        // BR19+ from an extension row and from an F02 part-nature
        let result = await service.validateCode('A01AC#F28.A07KG');
        check('default: BR19+ extension row is a soft warning',
            result.valid === true && br19(result).some(w => w.rule === 'BR19+' && w.severity === 'LOW'
                && w.source === 'extension'), summary(result));
        result = await service.validateCode('A000L#F02.A068E');
        check('default: BR19+ part-nature is a soft warning that names the derivative',
            result.valid === true && br19(result).some(w => w.rule === 'BR19+' && w.severity === 'LOW'
                && w.suggestedBaseTerm === 'A04QY' && /base term A04QY/.test(w.message)), summary(result));

        // A soft BR19 does not hide a blocking rule on the same code
        result = await service.validateCode('A000L#F28.A07LG$F28.ZZZZZ');
        check('default: a blocking problem on the same code still blocks', result.valid === false, summary(result));

        // The rule catalogue lists BR19 as a soft rule and keeps ICT's severity
        const catalog = service.validator.getRuleCatalog();
        check('default: rule catalogue lists BR19 under soft rules',
            catalog.softRules.some(r => r.id === 'BR19') && !catalog.hardRules.some(r => r.id === 'BR19'));
        check('default: ICT severity is kept alongside',
            service.validator.warningMessages.BR19.ictSeverity === 'ERROR');
    });

    await withService(true, async service => {
        for (const code of codes) {
            const result = await service.validateCode(code);
            const hits = br19(result);
            check(`STRICT_ICT_PARITY=1: ${code} is refused with BR19 ERROR`,
                result.valid === false && hits.length === 1 && hits[0].rule === 'BR19'
                && hits[0].severity === 'ERROR' && /is forbidden/.test(hits[0].message),
                summary(result));
        }
        const catalog = service.validator.getRuleCatalog();
        check('STRICT_ICT_PARITY=1: rule catalogue lists BR19 under hard rules',
            catalog.hardRules.some(r => r.id === 'BR19' && r.severity === 'ERROR'));
    });

    if (failed) {
        console.log(`\n${failed} BR19 severity test(s) FAILED`);
        process.exit(1);
    }
    console.log('\nAll BR19 severity tests passed');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
