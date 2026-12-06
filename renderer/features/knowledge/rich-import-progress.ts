const { renderGenerationActivity } = require('./generation-activity-view');

function progressLabel(value) {
  const labels = {capturing:'파일을 가져오고 있습니다',extracting:'본문과 이미지를 추출하고 있습니다',input_review:'Wiki 생성을 준비하고 있습니다',
    source_saved:'원문을 보관했습니다',planning:'문서를 의미 단위로 나누고 있습니다',boundary_review:'분할 경계를 확인하고 있습니다',
    reviewing:'검토할 초안을 준비하고 있습니다',committed:'저장을 마무리하고 있습니다'};
  return labels[value] || (/[가-힣]/.test(String(value || '')) ? value : '문서를 처리하고 있습니다');
}

function generationCountLabel(session) {
  const progress = session?.generationProgress;
  if (progress?.stage === 'writing' && progress.version !== 5 && progress.totalPlanned) {
    return `작성 범위 ${progress.completedUnits || 0}/${progress.totalPlanned}개 완료`;
  }
  const count = session?.completedCount ?? session?.draft?.completedWikis?.length;
  const parts = [];
  if (count) parts.push(`완료한 초안 ${count}개 보관`);
  if (progress?.version === 5 && progress.totalElements) {
    parts.push(`원문 ${progress.processedElements || 0}/${progress.totalElements}자 처리`);
  }
  return parts.join(' · ');
}

function createKnowledgeImportProgress({
  api, getDialog, getSession, setSession, getDownloadId, isStaging, isRechecking, setError, render
}: any) {
  let busy = false, savingWiki = false, polling = null;
  let cancelOperation = false, cancelBatch = false, cancelStaging = false;

  const activityFolds = new Map();
  let activityRenderKey = '';
  function updateActivityHost() {
    const host = getDialog()?.querySelector('[data-rich-activity]');
    const session = getSession();
    if (!host) return;
    const key = JSON.stringify([session?.id,session?.activity,busy,busy ? Math.floor(Date.now()/5000) : 0]);
    if (key === activityRenderKey && host.childElementCount) return;
    const scroller = host.closest('.wiki-composer-scroll');
    const following = scroller && scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight < 80;
    const scrollTop = scroller?.scrollTop || 0;
    const innerScrolls = Array.from(host.querySelectorAll('pre')).map((el: any) => el.scrollTop);
    host.innerHTML = renderGenerationActivity(session?.activity,busy,Boolean(session?.error));
    host.querySelectorAll('[data-rich-activity-key]').forEach((el: any) => {
      const foldKey = session?.id + ':' + busy + ':' + el.dataset.richActivityKey;
      if (activityFolds.has(foldKey)) el.open = activityFolds.get(foldKey);
    });
    host.querySelectorAll('pre').forEach((el: any,index) => {el.scrollTop = innerScrolls[index] || 0;});
    if (scroller) scroller.scrollTop = following ? scroller.scrollHeight : scrollTop;
    activityRenderKey = key;
  }

  async function withProgress(operation, kind = 'generate') {
    busy = true; savingWiki = kind === 'save'; cancelOperation = false; setError(''); render();
    let inFlight = false;
    const operationId = Symbol();
    polling = operationId;
    const update = async () => {
      if (inFlight || polling !== operationId) return;
      inFlight = true;
      try {
        let label = '';
        const downloadId = getDownloadId();
        const session = getSession();
        if (downloadId) {
          const current = await api().knowledgeDownloadStatus({requestId:downloadId});
          label = '다운로드 ' + (current.received/1024/1024).toFixed(1) + ' MiB' +
            (current.total ? ' / ' + (current.total/1024/1024).toFixed(1) + ' MiB' : '');
        } else if (session?.id) {
          const sessionId = session.id;
          const current = await api().knowledgeGetImport({sessionId,progressOnly:true});
          const activeSession = getSession();
          if (polling !== operationId || activeSession?.id !== sessionId) return;
          activeSession.activity = current.activity;
          const heading=getDialog()?.querySelector('[data-rich-progress-title]');
          if (heading) heading.textContent=isRechecking() ? '원문 대조 중' : current.snapshotId ? 'Wiki 초안 작성 중' : '자료 준비 중';
          const completed=getDialog()?.querySelector('[data-rich-completed-count]');
          if (completed) completed.textContent = generationCountLabel(current);
          label = current.activity?.phase || (current.progress ? progressLabel(current.progress.phase) : progressLabel(current.phase));
          updateActivityHost();
        }
        if (polling !== operationId) return;
        const status = getDialog()?.querySelector('[data-rich-progress]');
        if (status && status.textContent !== label) status.textContent = label;
      } catch {
        if (polling === operationId) {
          const status = getDialog()?.querySelector('[data-rich-progress]');
          if (status) status.textContent = '진행 상태를 가져오지 못했습니다. 연결을 다시 확인하고 있습니다.';
        }
      } finally {inFlight = false;}
    };
    const interval = savingWiki ? null : setInterval(() => {void update();},500);
    // Start the operation before polling, so download/import IDs exist first.
    try { await operation(); }
    catch (error) {
      const sessionId = getSession()?.id;
      if (sessionId) setSession(await api().knowledgeGetImport({ sessionId }).catch(getSession));
      throw error;
    }
    finally { clearInterval(interval); polling = null; busy = false; savingWiki = false; render(); }
  }

  async function cancel() {
    cancelBatch = true;
    cancelOperation = true;
    if (isStaging()) { cancelStaging = true; return; }
    const downloadId = getDownloadId();
    if (downloadId) await api().knowledgeCancelDownload({ requestId: downloadId });
    else {
      const sessionId = getSession()?.id;
      if (sessionId) await api().knowledgeCancelImport({ sessionId });
    }
  }

  function rememberActivityFold(details) {
    if (details?.dataset.richActivityKey) {
      activityFolds.set(getSession()?.id + ':' + busy + ':' + details.dataset.richActivityKey, !details.open);
    }
  }

  function renderActivity() {
    activityRenderKey = '';
    updateActivityHost();
  }

  return {
    withProgress, cancel, rememberActivityFold, renderActivity,
    resetBatchCancellation() { cancelBatch = false; },
    resetStagingCancellation() { cancelStaging = false; },
    get busy() { return busy; },
    get savingWiki() { return savingWiki; },
    get operationCanceled() { return cancelOperation; },
    get batchCanceled() { return cancelBatch; },
    get stagingCanceled() { return cancelStaging; }
  };
}

module.exports = { createKnowledgeImportProgress, progressLabel, generationCountLabel };
