import './style.css'
import axios from 'axios'

// API client
const api = axios.create({
  baseURL: '/api'
})

// App state
let currentResults = []
let currentFilter = 'all'
let currentStatistics = null
let lastValidation = null

// Only the latest request may update the results. A slower, older response
// (for example for the hierarchy selected before a change) is dropped.
let latestRequest = 0

function beginRequest() {
  showLoading()
  return ++latestRequest
}

function isLatestRequest(request) {
  return request === latestRequest
}

// Target hierarchies: the hierarchy a code is checked against depends on what
// the data is for. Reporting is the default (and the one EFSA's ICT uses).
const DEFAULT_HIERARCHY = 'report'
const targetHierarchies = {
  report: { label: 'Reporting hierarchy', use: 'chemical monitoring data' },
  expo: { label: 'Exposure hierarchy', use: 'food consumption data' }
}

function getTargetHierarchy() {
  const checked = document.querySelector('input[name="target-hierarchy"]:checked')
  return checked ? checked.value : DEFAULT_HIERARCHY
}

function describeHierarchy(code, label) {
  const known = targetHierarchies[code]
  return {
    label: known ? known.label : (label || code),
    use: known ? known.use : ''
  }
}

function updateHierarchyNote() {
  const picker = document.getElementById('hierarchy-picker')
  const note = document.getElementById('hierarchy-note')
  const isDefault = getTargetHierarchy() === DEFAULT_HIERARCHY
  picker.classList.toggle('non-default', !isDefault)
  note.textContent = isDefault
    ? 'Codes are checked against the Reporting hierarchy unless you choose Exposure. ' +
      'The base term must be reportable in the hierarchy you check against.'
    : 'You are checking against the Exposure hierarchy, not the default. ' +
      'Terms that are only reportable in the Reporting hierarchy, such as feed terms, are refused.'
}

// Banner above the results: which hierarchy the shown results were checked against
function renderHierarchyBanner() {
  const checked = currentResults.find(r => r.targetHierarchy)?.targetHierarchy
  if (!checked) return ''
  const { label, use } = describeHierarchy(checked.code, checked.label)
  const isDefault = checked.code === DEFAULT_HIERARCHY
  return `
    <div class="hierarchy-banner ${isDefault ? '' : 'non-default'}" role="status">
      <span>Checked against the <strong>${escapeHtml(label)}</strong>${use ? ` (${escapeHtml(use)})` : ''}</span>
      <span class="hierarchy-tag">${isDefault ? 'Default' : 'Not the default'}</span>
    </div>
  `
}

// Hint on a refused base term that is reportable in the other hierarchy
function renderHierarchyHint(result) {
  const checked = result.targetHierarchy
  if (!checked || !result.baseTerm) return ''
  const refused = (result.warnings || []).some(w => w.rule === 'BR08' || w.rule === 'BR21')
  if (!refused) return ''
  const other = (checked.baseTermReportableIn || []).find(code => code !== checked.code)
  if (!other || !targetHierarchies[other]) return ''
  const { label, use } = describeHierarchy(other)
  return `
    <div class="hierarchy-hint">
      <span>${escapeHtml(result.baseTerm.code)} is reportable in the ${escapeHtml(label)}, used for ${escapeHtml(use)}.</span>
      <button type="button" class="btn-link" data-switch-hierarchy="${other}">Check against the ${escapeHtml(label)}</button>
    </div>
  `
}

// Term type descriptions
const termTypeDescriptions = {
  'r': 'Raw commodity (unprocessed food)',
  'd': 'Derivative (processed from raw)',
  'c': 'Composite/Aggregated (food group)',
  's': 'Simple composite (simple mixed food)',
  'f': 'Facet descriptor (not base term)',
  'g': 'Generic/Group term',
  'h': 'Hierarchy term',
  'n': 'Non-specific term'
}

// Get readable term type description
function getTermTypeDescription(type) {
  return termTypeDescriptions[type] || type
}

// Escape HTML to prevent rendering issues
function escapeHtml(text) {
  const div = document.createElement('div')
  div.textContent = text
  return div.innerHTML
}

function categorizeResultWarnings(result) {
  const allWarnings = Array.isArray(result.warnings) ? result.warnings : []
  const hardWarnings = Array.isArray(result.hardWarnings)
    ? result.hardWarnings
    : allWarnings.filter(w => ['ERROR', 'HIGH'].includes((w.severity || '').toUpperCase()))
  const softWarnings = Array.isArray(result.softWarnings)
    ? result.softWarnings
    : allWarnings.filter(w => (w.severity || '').toUpperCase() === 'LOW')
  const infoWarnings = Array.isArray(result.infoWarnings)
    ? result.infoWarnings
    : allWarnings.filter(w => (w.severity || '').toUpperCase() === 'NONE')

  return { hardWarnings, softWarnings, infoWarnings }
}

function renderWarning(warning) {
  const severity = (warning.severity || 'low').toLowerCase()
  const ruleLabel = warning.rule || warning.type || 'RULE'
  return `
    <div class="warning ${severity}">
      <span class="warning-rule">${ruleLabel}</span>
      <span class="warning-message">${warning.message}</span>
      ${warning.additionalInfo ? `<div class="warning-info">${warning.additionalInfo}</div>` : ''}
    </div>
  `
}

function renderWarningGroup(title, warnings, emptyMessage, groupClass = '') {
  const baseClass = `warning-group ${groupClass}`.trim()

  if (!warnings || warnings.length === 0) {
    return `
      <div class="${baseClass} empty">
        <h5>${title}</h5>
        <div class="no-warnings">${emptyMessage}</div>
      </div>
    `
  }

  return `
    <div class="${baseClass}">
      <h5>${title}</h5>
      ${warnings.map(renderWarning).join('')}
    </div>
  `
}

function renderWarningsSection(result) {
  const { hardWarnings, softWarnings, infoWarnings } = categorizeResultWarnings(result)

  const sections = [
    renderWarningGroup('Critical issues', hardWarnings, '✓ No critical issues', 'critical'),
    renderWarningGroup('Soft rule warnings', softWarnings, 'No soft rule warnings', 'soft')
  ]

  if (infoWarnings.length > 0) {
    sections.push(renderWarningGroup('Informational messages', infoWarnings, '', 'info'))
  }

  return sections.join('')
}

// Initialize app
function initApp() {
  const app = document.getElementById('app')
  app.innerHTML = `
    <div class="container">
      <header>
        <h1>FoodEx2 Code Validator</h1>
        <p class="subtitle">Validate FoodEx2 codes against MTX catalogue v17.2</p>
      </header>

      <main>
        <section class="input-section">
          <div class="tabs">
            <button class="tab active" data-tab="single">Single Validation</button>
            <button class="tab" data-tab="batch">Batch Validation</button>
            <button class="tab" data-tab="search">Search/Lookup</button>
          </div>

          <fieldset class="hierarchy-picker" id="hierarchy-picker">
            <legend>Check codes against</legend>
            <div class="hierarchy-options">
              <label class="hierarchy-option">
                <input type="radio" name="target-hierarchy" value="report" checked>
                <span class="hierarchy-option-text">
                  <span class="hierarchy-name">Reporting hierarchy <span class="hierarchy-tag">Default</span></span>
                  <span class="hierarchy-use">Chemical monitoring data</span>
                </span>
              </label>
              <label class="hierarchy-option">
                <input type="radio" name="target-hierarchy" value="expo">
                <span class="hierarchy-option-text">
                  <span class="hierarchy-name">Exposure hierarchy</span>
                  <span class="hierarchy-use">Food consumption data</span>
                </span>
              </label>
            </div>
            <p class="hierarchy-note" id="hierarchy-note"></p>
          </fieldset>

          <div class="tab-content active" id="single-tab">
            <div class="input-group">
              <label for="single-code">Enter FoodEx2 Code</label>
              <input
                type="text"
                id="single-code"
                placeholder="e.g., A0B9Z#F28.A07JS"
                autocomplete="off"
              >
              <button class="btn-primary" id="validate-single">Validate</button>
            </div>
          </div>

          <div class="tab-content" id="batch-tab">
            <div class="input-group">
              <label for="batch-codes">Enter Codes (one per line)</label>
              <textarea
                id="batch-codes"
                rows="6"
                placeholder="A0B9Z\nA0EZS\nA0BXM#F28.A07JS"
              ></textarea>
              <button class="btn-primary" id="validate-batch">Validate All</button>
            </div>
          </div>

          <div class="tab-content" id="search-tab">
            <div class="input-group">
              <label for="lookup-code">Lookup by Code</label>
              <input
                type="text"
                id="lookup-code"
                placeholder="e.g., A0B9Z"
                autocomplete="off"
              >
              <button class="btn-primary" id="lookup-btn">Lookup</button>
            </div>
            <div class="input-group">
              <label for="search-text">Search by Text</label>
              <input
                type="text"
                id="search-text"
                placeholder="e.g., apple"
                autocomplete="off"
              >
              <button class="btn-primary" id="search-btn">Search</button>
            </div>
          </div>
        </section>

        <section id="results" class="results-section" style="display: none;">
          <div class="results-header">
            <h2>Validation Results</h2>
            <div class="results-controls">
              <div class="filter-controls">
                <label for="result-filter">Filter:</label>
                <select id="result-filter" aria-label="Filter results">
                  <option value="all">Show All</option>
                  <option value="invalid">Invalid Only</option>
                  <option value="valid">Valid Only</option>
                  <option value="error">ERROR Severity</option>
                  <option value="high">HIGH Severity</option>
                  <option value="low">LOW Warnings</option>
                </select>
              </div>
              <div class="export-controls">
                <select id="export-format" aria-label="Select export format">
                  <option value="csv">CSV</option>
                  <option value="xlsx">Excel (.xlsx)</option>
                </select>
                <button class="btn-secondary" id="download-results" disabled title="Download validation results">
                  Download
                </button>
              </div>
            </div>
          </div>
          <div id="results-content"></div>
        </section>
      </main>

      <footer>
        <div class="resources">
          <h3>FoodEx2 Resources</h3>
          <div class="resource-links">
            <a href="https://www.efsa.europa.eu/en/data/data-standardisation" target="_blank" rel="noopener noreferrer" class="resource-link">
              <span>📊</span> EFSA FoodEx2 Data Standardisation
            </a>
            <a href="https://github.com/openefsa/catalogue-browser/wiki" target="_blank" rel="noopener noreferrer" class="resource-link">
              <span>🔍</span> EFSA Catalogue Browser (GitHub)
            </a>
          </div>
        </div>
        <p>Backend: <a href="http://localhost:5001/api/health" target="_blank">API Status</a> |
           <a href="http://localhost:5001/api/rules" target="_blank">View Rules</a></p>
      </footer>
    </div>
  `

  setupEventListeners()
}

// Setup event listeners
function setupEventListeners() {
  // Tab switching
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', (e) => {
      switchTab(e.target.dataset.tab)
    })
  })

  // Validation buttons
  document.getElementById('validate-single').addEventListener('click', validateSingle)
  document.getElementById('validate-batch').addEventListener('click', validateBatch)
  document.getElementById('download-results').addEventListener('click', downloadResults)

  // Target hierarchy: changing it re-runs the last validation, so the results
  // on the page always match the selected hierarchy
  document.querySelectorAll('input[name="target-hierarchy"]').forEach(radio => {
    radio.addEventListener('change', () => {
      updateHierarchyNote()
      if (lastValidation) lastValidation()
    })
  })
  updateHierarchyNote()

  // "Check against the other hierarchy" buttons inside results
  document.getElementById('results-content').addEventListener('click', (e) => {
    const button = e.target.closest('[data-switch-hierarchy]')
    if (!button) return
    const radio = document.querySelector(
      `input[name="target-hierarchy"][value="${button.dataset.switchHierarchy}"]`
    )
    if (!radio) return
    radio.checked = true
    radio.dispatchEvent(new Event('change'))
  })

  // Search/Lookup buttons
  document.getElementById('lookup-btn').addEventListener('click', lookupCode)
  document.getElementById('search-btn').addEventListener('click', searchText)

  // Filter dropdown
  document.getElementById('result-filter').addEventListener('change', (e) => {
    currentFilter = e.target.value
    applyFilter()
  })

  // Enter key for single validation
  document.getElementById('single-code').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') validateSingle()
  })

  // Enter key for lookup
  document.getElementById('lookup-code').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') lookupCode()
  })

  // Enter key for search
  document.getElementById('search-text').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') searchText()
  })
}

// Switch tabs
function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === tabName)
  })
  document.querySelectorAll('.tab-content').forEach(c => {
    c.classList.toggle('active', c.id === `${tabName}-tab`)
  })
  // The target hierarchy applies to validation only, not to search/lookup
  document.getElementById('hierarchy-picker').hidden = tabName === 'search'
}

// Validate single code
async function validateSingle() {
  const code = document.getElementById('single-code').value.trim()
  if (!code) {
    showError('Please enter a code to validate')
    return
  }

  const request = beginRequest()

  try {
    lastValidation = validateSingle
    const response = await api.post('/validate', { code, targetHierarchy: getTargetHierarchy() })
    if (!isLatestRequest(request)) return
    displayResults([response.data])
  } catch (error) {
    if (!isLatestRequest(request)) return
    showError(error.response?.data?.error || error.message)
  }
}

// Validate batch
async function validateBatch() {
  const codesText = document.getElementById('batch-codes').value.trim()
  if (!codesText) {
    showError('Please enter codes to validate')
    return
  }

  const codes = codesText.split('\n').map(c => c.trim()).filter(c => c)

  const request = beginRequest()

  try {
    lastValidation = validateBatch
    const response = await api.post('/validate/batch', { codes, targetHierarchy: getTargetHierarchy() })
    if (!isLatestRequest(request)) return
    displayResults(response.data.results, response.data.statistics)
  } catch (error) {
    if (!isLatestRequest(request)) return
    showError(error.response?.data?.error || error.message)
  }
}

// Lookup code
async function lookupCode() {
  const code = document.getElementById('lookup-code').value.trim()
  if (!code) {
    showError('Please enter a code to lookup')
    return
  }

  const request = beginRequest()

  try {
    const response = await api.get(`/term/${encodeURIComponent(code)}`)
    if (!isLatestRequest(request)) return
    displaySearchResults([response.data])
  } catch (error) {
    if (!isLatestRequest(request)) return
    showError(error.response?.data?.error || error.message)
  }
}

// Search text
async function searchText() {
  const query = document.getElementById('search-text').value.trim()
  if (!query) {
    showError('Please enter a search term')
    return
  }

  const request = beginRequest()

  try {
    const response = await api.get(`/search?q=${encodeURIComponent(query)}`)
    if (!isLatestRequest(request)) return
    if (response.data && response.data.length > 0) {
      displaySearchResults(response.data)
    } else {
      showError('No results found')
    }
  } catch (error) {
    if (!isLatestRequest(request)) return
    showError(error.response?.data?.error || error.message)
  }
}

// Display results
function displayResults(results, statistics = null) {
  const safeResults = Array.isArray(results) ? results : []
  currentResults = safeResults
  currentStatistics = statistics
  currentFilter = 'all' // Reset filter when new results come in
  document.getElementById('result-filter').value = 'all'

  renderResults()
}

// Display search/lookup results
function displaySearchResults(results) {
  const resultsSection = document.getElementById('results')
  const content = document.getElementById('results-content')

  currentResults = []
  currentStatistics = null
  updateExportState()

  resultsSection.style.display = 'block'

  content.innerHTML = `
    <div class="search-results-header">
      <h3>Found ${results.length} result${results.length !== 1 ? 's' : ''}</h3>
    </div>
    ${results.map((term) => `
      <div class="result-item search-result">
        <div class="result-header">
          <h3 class="code">${escapeHtml(term.code)}</h3>
          ${term.matchedIn ? `<span class="match-badge">${term.matchedIn === 'code' ? 'Code match' : 'Name match'}</span>` : ''}
        </div>
        <div class="term-info">
          <div class="info-row">
            <span class="label">Name:</span>
            <span>${escapeHtml(term.name)}</span>
          </div>
          <div class="info-row">
            <span class="label">Type:</span>
            <span title="${term.type}">${getTermTypeDescription(term.type)}</span>
          </div>
          ${term.scopeNote ? `
            <div class="info-row">
              <span class="label">Scope Note:</span>
              <span>${escapeHtml(term.scopeNote)}</span>
            </div>
          ` : ''}
          ${term.facetGroups && term.facetGroups.length > 0 ? `
            <div class="info-row">
              <span class="label">${term.type === 'f' ? 'Facet Group:' : 'Usable as facet:'}</span>
              <span>${term.facetGroups.map(g => `<span class="facet-tag">${escapeHtml(g.code)} – ${escapeHtml(g.label)}</span>`).join(' ')}</span>
            </div>
          ` : ''}
          ${term.implicitFacets && term.implicitFacets.length > 0 ? `
            <div class="info-row">
              <span class="label">Implicit Facets:</span>
              <span>${term.implicitFacets.map(f => `<span class="facet-tag">${escapeHtml(f.facetCode)} – ${escapeHtml(f.descriptor)}</span>`).join(' ')}</span>
            </div>
          ` : ''}
        </div>
      </div>
    `).join('')}
  `

  resultsSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

// Apply filter and re-render
function applyFilter() {
  renderResults()
}

// Get filtered results based on current filter
function getFilteredResults() {
  if (!currentResults || currentFilter === 'all') {
    return currentResults
  }

  return currentResults.filter(result => {
    switch (currentFilter) {
      case 'invalid':
        return !result.valid
      case 'valid':
        return result.valid
      case 'error':
        return result.warnings?.some(w => w.severity === 'ERROR')
      case 'high':
        return result.warnings?.some(w => w.severity === 'HIGH')
      case 'low':
        return result.warnings?.some(w => w.severity === 'LOW')
      default:
        return true
    }
  })
}

// Render results with current filter
function renderResults() {
  const resultsSection = document.getElementById('results')
  const content = document.getElementById('results-content')
  const filteredResults = getFilteredResults()

  resultsSection.style.display = 'block'

  // Update statistics for filtered view
  let displayStats = currentStatistics
  if (currentStatistics && currentFilter !== 'all') {
    const filteredValid = filteredResults.filter(r => r.valid).length
    const filteredInvalid = filteredResults.filter(r => !r.valid).length
    displayStats = {
      ...currentStatistics,
      showing: filteredResults.length,
      total: currentResults.length,
      valid: filteredValid,
      invalid: filteredInvalid
    }
  }

  const summaryHtml = displayStats ? `
    <div class="results-summary">
      ${displayStats.showing !== undefined && displayStats.showing < displayStats.total ? `
        <div class="summary-card filter-info">
          <span class="summary-label">Showing</span>
          <span class="summary-value">${displayStats.showing} of ${displayStats.total}</span>
        </div>
      ` : `
        <div class="summary-card">
          <span class="summary-label">Total Codes</span>
          <span class="summary-value">${displayStats.total}</span>
        </div>
      `}
      <div class="summary-card success">
        <span class="summary-label">Valid</span>
        <span class="summary-value">${displayStats.valid}</span>
      </div>
      <div class="summary-card warning">
        <span class="summary-label">Invalid</span>
        <span class="summary-value">${displayStats.invalid}</span>
      </div>
      <div class="summary-card error">
        <span class="summary-label">Errors</span>
        <span class="summary-value">${displayStats.errors || 0}</span>
      </div>
      <div class="summary-card high">
        <span class="summary-label">High Warnings</span>
        <span class="summary-value">${displayStats.highWarnings || 0}</span>
      </div>
      <div class="summary-card soft">
        <span class="summary-label">Soft Warnings</span>
        <span class="summary-value">${displayStats.softWarnings ?? 0}</span>
      </div>
      <div class="summary-card info">
        <span class="summary-label">Info Messages</span>
        <span class="summary-value">${displayStats.infoMessages ?? 0}</span>
      </div>
      ${displayStats.successRate ? `
        <div class="summary-card neutral">
          <span class="summary-label">Success Rate</span>
          <span class="summary-value">${displayStats.successRate}</span>
        </div>
      ` : ''}
    </div>
  ` : ''

  content.innerHTML = renderHierarchyBanner() + summaryHtml + filteredResults.map((result) => `
    <div class="result-item ${(result.severity || 'none').toLowerCase()}">
      <div class="result-header">
        <h3 class="code">${escapeHtml(result.code)}</h3>
        <span class="level-badge ${(result.severity || 'none').toLowerCase()}">${result.severity || 'NONE'}</span>
      </div>
      
      ${result.cleanedCode && result.cleanedCode !== result.code ? `
        <div class="corrected-code-banner">
          <span class="corrected-label">Corrected code:</span>
          <span class="corrected-value">${escapeHtml(result.cleanedCode)}</span>
          <span class="corrected-note">(${(() => {
            const warnings = result.warnings || []
            const hasImplicit = warnings.some(w => w.rule === 'VBA-IMPLICIT')
            const hasInvalid = warnings.some(w => w.rule === 'VBA-CATEGORY' || w.rule === 'VBA-FACET404')
            const hasSeparator = warnings.some(w => w.rule === 'VBA-SEPARATOR')
            const reasons = []
            if (hasSeparator) reasons.push("separators corrected ('#' once, '$' between facets)")
            if (hasImplicit && hasInvalid) reasons.push('implicit and invalid facets removed')
            else if (hasImplicit) reasons.push('implicit facets removed')
            else if (hasInvalid) reasons.push('invalid facets removed')
            return reasons.length > 0 ? reasons.join('; ') : 'facets removed'
          })()} — see warnings below)</span>
        </div>
      ` : ''}

      ${result.baseTerm ? `
        <div class="term-info">
          <div class="info-row">
            <span class="label">Base Term:</span>
            <span>${escapeHtml(result.baseTerm.code)} - ${escapeHtml(result.baseTerm.name)}</span>
          </div>
          <div class="info-row">
            <span class="label">Type:</span>
            <span title="${result.baseTerm.type}">${getTermTypeDescription(result.baseTerm.type)}</span>
          </div>
          ${result.facetInterpretations && result.facetInterpretations.length > 0 ? `
            <div class="info-row">
              <span class="label">Interpreted breakdown:</span>
              <div class="facet-interpretations">
                ${result.facetInterpretations.map(f => `
                  <div class="facet-interpretation">
                    <span class="facet-code">${escapeHtml(f.code)}</span>
                    <span class="facet-separator">–</span>
                    <span class="facet-meaning">${escapeHtml(f.group)}: ${escapeHtml(f.descriptor)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      ` : ''}
      
      <div class="warnings">
        <h4>Validation Messages</h4>
        ${renderWarningsSection(result)}
        ${renderHierarchyHint(result)}
      </div>
      
      <div class="result-footer">
        <span class="valid-indicator ${result.valid ? 'valid' : 'invalid'}">
          ${result.valid ? '✓ Valid' : '✗ Invalid'}
        </span>
      </div>
    </div>
  `).join('')

  updateExportState()
  // Smooth scroll to results
  resultsSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

function updateExportState() {
  const exportButton = document.getElementById('download-results')
  if (!exportButton) return
  exportButton.disabled = !currentResults || currentResults.length === 0
}

async function downloadResults() {
  if (!currentResults || currentResults.length === 0) {
    return
  }

  const formatSelector = document.getElementById('export-format')
  const format = formatSelector ? formatSelector.value : 'csv'
  const codes = currentResults.map(result => result.code).filter(Boolean)

  if (codes.length === 0) {
    alert('No codes available for export')
    return
  }

  try {
    // Export with the hierarchy the shown results were checked against
    const targetHierarchy = currentResults.find(r => r.targetHierarchy)?.targetHierarchy.code
    const response = await api.post('/validate/export', { codes, format, targetHierarchy }, { responseType: 'blob' })
    const mimeType = format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv;charset=utf-8;'

    const blob = new Blob([response.data], { type: mimeType })
    const downloadUrl = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = downloadUrl
    link.download = format === 'xlsx'
      ? 'foodex2-validation-results.xlsx'
      : 'foodex2-validation-results.csv'

    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.URL.revokeObjectURL(downloadUrl)
  } catch (error) {
    console.error('Download failed', error)
    const message = error.response?.data?.error || error.message || 'Failed to download results'
    alert(message)
  }
}

// Show loading state
function showLoading() {
  const resultsSection = document.getElementById('results')
  resultsSection.style.display = 'block'
  currentResults = []
  updateExportState()
  document.getElementById('results-content').innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      <p>Validating codes...</p>
    </div>
  `
}

// Show error
function showError(message) {
  const resultsSection = document.getElementById('results')
  resultsSection.style.display = 'block'
  currentResults = []
  updateExportState()
  document.getElementById('results-content').innerHTML = `
    <div class="error-message">
      <strong>Error:</strong> ${message}
    </div>
  `
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', initApp)