/**
 * GeoBots Minimalist Query Notebook (V2)
 * Estética limpia tipo Jupyter / Databricks:
 * - Arranca con 1 sola celda minimalista (sin formularios recargados).
 * - Cada celda tiene botón ▶ a la izquierda y controles inline discretos:
 *   [Tabla ▾]  [+ Variables]  [+ Filtro]  [+ Agrupar]
 * - Botón "+ Agregar celda" para encadenar múltiples consultas en el mismo notebook.
 */

export function createDefaultCell({ survey = '', table = '', viewName = '', columns = [] } = {}) {
  return {
    id: `cell-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    source: { survey, table, viewName, limit: 100 },
    columns: columns.slice(0, 6),
    filters: [],
    groupBy: null // null o { column: '', metricFn: 'COUNT', metricCol: '*' }
  };
}

export function createDefaultNotebookConfig(preset = {}) {
  return {
    version: '2.0',
    cells: [createDefaultCell(preset)]
  };
}

export function parseNotebookConfig(raw, fallback = {}) {
  if (!raw) return createDefaultNotebookConfig(fallback);
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return createDefaultNotebookConfig(fallback);
    }
  }
  if (parsed?.cells && Array.isArray(parsed.cells) && parsed.cells.length > 0) {
    return parsed;
  }
  // Compatibilidad con V1 (objeto único con .source)
  if (parsed?.source) {
    return {
      version: '2.0',
      cells: [
        {
          id: 'cell-1',
          source: parsed.source,
          columns: parsed.selectedColumns || [],
          filters: parsed.filters || [],
          groupBy: parsed.groupBy?.enabled
            ? {
                column: parsed.groupBy.columns?.[0] || '',
                metricFn: parsed.groupBy.metrics?.[0]?.fn || 'COUNT',
                metricCol: parsed.groupBy.metrics?.[0]?.column || '*'
              }
            : null
        }
      ]
    };
  }
  return createDefaultNotebookConfig(fallback);
}

export function compileCellToSql(cell) {
  const view = cell?.source?.viewName || 'survey_lake.tabla';
  const limit = Math.max(1, Math.min(Number(cell?.source?.limit) || 100, 10000));
  const grp = cell?.groupBy;

  let selectClause = '*';
  if (grp && grp.column) {
    const gCol = quoteIdent(grp.column);
    const rawFn = (grp.metricFn || 'COUNT').toUpperCase();
    const isStar = !grp.metricCol || grp.metricCol === '*';
    if (isStar) {
      // Solo COUNT acepta (*); si eligieron SUM/AVG con *, usar COUNT(*) para evitar error SQL
      selectClause = `${gCol}, COUNT(*) AS registros`;
    } else {
      const mCol = quoteIdent(grp.metricCol);
      const expr =
        rawFn === 'SUM' || rawFn === 'AVG'
          ? `ROUND(${rawFn}(TRY_CAST(${mCol} AS DOUBLE)), 2)`
          : `${rawFn}(${mCol})`;
      const alias = `${rawFn.toLowerCase()}_${grp.metricCol}`.replace(/[^a-zA-Z0-9_]/g, '_');
      selectClause = `${gCol}, ${expr} AS ${quoteIdent(alias)}`;
    }
  } else if (Array.isArray(cell?.columns) && cell.columns.length > 0) {
    selectClause = cell.columns.map(quoteIdent).join(', ');
  }

  const whereParts = (cell?.filters || [])
    .filter((f) => f.column && f.operator && String(f.value ?? '').trim() !== '')
    .map((f) => {
      const col = quoteIdent(f.column);
      const val = String(f.value).trim();
      if (f.operator === 'IN') {
        const items = val
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
          .map(formatSqlLiteral)
          .join(', ');
        return items ? `${col} IN (${items})` : null;
      }
      if (f.operator === 'CONTAINS') {
        return `CAST(${col} AS VARCHAR) ILIKE '%${val.replaceAll("'", "''")}%'`;
      }
      if (['>', '>=', '<', '<='].includes(f.operator) && /^-?\d+(\.\d+)?$/.test(val)) {
        return `TRY_CAST(${col} AS DOUBLE) ${f.operator} ${val}`;
      }
      return `${col} ${f.operator} ${formatSqlLiteral(val)}`;
    })
    .filter(Boolean);

  const lines = [`SELECT ${selectClause}`, `FROM ${view}`];
  if (whereParts.length > 0) lines.push(`WHERE ${whereParts.join(' AND ')}`);
  if (grp && grp.column) lines.push(`GROUP BY ${quoteIdent(grp.column)}`);
  lines.push(`LIMIT ${limit};`);
  return lines.join('\n');
}

function quoteIdent(name) {
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) return name;
  return `"${String(name).replaceAll('"', '""')}"`;
}

function formatSqlLiteral(val) {
  if (/^-?\d+(\.\d+)?$/.test(val)) return val;
  return `'${val.replaceAll("'", "''")}'`;
}

export function renderQueryNotebook(
  containerEl,
  {
    lakeTables = [],
    initialConfig,
    initialResult = null,
    isLive = false,
    onFetchSchema,
    onFetchSurveyWeight,
    onRunSelect,
    onRunTabulate,
    onRunSql,
    onSaveConfig,
    onExport,
    renderTableHtml
  }
) {
  const defaultTable = lakeTables[0] || null;
  const config = parseNotebookConfig(initialConfig, {
    survey: defaultTable?.survey || '',
    table: defaultTable?.table || '',
    viewName: defaultTable?.viewName || ''
  });

  // Asegurar fuente por defecto en la primera celda si está vacía
  if (config.cells[0] && !config.cells[0].source?.viewName && defaultTable) {
    config.cells[0].source = {
      survey: defaultTable.survey,
      table: defaultTable.table,
      viewName: defaultTable.viewName,
      limit: config.cells[0].source?.limit || 100
    };
  }

  const state = {
    config,
    activeCellId: config.cells[0]?.id || null,
    columnsByView: new Map(),
    columnMetaByView: new Map(),
    weightBySurvey: new Map(),
    distinctValuesCache: new Map(), // key: `${viewName}::${col}` -> string[]
    loadingDistinctKey: null,
    resultsByCell: new Map(),
    runningCellIds: new Set(),
    openPopover: null, // { cellId, kind: 'vars' | 'filter' | 'group' | 'weight' | 'sql' }
    varSearch: '',
    filterSearch: '',
    filterDraftCol: '',
    filterDraftOp: '=',
    filterPickedVals: [],
    filterColsOpen: false,
    filterValsOpen: false,
    groupSearch: '',
    groupDraftCol: '',
    groupDraftColsDim: null, // null = not modified yet, '' = Ninguna, 'time' or colName
    groupDraftVar: null,
    groupDraftFn: null,
    groupDraftPeriodo: null,
    groupOpenSub: null, // 'rows' | 'cols' | 'var' | 'fn' | 'periodo' | null
    widgetListScrollTop: 0,
    saving: false
  };

  function closeActivePopover() {
    if (!state.openPopover) return;
    state.openPopover = null;
    state.varSearch = '';
    state.filterSearch = '';
    state.filterColsOpen = false;
    state.filterValsOpen = false;
    state.groupSearch = '';
    state.groupOpenSub = null;
    state.widgetListScrollTop = 0;
    render();
  }

  // Cerrar cualquier widget abierto al hacer clic por fuera o presionar Escape
  const onDocClick = (e) => {
    if (!document.body.contains(containerEl)) {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKeydown);
      return;
    }
    if (!state.openPopover || state.openPopover.kind === 'sql') return;
    if (!e.target.closest('[data-widget-popover]') && !e.target.closest('[data-open-pop]')) {
      closeActivePopover();
    }
  };
  const onDocKeydown = (e) => {
    if (!document.body.contains(containerEl)) {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKeydown);
      return;
    }
    if (e.key === 'Escape' && state.openPopover) {
      closeActivePopover();
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKeydown);

  async function loadDistinctValues(viewName, colName) {
    if (!viewName || !colName || !isLive || !onRunSql) return;
    const key = `${viewName}::${colName}`;
    if (state.distinctValuesCache.has(key) || state.loadingDistinctKey === key) return;
    state.loadingDistinctKey = key;
    render();
    try {
      const sql = `SELECT DISTINCT ${quoteIdent(colName)} AS val FROM ${viewName} WHERE ${quoteIdent(colName)} IS NOT NULL ORDER BY 1 LIMIT 40`;
      const res = await onRunSql(sql, state.config, { silent: true });
      const vals = (res?.rows || []).map((r) => String(r[0]));
      state.distinctValuesCache.set(key, vals);
    } catch {
      state.distinctValuesCache.set(key, []);
    } finally {
      if (state.loadingDistinctKey === key) state.loadingDistinctKey = null;
      render();
    }
  }

  function filterAndPrioritizeCols(allCols, selectedCols = [], query = '') {
    const q = query.trim().toLowerCase();
    const selSet = new Set(selectedCols);
    const filtered = allCols.filter((c) => (!q ? true : c.toLowerCase().includes(q)));
    return [...filtered.filter((c) => selSet.has(c)), ...filtered.filter((c) => !selSet.has(c))];
  }

  if (initialResult && config.cells[0]) {
    state.resultsByCell.set(config.cells[0].id, initialResult);
  }

  async function ensureSurveyWeight(survey) {
    if (!survey || !onFetchSurveyWeight) return null;
    if (state.weightBySurvey.has(survey)) return state.weightBySurvey.get(survey);
    try {
      const w = await onFetchSurveyWeight(survey);
      state.weightBySurvey.set(survey, w || null);
      render();
      return w || null;
    } catch {
      return null;
    }
  }

  async function ensureColumns(viewName) {
    if (!viewName) return [];
    if (state.columnsByView.has(viewName)) return state.columnsByView.get(viewName);

    const match = lakeTables.find((t) => t.viewName === viewName);
    if (match?.columns?.length > 0) {
      state.columnsByView.set(viewName, match.columns);
      return match.columns;
    }

    if (isLive && match && onFetchSchema) {
      try {
        const res = await onFetchSchema(match);
        const cols = Array.isArray(res) ? res : Array.isArray(res?.columns) ? res.columns : [];
        const colMeta = !Array.isArray(res) && res?.columnMeta ? res.columnMeta : {};
        match.columns = cols;
        state.columnsByView.set(viewName, cols);
        state.columnMetaByView.set(viewName, colMeta);
        render();
        return cols;
      } catch {
        // fallback below
      }
    }

    const fallbackCols = ['year', 'mes', 'region', 'hogares', 'ingreso_mensual'];
    state.columnsByView.set(viewName, fallbackCols);
    return fallbackCols;
  }

  function render() {
    containerEl.innerHTML = `
      <div class="nb-minimal">
        <!-- Barra superior estilo Databricks: + Celda a la izquierda, Ejecutar todo y Guardar a la derecha -->
        <div class="nb-min-bar">
          <div class="nb-min-bar-left">
            <button type="button" class="nb-min-ghost" data-nb-add-cell>+ Celda</button>
          </div>
          <div class="nb-min-bar-right">
            <button type="button" class="nb-min-run-all" data-nb-run-all>
              ${getPlaySvg(10)}
              <span>Ejecutar todo</span>
            </button>
            <button type="button" class="nb-min-ghost" data-nb-save ${state.saving ? 'disabled' : ''}>
              ${state.saving ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        </div>

        <!-- Lista vertical de celdas limpias -->
        <div class="nb-cell-stream">
          ${state.config.cells.map((cell, idx) => renderCellHtml(cell, idx)).join('')}
        </div>

        <button type="button" class="nb-add-cell-row" data-nb-add-cell-bottom>
          + Agregar celda de consulta
        </button>
      </div>
    `;

    bindEvents();
  }

  function renderCellHtml(cell, idx) {
    const isRunning = state.runningCellIds.has(cell.id);
    const result = state.resultsByCell.get(cell.id);
    const cols = state.columnsByView.get(cell.source?.viewName) || [];
    const colMetaMap = state.columnMetaByView.get(cell.source?.viewName) || {};
    const pop = state.openPopover?.cellId === cell.id ? state.openPopover.kind : null;
    const isActiveCell = state.activeCellId === cell.id || Boolean(pop) || isRunning;
    const sql = result?.sql || compileCellToSql(cell);
    const cellTitle = cell.title || `Consulta ${idx + 1}`;
    const statusText = isRunning
      ? 'Ejecutando...'
      : result && !result.error && !result.notice
        ? `✓ ${result.elapsed_ms ? `${result.elapsed_ms} ms` : 'OK'}`
        : '';

    const isGrouped = Boolean(cell.groupBy && cell.groupBy.column);
    const varsLabel =
      cell.columns.length === 0 ? 'Variables' : `Variables (${cell.columns.length})`;
    const filtersLabel =
      (cell.filters || []).length === 0 ? 'Filtros' : `Filtros (${cell.filters.length})`;
    const tabFnLabel = (cell.groupBy?.metricFn || 'Total').toUpperCase();
    const tabVarPart =
      cell.groupBy?.metricCol && cell.groupBy.metricCol !== '*' ? `(${cell.groupBy.metricCol})` : '';
    const tabColsPart = cell.groupBy?.colsDim ? ` × ${cell.groupBy.colsDim}` : '';
    const groupLabel = isGrouped
      ? `Tabulate: ${cell.groupBy.column}${tabColsPart} · ${tabFnLabel}${tabVarPart}`
      : 'Tabulate';

    let varsWidgetHtml = '';
    if (pop === 'vars') {
      // Mantener orden fijo del catálogo para que la lista NO salte al marcar/desmarcar;
      // busca tanto por código de variable como por descripción/pregunta del diccionario.
      const q = state.varSearch.trim().toLowerCase();
      const filtered = cols.filter((c) => {
        if (!q) return true;
        if (c.toLowerCase().includes(q)) return true;
        const m = colMetaMap[c];
        return Boolean(
          m &&
            ((m.label || '').toLowerCase().includes(q) ||
              (m.question || '').toLowerCase().includes(q))
        );
      });
      const selectedSet = new Set(cell.columns);
      varsWidgetHtml = `
        <div class="nb-widget-popover nb-widget-vars" data-widget-popover>
          <div class="nb-widget-head">
            <input type="text" class="nb-mini-input nb-widget-search" data-var-search placeholder="Buscar variable o pregunta..." value="${escapeHtml(state.varSearch)}" />
          </div>
          <div class="nb-widget-list" data-vars-scroll-list>
            ${
              filtered.length === 0
                ? `<span class="nb-inline-muted" style="padding:0.4rem;">Sin coincidencias</span>`
                : filtered
                    .slice(0, 120)
                    .map((c) => {
                      const m = colMetaMap[c];
                      const fullTip = m?.question || m?.label || c;
                      return `
                  <label class="nb-var-check-item ${selectedSet.has(c) ? 'is-on' : ''}" title="${escapeHtml(fullTip)}">
                    <input type="checkbox" data-toggle-var="${escapeHtml(c)}" ${selectedSet.has(c) ? 'checked' : ''} />
                    <span>${escapeHtml(c)}</span>
                  </label>
                `;
                    })
                    .join('')
            }
          </div>
          <div class="nb-widget-foot">
            <button type="button" class="nb-min-link" data-clear-vars>Limpiar</button>
            <button type="button" class="nb-mini-ok" data-close-pop>Listo</button>
          </div>
        </div>
      `;
    }

    let filterWidgetHtml = '';
    if (pop === 'filter') {
      if (cell.columns.length === 0) {
        filterWidgetHtml = `
          <div class="nb-widget-popover nb-widget-filter" data-widget-popover>
            <div class="nb-widget-note">Primero selecciona al menos una variable en <strong>Variables</strong> para poder filtrar.</div>
            <div class="nb-widget-foot">
              <button type="button" class="nb-min-link" data-close-pop>Cerrar</button>
              <button type="button" class="nb-mini-ok" data-open-pop="vars">Elegir variables</button>
            </div>
          </div>
        `;
      } else {
      const baseFilterPool = cell.columns;
      const filterCols = filterAndPrioritizeCols(baseFilterPool, cell.columns, state.filterSearch);
      const selectedFilterCol =
        state.filterDraftCol && filterCols.includes(state.filterDraftCol)
          ? state.filterDraftCol
          : filterCols[0] || '';
      const distinctKey = `${cell.source?.viewName || ''}::${selectedFilterCol}`;
      const distinctVals = state.distinctValuesCache.get(distinctKey);
      const isLoadingVals = state.loadingDistinctKey === distinctKey;

      const activeFiltersList =
        (cell.filters || []).length > 0
          ? `<div class="nb-widget-active-list">
               ${cell.filters
                 .map(
                   (f, fIdx) => `
                 <div class="nb-widget-active-row">
                   <span>${escapeHtml(f.column)} ${escapeHtml(f.operator)} ${escapeHtml(f.value)}</span>
                   <button type="button" class="nb-tag-x" data-rm-filter="${fIdx}" aria-label="Quitar">&times;</button>
                 </div>
               `
                 )
                 .join('')}
             </div>`
          : '';
      const pickedSet = new Set(state.filterPickedVals || []);
      const currentOp =
        pickedSet.size > 1 && state.filterDraftOp === '='
          ? 'IN'
          : state.filterDraftOp || '=';
      const autoVal = state.filterPickedVals.join(', ');

      filterWidgetHtml = `
        <div class="nb-widget-popover nb-widget-filter" data-widget-popover>
          ${activeFiltersList}
          <div class="nb-widget-note">
            ${
              cell.columns.length > 0
                ? `Variables seleccionadas (${cell.columns.length}).`
                : 'Todas las columnas (elige en Variables para acotar).'
            }
          </div>
          <form class="nb-widget-form" data-add-filter-form>
            <input type="hidden" name="col" value="${escapeHtml(selectedFilterCol)}" />
            <div class="nb-widget-anchor">
              <button type="button" class="nb-widget-trigger ${selectedFilterCol ? 'has-value' : ''} ${state.filterColsOpen ? 'is-open' : ''}" data-toggle-fcols-pop style="width:100%; justify-content:space-between;">
                <span>${selectedFilterCol ? `Variable: ${escapeHtml(selectedFilterCol)}` : 'Elegir variable'}</span>
                <span class="nb-caret">${state.filterColsOpen ? '▴' : '▾'}</span>
              </button>
              ${
                state.filterColsOpen
                  ? `<div class="nb-widget-list nb-var-picker-list" style="margin-top:4px;">
                      ${
                        filterCols.length === 0
                          ? `<span class="nb-inline-muted" style="padding:0.35rem;">Sin variables</span>`
                          : filterCols
                              .slice(0, 80)
                              .map(
                                (c) => `
                            <label class="nb-var-check-item ${c === selectedFilterCol ? 'is-on' : ''}">
                              <input type="radio" name="fcol-pick-${cell.id}" data-pick-filter-col="${escapeHtml(c)}" ${c === selectedFilterCol ? 'checked' : ''} />
                              <span title="${escapeHtml(c)}">${escapeHtml(c)}</span>
                            </label>
                          `
                              )
                              .join('')
                      }
                    </div>`
                  : ''
              }
            </div>
            <div class="nb-widget-form-row">
              <select name="op" class="nb-mini-select nb-op-select" data-filter-op-select>
                <option value="=" ${currentOp === '=' ? 'selected' : ''}>=</option>
                <option value="IN" ${currentOp === 'IN' ? 'selected' : ''}>IN</option>
                <option value="!=" ${currentOp === '!=' ? 'selected' : ''}>!=</option>
                <option value=">" ${currentOp === '>' ? 'selected' : ''}>&gt;</option>
                <option value=">=" ${currentOp === '>=' ? 'selected' : ''}>&gt;=</option>
                <option value="<" ${currentOp === '<' ? 'selected' : ''}>&lt;</option>
                <option value="<=" ${currentOp === '<=' ? 'selected' : ''}>&lt;=</option>
                <option value="CONTAINS" ${currentOp === 'CONTAINS' ? 'selected' : ''}>contiene</option>
              </select>
              <button type="button" class="nb-widget-trigger ${autoVal ? 'has-value' : ''} ${state.filterValsOpen ? 'is-open' : ''}" data-toggle-fvals-pop style="width:100%; justify-content:space-between;">
                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${autoVal ? escapeHtml(autoVal) : 'Elegir valores'}</span>
                <span class="nb-caret">${state.filterValsOpen ? '▴' : '▾'}</span>
              </button>
              <input type="hidden" name="val" value="${escapeHtml(autoVal)}" />
            </div>
            ${
              state.filterValsOpen
                ? `<div class="nb-val-dropdown-box">
                    <input type="text" class="nb-mini-input" data-filter-val-input placeholder="O escribe valor(es) con coma..." value="${escapeHtml(autoVal)}" style="width:100%; margin-bottom:4px;" />
                    <div class="nb-widget-list nb-val-checklist">
                      ${
                        isLoadingVals
                          ? `<span class="nb-inline-muted" style="padding:0.35rem;">Cargando valores...</span>`
                          : Array.isArray(distinctVals) && distinctVals.length > 0
                            ? distinctVals
                                .map((v) => {
                                  const valLabels = colMetaMap[selectedFilterCol]?.values || {};
                                  const vLabel = valLabels[String(v)] || valLabels[String(Number(v))] || '';
                                  const displayText = vLabel ? `${v} — ${vLabel}` : v;
                                  return `
                                <label class="nb-var-check-item ${pickedSet.has(v) ? 'is-on' : ''}">
                                  <input type="checkbox" data-toggle-fval="${escapeHtml(v)}" ${pickedSet.has(v) ? 'checked' : ''} />
                                  <span title="${escapeHtml(displayText)}">${escapeHtml(displayText)}</span>
                                </label>
                              `;
                                })
                                .join('')
                            : `<span class="nb-inline-muted" style="padding:0.35rem;">Sin valores disponibles</span>`
                      }
                    </div>
                  </div>`
                : ''
            }
            <div class="nb-widget-foot">
              <button type="button" class="nb-min-link" data-close-pop>Cerrar</button>
              <button type="submit" class="nb-mini-ok">+ Agregar${pickedSet.size > 1 ? ` (IN ${pickedSet.size})` : ''}</button>
            </div>
          </form>
        </div>
      `;
      }
    }

    let groupWidgetHtml = '';
    if (pop === 'group') {
      if (cell.columns.length === 0) {
        groupWidgetHtml = `
          <div class="nb-widget-popover nb-widget-group" data-widget-popover>
            <div class="nb-widget-note">Primero selecciona al menos una variable en <strong>Variables</strong> para configurar Tabulate.</div>
            <div class="nb-widget-foot">
              <button type="button" class="nb-min-link" data-close-pop>Cerrar</button>
              <button type="button" class="nb-mini-ok" data-open-pop="vars">Elegir variables</button>
            </div>
          </div>
        `;
      } else {
      // Tabulate consume SOLO las variables seleccionadas en Variables
      const baseGroupPool = cell.columns;
      const groupCols = filterAndPrioritizeCols(baseGroupPool, cell.columns, '');
      const rowOptions = [...groupCols, ...(groupCols.includes('time') ? [] : ['time'])];
      const selectedRowCol =
        state.groupDraftCol && rowOptions.includes(state.groupDraftCol)
          ? state.groupDraftCol
          : cell.groupBy?.column && rowOptions.includes(cell.groupBy.column)
            ? cell.groupBy.column
            : rowOptions[0] || '';
      const selectedColsDim =
        state.groupDraftColsDim !== null
          ? state.groupDraftColsDim
          : cell.groupBy?.colsDim !== undefined
            ? cell.groupBy.colsDim
            : '';
      const colsOptions = [
        { val: '', label: 'Ninguna' },
        ...(selectedRowCol !== 'time' ? [{ val: 'time', label: 'time (periodo)' }] : []),
        ...groupCols.filter((c) => c !== selectedRowCol).map((c) => ({ val: c, label: c }))
      ];
      const selectedVarCol =
        state.groupDraftVar !== null
          ? state.groupDraftVar
          : cell.groupBy?.metricCol || '*';

      const activeFn = (
        state.groupDraftFn !== null ? state.groupDraftFn : cell.groupBy?.metricFn || 'total'
      ).toLowerCase();
      const normalizedFn =
        activeFn === 'avg' ? 'mean' : activeFn === 'sum' ? 'total' : activeFn === 'count' ? 'count' : activeFn === 'rate' ? 'rate' : activeFn === 'mean' ? 'mean' : 'total';
      const activePeriodo =
        state.groupDraftPeriodo !== null ? state.groupDraftPeriodo : cell.groupBy?.periodo || 'mes';
      const fnOptions = [
        { val: 'mean', label: 'Mean (media)' },
        { val: 'total', label: 'Total (suma)' },
        { val: 'count', label: 'Count (conteo)' },
        { val: 'rate', label: 'Rate (%)' }
      ];
      const periodoOptions = [
        { val: 'mes', label: 'Mensual' },
        { val: 'trimestre_movil', label: 'Trimestre móvil' },
        { val: 'trimestre', label: 'Trimestre' },
        { val: 'semestre', label: 'Semestre' },
        { val: 'anual', label: 'Anual' },
        { val: 'anual_movil', label: 'Año móvil' }
      ];
      const activeFnLabel = fnOptions.find((o) => o.val === normalizedFn)?.label || 'Mean (media)';
      const activePeriodoLabel = periodoOptions.find((o) => o.val === activePeriodo)?.label || 'Mensual';
      const usesTime = selectedRowCol === 'time' || selectedColsDim === 'time';

      groupWidgetHtml = `
        <div class="nb-widget-popover nb-widget-group" data-widget-popover>
          <div class="nb-widget-note">
            ${
              cell.columns.length > 0
                ? `Variables seleccionadas (${cell.columns.length}).`
                : 'Todas las columnas (elige en Variables para acotar).'
            }
          </div>
          <form class="nb-widget-form" data-set-group-form>
            <input type="hidden" name="gcol" value="${escapeHtml(selectedRowCol)}" />
            <input type="hidden" name="ccol" value="${escapeHtml(selectedColsDim)}" />
            <input type="hidden" name="mcol" value="${escapeHtml(selectedVarCol)}" />

            <!-- Filas -->
            <div class="nb-widget-anchor">
              <button type="button" class="nb-widget-trigger ${selectedRowCol ? 'has-value' : ''} ${state.groupOpenSub === 'rows' ? 'is-open' : ''}" data-toggle-gsub="rows" style="width:100%; justify-content:space-between;">
                <span>Filas: ${escapeHtml(selectedRowCol || 'Elegir')}</span>
                <span class="nb-caret">${state.groupOpenSub === 'rows' ? '▴' : '▾'}</span>
              </button>
              ${
                state.groupOpenSub === 'rows'
                  ? `<div class="nb-widget-list nb-var-picker-list" style="margin-top:4px;">
                      ${rowOptions
                        .slice(0, 80)
                        .map(
                          (c) => `
                        <label class="nb-var-check-item ${c === selectedRowCol ? 'is-on' : ''}">
                          <input type="radio" name="gcol-pick-${cell.id}" data-pick-group-col="${escapeHtml(c)}" ${c === selectedRowCol ? 'checked' : ''} />
                          <span title="${escapeHtml(c)}">${escapeHtml(c)}</span>
                        </label>
                      `
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </div>

            <!-- Columnas -->
            <div class="nb-widget-anchor">
              <button type="button" class="nb-widget-trigger ${selectedColsDim ? 'has-value' : ''} ${state.groupOpenSub === 'cols' ? 'is-open' : ''}" data-toggle-gsub="cols" style="width:100%; justify-content:space-between;">
                <span>Columnas: ${escapeHtml(selectedColsDim || 'Ninguna')}</span>
                <span class="nb-caret">${state.groupOpenSub === 'cols' ? '▴' : '▾'}</span>
              </button>
              ${
                state.groupOpenSub === 'cols'
                  ? `<div class="nb-widget-list nb-var-picker-list" style="margin-top:4px;">
                      ${colsOptions
                        .slice(0, 80)
                        .map(
                          (opt) => `
                        <label class="nb-var-check-item ${opt.val === selectedColsDim ? 'is-on' : ''}">
                          <input type="radio" name="ccol-pick-${cell.id}" data-pick-cols-dim="${escapeHtml(opt.val)}" ${opt.val === selectedColsDim ? 'checked' : ''} />
                          <span title="${escapeHtml(opt.label)}">${escapeHtml(opt.label)}</span>
                        </label>
                      `
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </div>

            <!-- Var -->
            <div class="nb-widget-anchor">
              <button type="button" class="nb-widget-trigger ${selectedVarCol !== '*' ? 'has-value' : ''} ${state.groupOpenSub === 'var' ? 'is-open' : ''}" data-toggle-gsub="var" style="width:100%; justify-content:space-between;">
                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Var: ${escapeHtml(selectedVarCol === '*' ? '* (población)' : selectedVarCol)}</span>
                <span class="nb-caret">${state.groupOpenSub === 'var' ? '▴' : '▾'}</span>
              </button>
              ${
                state.groupOpenSub === 'var'
                  ? `<div class="nb-widget-list nb-var-picker-list" style="margin-top:4px;">
                      <label class="nb-var-check-item ${selectedVarCol === '*' ? 'is-on' : ''}">
                        <input type="radio" name="mcol-pick-${cell.id}" data-pick-var-col="*" ${selectedVarCol === '*' ? 'checked' : ''} />
                        <span>* (población / filas)</span>
                      </label>
                      ${groupCols
                        .slice(0, 80)
                        .map(
                          (c) => `
                        <label class="nb-var-check-item ${c === selectedVarCol ? 'is-on' : ''}">
                          <input type="radio" name="mcol-pick-${cell.id}" data-pick-var-col="${escapeHtml(c)}" ${c === selectedVarCol ? 'checked' : ''} />
                          <span title="${escapeHtml(c)}">${escapeHtml(c)}</span>
                        </label>
                      `
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </div>

            <!-- Métrica (solo activa cuando se elige una Var concreta) -->
            ${
              selectedVarCol !== '*'
                ? `<div class="nb-widget-anchor">
                    <input type="hidden" name="fn" value="${escapeHtml(normalizedFn)}" />
                    <button type="button" class="nb-widget-trigger has-value ${state.groupOpenSub === 'fn' ? 'is-open' : ''}" data-toggle-gsub="fn" style="width:100%; justify-content:space-between;">
                      <span>Métrica: ${escapeHtml(activeFnLabel)}</span>
                      <span class="nb-caret">${state.groupOpenSub === 'fn' ? '▴' : '▾'}</span>
                    </button>
                    ${
                      state.groupOpenSub === 'fn'
                        ? `<div class="nb-widget-list nb-var-picker-list" style="margin-top:4px;">
                            ${fnOptions
                              .map(
                                (opt) => `
                              <label class="nb-var-check-item ${opt.val === normalizedFn ? 'is-on' : ''}">
                                <input type="radio" name="fn-pick-${cell.id}" data-pick-group-fn="${escapeHtml(opt.val)}" ${opt.val === normalizedFn ? 'checked' : ''} />
                                <span>${escapeHtml(opt.label)}</span>
                              </label>
                            `
                              )
                              .join('')}
                          </div>`
                        : ''
                    }
                  </div>`
                : `<input type="hidden" name="fn" value="total" />`
            }

            ${
              usesTime
                ? `<div class="nb-widget-anchor">
                    <input type="hidden" name="periodo" value="${escapeHtml(activePeriodo)}" />
                    <button type="button" class="nb-widget-trigger has-value ${state.groupOpenSub === 'periodo' ? 'is-open' : ''}" data-toggle-gsub="periodo" style="width:100%; justify-content:space-between;">
                      <span>Periodo: ${escapeHtml(activePeriodoLabel)}</span>
                      <span class="nb-caret">${state.groupOpenSub === 'periodo' ? '▴' : '▾'}</span>
                    </button>
                    ${
                      state.groupOpenSub === 'periodo'
                        ? `<div class="nb-widget-list nb-var-picker-list" style="margin-top:4px;">
                            ${periodoOptions
                              .map(
                                (opt) => `
                              <label class="nb-var-check-item ${opt.val === activePeriodo ? 'is-on' : ''}">
                                <input type="radio" name="per-pick-${cell.id}" data-pick-group-periodo="${escapeHtml(opt.val)}" ${opt.val === activePeriodo ? 'checked' : ''} />
                                <span>${escapeHtml(opt.label)}</span>
                              </label>
                            `
                              )
                              .join('')}
                          </div>`
                        : ''
                    }
                  </div>`
                : `<input type="hidden" name="periodo" value="mes" />`
            }

            <div class="nb-widget-foot">
              ${
                cell.groupBy?.column
                  ? `<button type="button" class="nb-min-link" data-rm-group>Quitar</button>`
                  : `<button type="button" class="nb-min-link" data-close-pop>Cerrar</button>`
              }
              <button type="submit" class="nb-mini-ok">Aplicar</button>
            </div>
          </form>
        </div>
      `;
      }
    }

    const activeSurveyForWeight = cell.source?.survey || lakeTables[0]?.survey || '';
    const defaultWeightName = state.weightBySurvey.get(activeSurveyForWeight) || null;
    const weightMode = cell.weightMode || 'default';
    const weightLabel =
      weightMode === 'none'
        ? 'Sin ponderar'
        : weightMode === 'custom'
          ? `Peso: ${cell.weightColumn || 'custom'}`
          : defaultWeightName
            ? `Peso: ${defaultWeightName}`
            : 'Peso: auto';

    let weightWidgetHtml = '';
    if (pop === 'weight') {
      weightWidgetHtml = `
        <div class="nb-widget-popover nb-widget-group" data-widget-popover>
          <div class="nb-widget-note">Factor de expansión aplicado en Tabulate.</div>
          <div class="nb-weight-options">
            <label class="nb-radio-opt">
              <input type="radio" name="w-${cell.id}" data-weight-mode value="default" ${weightMode === 'default' ? 'checked' : ''} />
              <span>Automático ${defaultWeightName ? `(<code>${escapeHtml(defaultWeightName)}</code>)` : '(según encuesta)'}</span>
            </label>
            <label class="nb-radio-opt">
              <input type="radio" name="w-${cell.id}" data-weight-mode value="none" ${weightMode === 'none' ? 'checked' : ''} />
              <span>Sin ponderar (muestra)</span>
            </label>
            <label class="nb-radio-opt">
              <input type="radio" name="w-${cell.id}" data-weight-mode value="custom" ${weightMode === 'custom' ? 'checked' : ''} />
              <span>Columna:</span>
              <input type="text" class="nb-mini-input" data-weight-col placeholder="ej. FEX_C18" value="${escapeHtml(cell.weightColumn || '')}" />
            </label>
          </div>
          <div class="nb-widget-foot">
            <span></span>
            <button type="button" class="nb-mini-ok" data-close-pop>Listo</button>
          </div>
        </div>
      `;
    }

    const sqlPanelHtml =
      pop === 'sql'
        ? `<div class="nb-inline-panel nb-sql-panel"><pre class="ws-code-block"><code>${escapeHtml(sql)}</code></pre></div>`
        : '';

    let outputHtml = '';
    if (result) {
      if (result.notice) {
        outputHtml = `
          <div class="nb-cell-output">
            <div class="nb-cell-notice">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
              <span>${escapeHtml(result.notice)}</span>
              <button type="button" class="nb-notice-cta" data-open-pop="vars">Elegir variables</button>
            </div>
          </div>
        `;
      } else if (result.error) {
        outputHtml = `<div class="nb-cell-output"><div class="ws-run-error">${escapeHtml(result.error)}</div></div>`;
      } else {
        outputHtml = `
          <div class="nb-cell-output">
            <div class="nb-output-meta">
              <span>${result.row_count ?? result.rows?.length ?? 0} filas${result.elapsed_ms ? ` · ${result.elapsed_ms} ms` : ''}${result.weight_used ? ` · Peso: ${escapeHtml(result.weight_used)}` : ''}</span>
              <div class="nb-output-actions">
                <button type="button" class="nb-min-link" data-cell-export="Table">Guardar Tabla</button>
                <button type="button" class="nb-min-link" data-cell-export="Excel">Excel</button>
                <button type="button" class="nb-min-link" data-cell-export="Word">Word</button>
              </div>
            </div>
            ${renderTableHtml(result.columns || [], result.rows || [], 24, { showRowNumbers: true, fullRows: true })}
          </div>
        `;
      }
    }

    const surveysList = [...new Set(lakeTables.map((t) => t.survey))];
    const activeSurvey = cell.source?.survey || surveysList[0] || '';
    const tablesInSurvey = lakeTables.filter((t) => t.survey === activeSurvey);
    const activeTableObj =
      tablesInSurvey.find((t) => t.viewName === cell.source?.viewName) || tablesInSurvey[0] || null;
    const activeTableLabel = activeTableObj?.table || cell.source?.table || 'Sin tablas';

    let surveyWidgetHtml = '';
    if (pop === 'survey') {
      surveyWidgetHtml = `
        <div class="nb-widget-popover nb-widget-vars" data-widget-popover style="min-width:190px;">
          <div class="nb-widget-note">Encuesta del Survey Lake</div>
          <div class="nb-widget-list">
            ${
              surveysList.length === 0
                ? `<span class="nb-inline-muted" style="padding:0.35rem;">Sin encuestas</span>`
                : surveysList
                    .map(
                      (s) => `
                  <label class="nb-var-check-item ${s === activeSurvey ? 'is-on' : ''}">
                    <input type="radio" name="survey-pick-${cell.id}" data-pick-survey-item="${escapeHtml(s)}" ${s === activeSurvey ? 'checked' : ''} />
                    <span title="${escapeHtml(s)}">${escapeHtml(s)}</span>
                  </label>
                `
                    )
                    .join('')
            }
          </div>
        </div>
      `;
    }

    let tableWidgetHtml = '';
    if (pop === 'table') {
      tableWidgetHtml = `
        <div class="nb-widget-popover nb-widget-vars" data-widget-popover style="min-width:230px;">
          <div class="nb-widget-note">Tablas en ${escapeHtml(activeSurvey || 'encuesta')}</div>
          <div class="nb-widget-list">
            ${
              tablesInSurvey.length === 0
                ? `<span class="nb-inline-muted" style="padding:0.35rem;">Sin tablas</span>`
                : tablesInSurvey
                    .map(
                      (t) => `
                  <label class="nb-var-check-item ${t.viewName === cell.source?.viewName ? 'is-on' : ''}">
                    <input type="radio" name="table-pick-${cell.id}" data-pick-table-item="${escapeHtml(t.viewName)}" ${t.viewName === cell.source?.viewName ? 'checked' : ''} />
                    <span title="${escapeHtml(t.table)}">${escapeHtml(t.table)}</span>
                  </label>
                `
                    )
                    .join('')
            }
          </div>
        </div>
      `;
    }

    return `
      <div class="nb-db-row ${isActiveCell ? 'is-active' : ''}" data-cell-id="${cell.id}">
        <!-- Discreto indicador lateral (como en notebook.png) -->
        <div class="nb-db-margin" aria-hidden="true">
          <span class="nb-db-grip">⋮⋮</span>
        </div>

        <!-- Celda estilo Databricks Notebook (Play adentro arriba-izquierda, título al centro, modo y eliminar a la derecha) -->
        <div class="nb-db-cell">
          <div class="nb-db-header">
            <div class="nb-db-header-left">
              <button type="button" class="nb-db-play ${isActiveCell ? 'is-primary' : ''}" data-run-cell title="Ejecutar celda" aria-label="Ejecutar celda">
                ${isRunning ? getSpinnerSvg() : getPlaySvg(10)}
              </button>
              ${statusText ? `<span class="nb-db-status ${result && !result.error ? 'is-ok' : ''}">${statusText}</span>` : ''}
            </div>

            <div class="nb-db-title">
              <span class="nb-db-num">${idx + 1}:</span>
              <input
                type="text"
                class="nb-db-title-input"
                data-cell-title
                value="${escapeHtml(cellTitle)}"
                maxlength="80"
                title="${escapeHtml(cellTitle)}"
                size="${Math.min(Math.max(cellTitle.length + 1, 10), 34)}"
                aria-label="Título de la celda"
              />
            </div>

            <div class="nb-db-header-right">
              <button type="button" class="nb-db-mode-badge ${pop === 'sql' ? 'is-active' : ''}" data-open-pop="sql" title="Ver SQL compilado">
                ${pop === 'sql' ? 'Visual' : 'SQL'}
              </button>
              ${
                state.config.cells.length > 1
                  ? `<button type="button" class="nb-db-icon-btn" data-del-cell title="Eliminar celda" aria-label="Eliminar celda">
                       <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
                     </button>`
                  : ''
              }
            </div>
          </div>

          <!-- Cuerpo minimalista de 1 sola fila con Widgets uniformes: Encuesta -> Tabla -> Variables -> Filtros -> Tabulate -->
          <div class="nb-db-body">
            <div class="nb-widget-bar">
              <div class="nb-widget-anchor">
                <button type="button" class="nb-widget-trigger ${activeSurvey ? 'has-value' : ''} ${pop === 'survey' ? 'is-open' : ''}" data-open-pop="survey" title="Encuesta">
                  <span>${escapeHtml(activeSurvey || 'Encuesta')}</span>
                  <span class="nb-caret">▾</span>
                </button>
                ${surveyWidgetHtml}
              </div>

              <div class="nb-widget-anchor">
                <button type="button" class="nb-widget-trigger ${activeTableObj ? 'has-value' : ''} ${pop === 'table' ? 'is-open' : ''}" data-open-pop="table" title="Tabla">
                  <span>${escapeHtml(activeTableLabel)}</span>
                  <span class="nb-caret">▾</span>
                </button>
                ${tableWidgetHtml}
              </div>

              <div class="nb-widget-anchor">
                <button type="button" class="nb-widget-trigger ${cell.columns.length > 0 ? 'has-value' : ''} ${pop === 'vars' ? 'is-open' : ''}" data-open-pop="vars" title="Seleccionar variables activas de la celda">
                  <span>${escapeHtml(varsLabel)}</span>
                  <span class="nb-caret">▾</span>
                </button>
                ${varsWidgetHtml}
              </div>

              <div class="nb-widget-anchor">
                <button type="button" class="nb-widget-trigger ${(cell.filters || []).length > 0 ? 'has-value' : ''} ${pop === 'filter' ? 'is-open' : ''}" data-open-pop="filter">
                  <span>${escapeHtml(filtersLabel)}</span>
                  <span class="nb-caret">▾</span>
                </button>
                ${filterWidgetHtml}
              </div>

              <div class="nb-widget-anchor">
                <button type="button" class="nb-widget-trigger ${cell.groupBy?.column ? 'has-value' : ''} ${pop === 'group' ? 'is-open' : ''}" data-open-pop="group">
                  <span>${escapeHtml(groupLabel)}</span>
                  <span class="nb-caret">▾</span>
                </button>
                ${groupWidgetHtml}
              </div>

              <div class="nb-widget-bar-right">
                <label class="nb-limit-widget" title="Límite de filas">
                  <span>Límite</span>
                  <input type="number" class="nb-limit-inline" data-cell-limit min="1" max="10000" value="${cell.source?.limit || 100}" />
                </label>

                <div class="nb-widget-anchor nb-weight-anchor">
                  <button type="button" class="nb-widget-trigger ${weightMode !== 'default' ? 'has-value' : 'is-muted'} ${pop === 'weight' ? 'is-open' : ''}" data-open-pop="weight" title="Factor de expansión">
                    <span>${escapeHtml(weightLabel)}</span>
                    <span class="nb-caret">▾</span>
                  </button>
                  ${weightWidgetHtml}
                </div>
              </div>
            </div>
          </div>

          ${sqlPanelHtml}
          ${outputHtml}
        </div>
      </div>
    `;
  }

  function extractPartitionAndWhere(filters = []) {
    let year = null;
    let mes = null;
    const whereParts = [];
    const parseNums = (raw) => {
      const nums = String(raw || '')
        .split(/[\s,;]+/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n));
      if (nums.length === 0) return null;
      return nums.length === 1 ? nums[0] : nums;
    };

    for (const f of filters) {
      if (!f?.column || !f?.operator || String(f.value ?? '').trim() === '') continue;
      const colLower = String(f.column).toLowerCase();
      if ((colLower === 'year' || colLower === 'per') && (f.operator === '=' || f.operator === 'IN')) {
        year = parseNums(f.value);
        continue;
      }
      if (colLower === 'mes' && (f.operator === '=' || f.operator === 'IN')) {
        mes = parseNums(f.value);
        continue;
      }
      const col = quoteIdent(f.column);
      const val = String(f.value).trim();
      if (f.operator === 'IN') {
        const items = val
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
          .map(formatSqlLiteral)
          .join(', ');
        if (items) whereParts.push(`${col} IN (${items})`);
      } else if (f.operator === 'CONTAINS') {
        whereParts.push(`CAST(${col} AS VARCHAR) ILIKE '%${val.replaceAll("'", "''")}%'`);
      } else if (['>', '>=', '<', '<='].includes(f.operator) && /^-?\d+(\.\d+)?$/.test(val)) {
        whereParts.push(`TRY_CAST(${col} AS DOUBLE) ${f.operator} ${val}`);
      } else {
        whereParts.push(`${col} ${f.operator} ${formatSqlLiteral(val)}`);
      }
    }
    return { year, mes, where: whereParts.length > 0 ? whereParts.join(' AND ') : null };
  }

  async function runCell(cell) {
    state.runningCellIds.add(cell.id);
    render();
    try {
      let res;
      if (cell.groupBy?.column && typeof onRunTabulate === 'function' && isLive) {
        const survey = cell.source?.survey || '';
        const rowCol = cell.groupBy.column;
        const colsDim =
          cell.groupBy.colsDim !== undefined
            ? cell.groupBy.colsDim
            : '';
        const rawFn = String(cell.groupBy.metricFn || 'total').toLowerCase();
        const fn =
          rawFn === 'avg' ? 'mean' : rawFn === 'sum' ? 'total' : ['total', 'mean', 'count', 'rate'].includes(rawFn) ? rawFn : 'total';
        const varCol = cell.groupBy.metricCol && cell.groupBy.metricCol !== '*' ? cell.groupBy.metricCol : null;
        const { year, mes, where } = extractPartitionAndWhere(cell.filters || []);
        const usesTime = rowCol === 'time' || colsDim === 'time';
        res = await onRunTabulate(
          {
            survey,
            rows: [rowCol],
            cols: colsDim && colsDim !== rowCol ? [colsDim] : [],
            custom_stats: [{ fn, var: varCol, where }],
            year,
            mes,
            periodo: usesTime ? cell.groupBy.periodo || 'mes' : 'mes',
            totals: true,
            format: 'wide',
            weight_mode: cell.weightMode || 'default',
            weight_column: cell.weightMode === 'custom' ? cell.weightColumn || null : null
          },
          state.config
        );
      } else if (
        Array.isArray(cell.columns) &&
        cell.columns.length > 0 &&
        typeof onRunSelect === 'function' &&
        isLive
      ) {
        const survey = cell.source?.survey || '';
        const { year, mes, where } = extractPartitionAndWhere(cell.filters || []);
        // Ensure any non-partition filtered column is included in select() if needed
        const filterExtraCols = (cell.filters || [])
          .map((f) => f?.column)
          .filter((c) => c && !['year', 'mes', 'per'].includes(String(c).toLowerCase()));
        const selectCols = Array.from(new Set([...cell.columns, ...filterExtraCols]));
        res = await onRunSelect(
          {
            survey,
            columns: selectCols,
            year,
            mes,
            where,
            limit: Math.max(1, Math.min(Number(cell.source?.limit) || 100, 500))
          },
          state.config
        );
      } else {
        state.resultsByCell.set(cell.id, {
          notice: 'Selecciona al menos una variable para ejecutar esta consulta.'
        });
        return;
      }
      state.resultsByCell.set(cell.id, res);
    } catch (err) {
      state.resultsByCell.set(cell.id, { error: err.message });
    } finally {
      state.runningCellIds.delete(cell.id);
      render();
    }
  }

  function addNewCell() {
    const last = state.config.cells[state.config.cells.length - 1];
    const preset = last?.source || defaultTable || {};
    const newCell = createDefaultCell({
      survey: preset.survey || '',
      table: preset.table || '',
      viewName: preset.viewName || ''
    });
    state.config.cells.push(newCell);
    ensureColumns(newCell.source.viewName);
    render();
  }

  function bindEvents() {
    containerEl.querySelector('[data-nb-run-all]')?.addEventListener('click', async () => {
      for (const cell of state.config.cells) {
        await runCell(cell);
      }
    });

    containerEl.querySelector('[data-nb-add-cell]')?.addEventListener('click', addNewCell);
    containerEl.querySelector('[data-nb-add-cell-bottom]')?.addEventListener('click', addNewCell);

    containerEl.querySelector('[data-nb-save]')?.addEventListener('click', async () => {
      if (!onSaveConfig) return;
      state.saving = true;
      render();
      try {
        await onSaveConfig(state.config);
      } finally {
        state.saving = false;
        render();
      }
    });

    containerEl.querySelectorAll('[data-cell-id]').forEach((cellEl) => {
      const cellId = cellEl.dataset.cellId;
      const cell = state.config.cells.find((c) => c.id === cellId);
      if (!cell) return;

      cellEl.addEventListener('mousedown', () => {
        if (state.activeCellId !== cellId) {
          state.activeCellId = cellId;
          containerEl.querySelectorAll('.nb-db-row').forEach((r) => {
            const active = r.dataset.cellId === cellId;
            r.classList.toggle('is-active', active);
            r.querySelector('.nb-db-play')?.classList.toggle('is-primary', active);
          });
        }
      });

      cellEl.querySelector('[data-run-cell]')?.addEventListener('click', () => runCell(cell));

      const cellTitleInput = cellEl.querySelector('[data-cell-title]');
      if (cellTitleInput) {
        const originalTitle = cellTitleInput.value;
        cellTitleInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            cellTitleInput.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cellTitleInput.value = originalTitle;
            cellTitleInput.blur();
          }
        });
        cellTitleInput.addEventListener('blur', () => {
          cell.title = cellTitleInput.value.trim();
        });
      }

      cellEl.querySelector('[data-del-cell]')?.addEventListener('click', () => {
        state.config.cells = state.config.cells.filter((c) => c.id !== cellId);
        state.resultsByCell.delete(cellId);
        if (state.openPopover?.cellId === cellId) state.openPopover = null;
        render();
      });

      cellEl.querySelectorAll('[data-pick-survey-item]').forEach((radio) => {
        radio.addEventListener('change', async () => {
          const survey = radio.dataset.pickSurveyItem;
          const firstTable = lakeTables.find((t) => t.survey === survey);
          cell.source = {
            survey,
            table: firstTable?.table || '',
            viewName: firstTable?.viewName || '',
            limit: cell.source?.limit || 100
          };
          cell.columns = [];
          cell.filters = [];
          cell.groupBy = null;
          cell.weightMode = 'default';
          cell.weightColumn = '';
          state.resultsByCell.delete(cell.id);
          state.openPopover = null;
          if (firstTable?.viewName) await ensureColumns(firstTable.viewName);
          await ensureSurveyWeight(survey);
          render();
        });
      });

      cellEl.querySelectorAll('[data-pick-table-item]').forEach((radio) => {
        radio.addEventListener('change', async () => {
          const viewName = radio.dataset.pickTableItem;
          const match = lakeTables.find((t) => t.viewName === viewName);
          cell.source = {
            survey: match?.survey || '',
            table: match?.table || '',
            viewName,
            limit: cell.source?.limit || 100
          };
          cell.columns = [];
          cell.filters = [];
          cell.groupBy = null;
          state.resultsByCell.delete(cell.id);
          state.openPopover = null;
          await ensureColumns(viewName);
          render();
        });
      });

      cellEl.querySelector('[data-cell-limit]')?.addEventListener('change', (e) => {
        cell.source.limit = Math.max(1, Number(e.target.value) || 100);
      });

      cellEl.querySelectorAll('[data-open-pop]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const kind = btn.dataset.openPop;
          if (state.openPopover?.cellId === cellId && state.openPopover?.kind === kind) {
            closeActivePopover();
            return;
          }
          const loadedCols = await ensureColumns(cell.source?.viewName);
          state.openPopover = { cellId, kind };
          state.varSearch = '';
          state.filterSearch = '';
          state.groupSearch = '';
          state.widgetListScrollTop = 0;
          if (kind === 'filter') {
            const basePool = cell.columns.length > 0 ? cell.columns : loadedCols;
            const firstCol = filterAndPrioritizeCols(basePool, cell.columns, '')[0] || '';
            state.filterDraftCol = firstCol;
            state.filterDraftOp = '=';
            state.filterPickedVals = [];
            state.filterColsOpen = false;
            state.filterValsOpen = false;
          }
          if (kind === 'group') {
            state.groupDraftCol = cell.groupBy?.column || '';
            state.groupDraftColsDim = cell.groupBy?.colsDim !== undefined ? cell.groupBy.colsDim : null;
            state.groupDraftVar = cell.groupBy?.metricCol || null;
            state.groupDraftFn = cell.groupBy?.metricFn || null;
            state.groupDraftPeriodo = cell.groupBy?.periodo || null;
            state.groupOpenSub = null;
          }
          render();
        });
      });

      cellEl.querySelector('[data-close-pop]')?.addEventListener('click', () => {
        closeActivePopover();
      });

      // Search inputs inside Variables, Filtros, and Agrupar widgets
      const varSearchEl = cellEl.querySelector('[data-var-search]');
      varSearchEl?.addEventListener('input', (e) => {
        state.varSearch = e.target.value;
        render();
        const restored = containerEl.querySelector(`[data-cell-id="${cellId}"] [data-var-search]`);
        if (restored) {
          restored.focus();
          restored.setSelectionRange(restored.value.length, restored.value.length);
        }
      });

      cellEl.querySelector('[data-clear-vars]')?.addEventListener('click', () => {
        cell.columns = [];
        render();
      });

      const varsScrollEl = cellEl.querySelector('[data-vars-scroll-list]');
      if (varsScrollEl && state.widgetListScrollTop > 0) {
        varsScrollEl.scrollTop = state.widgetListScrollTop;
      }

      cellEl.querySelectorAll('[data-toggle-var]').forEach((inputEl) => {
        inputEl.addEventListener('change', () => {
          if (varsScrollEl) state.widgetListScrollTop = varsScrollEl.scrollTop;
          const col = inputEl.dataset.toggleVar;
          const idx = cell.columns.indexOf(col);
          if (idx >= 0) cell.columns.splice(idx, 1);
          else cell.columns.push(col);
          render();
        });
      });

      cellEl.querySelectorAll('[data-rm-col]').forEach((btn) => {
        btn.addEventListener('click', () => {
          cell.columns = cell.columns.filter((c) => c !== btn.dataset.rmCol);
          render();
        });
      });

      // Toggle variable picker mini-widget inside Filtros
      cellEl.querySelector('[data-toggle-fcols-pop]')?.addEventListener('click', () => {
        state.filterColsOpen = !state.filterColsOpen;
        if (state.filterColsOpen) state.filterValsOpen = false;
        render();
      });

      // Filter variable picker (list radio) -> select, collapse variable list & reset picked values
      cellEl.querySelectorAll('[data-pick-filter-col]').forEach((radio) => {
        radio.addEventListener('change', () => {
          state.filterDraftCol = radio.dataset.pickFilterCol;
          state.filterPickedVals = [];
          state.filterColsOpen = false;
          if (state.filterValsOpen) {
            loadDistinctValues(cell.source?.viewName, state.filterDraftCol);
          }
          render();
        });
      });

      // Toggle distinct values mini-widget inside Filtros
      cellEl.querySelector('[data-toggle-fvals-pop]')?.addEventListener('click', () => {
        state.filterValsOpen = !state.filterValsOpen;
        if (state.filterValsOpen) {
          state.filterColsOpen = false;
          const basePool = cell.columns.length > 0 ? cell.columns : state.columnsByView.get(cell.source?.viewName) || [];
          const targetCol =
            state.filterDraftCol && basePool.includes(state.filterDraftCol)
              ? state.filterDraftCol
              : basePool[0] || '';
          if (targetCol) loadDistinctValues(cell.source?.viewName, targetCol);
        }
        render();
      });

      // Tabulate collapsible sub-widgets (Filas / Columnas / Var)
      cellEl.querySelectorAll('[data-toggle-gsub]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.toggleGsub;
          state.groupOpenSub = state.groupOpenSub === target ? null : target;
          render();
        });
      });

      cellEl.querySelectorAll('[data-pick-group-col]').forEach((radio) => {
        radio.addEventListener('change', () => {
          state.groupDraftCol = radio.dataset.pickGroupCol;
          if (state.groupDraftColsDim === state.groupDraftCol) {
            state.groupDraftColsDim = '';
          }
          state.groupOpenSub = null;
          render();
        });
      });

      cellEl.querySelectorAll('[data-pick-cols-dim]').forEach((radio) => {
        radio.addEventListener('change', () => {
          state.groupDraftColsDim = radio.dataset.pickColsDim;
          state.groupOpenSub = null;
          render();
        });
      });

      cellEl.querySelectorAll('[data-pick-var-col]').forEach((radio) => {
        radio.addEventListener('change', () => {
          state.groupDraftVar = radio.dataset.pickVarCol;
          if (state.groupDraftVar === '*') {
            state.groupDraftFn = 'total';
          } else if (!state.groupDraftFn || state.groupDraftFn === 'total') {
            state.groupDraftFn = 'mean';
          }
          state.groupOpenSub = null;
          render();
        });
      });

      cellEl.querySelectorAll('[data-pick-group-fn]').forEach((radio) => {
        radio.addEventListener('change', () => {
          state.groupDraftFn = radio.dataset.pickGroupFn;
          state.groupOpenSub = null;
          render();
        });
      });

      cellEl.querySelectorAll('[data-pick-group-periodo]').forEach((radio) => {
        radio.addEventListener('change', () => {
          state.groupDraftPeriodo = radio.dataset.pickGroupPeriodo;
          state.groupOpenSub = null;
          render();
        });
      });

      // Weight popover controls
      cellEl.querySelectorAll('[data-weight-mode]').forEach((radio) => {
        radio.addEventListener('change', () => {
          cell.weightMode = radio.value;
          render();
        });
      });
      cellEl.querySelector('[data-weight-col]')?.addEventListener('input', (e) => {
        cell.weightColumn = e.target.value;
        if (e.target.value.trim()) cell.weightMode = 'custom';
      });

      // Multi-select checkboxes for filter values (auto-switches operator to IN when > 1)
      cellEl.querySelectorAll('[data-toggle-fval]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const val = cb.dataset.toggleFval;
          const idx = state.filterPickedVals.indexOf(val);
          if (idx >= 0) state.filterPickedVals.splice(idx, 1);
          else state.filterPickedVals.push(val);
          render();
        });
      });

      // Preserve selected filter operator across popover re-renders
      cellEl.querySelector('[data-filter-op-select]')?.addEventListener('change', (e) => {
        state.filterDraftOp = e.target.value;
      });

      // Manual typing in filter value input syncs to state.filterPickedVals
      cellEl.querySelector('[data-filter-val-input]')?.addEventListener('input', (e) => {
        const raw = e.target.value;
        state.filterPickedVals = raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const hiddenVal = cellEl.querySelector('[data-add-filter-form] input[name="val"]');
        if (hiddenVal) hiddenVal.value = raw;
      });

      // Filters
      cellEl.querySelector('[data-add-filter-form]')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const rawVal = String(fd.get('val') || '').trim();
        if (!rawVal) {
          state.filterValsOpen = true;
          render();
          return;
        }
        let op = String(fd.get('op') || '=');
        if (op === '=' && rawVal.includes(',')) op = 'IN';
        cell.filters.push({
          column: String(fd.get('col') || ''),
          operator: op,
          value: rawVal
        });
        state.filterPickedVals = [];
        state.filterDraftOp = '=';
        state.filterValsOpen = false;
        state.openPopover = null;
        render();
      });

      cellEl.querySelectorAll('[data-rm-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          cell.filters.splice(Number(btn.dataset.rmFilter), 1);
          render();
        });
      });

      // Tabulate (Filas, Columnas, Estadística + Var)
      cellEl.querySelector('[data-set-group-form]')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        cell.groupBy = {
          column: String(fd.get('gcol') || ''),
          colsDim: String(fd.get('ccol') ?? ''),
          metricFn: String(fd.get('fn') || 'total'),
          metricCol: String(fd.get('mcol') || '*'),
          periodo: String(fd.get('periodo') || 'mes')
        };
        state.groupDraftCol = '';
        state.groupDraftColsDim = null;
        state.groupDraftVar = null;
        state.groupDraftFn = null;
        state.groupDraftPeriodo = null;
        state.groupOpenSub = null;
        state.openPopover = null;
        render();
      });

      cellEl.querySelector('[data-rm-group]')?.addEventListener('click', () => {
        cell.groupBy = null;
        render();
      });

      // Export cell result
      cellEl.querySelectorAll('[data-cell-export]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const res = state.resultsByCell.get(cellId);
          if (!onExport || !res || res.error) return;
          onExport(btn.dataset.cellExport, res.columns || [], res.rows || [], compileCellToSql(cell));
        });
      });
    });
  }

  // Cargar columnas y factor de expansión iniciales de las celdas existentes
  Promise.all([
    ...state.config.cells.map((c) => ensureColumns(c.source?.viewName)),
    ...Array.from(new Set(state.config.cells.map((c) => c.source?.survey).filter(Boolean))).map((s) =>
      ensureSurveyWeight(s)
    )
  ]).finally(() => render());
}

function getPlaySvg(size = 11) {
  return `<svg class="nb-play-svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.2 2.7a1 1 0 0 1 1.5-.86l8.2 5.3a1 1 0 0 1 0 1.72l-8.2 5.3A1 1 0 0 1 4.2 13.3V2.7Z"/></svg>`;
}

function getSpinnerSvg() {
  return `<svg class="nb-spin-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9"/></svg>`;
}

function escapeHtml(str = '') {
  return String(str).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
