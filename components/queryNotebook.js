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
    distinctValuesCache: new Map(), // key: `${viewName}::${col}` -> string[]
    loadingDistinctKey: null,
    resultsByCell: new Map(),
    runningCellIds: new Set(),
    openPopover: null, // { cellId, kind: 'vars' | 'filter' | 'group' | 'sql' }
    varSearch: '',
    filterSearch: '',
    filterDraftCol: '',
    filterPickedVals: [],
    groupSearch: '',
    widgetListScrollTop: 0,
    saving: false
  };

  function closeActivePopover() {
    if (!state.openPopover) return;
    state.openPopover = null;
    state.varSearch = '';
    state.filterSearch = '';
    state.groupSearch = '';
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
        const cols = await onFetchSchema(match);
        match.columns = cols;
        state.columnsByView.set(viewName, cols);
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
    const pop = state.openPopover?.cellId === cell.id ? state.openPopover.kind : null;
    const isActiveCell = state.activeCellId === cell.id || Boolean(pop) || isRunning;
    const sql = compileCellToSql(cell);
    const cellTitle = cell.title || `Consulta ${idx + 1}`;
    const statusText = isRunning
      ? 'Ejecutando...'
      : result && !result.error
        ? `✓ ${result.elapsed_ms ? `${result.elapsed_ms} ms` : 'OK'}`
        : '';

    const isGrouped = Boolean(cell.groupBy && cell.groupBy.column);
    const varsLabel =
      cell.columns.length === 0 ? 'Variables: Todas' : `Variables (${cell.columns.length})`;
    const filtersLabel =
      (cell.filters || []).length === 0 ? 'Filtros' : `Filtros (${cell.filters.length})`;
    const groupLabel = isGrouped
      ? `Agrupar: ${cell.groupBy.column} · ${cell.groupBy.metricFn}(${cell.groupBy.metricCol || '*'})`
      : 'Agrupar';

    let varsWidgetHtml = '';
    if (pop === 'vars') {
      // Mantener orden fijo del catálogo para que la lista NO salte al marcar/desmarcar
      const q = state.varSearch.trim().toLowerCase();
      const filtered = cols.filter((c) => (!q ? true : c.toLowerCase().includes(q)));
      const selectedSet = new Set(cell.columns);
      varsWidgetHtml = `
        <div class="nb-widget-popover nb-widget-vars" data-widget-popover>
          <div class="nb-widget-head">
            <input type="text" class="nb-mini-input nb-widget-search" data-var-search placeholder="Buscar variable..." value="${escapeHtml(state.varSearch)}" />
          </div>
          <div class="nb-widget-list" data-vars-scroll-list>
            ${
              filtered.length === 0
                ? `<span class="nb-inline-muted" style="padding:0.4rem;">Sin coincidencias</span>`
                : filtered
                    .slice(0, 120)
                    .map(
                      (c) => `
                  <label class="nb-var-check-item ${selectedSet.has(c) ? 'is-on' : ''}">
                    <input type="checkbox" data-toggle-var="${escapeHtml(c)}" ${selectedSet.has(c) ? 'checked' : ''} />
                    <span title="${escapeHtml(c)}">${escapeHtml(c)}</span>
                  </label>
                `
                    )
                    .join('')
            }
          </div>
          <div class="nb-widget-foot">
            <button type="button" class="nb-min-link" data-clear-vars>Todas (*)</button>
            <button type="button" class="nb-mini-ok" data-close-pop>Listo</button>
          </div>
        </div>
      `;
    }

    let filterWidgetHtml = '';
    if (pop === 'filter') {
      const baseFilterPool = cell.columns.length > 0 ? cell.columns : cols;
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
      const autoOp = pickedSet.size > 1 ? 'IN' : '=';
      const autoVal = state.filterPickedVals.join(', ');

      filterWidgetHtml = `
        <div class="nb-widget-popover nb-widget-filter" data-widget-popover>
          ${activeFiltersList}
          <form class="nb-widget-form" data-add-filter-form>
            <input type="text" class="nb-mini-input nb-widget-search" data-filter-search placeholder="Buscar variable..." value="${escapeHtml(state.filterSearch)}" />
            <select name="col" class="nb-mini-select" data-filter-col-select>
              ${
                filterCols.length === 0
                  ? `<option value="">Sin coincidencias</option>`
                  : filterCols
                      .slice(0, 80)
                      .map(
                        (c) =>
                          `<option value="${escapeHtml(c)}" ${c === selectedFilterCol ? 'selected' : ''}>${escapeHtml(c)}</option>`
                      )
                      .join('')
              }
            </select>
            <div class="nb-widget-form-row">
              <select name="op" class="nb-mini-select nb-op-select" data-filter-op-select>
                <option value="=" ${autoOp === '=' ? 'selected' : ''}>=</option>
                <option value="IN" ${autoOp === 'IN' ? 'selected' : ''}>IN</option>
                <option value="!=">!=</option>
                <option value=">">&gt;</option>
                <option value=">=">&gt;=</option>
                <option value="<">&lt;</option>
                <option value="<=">&lt;=</option>
                <option value="CONTAINS">contiene</option>
              </select>
              <input type="text" name="val" class="nb-mini-input" data-filter-val-input placeholder="Valor o varios con coma..." value="${escapeHtml(autoVal)}" required />
            </div>
            <div class="nb-widget-list nb-val-checklist">
              ${
                isLoadingVals
                  ? `<span class="nb-inline-muted" style="padding:0.35rem;">Cargando valores...</span>`
                  : Array.isArray(distinctVals) && distinctVals.length > 0
                    ? distinctVals
                        .map(
                          (v) => `
                        <label class="nb-var-check-item ${pickedSet.has(v) ? 'is-on' : ''}">
                          <input type="checkbox" data-toggle-fval="${escapeHtml(v)}" ${pickedSet.has(v) ? 'checked' : ''} />
                          <span title="${escapeHtml(v)}">${escapeHtml(v)}</span>
                        </label>
                      `
                        )
                        .join('')
                    : `<span class="nb-inline-muted" style="padding:0.35rem;">Escribe uno o varios valores</span>`
              }
            </div>
            <div class="nb-widget-foot">
              <button type="button" class="nb-min-link" data-close-pop>Cerrar</button>
              <button type="submit" class="nb-mini-ok">+ Agregar${pickedSet.size > 1 ? ` (IN ${pickedSet.size})` : ''}</button>
            </div>
          </form>
        </div>
      `;
    }

    let groupWidgetHtml = '';
    if (pop === 'group') {
      // Si el usuario seleccionó Variables, Agrupar consume SOLO esas variables; si no eligió ninguna, usa todas
      const baseGroupPool = cell.columns.length > 0 ? cell.columns : cols;
      const groupCols = filterAndPrioritizeCols(baseGroupPool, cell.columns, state.groupSearch);
      const metricCols = baseGroupPool;
      groupWidgetHtml = `
        <div class="nb-widget-popover nb-widget-group" data-widget-popover>
          <div class="nb-widget-note">
            ${
              cell.columns.length > 0
                ? `Usando tus ${cell.columns.length} variables seleccionadas.`
                : 'Usando todas las columnas (elige en Variables para acotar).'
            }
          </div>
          <form class="nb-widget-form" data-set-group-form>
            <input type="text" class="nb-mini-input nb-widget-search" data-group-search placeholder="Buscar variable..." value="${escapeHtml(state.groupSearch)}" />
            <select name="gcol" class="nb-mini-select">
              ${
                groupCols.length === 0
                  ? `<option value="">Sin coincidencias</option>`
                  : groupCols
                      .slice(0, 80)
                      .map(
                        (c) =>
                          `<option value="${escapeHtml(c)}" ${cell.groupBy?.column === c ? 'selected' : ''}>Agrupar por: ${escapeHtml(c)}</option>`
                      )
                      .join('')
              }
            </select>
            <div class="nb-widget-form-row">
              <select name="fn" class="nb-mini-select nb-op-select">
                ${['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']
                  .map((fn) => `<option value="${fn}" ${cell.groupBy?.metricFn === fn ? 'selected' : ''}>${fn}</option>`)
                  .join('')}
              </select>
              <select name="mcol" class="nb-mini-select">
                <option value="*">* (filas)</option>
                ${metricCols
                  .slice(0, 80)
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c)}" ${cell.groupBy?.metricCol === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
                  )
                  .join('')}
              </select>
            </div>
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

    const sqlPanelHtml =
      pop === 'sql'
        ? `<div class="nb-inline-panel nb-sql-panel"><pre class="ws-code-block"><code>${escapeHtml(sql)}</code></pre></div>`
        : '';

    let outputHtml = '';
    if (result) {
      if (result.error) {
        outputHtml = `<div class="nb-cell-output"><div class="ws-run-error">${escapeHtml(result.error)}</div></div>`;
      } else {
        outputHtml = `
          <div class="nb-cell-output">
            <div class="nb-output-meta">
              <span>${result.row_count ?? result.rows?.length ?? 0} filas${result.elapsed_ms ? ` · ${result.elapsed_ms} ms` : ''}</span>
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

          <!-- Cuerpo minimalista de 1 sola fila con Widgets separados: Encuesta -> Tabla -> Variables -> Filtros -> Agrupar -->
          <div class="nb-db-body">
            <div class="nb-widget-bar">
              <select class="nb-table-picker nb-survey-picker" data-pick-survey aria-label="Encuesta" title="Encuesta">
                ${
                  surveysList.length === 0
                    ? `<option value="">Sin encuestas</option>`
                    : surveysList
                        .map(
                          (s) =>
                            `<option value="${escapeHtml(s)}" ${s === activeSurvey ? 'selected' : ''}>${escapeHtml(s)}</option>`
                        )
                        .join('')
                }
              </select>

              <select class="nb-table-picker" data-pick-source aria-label="Tabla" title="Tabla">
                ${
                  tablesInSurvey.length === 0
                    ? `<option value="">Sin tablas</option>`
                    : tablesInSurvey
                        .map(
                          (t) =>
                            `<option value="${escapeHtml(t.viewName)}" ${t.viewName === cell.source?.viewName ? 'selected' : ''}>${escapeHtml(t.table)}</option>`
                        )
                        .join('')
                }
              </select>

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

              <label class="nb-limit-widget" title="Límite de filas">
                <span>Límite</span>
                <input type="number" class="nb-limit-inline" data-cell-limit min="1" max="10000" value="${cell.source?.limit || 100}" />
              </label>
            </div>
          </div>

          ${sqlPanelHtml}
          ${outputHtml}
        </div>
      </div>
    `;
  }

  async function runCell(cell) {
    if (!onRunSql) return;
    state.runningCellIds.add(cell.id);
    render();
    try {
      const sql = compileCellToSql(cell);
      const res = await onRunSql(sql, state.config);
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

      cellEl.querySelector('[data-pick-survey]')?.addEventListener('change', async (e) => {
        const survey = e.target.value;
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
        state.openPopover = null;
        if (firstTable?.viewName) await ensureColumns(firstTable.viewName);
        render();
      });

      cellEl.querySelector('[data-pick-source]')?.addEventListener('change', async (e) => {
        const viewName = e.target.value;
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
        state.openPopover = null;
        await ensureColumns(viewName);
        render();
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
            state.filterPickedVals = [];
            if (firstCol) loadDistinctValues(cell.source?.viewName, firstCol);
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

      const filterSearchEl = cellEl.querySelector('[data-filter-search]');
      filterSearchEl?.addEventListener('input', (e) => {
        state.filterSearch = e.target.value;
        render();
        const restored = containerEl.querySelector(`[data-cell-id="${cellId}"] [data-filter-search]`);
        if (restored) {
          restored.focus();
          restored.setSelectionRange(restored.value.length, restored.value.length);
        }
      });

      const groupSearchEl = cellEl.querySelector('[data-group-search]');
      groupSearchEl?.addEventListener('input', (e) => {
        state.groupSearch = e.target.value;
        render();
        const restored = containerEl.querySelector(`[data-cell-id="${cellId}"] [data-group-search]`);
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

      // Filter column change -> reset picked values & fetch distinct values from Lake
      cellEl.querySelector('[data-filter-col-select]')?.addEventListener('change', (e) => {
        state.filterDraftCol = e.target.value;
        state.filterPickedVals = [];
        loadDistinctValues(cell.source?.viewName, state.filterDraftCol);
        render();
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

      // Filters
      cellEl.querySelector('[data-add-filter-form]')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const rawVal = String(fd.get('val') || '').trim();
        let op = String(fd.get('op') || '=');
        if (op === '=' && rawVal.includes(',')) op = 'IN';
        cell.filters.push({
          column: String(fd.get('col') || ''),
          operator: op,
          value: rawVal
        });
        state.filterPickedVals = [];
        state.openPopover = null;
        render();
      });

      cellEl.querySelectorAll('[data-rm-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          cell.filters.splice(Number(btn.dataset.rmFilter), 1);
          render();
        });
      });

      // Group By
      cellEl.querySelector('[data-set-group-form]')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        cell.groupBy = {
          column: String(fd.get('gcol') || ''),
          metricFn: String(fd.get('fn') || 'COUNT'),
          metricCol: String(fd.get('mcol') || '*')
        };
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

  // Cargar columnas iniciales de las celdas existentes
  Promise.all(state.config.cells.map((c) => ensureColumns(c.source?.viewName))).finally(() => render());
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
