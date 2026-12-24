/**
 * Cliente HTTP ligero para el backend FastAPI de GeoBots Survey Lake.
 */
async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    throw new Error(data?.detail || `Error HTTP ${res.status}`);
  }
  return data;
}

export const workspaceApi = {
  getFolderItems(folderId) {
    return requestJson(`/api/workspace/folders/${encodeURIComponent(folderId)}/items`);
  },

  getViewItems(viewName) {
    return requestJson(`/api/workspace/views/${encodeURIComponent(viewName)}`);
  },

  getFilePreview(fileId) {
    return requestJson(`/api/workspace/files/${encodeURIComponent(fileId)}/preview`);
  },

  createFolder({ name, owner, description, parent_id = null }) {
    return requestJson('/api/workspace/folders', {
      method: 'POST',
      body: JSON.stringify({ name, owner, description, parent_id })
    });
  },

  renameFolder(folderId, name) {
    return requestJson(`/api/workspace/folders/${encodeURIComponent(folderId)}/rename`, {
      method: 'PATCH',
      body: JSON.stringify({ name })
    });
  },

  deleteFolder(folderId) {
    return requestJson(`/api/workspace/folders/${encodeURIComponent(folderId)}`, {
      method: 'DELETE'
    });
  },

  createFile(folderId, payload) {
    return requestJson(`/api/workspace/folders/${encodeURIComponent(folderId)}/files`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  renameFile(fileId, name) {
    return requestJson(`/api/workspace/files/${encodeURIComponent(fileId)}/rename`, {
      method: 'PATCH',
      body: JSON.stringify({ name })
    });
  },

  updateFile(fileId, content) {
    return requestJson(`/api/workspace/files/${encodeURIComponent(fileId)}`, {
      method: 'PUT',
      body: JSON.stringify({ content })
    });
  },

  runFile(fileId, content) {
    return requestJson(`/api/workspace/files/${encodeURIComponent(fileId)}/run`, {
      method: 'POST',
      body: JSON.stringify(content !== undefined ? { content } : {})
    });
  },

  deleteFile(fileId) {
    return requestJson(`/api/workspace/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE'
    });
  },

  toggleFavorite(itemId) {
    return requestJson(`/api/workspace/items/${encodeURIComponent(itemId)}/favorite`, {
      method: 'PATCH'
    });
  },

  getTableMetadata(survey, table) {
    return requestJson(
      `/api/metadata/surveys/${encodeURIComponent(survey)}/tables/${encodeURIComponent(table)}`
    );
  },

  getSurveyWeight(survey) {
    return requestJson(`/api/metadata/surveys/${encodeURIComponent(survey)}/weight`);
  },

  previewLakeTable(survey, table, limit = 15) {
    return requestJson(
      `/api/lake/surveys/${encodeURIComponent(survey)}/tables/${encodeURIComponent(table)}/preview?limit=${limit}`
    );
  },

  executeSql(sql, limit = 200) {
    return requestJson('/api/query/sql', {
      method: 'POST',
      body: JSON.stringify({ sql, limit })
    });
  },

  querySelect(payload) {
    return requestJson('/api/query/select', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  queryTabulate(payload) {
    return requestJson('/api/query/tabulate', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  refreshLake() {
    return requestJson('/api/lake/refresh', { method: 'POST' });
  }
};
