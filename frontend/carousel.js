export function createCarousel({ controls, list, render }) {
  const navigation = controls.querySelector('.carousel-navigation');
  const position = controls.querySelector('#carousel-position');
  const autoplay = controls.querySelector('#carousel-play');
  const mode = controls.querySelector('#carousel-mode');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const interval = 8000;
  let ids = [];
  let activeId;
  let asList = false;
  let playing = false;
  let nextAt = 0;
  let startTouch;

  function resetTimer() {
    nextAt = Date.now() + interval;
  }

  function visibleEntries(entries, eligible) {
    const available = eligible && entries.length > 1;
    controls.hidden = !available;
    navigation.hidden = asList;
    list.classList.toggle('is-carousel', available && !asList);
    ids = available && !asList ? entries.map(({ id }) => id) : [];
    if (!ids.length) return entries;

    const index = Math.max(0, ids.indexOf(activeId));
    activeId = ids[index];
    const label = `${index + 1} из ${ids.length}`;
    if (position.textContent !== label) position.textContent = label;
    return [entries[index]];
  }

  function move(direction) {
    if (!ids.length) return;
    const index = ids.indexOf(activeId);
    activeId = ids[(index + direction + ids.length) % ids.length];
    resetTimer();
    render();

    if (!reducedMotion.matches) {
      list.firstElementChild.animate([
        { transform: `translateX(${direction * 20}px)`, opacity: 0.55 },
        { transform: 'translateX(0)', opacity: 1 },
      ], { duration: 220, easing: 'ease-out' });
    }
  }

  function setPlaying(value) {
    playing = value;
    autoplay.textContent = playing ? 'Пауза' : 'Автопрокрутка';
    autoplay.setAttribute('aria-label', playing ? 'Приостановить автопрокрутку' : 'Включить автопрокрутку');
    position.setAttribute('aria-live', playing ? 'off' : 'polite');
    resetTimer();
  }

  controls.querySelector('#carousel-previous').addEventListener('click', () => move(-1));
  controls.querySelector('#carousel-next').addEventListener('click', () => move(1));
  autoplay.addEventListener('click', () => setPlaying(!playing));
  mode.addEventListener('click', () => {
    asList = !asList;
    setPlaying(false);
    mode.textContent = asList ? 'Показать карусель' : 'Показать списком';
    render();
  });
  controls.addEventListener('keydown', (event) => {
    if (asList || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  list.addEventListener('touchstart', (event) => {
    startTouch = ids.length && event.touches.length === 1 ? event.touches[0] : undefined;
  }, { passive: true });
  list.addEventListener('touchend', (event) => {
    if (!startTouch) return;
    const touch = event.changedTouches[0];
    const x = touch.clientX - startTouch.clientX;
    const y = touch.clientY - startTouch.clientY;
    startTouch = undefined;
    if (Math.abs(x) > 55 && Math.abs(x) > Math.abs(y) * 1.5) move(x < 0 ? 1 : -1);
  }, { passive: true });
  list.addEventListener('touchcancel', () => { startTouch = undefined; }, { passive: true });
  reducedMotion.addEventListener('change', () => setPlaying(false));

  return {
    visibleEntries,
    resetPosition() {
      activeId = undefined;
      resetTimer();
    },
    advanceIfDue(busy) {
      if (!playing) return;
      const hovered = window.matchMedia('(hover: hover)').matches && list.matches(':hover');
      if (busy || document.hidden || !ids.length || hovered || list.matches(':focus-within') || startTouch) {
        resetTimer();
      } else if (Date.now() >= nextAt) {
        move(1);
      }
    },
  };
}
