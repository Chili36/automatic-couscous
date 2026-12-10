// Target hierarchy for BR08 and BR21 (issue #35)
//
// EFSA guidance: a code is checked against a target hierarchy that depends on
// the data's purpose - Exposure (expo) for consumption data, Reporting
// (report) for chemical monitoring. The default is `report`, the catalogue's
// default hierarchy and the one ICT always uses.
//
// The checks follow ICT (app.jar, TermRules.isNotReportable / isDismissed and
// Term.isReportable / isDismissed), applied to the target hierarchy:
//   BR21: the term is dismissed  = not reportable, not deprecated, and nothing
//         below it in the hierarchy is reportable and not deprecated
//   BR08: the term is not reportable and not dismissed
// One deliberate difference: a term that is not in the hierarchy at all gets
// BR08 here; ICT lets it pass (STRICT_ICT_PARITY=1 restores that).
const FoodEx2Service = require('../server/foodex2-service');

const rules = result => result.warnings
    .map(w => w.rule)
    .filter(r => r === 'BR08' || r === 'BR21')
    .sort()
    .join(',');

const testCases = [
    // A031E Eggs and egg products: grouping term, non-reportable in report
    // with reportable terms below it; reportable in expo
    { code: 'A031E', hierarchy: undefined, expect: 'BR08' },
    { code: 'A031E', hierarchy: 'report', expect: 'BR08' },
    { code: 'A031E', hierarchy: 'expo', expect: '' },
    // A0BD9 Spelt middlings (feed): reportable in report, not in expo
    { code: 'A0BD9', hierarchy: undefined, expect: '' },
    { code: 'A0BD9', hierarchy: 'report', expect: '' },
    { code: 'A0BD9', hierarchy: 'expo', expect: 'BR08' },
    // A03BM: reportable in expo, not in report
    { code: 'A03BM', hierarchy: undefined, expect: 'BR08' },
    { code: 'A03BM', hierarchy: 'report', expect: 'BR08' },
    { code: 'A03BM', hierarchy: 'expo', expect: '' },
    // A033A Sorbitol: non-reportable leaf in report = dismissed -> BR21 only
    { code: 'A033A', hierarchy: undefined, expect: 'BR21' },
    { code: 'A033A', hierarchy: 'report', expect: 'BR21' },
    // A000J Grains and grain-based products: grouping term, as A031E
    { code: 'A000J', hierarchy: undefined, expect: 'BR08' },
    { code: 'A000J', hierarchy: 'expo', expect: '' }
];

async function run() {
    const service = new FoodEx2Service();
    await service.initialize();

    let failed = 0;
    const check = (ok, label) => {
        if (!ok) failed++;
        console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
    };

    for (const tc of testCases) {
        const result = await service.validateCode(tc.code, { targetHierarchy: tc.hierarchy });
        const got = rules(result);
        const th = result.targetHierarchy || {};
        const ok = got === tc.expect &&
            th.code === (tc.hierarchy || 'report') &&
            th.requested === Boolean(tc.hierarchy);
        check(ok, `${tc.code} [${tc.hierarchy || 'default'}] got "${got}" expected "${tc.expect}", ` +
            `checked ${th.code} (requested: ${th.requested})`);
    }

    // BR08 and BR21 are blocking and name the hierarchy that was checked
    const expoResult = await service.validateCode('A0BD9', { targetHierarchy: 'expo' });
    const br08 = expoResult.warnings.find(w => w.rule === 'BR08');
    check(br08 && /exposure hierarchy/i.test(br08.message) && expoResult.valid === false,
        `BR08 names the exposure hierarchy and blocks: ${br08 && br08.message}`);

    const dismissedResult = await service.validateCode('A033A');
    const br21 = dismissedResult.warnings.find(w => w.rule === 'BR21');
    check(br21 && /dismissed in the reporting hierarchy/i.test(br21.message) &&
        dismissedResult.valid === false,
        `BR21 names the reporting hierarchy and blocks: ${br21 && br21.message}`);

    // The result says where the base term is reportable
    const eggs = await service.validateCode('A031E');
    check(JSON.stringify(eggs.targetHierarchy.baseTermReportableIn) === '["expo"]',
        `A031E reportable in: ${JSON.stringify(eggs.targetHierarchy.baseTermReportableIn)}`);
    const wheat = await service.validateCode('A0BD9');
    check(JSON.stringify(wheat.targetHierarchy.baseTermReportableIn) === '["report"]',
        `A0BD9 reportable in: ${JSON.stringify(wheat.targetHierarchy.baseTermReportableIn)}`);

    // Unknown and non-base hierarchies are rejected
    for (const bad of ['nope', 'process']) {
        let rejected = false;
        try {
            await service.validateCode('A031E', { targetHierarchy: bad });
        } catch (e) {
            rejected = e.statusCode === 400 && /hierarchy/i.test(e.message);
        }
        check(rejected, `hierarchy "${bad}" is rejected`);
    }

    // Batch passes the hierarchy through
    const batch = await service.validateBatch(['A031E', 'A0BD9'], { targetHierarchy: 'expo' });
    check(rules(batch[0]) === '' && rules(batch[1]) === 'BR08', 'batch uses the target hierarchy');

    // STRICT_ICT_PARITY=1: a term outside the hierarchy passes BR08, as in ICT
    process.env.STRICT_ICT_PARITY = '1';
    const strict = await service.validateCode('A03BM');
    const strictMember = await service.validateCode('A031E');
    delete process.env.STRICT_ICT_PARITY;
    check(rules(strict) === '' && rules(strictMember) === 'BR08',
        'STRICT_ICT_PARITY=1 lets terms outside the hierarchy pass, still flags A031E');

    console.log(failed ? `\n${failed} failed` : '\nAll target hierarchy tests passed');
    process.exit(failed ? 1 : 0);
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
