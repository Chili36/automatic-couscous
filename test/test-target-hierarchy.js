// Target hierarchy for BR08 (issue #35)
//
// EFSA guidance: a code is checked against a target hierarchy that depends on
// the data's purpose - Exposure (expo) for consumption data, Reporting
// (report) for chemical monitoring. BR08 must check the base term's
// `reportable` flag in that hierarchy. With no hierarchy given, behaviour
// stays as before (membership in `report`).
const FoodEx2Service = require('../server/foodex2-service');

const hasBR08 = result => result.warnings.some(w => w.rule === 'BR08');

const testCases = [
    // A031E: in report (reportable 0) and expo (reportable 1)
    { code: 'A031E', hierarchy: 'expo', expectBR08: false },
    { code: 'A031E', hierarchy: 'report', expectBR08: true },
    // A0BD9: feed term, reportable in report only
    { code: 'A0BD9', hierarchy: 'report', expectBR08: false },
    { code: 'A0BD9', hierarchy: 'expo', expectBR08: true },
    // A01QL: reportable in expo, not a member of report
    { code: 'A01QL', hierarchy: 'expo', expectBR08: false },
    { code: 'A01QL', hierarchy: 'report', expectBR08: true },
    // No hierarchy: legacy behaviour (membership in report)
    { code: 'A031E', hierarchy: undefined, expectBR08: false },
    { code: 'A0BD9', hierarchy: undefined, expectBR08: false },
    { code: 'A01QL', hierarchy: undefined, expectBR08: true },
    { code: 'A03BM', hierarchy: undefined, expectBR08: true }
];

async function run() {
    const service = new FoodEx2Service();
    await service.initialize();

    let failed = 0;
    for (const tc of testCases) {
        const result = await service.validateCode(tc.code, { targetHierarchy: tc.hierarchy });
        const got = hasBR08(result);
        const expectedChecked = tc.hierarchy || 'report';
        const checked = result.targetHierarchy && result.targetHierarchy.code;
        const requested = result.targetHierarchy && result.targetHierarchy.requested;
        const ok = got === tc.expectBR08 &&
            checked === expectedChecked &&
            requested === Boolean(tc.hierarchy);
        if (!ok) failed++;
        console.log(`${ok ? 'PASS' : 'FAIL'} ${tc.code} [${tc.hierarchy || 'default'}] ` +
            `BR08=${got} (expected ${tc.expectBR08}), targetHierarchy=${JSON.stringify(result.targetHierarchy)}`);
    }

    // The BR08 message names the hierarchy that was checked
    const expoResult = await service.validateCode('A0BD9', { targetHierarchy: 'expo' });
    const br08 = expoResult.warnings.find(w => w.rule === 'BR08');
    const msgOk = br08 && /exposure hierarchy/i.test(br08.message);
    if (!msgOk) failed++;
    console.log(`${msgOk ? 'PASS' : 'FAIL'} BR08 message names the exposure hierarchy: ${br08 && br08.message}`);

    // Unknown hierarchy is rejected
    let rejected = false;
    try {
        await service.validateCode('A031E', { targetHierarchy: 'nope' });
    } catch (e) {
        rejected = /hierarchy/i.test(e.message);
    }
    if (!rejected) failed++;
    console.log(`${rejected ? 'PASS' : 'FAIL'} unknown hierarchy is rejected`);

    // Batch passes the hierarchy through
    const batch = await service.validateBatch(['A031E', 'A0BD9'], { targetHierarchy: 'expo' });
    const batchOk = !hasBR08(batch[0]) && hasBR08(batch[1]);
    if (!batchOk) failed++;
    console.log(`${batchOk ? 'PASS' : 'FAIL'} batch uses the target hierarchy`);

    console.log(failed ? `\n${failed} failed` : '\nAll target hierarchy tests passed');
    process.exit(failed ? 1 : 0);
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
