(function () {
    'use strict';

    document.documentElement.classList.add('js-reveal');

    const html = document.documentElement;
    const langToggle = document.getElementById('lang-toggle');
    const LANG_KEY = 'sob_lang';
    const MUSIC_MUTED_KEY = 'sob_music_muted';
    const MUSIC_STATE_KEY = 'sob_music_state';

    let pageAbortController = null;
    let testimonialAutoTimer = null;
    let activeLightbox = null;

    function trackEvent(eventName, params) {
        if (typeof window.gtag === 'function') {
            window.gtag('event', eventName, params || {});
        }
    }

    function applyLang(lang) {
        html.setAttribute('data-lang', lang);
        html.setAttribute('lang', lang);
        localStorage.setItem(LANG_KEY, lang);

        document.querySelectorAll('[data-en]').forEach(el => {
            el.textContent = lang === 'bn'
                ? (el.getAttribute('data-bn') || el.getAttribute('data-en'))
                : el.getAttribute('data-en');
        });

        document.querySelectorAll('[data-placeholder-en]').forEach(el => {
            el.placeholder = lang === 'bn'
                ? (el.getAttribute('data-placeholder-bn') || el.getAttribute('data-placeholder-en'))
                : el.getAttribute('data-placeholder-en');
        });

        if (langToggle) {
            langToggle.querySelector('.lang-en').classList.toggle('active', lang === 'en');
            langToggle.querySelector('.lang-bn').classList.toggle('active', lang === 'bn');
        }
    }

    const savedLang = localStorage.getItem(LANG_KEY) || 'en';
    applyLang(savedLang);

    if (langToggle) {
        langToggle.addEventListener('click', () => {
            const current = html.getAttribute('data-lang') || 'en';
            const nextLang = current === 'en' ? 'bn' : 'en';
            applyLang(nextLang);
            trackEvent('language_switch', { language: nextLang });
        });
    }

    const hamburger = document.getElementById('hamburger');
    const navLinks = document.getElementById('nav-links');
    const navOverlay = document.getElementById('nav-overlay');

    function setMenuOpen(isOpen) {
        if (!hamburger || !navLinks) return;
        navLinks.classList.toggle('open', isOpen);
        hamburger.classList.toggle('open', isOpen);
        if (navOverlay) navOverlay.classList.toggle('open', isOpen);
        document.body.classList.toggle('menu-open', isOpen);
        hamburger.setAttribute('aria-expanded', String(isOpen));
    }

    if (hamburger && navLinks) {
        hamburger.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = !navLinks.classList.contains('open');
            setMenuOpen(isOpen);
        });

        navLinks.querySelectorAll('a').forEach(link => {
            link.addEventListener('click', () => setMenuOpen(false));
        });

        if (navOverlay) {
            navOverlay.addEventListener('click', () => setMenuOpen(false));
        }

        document.addEventListener('click', (e) => {
            if (navLinks.classList.contains('open') && !hamburger.contains(e.target) && !navLinks.contains(e.target)) {
                setMenuOpen(false);
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && navLinks.classList.contains('open')) {
                setMenuOpen(false);
                hamburger.focus();
            }
        });

        window.addEventListener('resize', () => {
            if (window.innerWidth > 860 && navLinks.classList.contains('open')) {
                setMenuOpen(false);
            }
        });
    }

    const navbar = document.getElementById('navbar');
    if (navbar) {
        window.addEventListener('scroll', () => {
            navbar.classList.toggle('scrolled', window.scrollY > 10);
        }, { passive: true });
    }

    const bgAudio = document.getElementById('bg-audio');
    const musicToggleBtn = document.getElementById('music-toggle-btn');
    const musicIcon = document.getElementById('music-icon');

    function readMusicState() {
        try {
            const raw = localStorage.getItem(MUSIC_STATE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            return { tracks: parsed && typeof parsed.tracks === 'object' && parsed.tracks ? parsed.tracks : {} };
        } catch (err) {
            return { tracks: {} };
        }
    }

    function writeMusicState(state) {
        try {
            localStorage.setItem(MUSIC_STATE_KEY, JSON.stringify(state));
        } catch (err) {
        }
    }

    function getSavedTrackTime(url) {
        if (!url) return 0;
        const state = readMusicState();
        const t = Number(state.tracks[url]);
        return Number.isFinite(t) && t > 0 ? t : 0;
    }

    let lastSavedTime = 0;
    let lastSaveStamp = 0;
    let hasRestoredTime = false;

    function saveTrackTime(url, time, forceZero) {
        if (!url) return;
        if (!forceZero && (!Number.isFinite(time) || time <= 0)) return;
        const state = readMusicState();
        const nextTime = forceZero ? 0 : Math.max(0, time);
        state.tracks[url] = nextTime;
        lastSavedTime = nextTime;
        writeMusicState(state);
    }

    function setMusicUiMuted(muted) {
        if (!musicToggleBtn || !musicIcon) return;
        musicToggleBtn.classList.toggle('muted', muted);
        musicIcon.className = muted ? 'ri-volume-mute-line' : 'ri-volume-up-line';
    }

    let resumeInteractionHandler = null;

    function clearAutoResumeListener() {
        if (!resumeInteractionHandler) return;
        document.removeEventListener('pointerdown', resumeInteractionHandler);
        document.removeEventListener('keydown', resumeInteractionHandler);
        resumeInteractionHandler = null;
    }

    function attemptAutoResumeOnInteraction() {
        if (!bgAudio || !musicToggleBtn) return;
        clearAutoResumeListener();
        resumeInteractionHandler = (e) => {
            if (e && e.target && e.target.closest && e.target.closest('#music-toggle-btn')) {
                return;
            }
            clearAutoResumeListener();
            if (localStorage.getItem(MUSIC_MUTED_KEY) === 'true') return;
            const currentUrl = bgAudio.getAttribute('data-music-url') || '';
            if (!currentUrl) return;
            bgAudio.muted = false;
            bgAudio.play().then(() => {
                setMusicUiMuted(false);
            }).catch(() => {});
        };
        document.addEventListener('pointerdown', resumeInteractionHandler, { passive: true });
        document.addEventListener('keydown', resumeInteractionHandler, { passive: true });
    }

    function loadAndPlayTrack(url) {
        if (!bgAudio || !musicToggleBtn) return;
        const cleanUrl = (url || '').trim();
        hasRestoredTime = false;
        lastSavedTime = 0;

        if (!cleanUrl) {
            bgAudio.pause();
            bgAudio.removeAttribute('src');
            bgAudio.setAttribute('data-music-url', '');
            bgAudio.load();
            musicToggleBtn.style.display = 'none';
            return;
        }

        musicToggleBtn.style.display = '';
        bgAudio.setAttribute('data-music-url', cleanUrl);
        if (bgAudio.getAttribute('src') !== cleanUrl) {
            bgAudio.setAttribute('src', cleanUrl);
            bgAudio.load();
        }

        const savedTime = getSavedTrackTime(cleanUrl);
        const applySavedTime = () => {
            if (hasRestoredTime) return;
            if (bgAudio.readyState >= 1) {
                hasRestoredTime = true;
                if (savedTime > 0.2) {
                    const dur = bgAudio.duration;
                    if (Number.isFinite(dur) && dur > 1 && savedTime >= dur - 0.5) {
                        bgAudio.currentTime = 0;
                        saveTrackTime(cleanUrl, 0, true);
                    } else {
                        bgAudio.currentTime = savedTime;
                        lastSavedTime = savedTime;
                    }
                }
            }
        };

        if (bgAudio.readyState >= 1) {
            applySavedTime();
        } else {
            bgAudio.addEventListener('loadedmetadata', applySavedTime, { once: true });
            bgAudio.addEventListener('canplay', applySavedTime, { once: true });
        }

        const isMuted = localStorage.getItem(MUSIC_MUTED_KEY) === 'true';
        if (!isMuted) {
            bgAudio.muted = false;
            const playPromise = bgAudio.play();
            if (playPromise !== undefined) {
                playPromise.then(() => {
                    setMusicUiMuted(false);
                }).catch(() => {
                    bgAudio.muted = true;
                    setMusicUiMuted(true);
                    attemptAutoResumeOnInteraction();
                });
            }
        } else {
            bgAudio.muted = true;
            setMusicUiMuted(true);
        }
    }

    if (bgAudio && musicToggleBtn) {
        const initialUrl = bgAudio.getAttribute('data-music-url') || '';
        loadAndPlayTrack(initialUrl);

        bgAudio.addEventListener('timeupdate', () => {
            const url = bgAudio.getAttribute('data-music-url') || '';
            if (!url || !hasRestoredTime) return;
            const now = Date.now();
            const dur = bgAudio.duration;
            if (Number.isFinite(dur) && dur > 5 && bgAudio.currentTime < 1 && lastSavedTime > dur - 2) {
                saveTrackTime(url, 0, true);
                lastSaveStamp = now;
                return;
            }
            if (now - lastSaveStamp >= 800 && bgAudio.currentTime > 0) {
                saveTrackTime(url, bgAudio.currentTime, false);
                lastSaveStamp = now;
            }
        });

        const flushAudioState = () => {
            const url = bgAudio.getAttribute('data-music-url') || '';
            if (url && hasRestoredTime && bgAudio.currentTime > 0) {
                saveTrackTime(url, bgAudio.currentTime, false);
            }
        };

        window.addEventListener('pagehide', flushAudioState);
        window.addEventListener('beforeunload', flushAudioState);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                flushAudioState();
            }
        });

        musicToggleBtn.addEventListener('click', () => {
            clearAutoResumeListener();
            const url = bgAudio.getAttribute('data-music-url') || '';
            if (bgAudio.muted || bgAudio.paused) {
                if (url && !hasRestoredTime) {
                    const savedTime = getSavedTrackTime(url);
                    if (savedTime > 0.2 && bgAudio.readyState >= 1) {
                        bgAudio.currentTime = savedTime;
                        hasRestoredTime = true;
                    }
                }
                bgAudio.muted = false;
                bgAudio.play().catch(() => {});
                setMusicUiMuted(false);
                localStorage.setItem(MUSIC_MUTED_KEY, 'false');
                trackEvent('music_toggle', { state: 'unmuted' });
            } else {
                flushAudioState();
                bgAudio.muted = true;
                bgAudio.pause();
                setMusicUiMuted(true);
                localStorage.setItem(MUSIC_MUTED_KEY, 'true');
                trackEvent('music_toggle', { state: 'muted' });
            }
        });
    }

    function initScrollReveal() {
        const fadeEls = document.querySelectorAll('.fade-in');
        if (fadeEls.length && 'IntersectionObserver' in window) {
            const observer = new IntersectionObserver((entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add('visible');
                        observer.unobserve(entry.target);
                    }
                });
            }, { threshold: 0.12 });

            fadeEls.forEach(el => observer.observe(el));
        } else {
            fadeEls.forEach(el => el.classList.add('visible'));
        }
    }

    function initEnrollForm() {
        const enrollForm = document.getElementById('enroll-form');
        if (!enrollForm) return;
        enrollForm.addEventListener('submit', function (e) {
            let valid = true;

            this.querySelectorAll('.form-error').forEach(el => el.classList.remove('visible'));
            this.querySelectorAll('input, select').forEach(el => el.classList.remove('error'));

            this.querySelectorAll('[required]').forEach(field => {
                if (!field.value.trim()) {
                    valid = false;
                    field.classList.add('error');
                    const err = document.getElementById(field.id + '-error');
                    if (err) err.classList.add('visible');
                }
            });

            const mobile = document.getElementById('mobile');
            if (mobile && mobile.value.trim()) {
                const digits = mobile.value.replace(/\D/g, '');
                if (digits.length !== 10) {
                    valid = false;
                    mobile.classList.add('error');
                    const err = document.getElementById('mobile-error');
                    if (err) {
                        err.textContent = 'Please enter a valid 10-digit mobile number.';
                        err.classList.add('visible');
                    }
                }
            }

            if (!valid) {
                e.preventDefault();
            } else {
                if (bgAudio) {
                    const url = bgAudio.getAttribute('data-music-url') || '';
                    if (url && hasRestoredTime && bgAudio.currentTime > 0) {
                        saveTrackTime(url, bgAudio.currentTime, false);
                    }
                }
                const programEl = document.getElementById('program_interest');
                const heardEl = document.getElementById('heard_from');
                trackEvent('enroll_form_submit', {
                    program_interest: programEl ? programEl.value : '',
                    heard_from: heardEl ? heardEl.value : ''
                });
            }
        });
    }

    function initTestimonialSlider(signal) {
        if (testimonialAutoTimer) {
            clearInterval(testimonialAutoTimer);
            testimonialAutoTimer = null;
        }

        const track = document.getElementById('testimonial-track');
        const dotsContainer = document.getElementById('testimonial-dots');
        const prevBtn = document.getElementById('testimonial-prev');
        const nextBtn = document.getElementById('testimonial-next');

        if (!track || !dotsContainer) return;

        const slides = Array.from(track.querySelectorAll('.testimonial-slide'));
        let current = 0;

        function getSlidesPerView() {
            if (window.innerWidth <= 768) return 1;
            if (window.innerWidth <= 1024) return 2;
            return 3;
        }

        function totalPages() {
            return Math.max(1, Math.ceil(slides.length / getSlidesPerView()));
        }

        function buildDots() {
            dotsContainer.innerHTML = '';
            for (let i = 0; i < totalPages(); i++) {
                const dot = document.createElement('button');
                dot.className = 'testimonial-dot' + (i === 0 ? ' active' : '');
                dot.setAttribute('aria-label', 'Go to slide ' + (i + 1));
                dot.addEventListener('click', () => goTo(i));
                dotsContainer.appendChild(dot);
            }
        }

        function updateDots() {
            const page = Math.floor(current / getSlidesPerView());
            dotsContainer.querySelectorAll('.testimonial-dot').forEach((d, i) => {
                d.classList.toggle('active', i === page);
            });
        }

        function updateArrows() {
            if (prevBtn) prevBtn.disabled = current === 0;
            if (nextBtn) nextBtn.disabled = current >= slides.length - getSlidesPerView();
        }

        function goTo(slideIndex) {
            const spv = getSlidesPerView();
            const maxIndex = Math.max(0, slides.length - spv);
            current = Math.max(0, Math.min(slideIndex * spv, maxIndex));
            const pct = (current / slides.length) * 100;
            track.style.transform = 'translateX(-' + pct + '%)';
            updateDots();
            updateArrows();
        }

        function slideBy(dir) {
            const spv = getSlidesPerView();
            const maxIndex = Math.max(0, slides.length - spv);
            current = Math.max(0, Math.min(current + dir * spv, maxIndex));
            const pct = (current / slides.length) * 100;
            track.style.transform = 'translateX(-' + pct + '%)';
            updateDots();
            updateArrows();
        }

        function startAuto() {
            clearInterval(testimonialAutoTimer);
            testimonialAutoTimer = setInterval(() => {
                const spv = getSlidesPerView();
                if (current >= slides.length - spv) {
                    current = 0;
                    track.style.transform = 'translateX(0%)';
                    updateDots();
                    updateArrows();
                } else {
                    slideBy(1);
                }
            }, 5000);
        }

        function resetAuto() {
            startAuto();
        }

        if (prevBtn) prevBtn.addEventListener('click', () => { slideBy(-1); resetAuto(); });
        if (nextBtn) nextBtn.addEventListener('click', () => { slideBy(1); resetAuto(); });

        let touchStartX = 0;
        track.addEventListener('touchstart', e => { touchStartX = e.touches[0].clientX; }, { passive: true });
        track.addEventListener('touchend', e => {
            const diff = touchStartX - e.changedTouches[0].clientX;
            if (Math.abs(diff) > 50) {
                slideBy(diff > 0 ? 1 : -1);
                resetAuto();
            }
        }, { passive: true });

        let resizeTimer;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                current = 0;
                track.style.transform = 'translateX(0%)';
                buildDots();
                updateArrows();
            }, 200);
        }, { signal });

        buildDots();
        updateArrows();
        if (slides.length > getSlidesPerView()) startAuto();
    }

    function initGalleryLightbox(signal) {
        if (activeLightbox) {
            activeLightbox.remove();
            activeLightbox = null;
            document.body.style.overflow = '';
        }

        const galleryItems = document.querySelectorAll('.gallery-item[data-lightbox]');
        if (!galleryItems.length) return;

        const lightbox = document.createElement('div');
        lightbox.className = 'lightbox';
        lightbox.innerHTML = '<button class="lightbox-close" aria-label="Close">&times;</button><img alt="Gallery image enlarged">';
        document.body.appendChild(lightbox);
        activeLightbox = lightbox;
        const lbImg = lightbox.querySelector('img');

        function openLightbox(src) {
            lbImg.src = src;
            lightbox.classList.add('open');
            document.body.style.overflow = 'hidden';
        }

        function closeLightbox() {
            lightbox.classList.remove('open');
            document.body.style.overflow = '';
        }

        galleryItems.forEach(item => {
            item.addEventListener('click', () => openLightbox(item.getAttribute('data-lightbox')));
        });

        lightbox.addEventListener('click', e => {
            if (e.target === lightbox || e.target.classList.contains('lightbox-close')) closeLightbox();
        });

        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && lightbox.classList.contains('open')) closeLightbox();
        }, { signal });
    }

    function initLinkTrackers() {
        document.querySelectorAll('a[href*="wa.me"]').forEach(link => {
            link.addEventListener('click', () => {
                trackEvent('whatsapp_click', { page_path: window.location.pathname });
            });
        });

        document.querySelectorAll('a[href="/contact"], a[href="/contact#contact-info"]').forEach(link => {
            link.addEventListener('click', () => {
                trackEvent('enroll_cta_click', {
                    link_text: (link.textContent || '').trim(),
                    page_path: window.location.pathname
                });
            });
        });

        if (document.querySelector('.thankyou-section')) {
            trackEvent('generate_lead', { page_path: window.location.pathname });
        }
    }

    function initPageContent() {
        if (pageAbortController) {
            pageAbortController.abort();
        }
        pageAbortController = new AbortController();
        const signal = pageAbortController.signal;

        initScrollReveal();
        initEnrollForm();
        initTestimonialSlider(signal);
        initGalleryLightbox(signal);
        initLinkTrackers();
    }

    function updateNavActiveState(pathname) {
        if (!navLinks) return;
        navLinks.querySelectorAll('a').forEach(link => {
            try {
                const linkPath = new URL(link.href, window.location.origin).pathname;
                link.classList.toggle('active', linkPath === pathname);
            } catch (err) {
            }
        });
    }

    function updateHeadMeta(doc) {
        if (doc.title) {
            document.title = doc.title;
        }
        const newDesc = doc.querySelector('meta[name="description"]');
        const curDesc = document.querySelector('meta[name="description"]');
        if (newDesc && curDesc) {
            curDesc.setAttribute('content', newDesc.getAttribute('content') || '');
        }
        const newCanonical = doc.querySelector('link[rel="canonical"]');
        const curCanonical = document.querySelector('link[rel="canonical"]');
        if (newCanonical && curCanonical) {
            curCanonical.setAttribute('href', newCanonical.getAttribute('href') || '');
        }
    }

    function scrollToTarget(hash) {
        if (hash) {
            const target = document.getElementById(hash.slice(1));
            if (target) {
                target.scrollIntoView({ behavior: 'smooth' });
                return;
            }
        }
        window.scrollTo({ top: 0, behavior: 'auto' });
    }

    function isSoftNavEligible(link) {
        if (!link || !link.href) return false;
        if (link.hasAttribute('download') || link.target === '_blank') return false;
        const rawHref = link.getAttribute('href') || '';
        if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
            return false;
        }
        let parsed;
        try {
            parsed = new URL(link.href, window.location.origin);
        } catch (err) {
            return false;
        }
        if (parsed.origin !== window.location.origin) return false;
        const blocked = ['/admin', '/media/', '/static/', '/enroll'];
        if (blocked.some(prefix => parsed.pathname.startsWith(prefix))) return false;
        return true;
    }

    async function softNavigate(targetHref, pushHistory) {
        const parsed = new URL(targetHref, window.location.origin);
        if (parsed.pathname === window.location.pathname && parsed.search === window.location.search) {
            if (pushHistory && parsed.href !== window.location.href) {
                history.pushState({}, '', parsed.href);
            }
            setMenuOpen(false);
            scrollToTarget(parsed.hash);
            return;
        }

        try {
            const res = await fetch(parsed.href, {
                headers: { 'X-Requested-With': 'sob-soft-nav' },
            });
            if (!res.ok) {
                window.location.href = parsed.href;
                return;
            }
            const resUrl = new URL(res.url, window.location.origin);
            if (resUrl.pathname.startsWith('/admin')) {
                window.location.href = parsed.href;
                return;
            }

            const htmlText = await res.text();
            const doc = new DOMParser().parseFromString(htmlText, 'text/html');
            const newMain = doc.querySelector('main');
            const curMain = document.querySelector('main');
            if (!newMain || !curMain) {
                window.location.href = parsed.href;
                return;
            }

            const prevMusicUrl = bgAudio ? (bgAudio.getAttribute('data-music-url') || '') : '';
            const nextMusicUrl = newMain.getAttribute('data-music-url') || '';

            curMain.innerHTML = newMain.innerHTML;
            curMain.setAttribute('data-music-url', nextMusicUrl);

            updateHeadMeta(doc);
            updateNavActiveState(parsed.pathname);
            setMenuOpen(false);
            applyLang(localStorage.getItem(LANG_KEY) || 'en');
            initPageContent();

            if (bgAudio && nextMusicUrl !== prevMusicUrl) {
                if (prevMusicUrl && hasRestoredTime && bgAudio.currentTime > 0) {
                    saveTrackTime(prevMusicUrl, bgAudio.currentTime, false);
                }
                loadAndPlayTrack(nextMusicUrl);
            }

            if (pushHistory) {
                history.pushState({}, '', parsed.href);
            }

            scrollToTarget(parsed.hash);
            trackEvent('page_view', {
                page_path: parsed.pathname,
                page_title: document.title,
            });
        } catch (err) {
            window.location.href = parsed.href;
        }
    }

    document.addEventListener('click', (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
            return;
        }
        const link = e.target.closest('a[href]');
        if (!isSoftNavEligible(link)) return;
        e.preventDefault();
        softNavigate(link.href, true);
    });

    window.addEventListener('popstate', () => {
        softNavigate(window.location.href, false);
    });

    initPageContent();

})();
