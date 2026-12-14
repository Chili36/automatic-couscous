// Main server for FoodEx2 validation service
// This integrates the complete ICT validation implementation
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const FoodEx2Service = require('./foodex2-service');
const { Parser: Json2csvParser } = require('json2csv');
const XLSX = require('xlsx');

const app = express();
const PORT = process.env.PORT || 5001;

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));

// Initialize FoodEx2 service
async function initializeService() {
    const service = new FoodEx2Service();
    await service.initialize();
    return service;
}

// API Routes - maintaining compatibility with original API
app.post('/api/validate', async (req, res) => {
    try {
        const { code, context = 'ICT', targetHierarchy } = req.body;
        
        if (!code) {
            return res.status(400).json({ 
                error: 'Code is required' 
            });
        }

        console.log(`Validating code: ${code}`);
        const result = await req.app.locals.foodex2Service.validateCode(code, { context, targetHierarchy });
        console.log(`Validation complete for: ${code}`);
        
        // Format response to match original API
        res.json({
            code,
            valid: result.valid,
            warnings: result.warnings,
            hardWarnings: result.hardWarnings,
            softWarnings: result.softWarnings,
            infoWarnings: result.infoWarnings,
            baseTerm: result.baseTerm,
            facets: result.facets || [],
            facetInterpretations: result.facetInterpretations || [],
            cleanedCode: result.cleanedCode || result.originalCode,
            interpretedDescription: result.interpretedDescription,
            severity: result.severity,
            targetHierarchy: result.targetHierarchy
        });
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Validation error:', error);
        console.error('Stack trace:', error.stack);
        res.status(500).json({ 
            error: 'Validation failed',
            message: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
});

app.post('/api/validate/batch', async (req, res) => {
    try {
        const { codes, targetHierarchy } = req.body;

        if (!codes || !Array.isArray(codes)) {
            return res.status(400).json({
                error: 'Codes array is required'
            });
        }

        const results = await req.app.locals.foodex2Service.validateBatch(codes, { targetHierarchy });
        const stats = req.app.locals.foodex2Service.validator.getValidationStats(results);

        res.json({
            results,
            statistics: stats
        });
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Batch validation error:', error);
        res.status(500).json({
            error: 'Batch validation failed',
            message: error.message
        });
    }
});

app.post('/api/validate/export', async (req, res) => {
    try {
        const { codes, format = 'csv', targetHierarchy } = req.body || {};

        if (!codes || !Array.isArray(codes) || codes.length === 0) {
            return res.status(400).json({
                error: 'Codes array is required for export'
            });
        }

        const service = req.app.locals.foodex2Service;
        const results = await service.validateBatch(codes, { targetHierarchy });
        const formatted = service.validator.formatForExcel(results);

        if (!Array.isArray(formatted) || formatted.length === 0) {
            return res.status(400).json({
                error: 'No results available for export'
            });
        }

        const fields = [
            'FoodEx2 Code',
            'Valid',
            'Base Term',
            'Base Term Name',
            'Interpreted',
            'Warning Level',
            'Warning Count',
            'Soft Warning Count',
            'Info Message Count',
            'Warnings',
            'Soft Warnings',
            'Info Messages',
            'Cleaned Code',
            'Target Hierarchy'
        ];

        if (format === 'xlsx') {
            const worksheet = XLSX.utils.json_to_sheet(formatted);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'Validation Results');
            const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });

            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', 'attachment; filename="foodex2-validation-results.xlsx"');
            return res.send(buffer);
        }

        const parser = new Json2csvParser({ fields });
        const csv = parser.parse(formatted);

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="foodex2-validation-results.csv"');
        return res.send(csv);
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Export error:', error);
        res.status(500).json({
            error: 'Failed to export results',
            message: error.message
        });
    }
});

const BUSINESS_RULE_METADATA = [
    { id: 'BR01', name: 'Source Commodity Raw', description: 'F27 validation for raw terms' },
    { id: 'BR03', name: 'No F01 in Composite', description: 'Source facet forbidden in composite' },
    { id: 'BR04', name: 'No F27 in Composite', description: 'Source-commodities forbidden in composite' },
    { id: 'BR05', name: 'F27 Derivative Restriction', description: 'F27 must be more specific for derivatives' },
    { id: 'BR06', name: 'F01 Requires F27', description: 'Source requires source-commodities in derivatives' },
    { id: 'BR07', name: 'F01 Single F27', description: 'Source with single source-commodity only' },
    { id: 'BR08', name: 'Reporting Hierarchy', description: 'Base term must be reportable in the target hierarchy (default: reporting hierarchy)' },
    { id: 'BR10', name: 'Non-Specific Terms', description: 'Non-specific terms discouraged' },
    { id: 'BR11', name: 'Generic Process', description: 'Generic process terms discouraged' },
    { id: 'BR12', name: 'Ingredient Restrictions', description: 'F04 restrictions for raw/derivative' },
    { id: 'BR13', name: 'Physical State', description: 'Physical state creates derivatives' },
    { id: 'BR14', name: 'ICT/DCF Context Rule', description: 'Applies to ICT and DCF contexts only' },
    { id: 'BR15', name: 'DCF Exclusive Rule', description: 'Applies only to DCF context validations' },
    { id: 'BR16', name: 'Process Detail Level', description: 'Process must be detailed enough' },
    { id: 'BR17', name: 'No Facet Base Terms', description: 'Facets cannot be base terms' },
    { id: 'BR19', name: 'Forbidden Processes', description: 'Process on a raw commodity that creates a derivative: check whether a derivative base term should be used (soft warning; ERROR in ICT)' },
    { id: 'BR20', name: 'Deprecated Terms', description: 'Cannot use deprecated terms' },
    { id: 'BR21', name: 'Dismissed Terms', description: 'Cannot use terms dismissed in the target hierarchy (default: reporting hierarchy)' },
    { id: 'BR22', name: 'Base Term Success', description: 'Informational success confirmation' },
    { id: 'BR23', name: 'Hierarchy Terms', description: 'Hierarchy terms discouraged' },
    { id: 'BR24', name: 'Non-Exposure Hierarchy', description: 'Must be exposure hierarchy' },
    { id: 'BR25', name: 'Single Cardinality', description: 'One facet per category' },
    { id: 'BR27', name: 'Decimal OrdCode', description: 'Process creates new derivative' },
    { id: 'BR28', name: 'Reconstitution', description: 'No reconstitution on dehydrated' }
];

const VBA_RULES = [
    { id: 'VBA-1', name: 'Facet Structure', description: 'Facets must follow format Fxx.YYYYY' },
    { id: 'VBA-2', name: 'Implicit Facet Removal', description: 'Implicit facets are removed with warning' },
    { id: 'VBA-3', name: 'Descriptor Validation', description: 'All facet descriptors must exist' },
    { id: 'VBA-4', name: 'Single Cardinality', description: 'Certain facet groups allow only one instance' }
];

app.get('/api/rules', async (req, res) => {
    try {
        const validator = req.app.locals.foodex2Service?.validator;
        const catalog = validator ? validator.getRuleCatalog() : null;

        const severityLookup = (catalog?.business || []).reduce((acc, rule) => {
            acc[rule.id] = rule;
            return acc;
        }, {});

        const businessRules = BUSINESS_RULE_METADATA.map(rule => ({
            ...rule,
            severity: severityLookup[rule.id]?.severity || 'HIGH',
            textSeverity: severityLookup[rule.id]?.textSeverity || severityLookup[rule.id]?.severity || 'HIGH',
            trigger: severityLookup[rule.id]?.trigger || ''
        }));

        const knownRuleIds = new Set(BUSINESS_RULE_METADATA.map(rule => rule.id));
        const additionalRules = (catalog?.business || [])
            .filter(rule => !knownRuleIds.has(rule.id))
            .map(rule => ({
                id: rule.id,
                name: rule.id,
                description: rule.message,
                severity: rule.severity,
                textSeverity: rule.textSeverity,
                trigger: rule.trigger
            }));

        res.json({
            vba: VBA_RULES,
            business: businessRules.concat(additionalRules),
            softRules: catalog?.softRules || [],
            infoRules: catalog?.infoRules || [],
            hardRules: catalog?.hardRules || []
        });
    } catch (error) {
        console.error('Rules error:', error);
        res.status(500).json({
            error: 'Failed to get rules',
            message: error.message
        });
    }
});

app.get('/api/search', async (req, res) => {
    try {
        const { q, type = 'all', limit = 50 } = req.query;

        if (!q) {
            return res.status(400).json({
                error: 'Query parameter q is required'
            });
        }

        const results = await req.app.locals.foodex2Service.searchTerms(q, {
            type,
            limit: parseInt(limit)
        });

        res.json(results);
    } catch (error) {
        console.error('Search error:', error);
        res.status(500).json({
            error: 'Search failed',
            message: error.message
        });
    }
});

// Where a term sits in one hierarchy: path from the root, siblings, children
app.get('/api/term/:code/branch', async (req, res) => {
    try {
        const branch = await req.app.locals.foodex2Service.getTermBranch(req.params.code, {
            hierarchy: req.query.hierarchy,
            limit: req.query.limit,
            scopeNotes: req.query.scopeNotes
        });
        res.json(branch);
    } catch (error) {
        if (error.statusCode === 400 || error.statusCode === 404) {
            return res.status(error.statusCode).json({
                error: error.message,
                ...(error.hierarchies ? { hierarchies: error.hierarchies } : {})
            });
        }
        console.error('Term branch error:', error);
        res.status(500).json({
            error: 'Failed to get term branch',
            message: error.message
        });
    }
});

app.get('/api/term/:code', async (req, res) => {
    try {
        const { code } = req.params;
        const term = await req.app.locals.foodex2Service.getTermDetails(code);

        if (!term) {
            return res.status(404).json({
                error: 'Term not found'
            });
        }

        res.json(term);
    } catch (error) {
        console.error('Term details error:', error);
        res.status(500).json({
            error: 'Failed to get term details',
            message: error.message
        });
    }
});

app.get('/api/database/info', async (req, res) => {
    try {
        const db = req.app.locals.foodex2Service.db;

        // Get catalogue info (FoodEx2 version)
        const catalogue = await db.get(`
            SELECT code, name, version, last_update, status
            FROM catalogue
            WHERE code = 'MTX'
        `);

        // Get version statistics
        const versionStats = await db.all(`
            SELECT version, COUNT(*) as count
            FROM terms
            GROUP BY version
            ORDER BY version DESC
        `);

        // Get total counts
        const termCount = await db.get('SELECT COUNT(*) as count FROM terms');
        const hierarchyCount = await db.get('SELECT COUNT(*) as count FROM hierarchies');

        // Get latest release notes
        const recentUpdates = await db.all(`
            SELECT * FROM release_notes
            ORDER BY id DESC
            LIMIT 5
        `);

        res.json({
            catalogue: {
                code: catalogue?.code || 'Unknown',
                name: catalogue?.name || 'Unknown',
                version: catalogue?.version || 'Unknown',
                lastUpdate: catalogue?.last_update,
                status: catalogue?.status
            },
            statistics: {
                totalTerms: termCount.count,
                totalHierarchies: hierarchyCount.count,
                versionDistribution: versionStats
            },
            recentUpdates: recentUpdates
        });
    } catch (error) {
        console.error('Database info error:', error);
        res.status(500).json({
            error: 'Failed to get database info',
            message: error.message
        });
    }
});

app.get('/api/health', async (req, res) => {
    try {
        // Check database connection
        await req.app.locals.foodex2Service.db.get('SELECT 1');

        res.json({
            status: 'healthy',
            service: 'FoodEx2 Validator',
            version: '2.0.0',
            implementation: 'Complete ICT validation logic',
            rules: {
                vba: 'Structural validation implemented',
                business: '31 business rules implemented',
                soft: '9 soft rules implemented'
            }
        });
    } catch (error) {
        res.status(503).json({
            status: 'unhealthy',
            error: error.message
        });
    }
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({
        error: 'Internal server error',
        message: err.message
    });
});

// Start server
async function startServer() {
    try {
        console.log('Initializing FoodEx2 validation service...');
        app.locals.foodex2Service = await initializeService();
        
        app.listen(PORT, () => {
            console.log(`FoodEx2 validation service (ICT implementation) running on port ${PORT}`);
            console.log(`API available at http://localhost:${PORT}/api`);
            console.log('\nImplemented validation:');
            console.log('- VBA structural validation');
            console.log('- Active business rules (BR26 remains dormant)');
            console.log('- Complete ICT compatibility');
        });

        // Graceful shutdown
        process.on('SIGTERM', shutdown);
        process.on('SIGINT', shutdown);

        async function shutdown() {
            console.log('\nShutting down gracefully...');
            if (app.locals.foodex2Service) {
                await app.locals.foodex2Service.close();
            }
            process.exit(0);
        }
    } catch (error) {
        console.error('Failed to start server:', error);
        process.exit(1);
    }
}

// Importing the app for API tests must not start a production listener.
if (require.main === module) {
    startServer();
}

module.exports = app;
