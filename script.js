const menuToggle = document.querySelector('.menu-toggle');
const mainNav = document.querySelector('.main-nav');

const pageName = (href) => {
  const url = new URL(href, window.location.href);
  return (url.pathname.split('/').pop() || 'index.html').replace('.html', '') || 'index';
};

// Consolidate the former Activities and CPD navigation while preserving legacy page links.
document.querySelectorAll('.main-nav, .site-footer .footer-column').forEach(group => {
  const links = [...group.querySelectorAll('a')];
  const activities = links.find(link => pageName(link.href) === 'activities');
  const cpd = links.find(link => pageName(link.href) === 'cpd');
  const knowledge = links.find(link => pageName(link.href) === 'publications');
  if (knowledge) knowledge.textContent = 'Knowledge Hub';
  if (activities && cpd) { activities.textContent = 'Kegiatan & CPD'; cpd.remove(); }
  else if (activities && /Kegiatan/i.test(activities.textContent)) activities.textContent = 'Kegiatan & CPD';
});
const currentPage = document.body.dataset.page || pageName(window.location.href);
// Route member calls-to-action through the public membership information page.
document.querySelectorAll('.site-header .nav-cta').forEach(link => {
  if (currentPage === 'membership') {
    link.href = '#layanan-anggota';
  } else if (/gabungAEEVI|membership\.html/i.test(link.getAttribute('href') || '')) {
    link.href = 'membership.html#layanan-anggota';
  }
  if (currentPage === 'membership' || /gabungAEEVI|membership\.html/i.test(link.getAttribute('href') || '')) {
    link.innerHTML = 'Portal Anggota <span aria-hidden="true">↗</span>';
  }
});
document.querySelectorAll('.main-nav a').forEach((link) => {
  link.classList.toggle('active', pageName(link.href) === currentPage);
});

menuToggle?.addEventListener('click', () => {
  const isOpen = mainNav?.classList.toggle('is-open') || false;
  menuToggle.setAttribute('aria-expanded', String(isOpen));
  menuToggle.setAttribute('aria-label', isOpen ? 'Tutup menu' : 'Buka menu');
});

document.querySelectorAll('.main-nav a').forEach((link) => {
  link.addEventListener('click', () => {
    mainNav?.classList.remove('is-open');
    menuToggle?.setAttribute('aria-expanded', 'false');
    menuToggle?.setAttribute('aria-label', 'Buka menu');
  });
});

if ('IntersectionObserver' in window) {
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });

  document.querySelectorAll('.reveal').forEach((element) => revealObserver.observe(element));
} else {
  document.querySelectorAll('.reveal').forEach((element) => element.classList.add('is-visible'));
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
