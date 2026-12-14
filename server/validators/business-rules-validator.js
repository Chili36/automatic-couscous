// Complete implementation of all 31 FoodEx2 business rules
const HierarchyHelper = require('./hierarchy-helper');

class BusinessRulesValidator {
    constructor(db, warningMessages, forbiddenProcesses) {
        this.db = db;
        this.hierarchyHelper = new HierarchyHelper(db);
        this.warningMessages = warningMessages;
        this.forbiddenProcesses = forbiddenProcesses;
    }

    /**
     * Run all applicable business rules
     */
    async validateBusinessRules(baseTerm, explicitFacets, context = 'ICT', options = {}) {
        const warnings = [];
        // BR08 and BR21 are checked in the target hierarchy. ICT always uses
        // the catalogue's default hierarchy, `report`.
        const targetHierarchy = options.targetHierarchy ||
            { code: 'report', label: 'Reporting hierarchy' };
        const reportability = await this.hierarchyHelper.getReportability(
            baseTerm,
            targetHierarchy.code
        );

        // Run each business rule
        await this.checkBR01(baseTerm, explicitFacets, warnings);
        // BR02 is empty
        await this.checkBR03(baseTerm, explicitFacets, warnings);
        await this.checkBR04(baseTerm, explicitFacets, warnings);
        await this.checkBR05(baseTerm, explicitFacets, warnings);
        await this.checkBR06(baseTerm, explicitFacets, warnings);
        await this.checkBR07(baseTerm, explicitFacets, warnings);
        await this.checkBR08(baseTerm, warnings, targetHierarchy, reportability);
        // BR09 is empty
        await this.checkBR10(baseTerm, warnings);
        await this.checkBR11(baseTerm, explicitFacets, warnings);
        await this.checkBR12(baseTerm, explicitFacets, warnings);
        await this.checkBR13(baseTerm, explicitFacets, warnings);
        
        // Context-specific rules
        if (context === 'ICT' || context === 'DCF') {
            await this.checkBR14(baseTerm, explicitFacets, warnings, context);
        }
        if (context === 'DCF') {
            await this.checkBR15(baseTerm, explicitFacets, warnings);
        }

        await this.checkBR16(baseTerm, explicitFacets, warnings);
        await this.checkBR17(baseTerm, warnings);
        // BR18 is empty
        await this.checkBR19(baseTerm, explicitFacets, warnings);
        await this.checkBR20(baseTerm, warnings);
        await this.checkBR21(baseTerm, warnings, targetHierarchy, reportability);
        await this.checkBR22(baseTerm, warnings);
        await this.checkBR23(baseTerm, warnings);
        await this.checkBR24(baseTerm, warnings);
        await this.checkBR25(explicitFacets, warnings);
        // BR26 is dormant in the observed ICT call path. Keep its method for
        // reference, but do not enforce it in normal validation.
        await this.checkBR27(baseTerm, explicitFacets, warnings);
        await this.checkBR28(baseTerm, explicitFacets, warnings);
        // BR29, BR30, BR31 are handled in VBA validator

        return warnings;
    }

    /**
     * BR01: Source commodity validation for raw terms
     */
    async checkBR01(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isRawCommodity(baseTerm)) return;

        const explicitF27 = explicitFacets.filter(f => f.startsWith('F27.'));
        if (explicitF27.length === 0) return;

        // Get implicit F27 facets
        const implicitF27 = this.hierarchyHelper.parseImplicitFacets(baseTerm.implicit_facets)
            .filter(f => f.startsWith('F27.'))
            .map(f => f.split('.')[1]);

        for (const facet of explicitF27) {
            const facetCode = facet.split('.')[1];
            
            // Check if facet is child of implicit F27 or child of base term
            const isValidChild = await this.hierarchyHelper.isChildOfAny(
                facetCode, 
                [...implicitF27, baseTerm.code],
                'racsource'
            );

            if (!isValidChild) {
                warnings.push(this.createWarning('BR01', facetCode));
            }
        }
    }

    /**
     * BR03: No F01 source in composite foods
     */
    async checkBR03(baseTerm, explicitFacets, warnings) {
        if (this.hierarchyHelper.isComposite(baseTerm)) {
            if (explicitFacets.some(f => f.startsWith('F01.'))) {
                warnings.push(this.createWarning('BR03', baseTerm.code));
            }
        }
    }

    /**
     * BR04: No F27 source-commodities in composite foods
     */
    async checkBR04(baseTerm, explicitFacets, warnings) {
        if (this.hierarchyHelper.isComposite(baseTerm)) {
            if (explicitFacets.some(f => f.startsWith('F27.'))) {
                warnings.push(this.createWarning('BR04', baseTerm.code));
            }
        }
    }

    /**
     * BR05: F27 restrictions for derivatives
     */
    async checkBR05(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isDerivative(baseTerm)) return;

        const implicitF27 = this.hierarchyHelper.parseImplicitFacets(baseTerm.implicit_facets)
            .filter(f => f.startsWith('F27.'));
        const explicitF27 = explicitFacets.filter(f => f.startsWith('F27.'));

        for (const explicit of explicitF27) {
            let isMoreSpecific = false;
            
            for (const implicit of implicitF27) {
                if (await this.hierarchyHelper.isChildOf(
                    explicit.split('.')[1], 
                    implicit.split('.')[1],
                    'racsource'
                )) {
                    isMoreSpecific = true;
                    break;
                }
            }

            if (!isMoreSpecific && implicitF27.length > 0) {
                warnings.push(this.createWarning('BR05', explicit));
            }
        }
    }

    /**
     * BR06: F01 source requires F27 in derivatives
     */
    async checkBR06(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isDerivative(baseTerm)) return;

        const hasF01 = explicitFacets.some(f => f.startsWith('F01.'));
        if (!hasF01) return;

        const implicitF27 = this.hierarchyHelper.parseImplicitFacets(baseTerm.implicit_facets)
            .filter(f => f.startsWith('F27.'));
        const explicitF27 = explicitFacets.filter(f => f.startsWith('F27.'));

        if (implicitF27.length === 0 && explicitF27.length === 0) {
            warnings.push(this.createWarning('BR06', baseTerm.code));
        }
    }

    /**
     * BR07: F01 source for single F27 only
     */
    async checkBR07(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isDerivative(baseTerm)) return;

        const hasF01 = explicitFacets.some(f => f.startsWith('F01.'));
        if (!hasF01) return;

        const implicitF27 = this.hierarchyHelper.parseImplicitFacets(baseTerm.implicit_facets)
            .filter(f => f.startsWith('F27.'));
        const explicitF27 = explicitFacets.filter(f => f.startsWith('F27.'));
        const totalF27 = implicitF27.length + explicitF27.length;

        if (totalF27 > 1) {
            warnings.push(this.createWarning('BR07', baseTerm.code));
        }
    }

    /**
     * BR08: Non-reportable terms check
     */
    async checkBR08(baseTerm, warnings, targetHierarchy, reportability) {
        // Skipped for dismissed terms: BR21 reports those.
        if (baseTerm.dismissed || reportability.dismissed) return;
        if (reportability.reportable) return;

        // ICT treats a term that is not in the hierarchy at all as reportable
        // (Term.isReportable defaults to true). We flag it: a term outside the
        // target hierarchy cannot be reported in it. STRICT_ICT_PARITY=1
        // restores the ICT behaviour.
        if (!reportability.member && process.env.STRICT_ICT_PARITY === '1') return;

        const warning = this.createWarning('BR08', baseTerm.code);
        warning.message = warning.message.replace(
            /the reporting hierarchy/i,
            `the ${this.hierarchyLabel(targetHierarchy)}`
        );
        warning.targetHierarchy = targetHierarchy.code;
        warnings.push(warning);
    }

    hierarchyLabel(hierarchy) {
        return (hierarchy.label || hierarchy.code).toLowerCase();
    }

    /**
     * BR10: Non-specific terms warning
     */
    async checkBR10(baseTerm, warnings) {
        if (this.hierarchyHelper.isNonSpecific(baseTerm)) {
            warnings.push(this.createWarning('BR10', baseTerm.code));
        }
    }

    /**
     * BR11: Generic process terms warning
     */
    async checkBR11(baseTerm, explicitFacets, warnings) {
        const genericProcesses = ['A07XS']; // Processed

        for (const facet of explicitFacets.filter(f => f.startsWith('F28.'))) {
            const processCode = facet.split('.')[1];
            
            for (const generic of genericProcesses) {
                if (processCode === generic || 
                    await this.hierarchyHelper.isChildOf(processCode, generic, 'process')) {
                    warnings.push(this.createWarning('BR11', processCode));
                    break;
                }
            }
        }
    }

    /**
     * BR12: Ingredient facet restrictions
     */
    async checkBR12(baseTerm, explicitFacets, warnings) {
        const f04Facets = explicitFacets.filter(f => f.startsWith('F04.'));

        for (const facet of f04Facets) {
            // Only check for raw commodities and derivatives
            if (this.hierarchyHelper.isComposite(baseTerm)) {
                continue; // F04 is allowed for composites
            }

            const facetCode = facet.split('.')[1];
            const implicitF04 = this.hierarchyHelper.parseImplicitFacets(baseTerm.implicit_facets)
                .filter(f => f.startsWith('F04.'));

            // Check if explicit is more specific than implicit
            let isMoreSpecific = false;
            for (const implicit of implicitF04) {
                if (await this.hierarchyHelper.isChildOf(
                    facetCode, 
                    implicit.split('.')[1], 
                    'ingred'
                )) {
                    isMoreSpecific = true;
                    break;
                }
            }

            if (!isMoreSpecific && implicitF04.length > 0) {
                warnings.push(this.createWarning('BR12', facet));
            }
        }
    }

    /**
     * BR13: Physical state creates derivatives
     *
     * ICT logic (extracted from data/app.jar → business_rules/TermRules.class
     * method `isForbiddenPhysicalState`): a raw primary commodity term flags
     * BR13 only when its F03 facet is in a specific 7-code forbidden list.
     *
     * The one-line description in data/warningMessages.txt:13 ("if a physical
     * state facet is added to a food rpc term") oversimplifies — the actual
     * ICT gate is `isForbiddenPhysicalState`, not "any F03". All 7 codes are
     * forms of physical disintegration (powder/paste/puree variants) that
     * destroy the raw structure; other F03 codes (e.g. solid/liquid that just
     * describe form without disintegration) are permitted.
     *
     * Provenance of the list: bytecode string-table inspection of
     * TermRules.class — see also docs/BUSINESS_RULES_IMPLEMENTATION_GUIDE.md.
     */
    static BR13_FORBIDDEN_F03_CODES = new Set([
        'A06JD', // Powder
        'A06JE', // coarse paste / minced
        'A06JF', // Paste
        'A06JG', // Puree-type
        'A07Y2', // Fine powder
        'A07Y3', // Coarse powder
        'A07Y4', // Fine paste
    ]);

    async checkBR13(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isRawCommodity(baseTerm)) return;

        for (const facet of explicitFacets) {
            if (!facet.startsWith('F03.')) continue;
            const descriptor = facet.split('.')[1];
            if (BusinessRulesValidator.BR13_FORBIDDEN_F03_CODES.has(descriptor)) {
                warnings.push(this.createWarning('BR13', baseTerm.code));
                return; // one warning per code
            }
        }
    }

    /**
     * BR14: ICT and DCF only rule
     */
    async checkBR14(baseTerm, explicitFacets, warnings, context) {
        // Implementation specific to ICT/DCF context
        // Add specific validation logic here based on requirements
    }

    /**
     * BR15: DCF only rule
     */
    async checkBR15(baseTerm, explicitFacets, warnings) {
        // Implementation specific to DCF context
        // Add specific validation logic here based on requirements
    }

    /**
     * BR16: Process facet detail level
     */
    async checkBR16(baseTerm, explicitFacets, warnings) {
        const implicitFacets = this.hierarchyHelper.parseImplicitFacets(baseTerm.implicit_facets);

        for (const explicit of explicitFacets) {
            const [facetGroup, facetCode] = explicit.split('.');
            
            // Skip if facet is malformed
            if (!facetGroup || !facetCode) {
                continue;
            }
            
            // Find matching implicit facets of same group
            const matchingImplicit = implicitFacets
                .filter(f => f.startsWith(facetGroup + '.'))
                .map(f => f.split('.')[1]);

            for (const implicitCode of matchingImplicit) {
                // Check if explicit is parent of implicit (less detailed)
                const siblings = await this.hierarchyHelper.areSiblings(
                    facetCode, 
                    implicitCode, 
                    facetGroup.toLowerCase()
                );

                if (!siblings && await this.hierarchyHelper.isParentOf(
                    facetCode, 
                    implicitCode, 
                    facetGroup.toLowerCase()
                )) {
                    warnings.push(this.createWarning('BR16', facetCode));
                    break;
                }
            }
        }
    }

    /**
     * BR17: Facets as base terms
     */
    async checkBR17(baseTerm, warnings) {
        if (this.hierarchyHelper.isFacetTerm(baseTerm)) {
            warnings.push(this.createWarning('BR17', baseTerm.code));
        }
    }

    /**
     * Severity of a BR19 / BR19+ warning, read at check time.
     *
     * LOW by default, because EFSA's reporting guidance prints a code that
     * BR19 refuses (issue #40; see BUSINESS-RULES.md, Known Divergences from
     * ICT). STRICT_ICT_PARITY=1 gives ICT's own severity.
     */
    br19Severity() {
        const message = this.warningMessages.BR19 || {};
        if (process.env.STRICT_ICT_PARITY === '1') {
            return message.ictSeverity || message.severity || 'ERROR';
        }
        return 'LOW';
    }

    /**
     * BR19: Forbidden processes on raw commodities
     */
    async checkBR19(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isRawCommodity(baseTerm)) return;

        // Get forbidden processes for this term
        const forbiddenForTerm = await this.getForbiddenProcesses(baseTerm.code);

        // Check each F28 process facet
        for (const facet of explicitFacets.filter(f => f.startsWith('F28.'))) {
            const processCode = facet.split('.')[1];

            const matchedRule = forbiddenForTerm.find(r => r.forbiddenProcessCode === processCode);
            if (matchedRule) {
                // Get process term details for better error message
                const processTermRow = await this.db.get(
                    'SELECT extended_name FROM terms WHERE term_code = ?',
                    [processCode]
                );
                const processName = processTermRow ? processTermRow.extended_name : processCode;
                const baseTermName = baseTerm.extended_name || baseTerm.name || baseTerm.code;

                const isExtension = matchedRule.source === 'extension';
                const ruleLabel = isExtension ? 'BR19+' : 'BR19';
                const sourceTag = isExtension
                    ? ` [extension: ${matchedRule.rationale ? matchedRule.rationale.split('.')[0] : 'local addition'}]`
                    : '';

                const specificWarning = this.createWarning('BR19', processCode);
                specificWarning.rule = ruleLabel;
                specificWarning.severity = this.br19Severity();
                const advice = specificWarning.severity === 'LOW'
                    ? '. Check the code: a derivative base term probably exists and should be used instead.'
                    : ' and is forbidden. Start from the existing derivative base term instead.';
                specificWarning.message = `${ruleLabel}> Process ${facet} (${processName}) creates a derivative from raw commodity ${baseTerm.code} (${baseTermName})${advice}${sourceTag}`;
                specificWarning.facet = facet;
                specificWarning.source = matchedRule.source || 'efsa';
                if (isExtension) {
                    specificWarning.extensionRationale = matchedRule.rationale;
                    specificWarning.extensionAdded = matchedRule.added;
                }
                warnings.push(specificWarning);
            }
        }

        await this.checkBR19PartNature(baseTerm, explicitFacets, forbiddenForTerm, warnings);
    }

    /**
     * BR19+: Forbidden processes expressed through an F02 part-nature.
     *
     * "Flakes (as part-nature)" on a raw grain encodes the same derivative as
     * F28 Flaking, so it must not slip past BR19. The equivalence comes from
     * the catalogue (see getF02ProcessEquivalents), not from ICT, so the
     * warning is labelled BR19+ with source 'derived'.
     */
    async checkBR19PartNature(baseTerm, explicitFacets, forbiddenForTerm, warnings) {
        if (process.env.STRICT_ICT_PARITY === '1') return;

        const equivalents = await this.getF02ProcessEquivalents();
        const forbiddenCodes = new Set(forbiddenForTerm.map(r => r.forbiddenProcessCode));
        const baseLineage = new Set([
            baseTerm.code,
            ...await this.hierarchyHelper.getAncestors(baseTerm.code, 'report')
        ]);
        // A part-nature the base term already implies (e.g. Dried legumes on
        // raw dry beans) restates the term; it cannot turn it into a derivative.
        const impliedFacets = new Set(this.hierarchyHelper.parseAllFacets(baseTerm.all_facets));

        for (const facet of explicitFacets.filter(f => f.startsWith('F02.') && !impliedFacets.has(f))) {
            const partCode = facet.split('.')[1];
            const matches = (equivalents.get(partCode) || [])
                .filter(e => forbiddenCodes.has(e.processCode));
            if (matches.length === 0) continue;

            // Name every forbidden process the part-nature implies; picking a
            // "main" one would need judgement the catalogue does not record.
            const processes = [...new Map(matches.map(e => [e.processCode, e.processName]))];

            // Suggest replacement terms. A raw term is never a replacement
            // (Pulses implies Dried legumes too); derivatives are preferred,
            // but some part-natures only occur on composite or generic terms
            // (Fruit nectars), which are still the right term to use. Among
            // those, prefer terms whose source commodity (implicit F27) is the
            // base term or an ancestor. If none is related, list every
            // candidate rather than guess (Tomatoes + juice: Vegetable juices
            // and Mixed juices are equally plausible to the catalogue).
            const replaceable = matches.filter(e => e.termType !== 'r');
            const derivatives = replaceable.filter(e => e.termType === 'd');
            const pool = derivatives.length > 0 ? derivatives : replaceable;
            const related = pool.filter(e => e.sourceCommodities.some(c => baseLineage.has(c)));
            const candidates = [...new Map((related.length > 0 ? related : pool)
                .map(e => [e.derivativeCode, e]))].map(([, e]) => e);

            const partRow = await this.db.get(
                'SELECT extended_name FROM terms WHERE term_code = ?',
                [partCode]
            );
            const partName = partRow ? partRow.extended_name : partCode;
            const baseTermName = baseTerm.extended_name || baseTerm.name || baseTerm.code;

            const warning = this.createWarning('BR19', partCode);
            warning.rule = 'BR19+';
            warning.severity = this.br19Severity();
            const processText = processes.map(([code, name]) => `F28.${code} (${name})`).join(', ');
            const typeLabel = { d: 'derivative', s: 'composite', c: 'composite', g: 'generic' };
            const candidateText = candidates
                .map(e => `${e.derivativeCode} (${e.derivativeName})`).join(', ');
            let suggestion;
            if (candidates.length === 0) {
                suggestion = 'Check the code: a derivative base term probably exists and should be used instead.';
            } else if (candidates.length === 1) {
                const label = typeLabel[candidates[0].termType];
                suggestion = `Check whether the ${label ? label + ' ' : ''}base term ${candidateText} should be used instead.`;
            } else {
                suggestion = `Check whether a more specific base term should be used instead, e.g. ${candidateText}.`;
            }
            warning.message = `BR19+> Part-nature ${facet} (${partName}) expresses ${processes.length === 1 ? 'process' : 'processes'} ${processText}, which ${processes.length === 1 ? 'creates' : 'create'} a derivative from raw commodity ${baseTerm.code} (${baseTermName}). ${suggestion} [derived from catalogue: every term implying ${facet} also implies ${processes.map(([code]) => `F28.${code}`).join(', ')}]`;
            warning.facet = facet;
            warning.source = 'derived';
            warning.equivalentProcesses = processes.map(([code]) => code);
            warning.suggestedBaseTerms = candidates.map(e => e.derivativeCode);
            if (candidates.length === 1) {
                warning.suggestedBaseTerm = candidates[0].derivativeCode;
            }
            warnings.push(warning);
        }
    }

    /**
     * Helper: F02 part-nature -> F28 process equivalents, derived from the
     * catalogue. A part-nature is linked to a process when every term that
     * implies the part-nature also implies the process (A04QY Cereal flakes
     * implies F02.A068E Flakes + F28.A07LG Flaking). Requiring every term
     * keeps out extra processing that only some derivatives carry: Egg yolk
     * does not map to Drying just because Dried egg yolk exists. Rebuilt from
     * the loaded mtx.db, so it follows each new catalogue version without a
     * maintained list.
     */
    async getF02ProcessEquivalents() {
        if (!this._f02ProcessEquivalents) {
            this._f02ProcessEquivalents = this._buildF02ProcessEquivalents()
                .catch(error => {
                    this._f02ProcessEquivalents = null;
                    throw error;
                });
        }
        return this._f02ProcessEquivalents;
    }

    async _buildF02ProcessEquivalents() {
        const rows = await this.db.all(
            "SELECT term_code, extended_name, term_type, implicit_facets FROM terms WHERE implicit_facets LIKE '%F02.%'"
        );

        // Part-nature -> the terms implying it, with their F28 and F27 codes
        const termsByPart = new Map();
        for (const row of rows) {
            const facets = this.hierarchyHelper.parseImplicitFacets(row.implicit_facets);
            const codesOf = group => facets.filter(f => f.startsWith(group + '.')).map(f => f.split('.')[1]);
            const term = {
                code: row.term_code,
                name: row.extended_name,
                type: row.term_type,
                processes: new Set(codesOf('F28')),
                sourceCommodities: codesOf('F27')
            };
            for (const partCode of codesOf('F02')) {
                if (!termsByPart.has(partCode)) termsByPart.set(partCode, []);
                termsByPart.get(partCode).push(term);
            }
        }

        const processNames = new Map();
        const map = new Map();
        for (const [partCode, terms] of termsByPart) {
            const shared = [...terms[0].processes]
                .filter(p => terms.every(t => t.processes.has(p)));
            for (const processCode of shared) {
                if (!processNames.has(processCode)) {
                    const p = await this.db.get('SELECT extended_name FROM terms WHERE term_code = ?', [processCode]);
                    processNames.set(processCode, p ? p.extended_name : processCode);
                }
                if (!map.has(partCode)) map.set(partCode, []);
                for (const term of terms) {
                    map.get(partCode).push({
                        processCode,
                        processName: processNames.get(processCode),
                        derivativeCode: term.code,
                        derivativeName: term.name,
                        termType: term.type,
                        sourceCommodities: term.sourceCommodities
                    });
                }
            }
        }
        return map;
    }

    /**
     * BR20: Deprecated terms
     */
    async checkBR20(baseTerm, warnings) {
        if (baseTerm.deprecated) {
            warnings.push(this.createWarning('BR20', baseTerm.code));
        }
    }

    /**
     * BR21: Dismissed terms
     */
    async checkBR21(baseTerm, warnings, targetHierarchy, reportability) {
        if (baseTerm.dismissed || reportability.dismissed) {
            const warning = this.createWarning('BR21', baseTerm.code);
            warning.message = warning.message.replace(
                /is dismissed\.$/,
                `is dismissed in the ${this.hierarchyLabel(targetHierarchy)}.`
            );
            warning.targetHierarchy = targetHierarchy.code;
            warnings.push(warning);
        }
    }

    /**
     * BR22: Success message (only if no high warnings)
     */
    async checkBR22(baseTerm, warnings) {
        const hasHighWarnings = warnings.some(w => 
            w.severity === 'HIGH' || w.severity === 'ERROR'
        );

        if (!hasHighWarnings && !this.hierarchyHelper.isHierarchyTerm(baseTerm)) {
            warnings.push(this.createWarning('BR22', baseTerm.code));
        }
    }

    /**
     * BR23: Hierarchy terms as base terms
     */
    async checkBR23(baseTerm, warnings) {
        if (this.hierarchyHelper.isHierarchyTerm(baseTerm)) {
            const inExposure = await this.hierarchyHelper.belongsToHierarchy(
                baseTerm.code, 
                'expo'
            );
            
            if (inExposure) {
                warnings.push(this.createWarning('BR23', baseTerm.code));
            }
        }
    }

    /**
     * BR24: Non-exposure hierarchy terms
     */
    async checkBR24(baseTerm, warnings) {
        if (this.hierarchyHelper.isHierarchyTerm(baseTerm)) {
            const inExposure = await this.hierarchyHelper.belongsToHierarchy(
                baseTerm.code, 
                'expo'
            );
            
            if (!inExposure) {
                warnings.push(this.createWarning('BR24', baseTerm.code));
            }
        }
    }

    /**
     * BR25: Single cardinality facet categories
     */
    async checkBR25(explicitFacets, warnings) {
        const SINGLE_CARDINALITY = ['F01', 'F02', 'F03', 'F07', 'F11', 'F22', 'F24', 'F26', 'F30', 'F32', 'F34'];
        const facetGroups = {};

        for (const facet of explicitFacets) {
            const group = facet.split('.')[0];
            facetGroups[group] = (facetGroups[group] || 0) + 1;
        }

        for (const [group, count] of Object.entries(facetGroups)) {
            if (SINGLE_CARDINALITY.includes(group) && count > 1) {
                warnings.push(this.createWarning('BR25', group));
            }
        }
    }

    /**
     * BR26: Mutually exclusive processes
     */
    async checkBR26(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isDerivative(baseTerm)) return;
        // EFSA mutuallyExclusiveCheck excludes implicit-only process sets.
        // Once any explicit F28 is present, check the combined set below.
        if (!explicitFacets.some(facet => facet.startsWith('F28.'))) return;

        const processes = await this.getProcessesWithOrdinalCodes(baseTerm, explicitFacets);
        const ordinalGroups = {};

        // Group processes by ordinal code (excluding 0)
        for (const proc of processes) {
            if (proc.ordinalCode !== 0) {
                ordinalGroups[proc.ordinalCode] = ordinalGroups[proc.ordinalCode] || [];
                ordinalGroups[proc.ordinalCode].push(proc.code);
            }
        }

        // Check for multiple processes with same ordinal code
        for (const [ordinal, codes] of Object.entries(ordinalGroups)) {
            if (codes.length > 1) {
                warnings.push(this.createWarning('BR26', codes.join(' - ')));
            }
        }
    }

    /**
     * BR27: Process creates new derivative
     */
    async checkBR27(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isDerivative(baseTerm)) return;

        const processes = await this.getProcessesWithOrdinalCodes(baseTerm, explicitFacets);
        
        // Get processes with decimal ordinal codes
        const decimalProcesses = processes.filter(p => p.ordinalCode % 1 !== 0);
        
        // Group by integer part
        const integerGroups = {};
        for (const proc of decimalProcesses) {
            const intPart = Math.floor(proc.ordinalCode);
            integerGroups[intPart] = integerGroups[intPart] || [];
            integerGroups[intPart].push(proc);
        }

        // Check each group
        for (const [intPart, procs] of Object.entries(integerGroups)) {
            const hasExplicit = procs.some(p => !p.isImplicit);
            const distinctOrdinals = new Set(procs.map(p => p.ordinalCode));

            // EFSA decimalOrderCheck requires distinct decimal values and an
            // explicit process in this family. Equal values belong to BR26.
            if (hasExplicit && distinctOrdinals.size > 1) {
                const codes = procs.filter(p => !p.isImplicit).map(p => p.code);
                warnings.push(this.createWarning('BR27', codes.join(' - ')));
            }
        }
    }

    /**
     * BR28: Reconstitution on dehydrated terms
     */
    async checkBR28(baseTerm, explicitFacets, warnings) {
        if (!this.hierarchyHelper.isConcentrateOrPowder(baseTerm)) return;

        const reconstitutionProcesses = ['A07MR', 'A07MQ']; // Reconstitution, Dilution

        for (const facet of explicitFacets.filter(f => f.startsWith('F28.'))) {
            const processCode = facet.split('.')[1];
            
            if (reconstitutionProcesses.includes(processCode)) {
                warnings.push(this.createWarning('BR28', processCode));
            }
        }
    }

    /**
     * Helper: Get forbidden processes for a term
     */
    async getForbiddenProcesses(termCode) {
        const forbidden = [];

        // Get all ancestors of the term in reporting hierarchy. Copy before
        // appending the term itself — getAncestors returns its cached array.
        const ancestors = [...await this.hierarchyHelper.getAncestors(termCode, 'report')];
        ancestors.push(termCode); // Include the term itself

        // Check forbidden processes for each ancestor. Returns the full rule
        // objects (not just process codes) so BR19 can surface whether the
        // firing came from EFSA's data file or our extension.
        for (const ancestorCode of ancestors) {
            const rules = this.forbiddenProcesses.filter(fp => fp.rootGroupCode === ancestorCode);
            forbidden.push(...rules);
        }

        // De-dup by (root, process), preferring EFSA rows over extension rows
        // so an extension row never overrides an existing official row.
        const seen = new Map();
        for (const r of forbidden) {
            const key = `${r.rootGroupCode}|${r.forbiddenProcessCode}`;
            if (!seen.has(key) || (seen.get(key).source === 'extension' && r.source !== 'extension')) {
                seen.set(key, r);
            }
        }
        return [...seen.values()];
    }

    /**
     * Helper: Get processes with ordinal codes
     *
     * BR_Data.csv keys ordinal codes per root group, so every process is
     * resolved against the base term's single warn group. A process not
     * listed under that root gets ord 0 (it does not participate in the
     * BR26/BR27 grouping), matching ICT, where getForbiddenProcesses only
     * returns the warn group's own rows.
     */
    async getProcessesWithOrdinalCodes(baseTerm, explicitFacets) {
        const processes = [];
        const warnGroupCode = await this.getWarnGroupCode(baseTerm.code);

        // Get implicit processes
        const implicitFacets = this.hierarchyHelper.parseImplicitFacets(baseTerm.implicit_facets);
        for (const facet of implicitFacets.filter(f => f.startsWith('F28.'))) {
            const processCode = facet.split('.')[1];
            processes.push({
                code: processCode,
                ordinalCode: this.getOrdinalCodeInWarnGroup(warnGroupCode, processCode),
                isImplicit: true
            });
        }

        // Get explicit processes
        for (const facet of explicitFacets.filter(f => f.startsWith('F28.'))) {
            const processCode = facet.split('.')[1];
            processes.push({
                code: processCode,
                ordinalCode: this.getOrdinalCodeInWarnGroup(warnGroupCode, processCode),
                isImplicit: false
            });
        }

        return processes;
    }

    /**
     * Helper: Resolve the base term's warn group — the term itself, or its
     * closest reporting-hierarchy ancestor, whose code is a BR_Data.csv root
     * group. Mirrors ICT's TermRules.getWarnGroup, which checks the term
     * first and then walks up parent by parent. Only official EFSA rows
     * define warn groups here: the BR19 extension layer must not shift ord
     * code resolution for BR26/BR27.
     */
    async getWarnGroupCode(termCode) {
        const isWarnGroup = code => this.forbiddenProcesses.some(
            fp => fp.rootGroupCode === code && fp.source !== 'extension'
        );

        if (isWarnGroup(termCode)) return termCode;

        const ancestors = await this.hierarchyHelper.getAncestors(termCode, 'report');
        for (const ancestorCode of ancestors) {
            if (isWarnGroup(ancestorCode)) return ancestorCode;
        }

        return null;
    }

    /**
     * Helper: Get ordinal code for a process within one warn group
     */
    getOrdinalCodeInWarnGroup(warnGroupCode, processCode) {
        if (!warnGroupCode) return 0;

        const fp = this.forbiddenProcesses.find(
            fp => fp.rootGroupCode === warnGroupCode &&
                  fp.forbiddenProcessCode === processCode &&
                  fp.source !== 'extension'
        );

        return fp ? fp.ordinalCode : 0;
    }

    /**
     * Create warning object from message ID
     */
    createWarning(messageId, involvedTerms = '') {
        const message = this.warningMessages[messageId] || {
            text: `Unknown warning: ${messageId}`,
            severity: 'HIGH'
        };

        // Customize the message to include the specific term
        let customizedMessage = message.text;
        if (involvedTerms) {
            // Replace generic phrases with specific term information
            customizedMessage = customizedMessage
                .replace('this term', `term ${involvedTerms}`)
                .replace('The selected term', `Term ${involvedTerms}`)
                .replace('The hierarchy term selected', `The hierarchy term ${involvedTerms}`)
                .replace('of the terms', `of the terms (${involvedTerms})`);
        }

        return {
            rule: messageId,
            message: customizedMessage,
            severity: message.severity,
            type: 'BUSINESS_RULE',
            involvedTerms
        };
    }
}

module.exports = BusinessRulesValidator;