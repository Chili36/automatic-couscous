// FoodEx2 validation service integrating the complete ICT validation logic
const Database = require('./database');
const FoodEx2Validator = require('./validators/foodex2-validator');

class FoodEx2Service {
    constructor() {
        this.db = null;
        this.validator = null;
    }

    async initialize() {
        // Initialize database
        this.db = new Database();
        await this.db.initialize();

        // Initialize validator with default options
        this.validator = await FoodEx2Validator.create(this.db, {
            context: 'ICT',
            dataPath: require('path').join(__dirname, '../data')
        });

        console.log('FoodEx2 validation service initialized');
    }

    /**
     * Validate a single FoodEx2 code
     */
    async validateCode(code, options = {}) {
        if (!this.validator) {
            throw new Error('Service not initialized');
        }

        // Override default options if provided
        const validatorOptions = {
            context: options.context || 'ICT',
            stopOnStructuralError: options.stopOnStructuralError !== false,
            allowHighWarnings: options.allowHighWarnings === true
        };

        // Create a new validator instance with custom options if needed
        const validator = options.context && options.context !== 'ICT' ? 
            await FoodEx2Validator.create(this.db, validatorOptions) : 
            this.validator;

        return await validator.validateCode(code, { targetHierarchy: options.targetHierarchy });
    }

    /**
     * Validate multiple codes
     */
    async validateBatch(codes, options = {}) {
        if (!this.validator) {
            throw new Error('Service not initialized');
        }

        const progressCallback = options.onProgress || null;
        return await this.validator.validateBatch(codes, progressCallback, {
            targetHierarchy: options.targetHierarchy
        });
    }

    /**
     * Search for terms
     */
    async searchTerms(query, options = {}) {
        const searchType = options.type || 'all';
        const limit = options.limit || 50;

        let sql;
        const params = [];

        switch (searchType) {
            case 'baseTerm':
                sql = `
                    SELECT
                        term_code as code,
                        extended_name as name,
                        term_type as type,
                        scope_note as scopeNote,
                        detail_level,
                        CASE
                            WHEN term_code LIKE ? THEN 'code'
                            WHEN extended_name LIKE ? THEN 'name'
                            ELSE 'other'
                        END as matchedIn
                    FROM terms
                    WHERE (term_code LIKE ? OR extended_name LIKE ?)
                    AND term_type NOT IN ('f', 'h')
                    AND NOT deprecated
                    AND status != 'dismissed'
                    ORDER BY
                        CASE WHEN term_code = ? THEN 0 ELSE 1 END,
                        CASE WHEN term_code LIKE ? THEN 0 ELSE 1 END,
                        extended_name
                    LIMIT ?
                `;
                params.push(`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`, query, `${query}%`, limit);
                break;

            case 'facet':
                sql = `
                    SELECT t.term_code as code, t.extended_name as name, thr.hierarchy_code as facet_group
                    FROM terms t
                    JOIN term_hierarchies thr ON t.term_code = thr.term_code
                    WHERE (t.term_code LIKE ? OR t.extended_name LIKE ?)
                    AND thr.hierarchy_code LIKE 'f%'
                    ORDER BY t.extended_name
                    LIMIT ?
                `;
                params.push(`%${query}%`, `%${query}%`, limit);
                break;

            default:
                sql = `
                    SELECT
                        term_code as code,
                        extended_name as name,
                        term_type as type,
                        scope_note as scopeNote,
                        detail_level,
                        CASE
                            WHEN term_code LIKE ? THEN 'code'
                            WHEN extended_name LIKE ? THEN 'name'
                            ELSE 'other'
                        END as matchedIn
                    FROM terms
                    WHERE term_code LIKE ? OR extended_name LIKE ?
                    ORDER BY
                        CASE WHEN term_code = ? THEN 0 ELSE 1 END,
                        extended_name
                    LIMIT ?
                `;
                params.push(`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`, query, limit);
        }

        const rows = await this.db.all(sql, params);

        // Enrich rows that carry a code with their facet group membership so the
        // UI can show it consistently with the single-term lookup. The 'facet'
        // search type already returns its own shape and is left untouched.
        if (searchType !== 'facet') {
            for (const row of rows) {
                if (row.code) {
                    row.facetGroups = await this.getFacetGroupsForTerm(row.code);
                }
            }
        }

        return rows;
    }

    /**
     * Get term details including implicit facets
     */
    async getTermDetails(code) {
        const term = await this.db.get(`
            SELECT * FROM terms WHERE term_code = ?
        `, [code]);

        if (!term) return null;

        // Get hierarchy memberships
        const hierarchies = await this.db.all(`
            SELECT th.hierarchy_code, th.parent_code, p.extended_name AS parent_name
            FROM term_hierarchies th
            LEFT JOIN terms p ON p.term_code = th.parent_code
            WHERE th.term_code = ?
        `, [code]);

        // Parse implicit facets
        const implicitFacets = term.implicit_facets ?
            await this.parseImplicitFacets(term.implicit_facets) : [];

        // Determine which facet group(s) this term belongs to (for facet descriptors)
        const facetGroups = await this.getFacetGroupsForTerm(code);

        const normalizedTerm = this.normalizeTermRecord(term);

        return {
            ...term,
            ...normalizedTerm,
            hierarchies,
            implicitFacets,
            facetGroups
        };
    }

    /**
     * Resolve a hierarchy given as a hierarchy code (report, packmat) or as a
     * facet group code (F19). Returns null when it is not in the catalogue.
     */
    async resolveHierarchy(codeOrFacet) {
        const hierarchy = await this.db.get(`
            SELECT h.code AS code, h.label AS label, h.applicability AS applicability,
                   a.code AS facetGroup
            FROM hierarchies h
            LEFT JOIN attributes a ON a.catalogue_code = 'MTX.' || h.code
            WHERE h.code = ? COLLATE NOCASE OR a.code = ? COLLATE NOCASE
            ORDER BY h.code = ? DESC
            LIMIT 1
        `, [codeOrFacet, codeOrFacet, codeOrFacet]);

        if (hierarchy) return hierarchy;

        // The master hierarchy holds every term but has no row of its own
        if (String(codeOrFacet).toLowerCase() === 'master') {
            return { code: 'master', label: 'Master hierarchy', applicability: 'both', facetGroup: null };
        }
        return null;
    }

    /**
     * The position of a term in one hierarchy: the path from the root down to
     * its parent, its siblings and its direct children (issue #37).
     *
     * @param {string} code - term code
     * @param {object} [options]
     * @param {string} [options.hierarchy] - hierarchy code or facet group code; default `report`
     * @param {number} [options.limit] - cap on siblings and on children (default 100, max 500)
     * @param {boolean} [options.scopeNotes] - include scope notes
     * @returns {Promise<object>} the branch; throws an Error with statusCode 400 or 404
     */
    async getTermBranch(code, options = {}) {
        const fail = (statusCode, message, extra = {}) =>
            Object.assign(new Error(message), { statusCode, ...extra });

        const requested = options.hierarchy !== undefined && options.hierarchy !== null
            && String(options.hierarchy).trim() !== '';
        const hierarchy = await this.resolveHierarchy(requested ? String(options.hierarchy).trim() : 'report');
        if (!hierarchy) {
            throw fail(400, `Unknown hierarchy: ${options.hierarchy}`);
        }

        let limit = 100;
        if (options.limit !== undefined && options.limit !== null && options.limit !== '') {
            limit = Number(options.limit);
            if (!Number.isInteger(limit) || limit < 1) {
                throw fail(400, 'limit must be a whole number from 1 to 500');
            }
            limit = Math.min(limit, 500);
        }
        const scopeNotes = options.scopeNotes === true || options.scopeNotes === 'true'
            || options.scopeNotes === '1';

        const termCode = String(code).trim().toUpperCase();
        const exists = await this.db.get(`SELECT 1 FROM terms WHERE term_code = ?`, [termCode]);
        if (!exists) {
            throw fail(404, `Term not found: ${termCode}`);
        }

        // One entry of the branch, as seen in this hierarchy
        const columns = `
            th.term_code AS code, t.extended_name AS name, t.term_type AS type,
            t.detail_level AS detailLevel, th.reportable AS reportable,
            t.deprecated AS deprecated, th.parent_code AS parentCode,
            (SELECT COUNT(*) FROM term_hierarchies c
              WHERE c.parent_code = th.term_code AND c.hierarchy_code = th.hierarchy_code) AS childCount
            ${scopeNotes ? ', t.scope_note AS scopeNote' : ''}`;
        const from = `FROM term_hierarchies th JOIN terms t ON t.term_code = th.term_code`;
        const entry = row => {
            const { parentCode, ...rest } = row;
            return { ...rest, reportable: row.reportable === 1, deprecated: row.deprecated === 1 };
        };

        const self = await this.db.get(
            `SELECT ${columns} ${from} WHERE th.term_code = ? AND th.hierarchy_code = ?`,
            [termCode, hierarchy.code]
        );
        if (!self) {
            const memberOf = await this.db.all(`
                SELECT th.hierarchy_code AS code, h.label AS label, a.code AS facetGroup
                FROM term_hierarchies th
                JOIN hierarchies h ON h.code = th.hierarchy_code
                LEFT JOIN attributes a ON a.catalogue_code = 'MTX.' || h.code
                WHERE th.term_code = ?
                ORDER BY h.hierarchy_order, h.code
            `, [termCode]);
            throw fail(
                404,
                `Term ${termCode} is not in the ${hierarchy.code} hierarchy`
                    + (requested ? '' : ' (the default)')
                    + (memberOf.length ? `. It is in: ${memberOf.map(h => h.code).join(', ')}` : ''),
                { hierarchies: memberOf }
            );
        }

        // Ancestors, nearest first, then turned so the path runs from the root down
        const ancestors = await this.db.all(`
            WITH RECURSIVE up(code, depth) AS (
                SELECT parent_code, 1 FROM term_hierarchies
                 WHERE term_code = ? AND hierarchy_code = ?
                UNION ALL
                SELECT th.parent_code, up.depth + 1
                  FROM term_hierarchies th JOIN up ON th.term_code = up.code
                 WHERE th.hierarchy_code = ? AND up.depth < 50
            )
            SELECT ${columns}, up.depth AS depth
            ${from} JOIN up ON up.code = th.term_code
            WHERE th.hierarchy_code = ?
            ORDER BY up.depth DESC
        `, [termCode, hierarchy.code, hierarchy.code, hierarchy.code]);

        const list = async (where, params) => {
            const { total } = await this.db.get(
                `SELECT COUNT(*) AS total FROM term_hierarchies th WHERE th.hierarchy_code = ? AND ${where}`,
                [hierarchy.code, ...params]
            );
            const rows = await this.db.all(
                `SELECT ${columns} ${from}
                 WHERE th.hierarchy_code = ? AND ${where}
                 ORDER BY th.term_order, th.term_code
                 LIMIT ?`,
                [hierarchy.code, ...params, limit]
            );
            return { total, returned: rows.length, truncated: rows.length < total, items: rows.map(entry) };
        };

        return {
            term: entry(self),
            hierarchy: {
                code: hierarchy.code,
                label: hierarchy.label,
                facetGroup: hierarchy.facetGroup || null,
                requested
            },
            path: ancestors.map(({ depth, ...row }) => entry(row)),
            siblings: await list('th.parent_code = ? AND th.term_code != ?', [self.parentCode, termCode]),
            children: await list('th.parent_code = ?', [termCode])
        };
    }

    /**
     * Resolve the facet group(s) a term belongs to.
     *
     * A facet descriptor belongs to a facet group via its membership in that
     * group's facet hierarchy (term_hierarchies). Each facet hierarchy maps 1:1
     * to an Fxx attribute via attributes.catalogue_code = 'MTX.<hierarchy_code>'.
     * A descriptor can belong to more than one facet group.
     *
     * @param {string} code - term code
     * @returns {Promise<Array<{code:string,name:string,label:string,hierarchyCode:string,cardinality:string}>>}
     */
    async getFacetGroupsForTerm(code) {
        const rows = await this.db.all(`
            SELECT a.code            AS code,
                   a.label           AS label,
                   a.name            AS name,
                   a.single_or_repeatable AS cardinality,
                   th.hierarchy_code AS hierarchyCode
            FROM term_hierarchies th
            JOIN attributes a
              ON a.catalogue_code = 'MTX.' || th.hierarchy_code
            WHERE th.term_code = ?
            ORDER BY a.attribute_order
        `, [code]);

        return rows.map(r => ({
            code: r.code,
            name: r.name,
            label: r.label || r.name,
            hierarchyCode: r.hierarchyCode,
            cardinality: r.cardinality
        }));
    }

    /**
     * Parse and get details for implicit facets
     */
    async parseImplicitFacets(implicitFacetsString) {
        if (!implicitFacetsString) return [];

        const facetCodes = implicitFacetsString.split('$').filter(f => f);
        const facets = [];

        for (const facetCode of facetCodes) {
            const [groupId, descriptorCode] = facetCode.split('.');
            const descriptor = await this.db.get(
                'SELECT term_code as code, extended_name as name FROM terms WHERE term_code = ?',
                [descriptorCode]
            );

            if (descriptor) {
                facets.push({
                    facetCode,
                    groupId,
                    descriptor: descriptor.name,
                    descriptorCode
                });
            }
        }

        return facets;
    }

    /**
     * Normalize raw term database record to camelCase properties expected by services
     */
    normalizeTermRecord(term) {
        if (!term) return null;

        return {
            code: term.term_code,
            name: term.extended_name,
            shortName: term.short_name,
            scopeNote: term.scope_note,
            version: term.version,
            lastUpdate: term.last_update,
            validFrom: term.valid_from,
            validTo: term.valid_to,
            status: term.status,
            deprecated: term.deprecated === 1,
            dismissed: term.status === 'DISMISSED',
            scientificNames: term.scientific_names,
            commonNames: term.common_names,
            allFacets: term.all_facets,
            detailLevel: term.detail_level,
            type: term.term_type,
            isscaap: term.ISSCAAP,
            taxonomicCode: term.taxonomic_code,
            alpha3Code: term.alpha3_code,
            gemsCode: term.GEMS_code,
            matrixCode: term.matrix_code,
            langualCode: term.langual_code,
            foodexOldCode: term.foodex_old_code,
            prodTreat: term.prod_treat,
            prodMeth: term.prod_meth,
            prodPack: term.prod_pack,
            euringsCode: term.eurings_code,
            ifnCode: term.IFN_code,
            euFeedReg: term.EU_feed_reg,
            eppoCode: term.EPPO_code,
            vectorNetCode: term.vector_net_code,
            addfoodCode: term.ADDFOOD_code,
            implicitFacetsRaw: term.implicit_facets
        };
    }

    /**
     * Get validation statistics for the current session
     */
    getSessionStats() {
        // This could track validation statistics
        return {
            totalValidations: 0,
            successfulValidations: 0,
            failedValidations: 0,
            avgResponseTime: 0
        };
    }

    /**
     * Close the service
     */
    async close() {
        if (this.db) {
            await this.db.close();
        }
    }
}

module.exports = FoodEx2Service;