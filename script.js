const menuToggle = document.querySelector('.menu-toggle');
const mainNav = document.querySelector('.main-nav');
const siteHeader = document.querySelector('.site-header');
const pageName = (href) => {
  const url = new URL(href, window.location.href);
  return (url.pathname.split('/').pop() || 'index.html').replace('.html', '') || 'index';
};
const currentPage = document.body.dataset.page || pageName(window.location.href);
const actualPage = pageName(window.location.href);
document.querySelectorAll('.main-nav a').forEach(link => {
  const name = pageName(link.href);
  const active = name === currentPage || (currentPage === 'cpd' && name === 'activities');
  link.classList.toggle('active', active);
  if (active) link.setAttribute('aria-current', name === actualPage ? 'page' : 'location');
  else link.removeAttribute('aria-current');
});
// The static nav is visible on narrow screens if JavaScript cannot initialise.
if (menuToggle && mainNav) {
  const mobile = window.matchMedia('(max-width: 980px)');
  const isOpen = () => mainNav.classList.contains('is-open');
  const setOpen = (open, returnFocus = false) => {
    mainNav.classList.toggle('is-open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Tutup menu' : 'Buka menu');
    if (returnFocus) menuToggle.focus();
  };
  menuToggle.addEventListener('click', () => setOpen(!isOpen()));
  mainNav.addEventListener('click', event => { if (event.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isOpen()) { event.preventDefault(); setOpen(false, true); }
  });
  document.addEventListener('click', event => { if (isOpen() && !siteHeader?.contains(event.target)) setOpen(false); });
  document.addEventListener('focusin', event => { if (isOpen() && !siteHeader?.contains(event.target)) setOpen(false); });
  const closeOnResize = () => setOpen(false);
  if (mobile.addEventListener) mobile.addEventListener('change', closeOnResize);
  else mobile.addListener(closeOnResize);
  document.documentElement.classList.add('site-enhanced');
}
const tabs = document.querySelectorAll('.filter-tab');
const publicationCards = document.querySelectorAll('.publication-card');

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    tabs.forEach((item) => item.classList.remove('active'));
    tabs.forEach((item) => item.setAttribute('aria-pressed', 'false'));
    tab.classList.add('active');
    tab.setAttribute('aria-pressed', 'true');
    const filter = tab.dataset.filter;
    publicationCards.forEach((card) => {
      card.classList.toggle('is-hidden', filter !== 'all' && card.dataset.category !== filter);
    });
  });
});



document.getElementById('current-year')?.replaceChildren(String(new Date().getFullYear()));

const carousel = document.querySelector('.hero-carousel');
if (carousel) {
  const slides = [...carousel.querySelectorAll('.hero-slide')];
  const dotNav = carousel.querySelector('.hero-dots');
  const dots = slides.map((_, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = `hero-dot${i === 0 ? ' is-active' : ''}`;
    dot.setAttribute('aria-label', `Tampilkan foto ${i + 1} dari ${slides.length}`);
    if (i === 0) dot.setAttribute('aria-current', 'true');
    dotNav.append(dot);
    return dot;
  });
  let active = 0;
  let timer;
  const show = (index) => {
    active = (index + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      const visible = i === active;
      slide.classList.toggle('is-active', visible);
      slide.setAttribute('aria-hidden', String(!visible));
      slide.querySelectorAll('a').forEach(link => { link.tabIndex = visible ? 0 : -1; });
      dots[i].classList.toggle('is-active', visible);
      if (visible) dots[i].setAttribute('aria-current', 'true');
      else dots[i].removeAttribute('aria-current');
    });
  };
  const stop = () => clearInterval(timer);
  const play = () => {
    stop();
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      timer = setInterval(() => show(active + 1), 6000);
  };
  carousel.querySelector('.hero-prev').addEventListener('click', () => { show(active - 1); play(); });
  carousel.querySelector('.hero-next').addEventListener('click', () => { show(active + 1); play(); });
  dots.forEach((dot, i) => dot.addEventListener('click', () => { show(i); play(); }));
  carousel.addEventListener('mouseenter', stop);
  carousel.addEventListener('mouseleave', play);
  carousel.addEventListener('focusin', stop);
  carousel.addEventListener('focusout', event => { if (!carousel.contains(event.relatedTarget)) play(); });
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : play());
  play();
}

// Support deep links into older collapsed activity archives.
function expandActivityTarget() {
  if (document.body.dataset.page !== 'activities' || !location.hash) return;
  const key = location.hash.slice(1);
  let id;
  try { id = decodeURIComponent(key); } catch { return; }
  const target = document.getElementById(id);
  if (!target) return;
  let parent = target.closest('details.event-year');
  if (parent && !parent.open) { parent.open = true; requestAnimationFrame(() => target.scrollIntoView({block:'start'})); }
}
expandActivityTarget();
window.addEventListener('hashchange', expandActivityTarget);
