(() => {
  'use strict';
  const slides = Array.from(document.querySelectorAll('.slide'));
  const previous = document.querySelector('#previous');
  const next = document.querySelector('#next');
  const counter = document.querySelector('#counter');
  const chapter = document.querySelector('#chapter');
  const overviewButton = document.querySelector('#overview');
  const announcer = document.querySelector('#announcer');
  let current = 0;
  let overview = false;

  function hashIndex() {
    const index = slides.findIndex((slide) => '#' + slide.id === location.hash);
    return index < 0 ? 0 : index;
  }

  function render(index, updateHash = true, moveFocus = false) {
    current = Math.max(0, Math.min(slides.length - 1, index));
    slides.forEach((slide, i) => {
      slide.hidden = !overview && i !== current;
      slide.setAttribute('aria-label', `${i + 1} / ${slides.length}: ${slide.querySelector('h1, h2').textContent.trim()}`);
    });
    previous.disabled = current === 0;
    next.disabled = current === slides.length - 1;
    counter.textContent = `${String(current + 1).padStart(2, '0')} / ${slides.length}`;
    chapter.value = slides[current].dataset.chapter;
    announcer.textContent = slides[current].getAttribute('aria-label');
    if (updateHash) {
      history.replaceState(null, '', '#' + slides[current].id);
    }
    if (moveFocus) {
      slides[current].focus({ preventScroll: true });
      slides[current].scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }

  document.body.classList.add('enhanced');
  previous.addEventListener('click', () => render(current - 1, true, overview));
  next.addEventListener('click', () => render(current + 1, true, overview));
  chapter.addEventListener('change', () => render(slides.findIndex((slide) => slide.dataset.chapter === chapter.value), true, overview));
  overviewButton.addEventListener('click', () => {
    overview = !overview;
    document.body.classList.toggle('overview', overview);
    overviewButton.setAttribute('aria-pressed', String(overview));
    overviewButton.textContent = overview ? '발표 보기' : '전체 보기';
    render(current);
    slides[current].scrollIntoView({ block: 'start', behavior: 'instant' });
  });
  document.querySelector('#print').addEventListener('click', () => window.print());
  window.addEventListener('hashchange', () => render(hashIndex(), false, overview));
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#slide-"]');
    if (!link) return;
    const index = slides.findIndex((slide) => '#' + slide.id === link.getAttribute('href'));
    if (index < 0) return;
    event.preventDefault();
    render(index, true, true);
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target.closest('input, select, textarea, [contenteditable="true"]')) return;
    if (event.key === ' ' && event.target.closest('button, a')) return;
    if (overview) return;
    const steps = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 };
    if (Object.hasOwn(steps, event.key)) {
      event.preventDefault();
      render(current + steps[event.key]);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      render(event.key === 'Home' ? 0 : slides.length - 1);
    }
  });
  render(hashIndex(), false);
})();
