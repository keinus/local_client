const SHUTDOWN_PHASES = {
  starting: { progress: 5, status: '종료 준비 중', detail: '종료 요청을 확인하고 새 작업 접수를 중지합니다.' },
  canceling_jobs: { progress: 18, status: '대기 작업 취소 중', detail: '추가 큐 작업과 진행 중인 네트워크 요청을 정리합니다.' },
  stopping_provider: { progress: 32, status: '서비스 정리 중', detail: '새 요청을 차단하고 로컬 서비스를 안전하게 닫습니다.' },
  canceling_queue: { progress: 44, status: 'GPU 대기열 취소 중', detail: '아직 시작하지 않은 GPU 작업을 취소합니다.' },
  waiting_for_gpu: { progress: 58, status: '현재 GPU 작업 완료 대기 중', detail: '현재 실행 중인 GPU 작업 한 건이 끝나면 바로 종료합니다.' },
  stopping_gpu: { progress: 72, status: 'GPU 프로세스 정리 중', detail: '완료된 GPU 작업의 런타임과 프로세스를 분리 종료합니다.' },
  closing_storage: { progress: 86, status: '벡터 저장소 정리 중', detail: '검색 인덱스와 저장소 연결을 안전하게 닫습니다.' },
  closing_database: { progress: 94, status: '데이터베이스 정리 중', detail: '남은 데이터베이스 연결을 마무리합니다.' },
  complete: { progress: 100, status: '종료 준비 완료', detail: '정리가 완료되었습니다. 앱을 종료합니다.' }
};

function createShutdownView(_dependencies: any = {}) {
  let shutdownStartedAt = 0;
  let shutdownElapsedTimer: any = null;

  function formatShutdownElapsed(value) {
    const totalSeconds = Math.max(0, Math.floor(Number(value || 0) / 1000));
    if (totalSeconds < 60) return `${totalSeconds}초`;
    return `${Math.floor(totalSeconds / 60)}분 ${totalSeconds % 60}초`;
  }

  function renderShutdownProgress(progress: any = {}) {
    const overlay = document.getElementById('shutdownOverlay');
    if (!overlay) return;
    const phase = String(progress.phase || 'starting');
    const phaseView = SHUTDOWN_PHASES[phase] || SHUTDOWN_PHASES.starting;
    const now = Date.now();
    if (!shutdownStartedAt) shutdownStartedAt = now - Math.max(0, Number(progress.elapsedMs || 0));
    document.documentElement.classList.add('app-shutting-down');
    overlay.hidden = false;
    overlay.dataset.phase = phase;

    const title = document.getElementById('shutdownTitle');
    const detail = document.getElementById('shutdownDetail');
    const status = document.getElementById('shutdownStatus');
    const elapsed = document.getElementById('shutdownElapsed');
    const progressNode = document.getElementById('shutdownProgress');
    const progressBar = document.getElementById('shutdownProgressBar');
    if (title) {
      title.textContent = phase === 'waiting_for_gpu'
        ? '현재 GPU 작업을 마치는 중입니다'
        : '안전하게 종료하는 중입니다';
    }
    if (detail) {
      const canceledQueued = Math.max(0, Number(progress.canceledQueued || 0));
      detail.textContent = canceledQueued > 0 && phase === 'canceling_queue'
        ? `${canceledQueued}개의 대기 GPU 작업을 취소했습니다. 현재 작업만 완료한 뒤 종료합니다.`
        : phaseView.detail;
    }
    if (status) status.textContent = phaseView.status;
    if (progressNode) {
      progressNode.setAttribute('aria-valuenow', String(phaseView.progress));
      progressNode.setAttribute('aria-valuetext', phaseView.status);
    }
    if (progressBar) progressBar.style.width = `${phaseView.progress}%`;

    const updateElapsed = () => {
      if (elapsed) elapsed.textContent = formatShutdownElapsed(Date.now() - shutdownStartedAt);
    };
    updateElapsed();
    if (!shutdownElapsedTimer && phase !== 'complete') {
      shutdownElapsedTimer = setInterval(updateElapsed, 1000);
    }
    if (phase === 'complete' && shutdownElapsedTimer) {
      clearInterval(shutdownElapsedTimer);
      shutdownElapsedTimer = null;
    }
  }

  return { renderShutdownProgress };
}

module.exports = { createShutdownView };
