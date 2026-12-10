function createGitWorkspaceAdapter({ state, getAppApi, loadStoredAgenticWorkspaceId }) {
  async function listWorkspaces(preferredId = '') {
    const api = getAppApi();
    if (typeof api?.listAgenticWorkspaces !== 'function') throw new Error('작업 공간 목록을 불러올 수 없습니다.');
    const result = await api.listAgenticWorkspaces({ gitOnly: true });
    if (!Array.isArray(result?.workspaces)) throw new Error('작업 공간 목록을 불러오지 못했습니다.');
    const workspaces = result.workspaces.filter((workspace) => workspace?.id);
    const activeId = state.agenticWorkspaceId || loadStoredAgenticWorkspaceId();
    const workspaceId = [preferredId, activeId].find((id) => workspaces.some((workspace) => workspace.id === id))
      || workspaces[0]?.id || '';
    return { workspaces, workspaceId };
  }

  async function browseWorkspace() {
    const api = getAppApi();
    if (typeof api?.selectAgenticWorkspace !== 'function') throw new Error('작업 폴더를 선택할 수 없습니다.');
    const result = await api.selectAgenticWorkspace({ title: 'Git 작업 폴더 선택', buttonLabel: '폴더 열기', gitOnly: true });
    if (result?.canceled) return null;
    if (!result?.workspace?.id) throw new Error('작업 폴더를 등록하지 못했습니다.');
    return result.workspace;
  }

  return { listWorkspaces, browseWorkspace };
}

module.exports = { createGitWorkspaceAdapter };
