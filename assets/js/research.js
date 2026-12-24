/* Interactive examples for the Research folders. */
(() => {
  'use strict';
  const root = document.documentElement;
  const local = (en, zh) => root.dataset.lang === 'zh' ? zh : en;

  // A tall folder scrolls until its bottom reaches the viewport. Its tab stays in the stack.
  const folders = document.querySelectorAll('.folders-stack .folder');
  const tall = new Set();
  function clipContent() {
    // Keep scrolled content below its own tab, even as the stack leaves the viewport.
    const offsets = Array.from(tall, folder => [folder, folder.querySelector('.folder-tabs').offsetTop]);
    for (const [folder, offset] of offsets) folder.style.setProperty('--covered', offset + 'px');
  }
  function fit(folder) {
    const min = parseFloat(getComputedStyle(folder).minHeight);
    if (min > 0 && folder.offsetHeight > Math.ceil(min)) tall.add(folder);
    else tall.delete(folder);
    folder.classList.toggle('is-tall', tall.has(folder));
  }
  const sizes = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      target.style.setProperty('--folder-height', contentRect.height + 'px');
      fit(target);
    }
    clipContent();
  });
  folders.forEach(folder => sizes.observe(folder));
  window.addEventListener('resize', () => { folders.forEach(fit); clipContent(); });
  window.addEventListener('scroll', clipContent, { passive: true });

  // Point Pattern Studio examples and scores from Patterning_Explain, slides 5–7.
  const pairs = [[0.03, -0.30], [0.15, -0.22], [-0.63, -0.49]];
  const test = document.querySelector('.pattern-test');
  const choices = test.querySelectorAll('.pattern-pair button');
  const round = document.getElementById('pattern-round');
  const feedback = document.getElementById('pattern-feedback');
  const next = document.getElementById('pattern-next');
  let index = 0, selected = null;

  function render() {
    const scores = pairs[index];
    const answer = Math.abs(scores[0]) < Math.abs(scores[1]) ? 0 : 1;
    const letter = answer ? 'B' : 'A';
    round.textContent = local('Pair ', '第 ') + (index + 1) + ' / ' + pairs.length + local('', ' 組');
    choices.forEach((button, i) => {
      const score = (scores[i] < 0 ? '−' : '+') + Math.abs(scores[i]).toFixed(2);
      button.querySelector('span').textContent = (i ? 'B' : 'A') + (selected === null ? '' : '   ' + score);
      button.setAttribute('aria-pressed', selected === i);
    });
    if (selected === null) {
      feedback.textContent = local('Pick A or B to reveal both scores.', '選 A 或 B，看看兩張圖的分數。');
    } else {
      const result = selected === answer ? local('Correct. ', '答對了！') : local('Look again. ', '再看一看，');
      feedback.textContent = result + local(letter + ' is closer to zero, the random baseline.', letter + ' 的分數更接近 0，也更接近隨機分布。');
    }
    next.hidden = selected === null;
    next.textContent = index === pairs.length - 1 ? local('Try again', '再玩一次') : local('Next pair', '下一組');
  }
  function showPair() {
    selected = null;
    choices.forEach((button, i) => {
      button.querySelector('img').src = 'assets/img/research/points-' + (index + 1) + (i ? 'b' : 'a') + '.png';
    });
    render();
  }
  choices.forEach((button, i) => {
    button.onclick = () => { selected = i; render(); };
  });
  next.onclick = () => {
    index = (index + 1) % pairs.length;
    showPair();
    choices[0].focus({ preventScroll: true });
  };
  showPair();
  test.hidden = false;
  new MutationObserver(render).observe(root, { attributes: true, attributeFilter: ['data-lang'] });

  // Start the silent clip on first view, allowing visitors to pause it with native controls.
  const video = document.querySelector('.vision-media video');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      video.play().catch(() => {});
    }, { threshold: 0.25 });
    observer.observe(video);
  }
})();
