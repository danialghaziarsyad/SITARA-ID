(() => {
  const stage = document.querySelector('.sitara-stage');
  const mark = document.querySelector('.logo-mark');
  const divider = document.querySelector('.logo-divider');
  const wordWindow = document.querySelector('.wordmark-window');
  const wordmark = document.querySelector('.logo-wordmark');
  const gloss = document.querySelector('.gloss-sweep');
  const fallback = document.querySelector('.static-fallback');

  if (!stage || !mark || !divider || !wordWindow || !wordmark || !gloss) return;

  // If GSAP is blocked/offline, show the complete logo instead of a blank area.
  if (!window.gsap) {
    fallback.style.display = 'block';
    return;
  }

  const gsap = window.gsap;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (reduceMotion) {
    mark.style.clipPath = 'inset(0 0 0 0)';
    mark.style.opacity = '1';
    mark.style.filter = 'none';
    mark.style.transform = 'none';
    divider.style.opacity = '1';
    divider.style.transform = 'scaleY(1)';
    wordWindow.style.opacity = '1';
    wordWindow.style.visibility = 'visible';
    wordmark.style.transform = 'translateX(0)';
    return;
  }

  // Exact same hidden state at the start and end makes the 10-second loop seamless.
  gsap.set(mark, {
    clipPath: 'inset(0 100% 0 0)',
    opacity: 0,
    filter: 'blur(7px)',
    scale: 0.985,
    transformOrigin: 'left center'
  });
  gsap.set(divider, { opacity: 0, scaleY: 0, transformOrigin: 'center center' });
  gsap.set(wordWindow, { opacity: 0, visibility: 'hidden' });
  gsap.set(wordmark, { xPercent: -100, opacity: 0 });
  gsap.set(gloss, { xPercent: 0, x: '-160%', opacity: 0 });

  const tl = gsap.timeline({
    repeat: -1,
    repeatDelay: 0,
    defaults: { ease: 'power2.out' }
  });

  // 0.0–1.35s: reveal the S / leaf symbol with a soft, clean wipe.
  tl.to(mark, {
    clipPath: 'inset(0 0% 0 0)',
    opacity: 1,
    filter: 'blur(0px)',
    scale: 1,
    duration: 1.35,
    ease: 'power3.out'
  }, 0);

  // 1.40–1.95s: divider grows vertically from its midpoint.
  tl.to(divider, {
    opacity: 1,
    scaleY: 1,
    duration: 0.55,
    ease: 'power2.out'
  }, 1.40);

  // 2.00–3.20s: wordmark and subtitle slide out from behind the divider.
  tl.set(wordWindow, { visibility: 'visible' }, 1.98);
  tl.to(wordWindow, { opacity: 1, duration: 0.12 }, 1.98);
  tl.to(wordmark, {
    xPercent: 0,
    opacity: 1,
    duration: 1.20,
    ease: 'power3.out'
  }, 2.00);

  // 3.35–4.70s: subtle glossy light sweep across the full composition.
  tl.to(gloss, { opacity: 0.82, duration: 0.18, ease: 'sine.out' }, 3.35);
  tl.to(gloss, { x: '760%', duration: 1.10, ease: 'power1.inOut' }, 3.48);
  tl.to(gloss, { opacity: 0, duration: 0.20, ease: 'sine.in' }, 4.48);

  // 4.70–6.45s: hold the complete brand mark for readability.
  tl.to({}, { duration: 1.75 }, 4.70);

  // 6.45–7.55s: text retracts left and disappears behind the divider.
  tl.to(wordmark, {
    xPercent: -100,
    opacity: 0,
    duration: 1.10,
    ease: 'power3.in'
  }, 6.45);
  tl.to(wordWindow, { opacity: 0, duration: 0.12 }, 7.43);
  tl.set(wordWindow, { visibility: 'hidden' }, 7.56);

  // 7.58–8.05s: divider contracts toward its center.
  tl.to(divider, {
    opacity: 0,
    scaleY: 0,
    duration: 0.47,
    ease: 'power2.in'
  }, 7.58);

  // 8.15–9.55s: symbol retracts; 0.45s clear frame before the next loop.
  tl.to(mark, {
    clipPath: 'inset(0 100% 0 0)',
    opacity: 0,
    filter: 'blur(7px)',
    scale: 0.985,
    duration: 1.40,
    ease: 'power3.in'
  }, 8.15);
  tl.to({}, { duration: 0.45 }, 9.55);
})();
