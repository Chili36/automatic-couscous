# FoodEx2 Validator

A comprehensive validation service for EFSA's FoodEx2 food classification and description system. This tool validates FoodEx2 codes, provides term search functionality, and offers both API and web interfaces for food classification validation.

## Overview

FoodEx2 is the European Food Safety Authority's (EFSA) standardized food classification and description system. It uses a hierarchical system with facets to describe foods in detail. This validator ensures that FoodEx2 codes conform to the official MTX catalogue standards.

### FoodEx2 Code Format
```
BASE#F01.DESC1$F02.DESC2$F03.DESC3
```
- **BASE**: Base term code (e.g., A01DJ for "Apples")
- **Facets**: F01-F33 representing different characteristics
- **Descriptors**: Terms from specific hierarchies that describe the facet

Example: `A01DJ#F28.A07GH$F01.A05YG` = "Apples, poached, from apple plant"

## Features

- ✅ **Full code validation** against MTX v17.2 catalogue
- 🔍 **Term search** with fuzzy matching
- 📊 **Hierarchy navigation** for exploring food classifications
- 🏷️ **Facet validation** with valid descriptor lookup
- 🌐 **REST API** for integration with other systems
- 💻 **Web interface** for interactive validation
- 📄 **CSV/Excel export** for validation results
- ⚖️ **Soft rule awareness** that separates critical issues from informational warnings
- 🗄️ **SQLite database** with 31,705 official terms
- 📋 **All 31 business rules** (BR01-BR31) from the original ICT

## Recent updates

### MTX 17.2 catalogue (2026-07-30)

EFSA published MTX 17.2 as a PUBLISHED MINOR release on 2026-07-14. The validator's SQLite database, UI label, and metadata are now on 17.2 (31,705 terms; +15 net new terms, 310 terms tagged for this version). Validation behaviour is unchanged; this is a data refresh against the official catalogue.

### MTX 17.1 catalogue (2026-06-07)

EFSA published MTX 17.1 as a PUBLISHED MINOR release on 2026-04-28. The validator's SQLite database, UI label, and metadata are now on 17.1 (31,690 terms; +410 terms tagged for this version). Validation behaviour is unchanged; this is a data refresh against the official catalogue.

### BR13 corrected to use ICT's exact 7-code list

BR13 ("physical state on raw commodity") previously used a hardcoded 5-code list of placeholder data (`A0C0D` … `A0C0H`) that — on inspection — turned out to be F28 process codes, not F03 physical-state codes at all. The check effectively never fired against any real F03 facet, so domain-obvious cases like turmeric+powder slipped through.

The current implementation uses the exact 7-code list extracted from ICT's `business_rules/TermRules.class` method `isForbiddenPhysicalState`: `A06JD` (Powder), `A06JE` (coarse paste / minced), `A06JF` (Paste), `A06JG` (Puree-type), `A07Y2` (Fine powder), `A07Y3` (Coarse powder), `A07Y4` (Fine paste). All seven describe forms of physical disintegration; other F03 descriptors (Solid, Liquid, Whole/unsplit, etc.) describe form without disintegration and remain permitted on raw commodities, matching stock ICT exactly.

See `BUSINESS-RULES.md` § BR13 for the full list and rationale.

### BR19 is a soft warning, not a block

BR19 fires when a process that creates a derivative is put on a raw commodity, for example `A000L#F28.A07LG` (cereal grains + flaking), where the derivative `A04QY` Cereal flakes and similar exists. ICT gives BR19 severity `ERROR`, and until December 2026 this validator did the same and refused the code.

BR19 and `BR19+` are now `LOW`: the code validates, and the warning asks the coder to check whether a derivative base term should be used instead. The code is still refused if another blocking rule fires.

Why it changed: EFSA's own documents disagree on this rule.

- **EFSA's FoodEx2 guidance supports the block.** "An RPC derivative/ingredient base term should be chosen in all cases where a product is obtained from a raw commodity using one of the processes that creates a new derivative/ingredient nature" (FoodEx2 revision 2, EFSA Supporting Publication 2015:EN-804, section 5.4.2). Section 5.14.4 calls building from a raw commodity plus such a process "one of the most common mistakes". ICT's `ERROR` follows this.
- **EFSA's chemical monitoring reporting guidance prints a code that BR19 refuses.** Its sampMatCode examples (2025 and 2026 data collections) include `A0D9D#F28.A07KG` (dry camomile flowers). A data provider following that guidance was refused.

As long as EFSA's reporting guidance gives that example, the validator warns instead of refusing. When the example is corrected, BR19 should go back to `ERROR`.

What a soft warning means for you: treat it as a prompt to look for the derivative term, not as a verdict that the code is fine. In most cases the derivative exists and is the better code.

EFSA's `data/warningMessages.txt` is left unchanged; the override is in `server/validators/data-loader.js`. Set `STRICT_ICT_PARITY=1` to get ICT's `ERROR` back. Full reasoning: `BUSINESS-RULES.md` § Known Divergences from ICT, and issue #40.

### BR19 extension layer for groups EFSA hasn't yet updated

ICT's BR19 ("forbidden processes on raw commodities") reads from `data/BR_Data.csv` — a data file in `openefsa/catalogue-browser` that was last updated on 2020-05-20 and covers 30 root groups. MTX has gone through several releases since (we're on 17.2), and many root groups added in that time aren't yet represented. A concrete case: drying turmeric (`A01AC#F28.A07KG`) produces a derivative, but A0CGZ (Turmeric roots and similar) has no row in BR_Data.csv, so stock ICT cannot flag it.

The validator now ships an additive companion file `data/BR_Data.extension.csv` for these gaps. Extension rows use the same format as the EFSA file plus two transparency columns (`RATIONALE` and `ADDED`) so every addition documents why it's there with a parallel to an existing EFSA row. Firings from extension rows use the rule label **`BR19+`** so it's transparent in API responses, exports, and the UI which warnings came from the official ICT data and which from the local extension. EFSA rows always win over extension rows on the same `(root group, process)` pair.

Set `STRICT_ICT_PARITY=1` in the environment to disable the extension entirely, give BR19 ICT's `ERROR` severity, and behave exactly like stock ICT — useful when you need to confirm behaviour against the official tool.

Contributions back to `openefsa/catalogue-browser` are welcomed: local extension is a workaround, upstream is the long-term home for these rules. See `BUSINESS-RULES.md` § BR19 Extension Layer for the full description, the schema, and how to add new rows.

### BR → ICT method mapping documented

`BUSINESS-RULES.md` now includes a per-rule table mapping each BR number to the ICT Java method that owns the check (e.g. BR19 → `checkFpForRawCommodity`), plus a "Known Divergences" section calling out three rules where the faithful-to-ICT implementation has subtle gaps worth being explicit about (BR13's hidden 7-code subset, BR19's stale data, BR26's commented-out check in observed ICT source). This gives future audits a single reference point.

## Quick Start

1. Run the setup script (first time only):
```bash
./setup.sh
```

2. Start the application:
```bash
./start.sh
```

3. Open your browser:
   - Frontend: http://localhost:5178
   - Backend API: http://localhost:5001

## Installation

### Prerequisites
- Node.js (v14 or higher)
- Python 3.7+ (for database management scripts)

### Detailed Setup

1. Clone the repository:
```bash
git clone https://github.com/YOUR_USERNAME/foodex2-validator.git
cd foodex2-validator
```

2. Install dependencies:
```bash
npm install
```

3. Set up the database (if not already present):
```bash
cd scripts
python import_mtx_to_sqlite.py
cd ..
```

4. Start the server:
```bash
npm start
# Or use the provided scripts:
./start-backend.sh  # Backend only
./start-frontend.sh # Frontend only
```

## API Endpoints

### Validate Single Code
```bash
POST /api/validate
Content-Type: application/json

{
  "code": "A0EZJ#F28.A07KS",
  "targetHierarchy": "expo"
}
```

`targetHierarchy` is optional and defaults to `report`, the Reporting
hierarchy, which is also the one EFSA's ICT uses. It names the hierarchy the
code is meant for: `report` for chemical monitoring data, `expo` for food
consumption data, or another base hierarchy such as `feed`. An unknown value
returns 400.

The base term must be reportable in that hierarchy. BR08 refuses a term that
is not reportable there, and BR21 refuses a term that is dismissed there (see
`BUSINESS-RULES.md`). The response's `targetHierarchy` gives the hierarchy
that was checked (`code`, `label`), whether the caller asked for it
(`requested`), and which of `report` and `expo` the base term is reportable
in (`baseTermReportableIn`). The batch and export endpoints accept the same
field. The web page shows the hierarchy above the input and above the results.

### Validate Batch
```bash
POST /api/validate/batch
Content-Type: application/json

{
  "codes": ["A0EZJ#F28.A07KS", "A000J", "A0B6F#F01.A0EXJ"]
}
```

### Export Validation Results
```bash
POST /api/validate/export
Content-Type: application/json

{
  "codes": ["A0EZJ#F28.A07KS", "A000J"],
  "format": "csv" # or "xlsx"
}
```

Returns a downloadable CSV (default) or Excel file containing validation outcomes, cleaned codes, interpreted descriptions, and aggregated warnings for each code, including separate columns for soft-rule warnings and informational guidance.

### Search for Terms
```bash
GET /api/search?q=apple&limit=10
```

### Get Facet Descriptors
```bash
GET /api/facets/F28/descriptors
```

### Get Term Details
```bash
GET /api/term/A01DJ
```

Each entry in `hierarchies` gives the term's parent in that hierarchy as `parent_code` and `parent_name` (`parent_name` is `null` at the top level, where `parent_code` is `root`).

### Walk the Hierarchy
```bash
GET /api/term/A04PX/branch
GET /api/term/A04PX/branch?hierarchy=expo
GET /api/term/A07SE/branch?hierarchy=F21&scopeNotes=true
```

Returns where a term sits in one hierarchy:

- `term`: the term itself
- `path`: its ancestors, from the top level down to its parent (empty for a top-level term)
- `siblings`: the other children of its parent
- `children`: its direct children

Every entry has `code`, `name`, `type`, `detailLevel`, `reportable` (in that hierarchy), `deprecated` and `childCount`, so a caller can tell a leaf from a group without another call.

| Parameter | Meaning |
|---|---|
| `hierarchy` | A hierarchy code (`report`, `expo`, `feed`, `packmat`, `master`, ...) or a facet group (`F19`). Default: `report`. |
| `limit` | The most siblings and the most children to return. Default 100, at most 500. `total` and `truncated` say when a list was cut. |
| `scopeNotes` | `true` adds `scopeNote` to every entry. |

Errors: an unknown hierarchy or a bad `limit` gives 400. An unknown term gives 404. A term that is not in the hierarchy also gives 404, and the response lists the hierarchies it is in under `hierarchies`. A facet descriptor is not in `report`, so name its hierarchy or facet group.

### Get Database Information
```bash
GET /api/database/info
```

Returns:
- Catalogue metadata (version, last update, status)
- Total term and hierarchy counts
- Version distribution across all terms
- Recent update history from release notes

### Health Check
```bash
GET /api/health
```

Returns service status and implementation details

### Get Rules Info
```bash
GET /api/rules
```

Returns metadata for all implemented rules. The response now includes
categorised business rules, including dedicated `softRules` (LOW severity)
and `infoRules` (NONE severity) collections so clients can surface
non-blocking guidance separately from critical validation errors.

## Business Rules Implementation

The validator implements all 31 business rules from the ICT, plus context-specific and domain-specific rules for special circumstances:
- [Context-Specific Rules](docs/CONTEXT_SPECIFIC_RULES.md) - Rules based on analysis type and substances
- [Domain-Specific Rules](docs/DOMAIN_SPECIFIC_RULES.md) - Mandatory facets for VMPR, additives, and contaminants monitoring

### ERROR Rules (Code Invalid)
- **BR17**: Facets as base terms forbidden
- **BR20**: Deprecated terms cannot be used
- **BR21**: Dismissed terms cannot be used
- **BR25**: Single cardinality violation (multiple facets in single-cardinality groups)
- **BR29**: Structure format errors
- **BR30**: Non-existent facet category
- **BR31**: Facet not valid for category

### HIGH Severity Warnings
- **BR01**: Source commodity validation for raw terms
- **BR03-BR04**: No source facets in composite foods
- **BR05-BR07**: Derivative source restrictions
- **BR08**: Non-reportable terms check
- **BR13**: Physical state creates derivatives
- **BR14**: ICT/DCF specific rule
- **BR16**: Process detail level check
- **BR24**: Hierarchy term outside exposure hierarchy
- **BR26**: Mutually exclusive processes
- **BR27**: Decimal ordcode conflicts
- **BR28**: Reconstitution restrictions

### LOW Severity Warnings
- **BR10**: Non-specific terms warning
- **BR11**: Generic process terms warning
- **BR12**: Ingredient facet usage
- **BR15**: DCF specific rule
- **BR19**: Process on a raw commodity that creates a derivative (`ERROR` in ICT; see [BR19 is a soft warning](#br19-is-a-soft-warning-not-a-block))
- **BR23**: Hierarchy term as base term

### NONE Severity (Informational)
- **BR22**: Base term successfully added

## Database Structure

The validator uses an SQLite database (`data/mtx.db`) containing:

- **31,705 terms** - All FoodEx2 food items (MTX v17.2)
- **39 hierarchies** - Classification structures
- **51 attributes** - Facets for describing food characteristics
- **88,880 relationships** - Term-hierarchy mappings

### Key Tables
- `terms` - Main term definitions with version tracking
- `hierarchies` - Classification hierarchies
- `attributes` - Facet definitions
- `term_hierarchies` - Many-to-many relationships
- `catalogue` - MTX catalogue metadata and version info
- `release_notes` - Version history and update tracking
- `business_rules`, `forbidden_processes` - legacy tables from an earlier pipeline, not read by the validator (rules load from `data/BR_Data.csv` and `data/warningMessages.txt` at startup)

### Database Version Information

Check the current database version:
```bash
curl http://localhost:5001/api/database/info
```

Response includes:
- **Catalogue version** (e.g., MTX v17.2)
- **Total terms** and hierarchies
- **Version distribution** across all terms
- **Recent updates** from release notes

### Updating the Database

The database is based on the official MTX catalogue from EFSA. To update:

1. **Download the latest MTX catalogue** from EFSA:
   - Official source: [EFSA Knowledge Junction](https://zenodo.org/communities/efsa-kj/)
   - Look for "MTX" or "FoodEx2" catalogue releases

2. **Place the Excel file** in the `data/` directory:
   ```bash
   mv MTX_<version>.xlsx data/
   ```

3. **Run the import script**:
   ```bash
   python3 scripts/import_mtx_to_sqlite.py data/MTX_<version>.xlsx
   ```

4. **Restart the server** to load the new database:
   ```bash
   npm run pm2:restart
   # or
   ./start.sh
   ```

5. **Verify the update**:
   ```bash
   curl http://localhost:5001/api/database/info | jq '.catalogue'
   ```

**Note**: The current database (v17.2) contains terms spanning versions 3.0 through 17.2, with most terms (66%) from version 8.9. Version 17.2 tagged 310 new/updated terms (+15 net new).

## Project Structure

```
foodex2-validator/
├── server/
│   ├── index.js           # Express server
│   ├── validator.js       # Core validation logic
│   └── setup-database.js  # Database initialization
├── client/
│   └── index.html         # Web interface
├── src/                   # Additional source code
│   ├── api/              # REST API routes
│   ├── validators/       # Validation logic
│   ├── services/         # Business logic
│   └── utils/            # Helper functions
├── public/               # Web interface static files
├── data/
│   ├── mtx.db           # SQLite database
│   ├── MTX_17.2.xlsx    # Source catalogue
│   ├── BR_Data.csv      # Forbidden processes
│   ├── warningMessages.txt # Rule definitions
│   └── warningColors.txt   # UI colors
├── scripts/              # Python utilities
│   ├── import_mtx_to_sqlite.py
│   ├── query_mtx_database.py
│   ├── foodex2_validator_queries.py
│   └── examine_excel.py
├── tests/                # Test files
└── package.json
```

## Command Line Interface

```bash
# Validate a code
node cli.js validate "A01DJ#F28.A07GH"

# Search for terms
node cli.js search "apple"

# Import Excel file
node cli.js import catalogue.xlsx
```

## Development

### 🤖 Software Agents Collaboration

This project serves as a real-world demonstration of software coding agents' capabilities. As a proponent of AI-assisted development, I'm "dogfooding" my own claims about the effectiveness of software agents by using them extensively in this project's development.

**Contributing Agents:**
- **Claude (Anthropic)** - Primary development, architecture, and validation logic implementation
- **OpenAI Codex** - API normalization and payload structure improvements (PR #3)
- **Gemini** - Code review and alignment verification with EFSA standards

Each agent ideally signs their contributions with their identity when possible, though some platforms (like OpenAI Codex) may not always include attribution in commits. This transparent approach demonstrates that production-quality software can be effectively developed through human-AI collaboration.

The success of this validator - with its complex business rules and strict compliance requirements - serves as a practical demonstration of what can be achieved through human-AI collaboration when properly directed.

### Running tests
```bash
npm test
```

### Development mode with hot reload
```bash
npm run dev
```

### Building for production
```bash
npm run build
```

## Python Scripts

The `scripts/` folder contains utilities for database management:

- `import_mtx_to_sqlite.py` - Import MTX Excel catalogue to SQLite
- `query_mtx_database.py` - Example queries and demonstrations
- `foodex2_validator_queries.py` - Validation logic implementations
- `examine_excel.py` - Analyze Excel structure

## Extending the Validator

To add more validation rules:

1. Add the rule definition to `data/warningMessages.txt`
2. Implement the check in `server/validator.js`
3. Add the rule code to the appropriate validation method
4. Update tests to cover the new rule

## Example Codes for Testing

- Valid base term: `A0EZJ` (Apple)
- With single facet: `A0EZJ#F28.A07KS` (Apple with process)
- Multiple facets: `A0B6F#F01.A0EXJ$F28.A07KS`
- Invalid structure: `INVALID`
- Deprecated term: Check BR20-BR21 rules

## MTX Catalogue Information

- **Version**: 17.2
- **Status**: PUBLISHED MINOR
- **Terms**: 31,705
- **Last Update**: 2026-07-14 (see release notes in database)

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

Copyright (c) 2025-2026 David Foster. Licensed under the [EUPL-1.2](LICENSE).
See [NOTICE](NOTICE) for the EFSA material this project includes and its terms.

## Acknowledgments

- European Food Safety Authority (EFSA) for the FoodEx2 system
- Original ICT (Interpreting and Checking Tool) developers
- Original catalogue browser project contributors

## Related Projects

- [EFSA Catalogue Browser](https://github.com/openefsa/catalogue-browser) - Desktop application for browsing EFSA catalogues
- [EFSA Data Collection Framework](https://www.efsa.europa.eu/en/data/data-collection) - Official EFSA data collection system

## Support

For issues and questions, please use the GitHub issue tracker.
