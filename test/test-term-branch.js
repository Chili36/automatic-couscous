// Walking the hierarchy around a term (issue #37)
//
// GET /api/term/:code/branch returns, for one hierarchy, the path from the
// top level down to the term's parent, its siblings and its direct children.
// The cases cover a leaf, a mid-level term, a top-level term and a facet
// descriptor, plus the errors and the cap on wide branches.
const FoodEx2Service = require('../server/foodex2-service');

let failed = 0;
const check = (name, ok, detail = '') => {
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`);
};
const codes = entries => entries.map(e => e.code);
const rejects = async (name, promise, statusCode, test = () => true) => {
    try {
        await promise;
        check(name, false, 'did not throw');
    } catch (error) {
        check(name, error.statusCode === statusCode && test(error), `${error.statusCode} ${error.message}`);
    }
};

(async () => {
    const service = new FoodEx2Service();
    await service.initialize();
    const db = service.db;

    // Independent of the code under test: children straight from the table
    const childrenOf = async (code, hierarchy) => (await db.all(
        `SELECT term_code FROM term_hierarchies WHERE parent_code = ? AND hierarchy_code = ?
         ORDER BY term_order, term_code`, [code, hierarchy]
    )).map(r => r.term_code);

    // Mid-level term, default hierarchy
    let b = await service.getTermBranch('A04PX');
    check('mid-level: default hierarchy is report, not requested',
        b.hierarchy.code === 'report' && b.hierarchy.requested === false);
    check('mid-level: path runs from the top down to the parent',
        codes(b.path).join('>') === 'A0B6Z>A0F0J>A03DK', codes(b.path).join('>'));
    check('mid-level: path entries carry names', b.path[2].name === 'Drinking water');
    check('mid-level: siblings exclude the term',
        codes(b.siblings.items).join(',') === 'A04PV' && b.siblings.total === 1);
    check('mid-level: children match the table',
        codes(b.children.items).join(',') === (await childrenOf('A04PX', 'report')).join(','));
    check('mid-level: entry fields',
        b.term.code === 'A04PX' && b.term.name === 'Bottled water' && b.term.type === 'r'
        && b.term.detailLevel === 'P' && b.term.reportable === true && b.term.deprecated === false
        && b.term.childCount === b.children.total && !('scopeNote' in b.term));

    // The same term sits elsewhere in another hierarchy
    b = await service.getTermBranch('A04PX', { hierarchy: 'expo' });
    check('named hierarchy: expo path differs from report',
        b.hierarchy.requested === true && codes(b.path).join('>') === 'A03DJ>A03DK', codes(b.path).join('>'));

    // Leaf
    b = await service.getTermBranch('A03DY');
    check('leaf: no children', b.children.total === 0 && b.children.items.length === 0
        && b.children.truncated === false && b.term.childCount === 0);
    check('leaf: parent is the last path entry', b.path[b.path.length - 1].code === 'A04PX');
    check('leaf: siblings are the parent\'s other children',
        codes(b.siblings.items).join(',')
            === (await childrenOf('A04PX', 'report')).filter(c => c !== 'A03DY').join(','));

    // Top-level term
    b = await service.getTermBranch('A0B6Z');
    check('top level: empty path', b.path.length === 0);
    check('top level: siblings are the other top-level terms',
        codes(b.siblings.items).join(',')
            === (await childrenOf('root', 'report')).filter(c => c !== 'A0B6Z').join(','));
    check('top level: has children', b.children.total > 0);

    // Reportable is the flag of the hierarchy asked for
    b = await service.getTermBranch('A0F0J');
    check('reportable: A031E is listed as not reportable in report',
        b.siblings.items.find(e => e.code === 'A031E')?.reportable === false);

    // Facet descriptor, by hierarchy code and by facet group
    b = await service.getTermBranch('A07SE', { hierarchy: 'prod' });
    check('facet descriptor: found in its facet hierarchy',
        b.hierarchy.facetGroup === 'F21' && b.term.name === 'Organic production'
        && b.siblings.total === (await childrenOf(
            (await db.get(`SELECT parent_code FROM term_hierarchies WHERE term_code='A07SE' AND hierarchy_code='prod'`)).parent_code,
            'prod')).length - 1);
    const byFacet = await service.getTermBranch('A07SE', { hierarchy: 'F21' });
    check('facet descriptor: facet group code names the same hierarchy',
        JSON.stringify(byFacet) === JSON.stringify(b));
    const nested = await db.get(
        `SELECT term_code, parent_code FROM term_hierarchies
         WHERE hierarchy_code = 'packmat' AND parent_code != 'root' ORDER BY term_code LIMIT 1`);
    b = await service.getTermBranch(nested.term_code, { hierarchy: 'F19' });
    check('facet descriptor: nested descriptor has its parent in the path',
        b.hierarchy.code === 'packmat' && b.path[b.path.length - 1].code === nested.parent_code);

    // Scope notes are opt-in
    b = await service.getTermBranch('A07SE', { hierarchy: 'prod', scopeNotes: 'true' });
    check('scope notes: included on request',
        typeof b.term.scopeNote === 'string' && b.siblings.items.every(e => 'scopeNote' in e));

    // Wide branch is cut, and says so
    b = await service.getTermBranch('A047B', { limit: 5 });
    const all = await childrenOf('A047B', 'report');
    check('cap: children cut to the limit with the total reported',
        b.children.returned === 5 && b.children.items.length === 5 && b.children.truncated === true
        && b.children.total === all.length && codes(b.children.items).join(',') === all.slice(0, 5).join(','),
        `${b.children.returned}/${b.children.total}`);
    b = await service.getTermBranch('A047B');
    check('cap: default limit is 100', b.children.returned === 100 && b.children.truncated === true);
    b = await service.getTermBranch('A047B', { limit: 9999 });
    check('cap: limit is held at 500', b.children.returned === all.length && b.children.truncated === false);

    // Input is forgiving about case
    b = await service.getTermBranch('a04px', { hierarchy: 'REPORT' });
    check('case: lower-case code and upper-case hierarchy', b.term.code === 'A04PX' && b.hierarchy.code === 'report');

    // Master hierarchy
    b = await service.getTermBranch('A04PX', { hierarchy: 'master' });
    check('master hierarchy is accepted', b.hierarchy.code === 'master' && b.path.length > 0);

    // Errors
    await rejects('error: term not in the requested hierarchy is 404 and lists where it is',
        service.getTermBranch('A0BD9', { hierarchy: 'expo' }), 404,
        e => /not in the expo hierarchy/.test(e.message) && e.hierarchies.some(h => h.code === 'report'));
    await rejects('error: facet descriptor without a hierarchy is 404 and names its facet hierarchy',
        service.getTermBranch('A07SE'), 404,
        e => /the default/.test(e.message) && e.hierarchies.some(h => h.code === 'prod' && h.facetGroup === 'F21'));
    await rejects('error: unknown hierarchy is 400', service.getTermBranch('A04PX', { hierarchy: 'nope' }), 400);
    await rejects('error: unknown term is 404', service.getTermBranch('ZZZZZ'), 404,
        e => /Term not found/.test(e.message));
    await rejects('error: limit 0 is 400', service.getTermBranch('A04PX', { limit: '0' }), 400);
    await rejects('error: limit "abc" is 400', service.getTermBranch('A04PX', { limit: 'abc' }), 400);

    // Smaller change: parent name next to parent_code in term details
    const details = await service.getTermDetails('A04PX');
    const report = details.hierarchies.find(h => h.hierarchy_code === 'report');
    check('term details: parent name next to parent code',
        report.parent_code === 'A03DK' && report.parent_name === 'Drinking water');
    const top = (await service.getTermDetails('A0B6Z')).hierarchies.find(h => h.hierarchy_code === 'report');
    check('term details: top-level term has parent root and no parent name',
        top.parent_code === 'root' && top.parent_name === null);

    if (failed) {
        console.log(`\n${failed} term branch test(s) FAILED`);
        process.exit(1);
    }
    console.log('\nAll term branch tests passed');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
